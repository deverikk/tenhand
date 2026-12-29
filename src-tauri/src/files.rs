//! The files of a session's folder: what the tree lists, and finding text inside them.

use std::{
    collections::{BTreeMap, BTreeSet, HashMap, hash_map::DefaultHasher},
    fs,
    hash::{Hash, Hasher},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc::{Receiver, RecvTimeoutError, channel},
    },
    thread,
    time::{Duration, Instant},
};

use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use tauri::{State, Webview, ipc::Channel};

use crate::file_links::{decode, stays_inside};
use crate::mentions::{MOST_FILES, walk};
use crate::review::parse_name_status;
use crate::worktree::{compared_to, git, git_bytes};

const MOST_PLACES: usize = 1000;
const MOST_THREADS: usize = 8;
const FILES_AT_ONCE: usize = 512;
const LARGEST_SEARCHED: u64 = 10 * 1024 * 1024;
const CHARS_BEFORE: usize = 40;
const CHARS_AFTER: usize = 160;

const QUIET: Duration = Duration::from_millis(400);
const LONGEST: Duration = Duration::from_secs(3);
const UNWATCHED: [&str; 2] = ["node_modules", "target"];

const GONE: &str = "This folder isn't there anymore.";
pub(crate) const OUTSIDE: &str = "It leads to a place outside this session's folder.";

/// Paths are relative with forward slashes. One that ends in a slash is a folder to list when it's opened.
#[derive(Debug, Default, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    git: bool,
    files: Vec<String>,
    /// "M", "A" or "R" for the files that changed.
    marks: BTreeMap<String, String>,
    ignored: Vec<String>,
    /// There are more files than are listed.
    cut: bool,
}

#[derive(Debug, Serialize)]
pub struct Listed {
    version: String,
    /// Nothing when it's still what `known` stands for.
    listing: Option<Listing>,
}

