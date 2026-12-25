use std::collections::HashSet;
use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::checkpoints::Shadow;
use crate::commit::{finishing_a_merge, match_index_to_head, nul_separated, pending, sides, stamp};
use crate::review::root_of;
use crate::worktree::{git_bytes, git_fed};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Discarded {
    /// Holds the files as they were before.
    checkpoint: String,
    count: usize,
    files: Vec<Left>,
}

/// A file as discarding left it, so Undo can tell when it was written again.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Left {
    path: String,
    stamp: String,
}

/// Lines of the file on disk. Where lines were only removed, `to` is one less than `from`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Lines {
    pub(crate) from: u32,
    to: u32,
}

impl Lines {
    fn count(self) -> u32 {
        self.to + 1 - self.from
    }

    fn meets(self, other: Lines) -> bool {
        let (a, b) = (self, other);
        if a.to < a.from || b.to < b.from {
            return a.from <= b.to + 1 && b.from <= a.to + 1;
        }
        a.from <= b.to && b.from <= a.to
    }
}

/// Puts whole files back as they are in the last commit, or every changed file without `files`.
#[tauri::command(async)]
pub fn discard_files(
    session_id: String,
    path: String,
    files: Option<Vec<String>>,
    label: String,
    app: AppHandle,
) -> Result<Discarded, String> {
    let shadow = Shadow::required(&app, &path)?;
    whole_files(
        &shadow,
        &root_of(Path::new(&path))?,
        &session_id,
        files.as_deref(),
        &label,
    )
}

/// Puts one change back as it is in the last commit. `shown` is the text the person was looking at.
#[tauri::command(async)]
pub fn discard_lines(
    session_id: String,
    path: String,
    file: String,
    shown: String,
    lines: Lines,
    label: String,
    app: AppHandle,
) -> Result<Discarded, String> {
    let shadow = Shadow::required(&app, &path)?;
    let root = root_of(Path::new(&path))?;
    some_lines(&shadow, &root, &session_id, &file, &shown, lines, &label)
}

#[tauri::command(async)]
pub fn undo_discard(path: String, discarded: Discarded, app: AppHandle) -> Result<(), String> {
    let shadow = Shadow::required(&app, &path)?;
    undo(&shadow, &root_of(Path::new(&path))?, &discarded)
}

/// Where a file differs from the last commit. Empty for files that commit doesn't have.
#[tauri::command(async)]
pub fn uncommitted_lines(path: String, file: String) -> Result<Vec<Lines>, String> {
    let root = root_of(Path::new(&path))?;
    Ok(compared(&root, &file)?
        .hunks
        .iter()
        .map(|h| h.lines)
        .collect())
}

fn whole_files(
    shadow: &Shadow,
    root: &Path,
    session_id: &str,
    files: Option<&[String]>,
    label: &str,
) -> Result<Discarded, String> {
    ready(root)?;
    let changed = pending(root)?;
    let wanted = |path: &str| files.is_none_or(|files| files.iter().any(|file| file == path));
    let count = changed
        .iter()
        .filter(|file| sides(file).any(wanted))
        .count();
    let paths: Vec<String> = changed
        .iter()
        .flat_map(sides)
        .filter(|path| wanted(path))
        .map(str::to_string)
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    if paths.is_empty() {
        return Err("These changes are already committed, so there's nothing to discard.".into());
    }
    let checkpoint = shadow.keep(session_id, label, &paths)?;
    or_put_back(shadow, &checkpoint, &paths, || go_to_head(root, &paths))?;
    Ok(done(root, checkpoint, count, paths))
}

fn some_lines(
    shadow: &Shadow,
    root: &Path,
    session_id: &str,
    file: &str,
    shown: &str,
    lines: Lines,
    label: &str,
) -> Result<Discarded, String> {
    ready(root)?;
    let on_disk =
        std::fs::read(root.join(file)).map_err(|e| format!("Couldn't read {file}: {e}"))?;
    if String::from_utf8_lossy(&on_disk) != shown {
        return Err(format!(
            "{file} changed in the meantime, so nothing was discarded."
        ));
    }
    let diff = compared(root, file)?;
    let mut patch = diff.names;
    let picked: Vec<_> = diff.hunks.iter().filter(|h| h.lines.meets(lines)).collect();
    if picked.is_empty() {
        return Err("This change is already committed, so there's nothing to discard.".into());
    }
    let mut moved = 0;
    for hunk in picked {
        patch.extend(hunk.header(moved).into_bytes());
        patch.extend_from_slice(&hunk.body);
        moved += i64::from(hunk.before) - i64::from(hunk.lines.count());
    }
    let paths = vec![file.to_string()];
    let checkpoint = shadow.keep(session_id, label, &paths)?;
    or_put_back(shadow, &checkpoint, &paths, || {
        let args = ["apply", "-R", "--unidiff-zero", "--whitespace=nowarn", "-"];
        git_fed(root, None, &args, patch.clone()).map(drop)
    })?;
    Ok(done(root, checkpoint, 1, paths))
}

fn undo(shadow: &Shadow, root: &Path, discarded: &Discarded) -> Result<(), String> {
    let written = |file: &&Left| stamp(&root.join(&file.path)) != file.stamp;
    if let Some(file) = discarded.files.iter().find(written) {
        return Err(format!(
            "{} was written again since. The checkpoints list still has it as it was.",
            file.path
        ));
    }
    let paths: Vec<String> = discarded.files.iter().map(|f| f.path.clone()).collect();
    shadow.bring_back(&discarded.checkpoint, &paths)
}

fn ready(root: &Path) -> Result<(), String> {
    if finishing_a_merge(root)? {
        return Err("A merge isn't finished here. Finish it first, then discard.".into());
    }
    Ok(())
}

fn or_put_back(
    shadow: &Shadow,
    checkpoint: &str,
    paths: &[String],
    change: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    change().map_err(|error| match shadow.bring_back(checkpoint, paths) {
        Ok(()) => format!("{error}. Nothing was discarded."),
        Err(_) => format!("{error}. The checkpoints list has the files as they were."),
    })
}

fn done(root: &Path, checkpoint: String, count: usize, paths: Vec<String>) -> Discarded {
    let left = |path: String| Left {
        stamp: stamp(&root.join(&path)),
        path,
    };
    Discarded {
        checkpoint,
        count,
        files: paths.into_iter().map(left).collect(),
    }
}

fn go_to_head(root: &Path, paths: &[String]) -> Result<(), String> {
    let listed = git_bytes(root, &["ls-tree", "-r", "-z", "--name-only", "HEAD"])?;
    let listed = String::from_utf8_lossy(&listed);
    let committed: HashSet<&str> = listed.split('\0').collect();
    match_index_to_head(root, paths)?;
    let (old, new): (Vec<&str>, Vec<&str>) = paths
        .iter()
        .map(String::as_str)
        .partition(|path| committed.contains(path));
    // Removed first: after a rename that only changed case, both names are the same file here.
    for path in new {
        remove(root, path)?;
    }
    let args = ["checkout-index", "-f", "-z", "--stdin"];
    git_fed(root, None, &args, nul_separated(old.into_iter())).map(drop)
}

/// Removes a file and the folders it leaves empty.
pub(crate) fn remove(root: &Path, path: &str) -> Result<(), String> {
    let file = root.join(path);
    match std::fs::remove_file(&file) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
            return Err(format!("Couldn't remove {path}: {error}"));
        }
        _ => {}
    }
    for folder in file
        .ancestors()
        .skip(1)
        .take_while(|folder| *folder != root)
    {
        if std::fs::remove_dir(folder).is_err() {
            break;
        }
    }
    Ok(())
}

#[derive(Default)]
pub(crate) struct Diff {
    /// The `---` and `+++` lines.
    names: Vec<u8>,
    /// Each change without the lines around it.
    pub(crate) hunks: Vec<Hunk>,
    /// More than the text changed, such as the file's mode, or it isn't text.
    pub(crate) whole_only: bool,
}

pub(crate) struct Hunk {
    pub(crate) lines: Lines,
    /// How many of the last commit's lines come before it.
    pub(crate) old: u32,
    /// How many lines the last commit has here.
    pub(crate) before: u32,
    pub(crate) heading: String,
    pub(crate) body: Vec<u8>,
}

impl Hunk {
    /// Git places a change without context by where it ends up, and the diff's own numbers count
    /// on every change going back. `moved` is how far the ones before this one shift it.
    fn header(&self, moved: i64) -> String {
        let start = |from: i64, count: u32| from - i64::from(count == 0);
        let from = i64::from(self.lines.from);
        let count = self.lines.count();
        format!(
            "@@ -{},{} +{},{count} @@\n",
            start(from + moved, self.before),
            self.before,
            start(from, count),
        )
    }

    pub(crate) fn added(&self) -> Vec<u8> {
        let mut text = Vec::new();
        let mut from_added = false;
        for line in self.body.split_inclusive(|&byte| byte == b'\n') {
            if line.starts_with(b"\\") && from_added {
                text.pop();
            }
            from_added = line.starts_with(b"+");
            if from_added {
                text.extend_from_slice(&line[1..]);
            }
        }
        text
    }
}