#[tauri::command]
pub async fn list_session_files(
    cwd: PathBuf,
    base: Option<String>,
    branch: Option<String>,
    ignored: bool,
    known: Option<String>,
) -> Result<Listed, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let listing = list(&cwd, base.as_deref(), branch.as_deref(), ignored)?;
        let mut hasher = DefaultHasher::new();
        listing.hash(&mut hasher);
        let version = format!("{:x}", hasher.finish());
        let same = known.as_deref() == Some(&version);
        Ok(Listed {
            version,
            listing: (!same).then_some(listing),
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Reads only: Claude's own git commands never have to wait for a lock.
fn ask_git(cwd: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    git_bytes(cwd, &[&["--no-optional-locks"], args].concat())
}

fn names(output: &[u8]) -> Vec<String> {
    String::from_utf8_lossy(output)
        .split('\0')
        .filter(|name| !name.is_empty())
        .map(str::to_string)
        .collect()
}

fn list(
    cwd: &Path,
    base: Option<&str>,
    branch: Option<&str>,
    ignored: bool,
) -> Result<Listing, String> {
    if !cwd.is_dir() {
        return Err(GONE.into());
    }
    let (known, deleted, changed, ignored) = thread::scope(|scope| {
        let deleted = scope.spawn(|| {
            let args = ["diff", "--diff-filter=D", "--name-only", "--relative", "-z"];
            ask_git(cwd, &args).map(|out| names(&out))
        });
        let changed = scope.spawn(|| changed(cwd, base, branch));
        let ignored = ignored.then(|| {
            scope.spawn(|| {
                let args = [
                    "ls-files",
                    "-o",
                    "-i",
                    "--exclude-standard",
                    "--directory",
                    "-z",
                ];
                ask_git(cwd, &args).map(|out| names(&out))
            })
        });
        let known = known_files(cwd);
        (
            known,
            deleted.join().ok().and_then(Result::ok),
            changed.join().ok().flatten(),
            ignored.and_then(|asked| asked.join().ok()?.ok()),
        )
    });
    let Some((mut files, untracked)) = known.filter(|(files, _)| !files.is_empty()) else {
        let files = walk(cwd);
        return Ok(Listing {
            cut: files.len() >= MOST_FILES,
            files,
            ..Listing::default()
        });
    };
    let deleted: BTreeSet<String> = deleted.unwrap_or_default().into_iter().collect();
    files.retain(|file| !deleted.contains(file));
    let mut marks = changed.unwrap_or_default();
    marks.extend(untracked.into_iter().map(|file| (file, "A".into())));
    marks.retain(|file, _| files.binary_search(file).is_ok());
    Ok(Listing {
        git: true,
        files,
        marks,
        ignored: ignored.unwrap_or_default(),
        cut: false,
    })
}

pub(crate) fn listed_files(cwd: &Path) -> Vec<String> {
    known_files(cwd)
        .map(|(files, _)| files)
        .filter(|files| !files.is_empty())
        .unwrap_or_else(|| walk(cwd))
}

/// Every file git knows or would add, sorted, and which of them are new to it.
fn known_files(cwd: &Path) -> Option<(Vec<String>, Vec<String>)> {
    let args = ["ls-files", "-t", "-c", "-o", "--exclude-standard", "-z"];
    let tagged = names(&ask_git(cwd, &args).ok()?);
    let (mut files, mut untracked) = (Vec::with_capacity(tagged.len()), Vec::new());
    let mut folders: HashMap<PathBuf, bool> = HashMap::new();
    for entry in tagged {
        let Some((tag, name)) = entry.split_once(' ') else {
            continue;
        };
        if tag == "S" {
            // Left out of a sparse checkout, most of the time together with its folder.
            let path = cwd.join(name);
            let folder = path.parent().unwrap_or(cwd).to_path_buf();
            let there = *folders
                .entry(folder)
                .or_insert_with_key(|folder| folder.is_dir());
            if !there || !path.is_file() {
                continue;
            }
        }
        if tag == "?" && !name.ends_with('/') {
            untracked.push(name.to_string());
        }
        files.push(name.to_string());
    }
    if git(cwd, &["rev-parse", "--show-toplevel"])
        .is_ok_and(|root| Path::new(&root).join(".gitmodules").is_file())
    {
        let staged = ask_git(cwd, &["ls-files", "-s", "-z"]).unwrap_or_default();
        let modules: BTreeSet<String> = names(&staged)
            .iter()
            .filter(|entry| entry.starts_with("160000 "))
            .filter_map(|entry| entry.split_once('\t').map(|(_, name)| name.to_string()))
            .collect();
        for file in files.iter_mut().filter(|file| modules.contains(*file)) {
            file.push('/');
        }
    }
    files.sort_unstable();
    files.dedup();
    Some((files, untracked))
}

fn changed(
    cwd: &Path,
    base: Option<&str>,
    branch: Option<&str>,
) -> Option<BTreeMap<String, String>> {
    let commit = base.and_then(|base| {
        let now = git(cwd, &["branch", "--show-current"]).ok()?;
        git(
            cwd,
            &["merge-base", &compared_to(cwd, &now, base, branch), "HEAD"],
        )
        .ok()
    });
    let commit = commit.as_deref().unwrap_or("HEAD");
    let args = ["diff", "-M", "--name-status", "--relative", "-z", commit];
    let output = ask_git(cwd, &args).ok()?;
    let files = parse_name_status(&String::from_utf8_lossy(&output));
    let mark = |status: &str| match status {
        "A" | "R" => status.to_string(),
        _ => "M".to_string(),
    };
    Some(
        files
            .into_iter()
            .filter(|file| file.status != "D")
            .map(|file| (file.path, mark(&file.status)))
            .collect(),
    )
}

/// What is directly in a folder git leaves out, relative to the session's folder.
#[tauri::command]
pub async fn list_session_folder(cwd: PathBuf, folder: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || inside_folder(&cwd, &folder))
        .await
        .map_err(|error| error.to_string())?
}

fn inside_folder(cwd: &Path, folder: &str) -> Result<Vec<String>, String> {
    let folder = folder.trim_end_matches('/');
    let path = cwd.join(folder.replace('/', "\\"));
    if !stays_inside(cwd, &path) {
        return Err(OUTSIDE.into());
    }
    let entries = fs::read_dir(&path).map_err(|_| GONE.to_string())?;
    Ok(entries
        .flatten()
        .map(|entry| (entry.file_name(), entry.path().is_dir()))
        .filter(|(name, _)| name != ".git")
        .map(|(name, is_folder)| {
            let end = if is_folder { "/" } else { "" };
            format!("{folder}/{}{end}", name.to_string_lossy())
        })
        .collect())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Wanted {
    text: String,
    same_case: bool,
    whole_word: bool,
    pattern: bool,
}

/// A line the text is in, cut to what is around it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Place {
    path: String,
    line: usize,
    before: String,
    found: String,
    after: String,
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Searched {
    /// It stopped before the end, because there are too many.
    more: bool,
    /// Files that are too big to search.
    too_big: usize,
}

/// The search each window has going, so that the next one stops it.
#[derive(Default)]
pub struct Searches(Mutex<HashMap<String, Arc<AtomicBool>>>);

impl Searches {
    fn start(&self, window: &str) -> Arc<AtomicBool> {
        let stop = Arc::new(AtomicBool::new(false));
        let mut all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(before) = all.insert(window.to_string(), stop.clone()) {
            before.store(true, Ordering::Relaxed);
        }
        stop
    }
}

#[tauri::command]
pub async fn search_session_files(
    cwd: PathBuf,
    wanted: Wanted,
    on_found: Channel<Vec<Place>>,
    webview: Webview,
    searches: State<'_, Searches>,
) -> Result<Searched, String> {
    let stop = searches.start(webview.label());
    tauri::async_runtime::spawn_blocking(move || {
        search(&cwd, &wanted, &stop, |places| on_found.send(places).is_ok())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn stop_file_search(webview: Webview, searches: State<Searches>) {
    searches.start(webview.label());
}

fn matcher(wanted: &Wanted) -> Result<Regex, String> {
    let text = if wanted.pattern {
        wanted.text.clone()
    } else {
        regex::escape(&wanted.text)
    };
    let text = if wanted.whole_word {
        format!(r"\b{{start-half}}(?:{text})\b{{end-half}}")
    } else {
        text
    };
    RegexBuilder::new(&text)
        .case_insensitive(!wanted.same_case)
        .multi_line(true)
        .crlf(true)
        .build()
        .map_err(|_| "This pattern isn't finished or has a mistake in it.".into())
}

fn search(
    cwd: &Path,
    wanted: &Wanted,
    stop: &AtomicBool,
    tell: impl Fn(Vec<Place>) -> bool,
) -> Result<Searched, String> {
    if wanted.text.is_empty() {
        return Ok(Searched::default());
    }
    let matcher = matcher(wanted)?;
    if !cwd.is_dir() {
        return Err(GONE.into());
    }
    let files = listed_files(cwd);
    let threads = thread::available_parallelism().map_or(1, |count| count.get().min(MOST_THREADS));
    let too_big = AtomicUsize::new(0);
    let folders = Mutex::new(HashMap::new());
    let mut left = MOST_PLACES;
    let done = |more| Searched {
        more,
        too_big: too_big.load(Ordering::Relaxed),
    };
    for some in files.chunks(FILES_AT_ONCE) {
        let next = AtomicUsize::new(0);
        let look = || {
            let mut found = Vec::new();
            while !stop.load(Ordering::Relaxed) {
                let at = next.fetch_add(1, Ordering::Relaxed);
                let Some(file) = some.get(at) else { break };
                match read_inside(cwd, file, &folders) {
                    Contents::Text(text) => {
                        let places = places_in(file, &text, &matcher);
                        if !places.is_empty() {
                            found.push((at, places));
                        }
                    }
                    Contents::TooBig => {
                        too_big.fetch_add(1, Ordering::Relaxed);
                    }
                    Contents::Nothing => {}
                }
            }
            found
        };
        let mut found: Vec<(usize, Vec<Place>)> = thread::scope(|scope| {
            let looking: Vec<_> = (0..threads).map(|_| scope.spawn(look)).collect();
            looking
                .into_iter()
                .flat_map(|one| one.join().unwrap_or_default())
                .collect()
        });
        if stop.load(Ordering::Relaxed) {
            return Ok(done(false));
        }
        found.sort_unstable_by_key(|(at, _)| *at);
        let mut places: Vec<Place> = found.into_iter().flat_map(|(_, places)| places).collect();
        let more = places.len() > left;
        places.truncate(left);
        left -= places.len();
        if (!places.is_empty() && !tell(places)) || more {
            return Ok(done(more));
        }
    }
    Ok(done(false))
}

enum Contents {
    Text(String),
    TooBig,
    Nothing,
}

fn read_inside(cwd: &Path, file: &str, folders: &Mutex<HashMap<PathBuf, bool>>) -> Contents {
    let path = cwd.join(file.replace('/', "\\"));
    let Ok(meta) = fs::symlink_metadata(&path) else {
        return Contents::Nothing;
    };
    let folder = path.parent().unwrap_or(cwd).to_path_buf();
    let known = folders
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .get(&folder)
        .copied();
    let inside = known.unwrap_or_else(|| {
        let inside = stays_inside(cwd, &folder);
        let mut folders = folders.lock().unwrap_or_else(PoisonError::into_inner);
        folders.insert(folder, inside);
        inside
    });
    if !inside || (meta.is_symlink() && !stays_inside(cwd, &path)) {
        return Contents::Nothing;
    }
    let Ok(meta) = fs::metadata(&path) else {
        return Contents::Nothing;
    };
    if !meta.is_file() {
        return Contents::Nothing;
    }
    if meta.len() > LARGEST_SEARCHED {
        return Contents::TooBig;
    }
    let text = fs::read(&path).ok().and_then(|bytes| decode(&bytes));
    text.map_or(Contents::Nothing, |(text, _)| Contents::Text(text))
}

fn places_in(path: &str, text: &str, matcher: &Regex) -> Vec<Place> {
    let mut places = Vec::new();
    let (mut line, mut counted, mut from) = (1, 0, 0);
    while let Some(found) = matcher.find_at(text, from) {
        if found.is_empty() {
            let Some(next) = text[found.end()..].chars().next() else {
                break;
            };
            from = found.end() + next.len_utf8();
            continue;
        }
        let newlines = |part: &str| part.bytes().filter(|&byte| byte == b'\n').count();
        line += newlines(&text[counted..found.start()]);
        counted = found.start();
        let start = text[..found.start()].rfind('\n').map_or(0, |at| at + 1);
        let end = text[found.start()..]
            .find('\n')
            .map_or(text.len(), |at| found.start() + at);
        let until = found.end().min(end);
        let before = text[start..found.start()].trim_start();
        let hidden = before.chars().count().saturating_sub(CHARS_BEFORE);
        let shown: String = before.chars().skip(hidden).collect();
        places.push(Place {
            path: path.to_string(),
            line,
            before: if hidden > 0 {
                format!("…{shown}")
            } else {
                shown
            },
            found: text[found.start()..until]
                .chars()
                .take(CHARS_AFTER)
                .collect(),
            after: text[until..end]
                .trim_end()
                .chars()
                .take(CHARS_AFTER)
                .collect(),
        });
        if places.len() > MOST_PLACES || end == text.len() {
            break;
        }
        from = end + 1;
    }
    places
}

/// The folder each window has a tree of.
#[derive(Default)]
pub struct Watching(Mutex<HashMap<String, (String, RecommendedWatcher)>>);

/// Takes the place of what the window watched before.
#[tauri::command(async)]
pub fn watch_session_files(
    id: String,
    cwd: PathBuf,
    on_change: Channel<()>,
    webview: Webview,
    watching: State<Watching>,
) -> Result<(), String> {
    let watcher =
        watch(&cwd, move || on_change.send(()).is_ok()).map_err(|error| error.to_string())?;
    let mut all = watching.0.lock().unwrap_or_else(PoisonError::into_inner);
    all.insert(webview.label().to_string(), (id, watcher));
    Ok(())
}

/// Leaves it alone when the window has gone on to another folder.
#[tauri::command(async)]
pub fn unwatch_session_files(id: String, webview: Webview, watching: State<Watching>) {
    let mut all = watching.0.lock().unwrap_or_else(PoisonError::into_inner);
    if all.get(webview.label()).is_some_and(|(now, _)| *now == id) {
        all.remove(webview.label());
    }
}

fn watch(
    folder: &Path,
    tell: impl Fn() -> bool + Send + 'static,
) -> notify::Result<RecommendedWatcher> {
    let (sender, receiver) = channel();
    let root = folder.to_path_buf();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<Event>| {
        if event.map_or(true, |event| matters(&root, &event)) {
            let _ = sender.send(());
        }
    })?;
    watcher.watch(folder, RecursiveMode::Recursive)?;
    thread::spawn(move || while settled(&receiver) && tell() {});
    Ok(watcher)
}

fn matters(root: &Path, event: &Event) -> bool {
    if event.need_rescan() {
        return true;
    }
    !matches!(event.kind, EventKind::Access(_))
        && event.paths.iter().any(|path| {
            let inside = path.strip_prefix(root).unwrap_or(path);
            let parts: Vec<_> = inside.iter().filter_map(|part| part.to_str()).collect();
            match parts[..] {
                // A commit changes what is marked, everything else in there is git's own.
                [".git", ref rest @ ..] => matches!(rest, ["HEAD" | "index"]),
                _ => !parts.iter().any(|part| UNWATCHED.contains(part)),
            }
        })
}

/// Waits for a change, then until it's quiet. False once the watcher is gone.
fn settled(receiver: &Receiver<()>) -> bool {
    if receiver.recv().is_err() {
        return false;
    }
    let since = Instant::now();
    while since.elapsed() < LONGEST {
        match receiver.recv_timeout(QUIET) {
            Ok(()) => {}
            Err(RecvTimeoutError::Timeout) => break,
            Err(RecvTimeoutError::Disconnected) => return false,
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(PathBuf);

    impl Folder {
        fn new(name: &str) -> Self {
            let root =
                std::env::temp_dir().join(format!("tenhand-files-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(root.join("project")).unwrap();
            Self(root)
        }

        fn repo(name: &str) -> Self {
            let folder = Self::new(name);
            for args in [
                &["init", "-q", "-b", "main"][..],
                &["config", "user.email", "t@example.com"],
                &["config", "user.name", "T"],
                &["config", "commit.gpgsign", "false"],
                &["config", "core.autocrlf", "false"],
            ] {
                folder.git(args);
            }
            folder
        }

        fn project(&self) -> PathBuf {
            self.0.join("project")
        }

        fn git(&self, args: &[&str]) {
            git(&self.project(), args).unwrap();
        }

        fn write(&self, path: &str, contents: impl AsRef<[u8]>) {
            let path = self.project().join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, contents).unwrap();
        }

        fn commit(&self) {
            self.git(&["add", "-A"]);
            self.git(&["commit", "-qm", "x"]);
        }

        fn list(&self) -> Listing {
            list(&self.project(), None, None, false).unwrap()
        }

        /// A link to a folder that needs no special rights.
        fn junction(&self, from: &str, to: &Path) {
            let made = std::process::Command::new("cmd")
                .args(["/c", "mklink", "/J"])
                .arg(self.project().join(from))
                .arg(to)
                .output()
                .unwrap();
            assert!(made.status.success());
        }

        fn find(&self, wanted: Wanted) -> (Vec<Place>, Searched) {
            let places = Mutex::new(Vec::new());
            let searched = search(&self.project(), &wanted, &AtomicBool::new(false), |some| {
                places.lock().unwrap().extend(some);
                true
            });
            (places.into_inner().unwrap(), searched.unwrap())
        }

        fn lines(&self, wanted: Wanted) -> Vec<String> {
            let (places, _) = self.find(wanted);
            places
                .iter()
                .map(|place| format!("{}:{}", place.path, place.line))
                .collect()
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn text(text: &str) -> Wanted {
        Wanted {
            text: text.into(),
            same_case: false,
            whole_word: false,
            pattern: false,
        }
    }

    fn marks(listing: &Listing) -> Vec<(&str, &str)> {
        listing
            .marks
            .iter()
            .map(|(file, mark)| (file.as_str(), mark.as_str()))
            .collect()
    }

    #[test]
    fn lists_what_git_knows_with_what_changed() {
        let folder = Folder::repo("list");
        folder.write(".gitignore", "node_modules/\n*.log\n");
        folder.write("src/a.ts", "a\n");
        folder.write("src/gone.ts", "gone\n");
        folder.write("src/old name.ts", "one\ntwo\nthree\nfour\n");
        folder.write("node_modules/x/index.js", "x");
        folder.write("debug.log", "x");
        folder.commit();
        folder.write("src/a.ts", "changed\n");
        folder.write("src/šaltinis.ts", "new\n");
        fs::remove_file(folder.project().join("src/gone.ts")).unwrap();
        folder.git(&["mv", "src/old name.ts", "src/new name.ts"]);

        let listing = folder.list();
        assert!(listing.git && listing.ignored.is_empty());
        assert_eq!(
            listing.files,
            [
                ".gitignore",
                "src/a.ts",
                "src/new name.ts",
                "src/šaltinis.ts"
            ]
        );
        assert_eq!(
            marks(&listing),
            [
                ("src/a.ts", "M"),
                ("src/new name.ts", "R"),
                ("src/šaltinis.ts", "A")
            ]
        );

        let all = list(&folder.project(), None, None, true).unwrap();
        assert_eq!(all.ignored, ["debug.log", "node_modules/"]);
    }

    #[test]
    fn marks_what_a_branch_changed_since_it_began() {
        let folder = Folder::repo("base");
        folder.write("a.ts", "a\n");
        folder.write("sub/b.ts", "b\n");
        folder.commit();
        folder.git(&["checkout", "-qb", "work"]);
        folder.write("sub/b.ts", "b changed\n");
        folder.write("sub/c.ts", "c\n");
        folder.commit();
        assert!(folder.list().marks.is_empty());
        let listing = list(&folder.project(), Some("main"), Some("work"), false).unwrap();
        assert_eq!(marks(&listing), [("sub/b.ts", "M"), ("sub/c.ts", "A")]);

        let below = list(
            &folder.project().join("sub"),
            Some("main"),
            Some("work"),
            false,
        )
        .unwrap();
        assert_eq!(below.files, ["b.ts", "c.ts"]);
        assert_eq!(marks(&below), [("b.ts", "M"), ("c.ts", "A")]);

        fs::remove_file(folder.project().join("sub/c.ts")).unwrap();
        let listing = list(&folder.project(), Some("main"), Some("work"), false).unwrap();
        assert_eq!(listing.files, ["a.ts", "sub/b.ts"]);
    }

    #[test]
    fn keeps_a_repository_inside_as_a_folder_to_open() {
        let folder = Folder::repo("nested");
        folder.write("a.ts", "a");
        folder.commit();
        folder.write("inner/b.ts", "b");
        let inner = folder.project().join("inner");
        git(&inner, &["init", "-q"]).unwrap();
        assert_eq!(folder.list().files, ["a.ts", "inner/"]);
        assert_eq!(
            inside_folder(&folder.project(), "inner/").unwrap(),
            ["inner/b.ts"]
        );
    }

    #[test]
    fn lists_folders_without_git_and_says_when_one_is_gone() {
        let folder = Folder::new("plain");
        folder.write("a.txt", "a");
        folder.write("node_modules/b.js", "b");
        // The temporary folder must not be in a repository itself.
        let listing = folder.list();
        assert!(!listing.git && !listing.cut);
        assert_eq!(listing.files, ["a.txt"]);
        assert!(list(&folder.project().join("nothere"), None, None, false).is_err());
    }

    #[test]
    fn stays_inside_the_folder() {
        let folder = Folder::repo("inside");
        folder.write("a.ts", "needle");
        fs::create_dir_all(folder.0.join("secret")).unwrap();
        fs::write(folder.0.join("secret/key.txt"), "needle").unwrap();
        folder.junction("way-out", &folder.0.join("secret"));
        let project = folder.project();

        for path in ["way-out", "../secret", "a/../../secret"] {
            assert_eq!(
                inside_folder(&project, path).unwrap_err(),
                OUTSIDE,
                "{path}"
            );
        }
        assert!(!stays_inside(&project, &project.join("way-out/key.txt")));
        assert!(!stays_inside(&project, &project.join("../secret/key.txt")));
        assert!(stays_inside(&project, &project.join("a.ts")));
        assert!(stays_inside(&project, &project.join("nothere.ts")));
        assert_eq!(folder.lines(text("needle")), ["a.ts:1"]);
    }

    #[test]
    fn finds_text_the_way_it_is_asked_for() {
        let folder = Folder::repo("find");
        folder.write(".gitignore", "out/\n");
        folder.write("out/a.ts", "byTitle");
        folder.write(
            "a.ts",
            "one\r\n  return db.byTitle(q, byTitle);\r\nbytitles\r\n",
        );
        folder.write("b.bin", b"byTitle\0");
        folder.write("c.txt", b"caf\xe9 byTitle");
        let utf16: Vec<u8> = "\u{feff}x\nbyTitle"
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect();
        folder.write("d.txt", utf16);

        let all = ["a.ts:2", "a.ts:3", "c.txt:1", "d.txt:2"];
        assert_eq!(folder.lines(text("bytitle")), all);
        let same_case = Wanted {
            same_case: true,
            ..text("byTitle")
        };
        assert_eq!(folder.lines(same_case), ["a.ts:2", "c.txt:1", "d.txt:2"]);
        let whole_word = Wanted {
            whole_word: true,
            ..text("bytitle")
        };
        assert_eq!(folder.lines(whole_word), ["a.ts:2", "c.txt:1", "d.txt:2"]);
        let whole_sign = Wanted {
            whole_word: true,
            ..text("(q,")
        };
        assert!(folder.lines(whole_sign).is_empty());
        let pattern = Wanted {
            pattern: true,
            ..text(r"^by\w+s$|\(q")
        };
        assert_eq!(folder.lines(pattern), ["a.ts:2", "a.ts:3"]);
        assert_eq!(folder.lines(text("db.byTitle(")), ["a.ts:2"]);
        assert!(folder.lines(text("db.byTitle.")).is_empty());

        let (places, _) = folder.find(text("bytitle"));
        assert_eq!(
            (
                places[0].before.as_str(),
                places[0].found.as_str(),
                places[0].after.as_str()
            ),
            ("return db.", "byTitle", "(q, byTitle);")
        );
        let broken = Wanted {
            pattern: true,
            ..text("(")
        };
        let stop = AtomicBool::new(false);
        assert!(search(&folder.project(), &broken, &stop, |_| true).is_err());
    }

    #[test]
    fn stops_at_the_most_places_and_when_told_to() {
        let folder = Folder::repo("many");
        for file in 0..30 {
            folder.write(&format!("{file:02}.txt"), "needle\n".repeat(50));
        }
        folder.write("big.txt", vec![b'x'; LARGEST_SEARCHED as usize + 1]);
        let (places, searched) = folder.find(text("needle"));
        assert_eq!(places.len(), MOST_PLACES);
        assert!(searched.more);
        assert_eq!(places[0].path, "00.txt");
        assert_eq!(places[999].path, "19.txt");
        assert_eq!(folder.find(text("nothing")).1.too_big, 1);

        let stopped = AtomicBool::new(true);
        let told = search(&folder.project(), &text("needle"), &stopped, |_| {
            panic!("nothing is told once it's stopped")
        });
        assert_eq!(told.unwrap().too_big, 0);

        let searches = Searches::default();
        let first = searches.start("main");
        let other = searches.start("own-1");
        let second = searches.start("main");
        assert!(first.load(Ordering::Relaxed));
        assert!(!second.load(Ordering::Relaxed) && !other.load(Ordering::Relaxed));
    }

    #[test]
    fn cuts_long_lines_around_what_was_found() {
        let line = format!("{}é needle {}", "a".repeat(500), "b".repeat(500));
        let place = &places_in("a.min.js", &line, &matcher(&text("needle")).unwrap())[0];
        assert!(place.before.starts_with('…') && place.before.ends_with("é "));
        assert_eq!(place.before.chars().count(), CHARS_BEFORE + 1);
        assert_eq!(place.after.chars().count(), CHARS_AFTER);
    }

    #[test]
    fn tells_about_changes_and_lets_the_folder_go() {
        let folder = Folder::new("watch");
        let project = folder.project();
        fs::create_dir_all(project.join(".git")).unwrap();
        fs::create_dir_all(project.join("node_modules")).unwrap();
        let (sender, receiver) = channel();
        let watcher = watch(&project, move || sender.send(()).is_ok()).unwrap();
        let wait = Duration::from_secs(10);

        folder.write("node_modules/a.js", "x");
        folder.write(".git/objects", "x");
        assert!(receiver.recv_timeout(QUIET * 3).is_err());
        folder.write("src/a.ts", "x");
        folder.write("src/b.ts", "x");
        assert_eq!(receiver.recv_timeout(wait), Ok(()));
        assert!(receiver.recv_timeout(QUIET * 3).is_err(), "only once");
        folder.write(".git/HEAD", "x");
        assert_eq!(receiver.recv_timeout(wait), Ok(()));

        fs::remove_dir_all(&project).unwrap();
        assert!(!project.exists());
        drop(watcher);
    }
}