/// A file on disk against the last commit. Empty for files that commit doesn't have.
pub(crate) fn compared(root: &Path, file: &str) -> Result<Diff, String> {
    let mut found = Diff::default();
    if git_bytes(root, &["cat-file", "-e", &format!("HEAD:{file}")]).is_err() {
        return Ok(found);
    }
    let diff = git_bytes(
        root,
        &[
            "--literal-pathspecs",
            "diff",
            "-U0",
            "--inter-hunk-context=0",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "--src-prefix=a/",
            "--dst-prefix=b/",
            "HEAD",
            "--",
            file,
        ],
    )?;
    for line in diff.split_inclusive(|&byte| byte == b'\n') {
        if line.starts_with(b"@@ ") {
            let header = String::from_utf8_lossy(line);
            let Some((old, before, lines)) = counts(&header) else {
                return Err(format!("Couldn't read the changes in {file}."));
            };
            found.hunks.push(Hunk {
                lines,
                old,
                before,
                heading: header
                    .splitn(3, "@@")
                    .nth(2)
                    .unwrap_or_default()
                    .trim()
                    .into(),
                body: Vec::new(),
            });
        } else if line.starts_with(b"diff ") && !found.hunks.is_empty() {
            // A file that became something else, such as a link, is listed as removed and then added.
            found.whole_only = true;
            break;
        } else if let Some(hunk) = found.hunks.last_mut() {
            hunk.body.extend_from_slice(line);
        } else if line.starts_with(b"--- ") || line.starts_with(b"+++ ") {
            found.names.extend_from_slice(line);
        } else if [
            &b"old mode "[..],
            b"deleted file ",
            b"new file ",
            b"Binary ",
        ]
        .iter()
        .any(|start| line.starts_with(start))
        {
            found.whole_only = true;
        }
    }
    Ok(found)
}

/// "@@ -3,2 +4 @@" is 2 lines that became line 4; a count of 0 names the line before.
fn counts(header: &str) -> Option<(u32, u32, Lines)> {
    let side = |sign: char| {
        let side = header.split(' ').find_map(|part| part.strip_prefix(sign))?;
        let (start, count) = side.split_once(',').unwrap_or((side, "1"));
        Some((start.parse::<u32>().ok()?, count.parse::<u32>().ok()?))
    };
    let (old, before) = side('-')?;
    let old = if before == 0 { old } else { old - 1 };
    let (start, count) = side('+')?;
    let from = if count == 0 { start + 1 } else { start };
    let to = from + count - 1;
    Some((old, before, Lines { from, to }))
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use crate::worktree::git;

    struct Project {
        base: PathBuf,
        root: PathBuf,
        shadow: Shadow,
    }

    impl Project {
        fn new(name: &str, crlf: bool) -> Self {
            let base =
                std::env::temp_dir().join(format!("tenhand-discard-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&base);
            let root = base.join("app");
            std::fs::create_dir_all(&root).unwrap();
            git(&root, &["init", "-q", "-b", "main"]).unwrap();
            for (key, value) in [
                ("core.autocrlf", if crlf { "true" } else { "false" }),
                ("user.name", "t"),
                ("user.email", "t@t"),
            ] {
                git(&root, &["config", key, value]).unwrap();
            }
            let shadow = Shadow::open(&base.join("store"), &root).unwrap().unwrap();
            Self { base, root, shadow }
        }

        fn write(&self, path: &str, text: &str) {
            let file = self.root.join(path);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, text).unwrap();
        }

        fn read(&self, path: &str) -> Option<String> {
            std::fs::read_to_string(self.root.join(path)).ok()
        }

        fn commit(&self) {
            git(&self.root, &["add", "-A"]).unwrap();
            git(&self.root, &["commit", "-q", "-m", "chore: start"]).unwrap();
        }

        fn discard(&self, files: Option<&[&str]>) -> Result<Discarded, String> {
            let files = files.map(|all| all.iter().map(|f| f.to_string()).collect::<Vec<_>>());
            whole_files(&self.shadow, &self.root, "s1", files.as_deref(), "Before")
        }

        fn discard_lines(&self, file: &str, from: u32, to: u32) -> Result<Discarded, String> {
            let shown = self.read(file).unwrap();
            let lines = Lines { from, to };
            some_lines(
                &self.shadow,
                &self.root,
                "s1",
                file,
                &shown,
                lines,
                "Before",
            )
        }

        fn status(&self) -> String {
            git(&self.root, &["status", "--porcelain"]).unwrap()
        }
    }

    impl Drop for Project {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.base);
        }
    }

    #[test]
    fn discards_only_the_chosen_files_and_brings_them_back() {
        let p = Project::new("files", false);
        p.write("a.ts", "one\n");
        p.write("old.ts", "a file that moves\nto another name\n");
        p.write("gone.ts", "gone\n");
        p.commit();
        p.write("a.ts", "two\n");
        p.write("new/deep/b.ts", "new\n");
        std::fs::remove_file(p.root.join("gone.ts")).unwrap();
        git(&p.root, &["mv", "old.ts", "moved.ts"]).unwrap();
        git(&p.root, &["add", "a.ts"]).unwrap();

        let one = p.discard(Some(&["a.ts"])).unwrap();
        assert_eq!((one.count, p.read("a.ts").as_deref()), (1, Some("one\n")));
        assert!(p.read("new/deep/b.ts").is_some() && p.read("moved.ts").is_some());
        assert!(p.discard(Some(&["a.ts"])).is_err());
        undo(&p.shadow, &p.root, &one).unwrap();
        assert_eq!(p.read("a.ts").as_deref(), Some("two\n"));

        let all = p.discard(None).unwrap();
        assert_eq!((all.count, p.status().as_str()), (4, ""));
        assert!(!p.root.join("new").exists());
        undo(&p.shadow, &p.root, &all).unwrap();
        assert_eq!(p.read("a.ts").as_deref(), Some("two\n"));
        assert_eq!(p.read("new/deep/b.ts").as_deref(), Some("new\n"));
        assert!(p.read("gone.ts").is_none() && p.read("old.ts").is_none());
        assert!(p.read("moved.ts").is_some());
    }

    #[test]
    fn refuses_to_undo_over_newer_text() {
        let p = Project::new("newer", false);
        p.write("a.ts", "one\n");
        p.commit();
        p.write("a.ts", "two\n");
        let done = p.discard(None).unwrap();
        p.write("a.ts", "three, written later\n");
        assert!(undo(&p.shadow, &p.root, &done).is_err());
        assert_eq!(p.read("a.ts").as_deref(), Some("three, written later\n"));
    }

    #[test]
    fn keeps_a_file_it_could_not_bring_back() {
        let p = Project::new("ignored", false);
        p.write("local.env", "one\n");
        p.commit();
        p.write(".gitignore", "*.env\n");
        p.write("local.env", "two\n");
        assert!(p.discard(Some(&["local.env"])).is_err());
        assert_eq!(p.read("local.env").as_deref(), Some("two\n"));
    }

    #[test]
    fn discards_one_change_and_leaves_the_others() {
        for crlf in [false, true] {
            let p = Project::new(if crlf { "lines-crlf" } else { "lines" }, crlf);
            let end = if crlf { "\r\n" } else { "\n" };
            let text = |lines: &[&str]| {
                lines
                    .iter()
                    .map(|l| format!("{l}{end}"))
                    .collect::<String>()
            };
            p.write("my file.ts", &text(&["a", "b", "c", "d", "e", "f", "g"]));
            p.commit();
            p.write("my file.ts", &text(&["a", "B", "B2", "c", "d", "f", "G"]));

            let found = uncommitted_lines(p.root.display().to_string(), "my file.ts".into());
            let ranges: Vec<_> = found.unwrap().iter().map(|l| (l.from, l.to)).collect();
            assert_eq!(ranges, [(2, 3), (6, 5), (7, 7)]);

            let removed = p.discard_lines("my file.ts", 6, 5).unwrap();
            let back = text(&["a", "B", "B2", "c", "d", "e", "f", "G"]);
            assert_eq!(p.read("my file.ts"), Some(back));
            undo(&p.shadow, &p.root, &removed).unwrap();
            p.discard_lines("my file.ts", 2, 3).unwrap();
            let back = text(&["a", "b", "c", "d", "f", "G"]);
            assert_eq!(p.read("my file.ts"), Some(back));
            assert!(p.discard_lines("my file.ts", 1, 1).is_err());
            p.write("my file.ts", &text(&["a", "B", "B2", "c", "d", "f", "G"]));
            p.discard_lines("my file.ts", 2, 7).unwrap();
            let start = text(&["a", "b", "c", "d", "e", "f", "g"]);
            assert_eq!(p.read("my file.ts"), Some(start));
        }
    }

    #[test]
    fn leaves_a_file_that_changed_since_it_was_shown() {
        let p = Project::new("stale", false);
        p.write("a.ts", "one\n");
        p.commit();
        p.write("a.ts", "two\n");
        let lines = Lines { from: 1, to: 1 };
        let stale = some_lines(
            &p.shadow,
            &p.root,
            "s1",
            "a.ts",
            "earlier\n",
            lines,
            "Before",
        );
        assert!(stale.is_err());
        assert_eq!(p.read("a.ts").as_deref(), Some("two\n"));
    }
}
