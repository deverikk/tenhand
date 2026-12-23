//! The files Claude Code reads as instructions when a session starts in a folder.

use std::{
    collections::HashSet,
    fs,
    path::{Component, Path, PathBuf},
};

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::{config_files::read_text, worktree};

/// Claude Code follows files that pull in others only this far.
const MAX_IMPORT_DEPTH: usize = 4;
const MAX_WALK_DEPTH: usize = 4;
pub const SKIPPED_FOLDERS: [&str; 5] = ["node_modules", "target", "dist", "build", "vendor"];

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Yours,
    Project,
    Private,
    Rule,
    Import,
    Memory,
    Note,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum When {
    Always,
    /// Once Claude works in the file's folder.
    Folder,
    /// Once Claude works on files that match its globs.
    Files,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Instructions {
    path: PathBuf,
    kind: Kind,
    when: When,
    /// The folder it's about.
    folder: PathBuf,
    globs: Vec<String>,
    /// The file that pulls this one in.
    parent: Option<PathBuf>,
    /// Others get it through git.
    shared: bool,
    text: String,
}

/// In the order Claude reads them. Without a folder, only what counts everywhere.
#[tauri::command(async)]
pub fn list_instructions(
    folder: Option<PathBuf>,
    app: AppHandle,
) -> Result<Vec<Instructions>, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    if let Some(folder) = folder.as_ref().filter(|folder| !folder.is_dir()) {
        return Err(format!("{} isn't there anymore.", folder.display()));
    }
    Ok(find(&config_folder(&home), &home, folder.as_deref()))
}

/// Where Claude Code keeps what counts in every project.
pub fn config_folder(home: &Path) -> PathBuf {
    std::env::var_os("CLAUDE_CONFIG_DIR").map_or_else(|| home.join(".claude"), PathBuf::from)
}

#[tauri::command]
pub fn config_home(app: AppHandle) -> Result<PathBuf, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    Ok(config_folder(&home))
}

#[derive(Debug, PartialEq, Serialize)]
pub struct CheckedImport {
    written: String,
    path: PathBuf,
    /// Its length in characters, or nothing when the file isn't there.
    length: Option<usize>,
    /// The closest name next to where it should be.
    suggestion: Option<String>,
}

/// The files a text pulls in, while it's being written.
#[tauri::command(async)]
pub fn check_imports(
    path: PathBuf,
    text: String,
    app: AppHandle,
) -> Result<Vec<CheckedImport>, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    Ok(check(&path, &text, &home))
}

fn check(from: &Path, text: &str, home: &Path) -> Vec<CheckedImport> {
    imports(text)
        .into_iter()
        .filter_map(|written| {
            let path = resolve(&written, from, home);
            let length = read_text(&path).ok().map(|text| text.chars().count());
            // "@someone" in a sentence isn't a file that went missing.
            if length.is_none() && path.extension().is_none() {
                return None;
            }
            let suggestion = match length {
                Some(_) => None,
                None => closest(&path).map(|name| match written.rfind('/') {
                    Some(at) => format!("{}/{name}", &written[..at]),
                    None => name,
                }),
            };
            Some(CheckedImport {
                written,
                path,
                length,
                suggestion,
            })
        })
        .collect()
}

fn closest(missing: &Path) -> Option<String> {
    const MAX_TYPOS: usize = 3;
    let wanted = missing.file_name()?.to_string_lossy().to_lowercase();
    fs::read_dir(missing.parent()?)
        .ok()?
        .flatten()
        .filter(|entry| entry.path().is_file())
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .map(|name| (distance(&wanted, &name.to_lowercase()), name))
        .filter(|(typos, _)| *typos <= MAX_TYPOS)
        .min()
        .map(|(_, name)| name)
}

/// How many letters to add, drop or change to turn one name into the other.
fn distance(one: &str, other: &str) -> usize {
    let other: Vec<char> = other.chars().collect();
    let mut row: Vec<usize> = (0..=other.len()).collect();
    for (i, a) in one.chars().enumerate() {
        let mut diagonal = row[0];
        row[0] = i + 1;
        for (j, b) in other.iter().enumerate() {
            let changed = diagonal + usize::from(a != *b);
            diagonal = row[j + 1];
            row[j + 1] = changed.min(row[j] + 1).min(diagonal + 1);
        }
    }
    row[other.len()]
}

fn find(config: &Path, home: &Path, folder: Option<&Path>) -> Vec<Instructions> {
    let mut reader = Reader {
        home,
        seen: HashSet::new(),
        found: Vec::new(),
    };
    reader.add(&config.join("CLAUDE.md"), Kind::Yours, When::Always, config);
    reader.add_rules(&config.join("rules"), config);
    let Some(folder) = folder else {
        return reader.found;
    };

    let mut above: Vec<&Path> = folder.ancestors().collect();
    above.reverse();
    for dir in above {
        reader.add(&dir.join("CLAUDE.md"), Kind::Project, When::Always, dir);
        let nested = dir.join(".claude").join("CLAUDE.md");
        reader.add(&nested, Kind::Project, When::Always, dir);
        reader.add_rules(&dir.join(".claude").join("rules"), dir);
        let private = dir.join("CLAUDE.local.md");
        reader.add(&private, Kind::Private, When::Always, dir);
    }
    for path in below(folder) {
        let dir = path.parent().unwrap_or(folder);
        let dir = dir
            .file_name()
            .filter(|name| *name == ".claude")
            .and(dir.parent())
            .unwrap_or(dir)
            .to_path_buf();
        reader.add(&path, Kind::Project, When::Folder, &dir);
    }
    let mut found = reader.found;
    mark_shared(folder, config, &mut found);
    found.extend(notes(&memory_folder(config, folder)));
    found
}

struct Reader<'a> {
    home: &'a Path,
    seen: HashSet<PathBuf>,
    found: Vec<Instructions>,
}

impl Reader<'_> {
    fn add(&mut self, path: &Path, kind: Kind, when: When, folder: &Path) {
        let Some(text) = self.read(path) else {
            return;
        };
        let globs = globs_of(&text);
        let is_scoped = kind == Kind::Rule && !globs.is_empty();
        let when = if is_scoped { When::Files } else { when };
        self.found.push(Instructions {
            path: path.to_path_buf(),
            kind,
            when,
            folder: folder.to_path_buf(),
            globs: if is_scoped { globs } else { Vec::new() },
            parent: None,
            shared: false,
            text: text.clone(),
        });
        self.add_imports(path, &text, when, folder, 1);
    }

    fn add_imports(&mut self, from: &Path, text: &str, when: When, folder: &Path, depth: usize) {
        if depth > MAX_IMPORT_DEPTH {
            return;
        }
        for written in imports(text) {
            let path = resolve(&written, from, self.home);
            let Some(text) = self.read(&path) else {
                continue;
            };
            self.found.push(Instructions {
                path: path.clone(),
                kind: Kind::Import,
                when,
                folder: folder.to_path_buf(),
                globs: Vec::new(),
                parent: Some(from.to_path_buf()),
                shared: false,
                text: text.clone(),
            });
            self.add_imports(&path, &text, when, folder, depth + 1);
        }
    }

    fn add_rules(&mut self, rules: &Path, folder: &Path) {
        let mut paths = Vec::new();
        markdown_below(rules, MAX_WALK_DEPTH, &mut paths);
        paths.sort();
        for path in paths {
            self.add(&path, Kind::Rule, When::Always, folder);
        }
    }

    /// Each file counts once, however many ways lead to it.
    fn read(&mut self, path: &Path) -> Option<String> {
        if !path.is_file() {
            return None;
        }
        let same = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        if !self.seen.insert(same) {
            return None;
        }
        read_text(path).ok()
    }
}

/// Every `@path` outside code, which is how one file pulls in another.
fn imports(text: &str) -> Vec<String> {
    let mut found = Vec::new();
    let mut fence: Option<&str> = None;
    for line in text.lines() {
        let start = line.trim_start();
        let mark = ["```", "~~~"].into_iter().find(|m| start.starts_with(m));
        match (fence, mark) {
            (None, Some(mark)) => {
                fence = Some(mark);
                continue;
            }
            (Some(open), Some(mark)) if open == mark => {
                fence = None;
                continue;
            }
            (Some(_), _) => continue,
            (None, None) => {}
        }
        for (index, part) in line.split('`').enumerate() {
            if index % 2 == 0 {
                imports_in(part, &mut found);
            }
        }
    }
    found
}

fn imports_in(text: &str, found: &mut Vec<String>) {
    // A path may hold spaces written as "\ ".
    const SPACE: &str = "\u{0}";
    for word in text.replace("\\ ", SPACE).split_whitespace() {
        let Some(path) = word.strip_prefix('@') else {
            continue;
        };
        let path = path.split('#').next().unwrap_or_default();
        let starts_well = |c: char| c.is_ascii_alphanumeric() || "._-~/".contains(c);
        if path.chars().next().is_some_and(starts_well) {
            found.push(path.replace(SPACE, " "));
        }
    }
}

fn resolve(written: &str, from: &Path, home: &Path) -> PathBuf {
    let path = match written.strip_prefix("~/") {
        Some(rest) => home.join(rest),
        None => from.parent().unwrap_or(from).join(written),
    };
    let mut tidy = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                tidy.pop();
            }
            part => tidy.push(part),
        }
    }
    tidy
}

/// The `paths` a rule is limited to, written as a list or on one line.
fn globs_of(text: &str) -> Vec<String> {
    let mut lines = text.trim_start_matches('\u{feff}').lines();
    if lines.next().map(str::trim_end) != Some("---") {
        return Vec::new();
    }
    let front: Vec<&str> = lines.take_while(|line| line.trim_end() != "---").collect();
    let Some(at) = front.iter().position(|line| line.starts_with("paths:")) else {
        return Vec::new();
    };
    let clean = |glob: &str| glob.trim().trim_matches(['"', '\'']).to_string();
    let inline = front[at]["paths:".len()..].trim();
    let globs: Vec<String> = if inline.is_empty() {
        front[at + 1..]
            .iter()
            .map_while(|line| line.trim_start().strip_prefix("- "))
            .map(clean)
            .collect()
    } else {
        split_globs(inline.trim_start_matches('[').trim_end_matches(']'))
            .into_iter()
            .map(clean)
            .collect()
    };
    globs.into_iter().filter(|glob| !glob.is_empty()).collect()
}

/// Commas inside braces belong to the glob, as in `*.{ts,tsx}`.
fn split_globs(line: &str) -> Vec<&str> {
    let mut depth = 0;
    line.split(|c| {
        match c {
            '{' => depth += 1,
            '}' => depth -= 1,
            _ => {}
        }
        c == ',' && depth == 0
    })
    .collect()
}

/// Instruction files in the folders under this one, which wait until Claude works there.
fn below(folder: &Path) -> Vec<PathBuf> {
    let listed = worktree::git_bytes(
        folder,
        &[
            "ls-files",
            "-z",
            "--cached",
            "--others",
            "--exclude-standard",
            "--",
            ":(glob)*/**/CLAUDE.md",
        ],
    );
    let mut paths = match listed {
        Ok(listed) => String::from_utf8_lossy(&listed)
            .split('\0')
            .filter(|path| !path.is_empty())
            .map(|path| folder.join(path.replace('/', "\\")))
            .collect(),
        Err(_) => {
            let mut paths = Vec::new();
            walk(folder, MAX_WALK_DEPTH, &mut |path| {
                if path.file_name().is_some_and(|name| name == "CLAUDE.md") {
                    paths.push(path.to_path_buf());
                }
            });
            paths
        }
    };
    paths.sort();
    paths
}

fn walk(folder: &Path, depth: usize, on_file: &mut impl FnMut(&Path)) {
    let Ok(entries) = fs::read_dir(folder) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        // Links aren't followed, so a loop of them can't trap the search.
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_file() {
            on_file(&entry.path());
        } else if kind.is_dir()
            && depth > 0
            && !name.starts_with('.')
            && !SKIPPED_FOLDERS.contains(&name.as_ref())
        {
            walk(&entry.path(), depth - 1, on_file);
        }
    }
}

fn markdown_below(folder: &Path, depth: usize, paths: &mut Vec<PathBuf>) {
    walk(folder, depth, &mut |path| {
        if path.extension().is_some_and(|kind| kind == "md") {
            paths.push(path.to_path_buf());
        }
    });
}

fn mark_shared(folder: &Path, config: &Path, found: &mut [Instructions]) {
    let Some(repo) = repo_of(folder) else {
        return;
    };
    let inside = |file: &Instructions| {
        file.kind != Kind::Private && file.path.starts_with(&repo) && !file.path.starts_with(config)
    };
    let paths: Vec<String> = found
        .iter()
        .filter(|file| inside(file))
        .map(|file| file.path.display().to_string())
        .collect();
    if paths.is_empty() {
        return;
    }
    let mut args = vec!["-c", "core.quotePath=false", "check-ignore", "--"];
    args.extend(paths.iter().map(String::as_str));
    let Ok(output) = worktree::git_output(&repo, &args) else {
        return;
    };
    // 1 means that none of them are ignored.
    if !matches!(output.status.code(), Some(0 | 1)) {
        return;
    }
    let ignored = String::from_utf8_lossy(&output.stdout).replace("\\\\", "\\");
    let ignored: HashSet<&str> = ignored.lines().map(|line| line.trim_matches('"')).collect();
    for file in found.iter_mut().filter(|file| inside(file)) {
        file.shared = !ignored.contains(file.path.display().to_string().as_str());
    }
}

fn repo_of(folder: &Path) -> Option<PathBuf> {
    folder
        .ancestors()
        .find(|dir| dir.join(".git").exists())
        .map(Path::to_path_buf)
}

/// A project and its worktrees share their notes.
fn memory_folder(config: &Path, folder: &Path) -> PathBuf {
    let repo = repo_of(folder).unwrap_or_else(|| folder.to_path_buf());
    let project = worktree::main_repo(&repo).unwrap_or_else(|| repo.display().to_string());
    config
        .join("projects")
        .join(project_key(&project))
        .join("memory")
}

/// What Claude Code calls the folder it keeps for a project.
pub fn project_key(project: &str) -> String {
    project
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect()
}

fn notes(folder: &Path) -> Vec<Instructions> {
    let mut paths: Vec<PathBuf> = fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|kind| kind == "md"))
        .collect();
    let is_index = |path: &Path| path.file_name().is_some_and(|name| name == "MEMORY.md");
    paths.sort_by_key(|path| (!is_index(path), path.clone()));
    paths
        .into_iter()
        .filter_map(|path| {
            Some(Instructions {
                text: read_text(&path).ok()?,
                kind: if is_index(&path) {
                    Kind::Memory
                } else {
                    Kind::Note
                },
                when: When::Always,
                folder: folder.to_path_buf(),
                globs: Vec::new(),
                parent: None,
                shared: false,
                path,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Scratch(PathBuf);

    impl Scratch {
        fn new(name: &str) -> Self {
            let root = std::env::temp_dir().join(format!(
                "tenhand-instructions-{name}-{}",
                std::process::id()
            ));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(&root).unwrap();
            Self(root)
        }

        fn write(&self, path: &str, text: &str) {
            let path = self.0.join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }

        fn find(&self, folder: &str) -> Vec<Instructions> {
            find(
                &self.0.join("home/.claude"),
                &self.0.join("home"),
                Some(&self.0.join(folder)),
            )
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn summary(root: &Path, files: &[Instructions]) -> Vec<(String, Kind, When)> {
        files
            .iter()
            .map(|file| {
                let path = file.path.strip_prefix(root).unwrap_or(&file.path);
                (
                    path.display().to_string().replace('\\', "/"),
                    file.kind,
                    file.when,
                )
            })
            .collect()
    }

    #[test]
    fn lists_files_in_the_order_claude_reads_them() {
        let scratch = Scratch::new("order");
        scratch.write("home/.claude/CLAUDE.md", "Mine");
        scratch.write("app/CLAUDE.md", "See @docs/style.md");
        scratch.write("app/docs/style.md", "Short");
        scratch.write("app/CLAUDE.local.md", "Secret");
        scratch.write("app/.claude/rules/all.md", "Always");
        scratch.write(
            "app/.claude/rules/tests.md",
            "---\npaths:\n  - \"**/*.test.ts\"\n---\nTests",
        );
        scratch.write("app/core/CLAUDE.md", "Core");
        scratch.write("app/node_modules/x/CLAUDE.md", "No");
        let files = scratch.find("app");
        assert_eq!(
            summary(&scratch.0, &files),
            [
                ("home/.claude/CLAUDE.md", Kind::Yours, When::Always),
                ("app/CLAUDE.md", Kind::Project, When::Always),
                ("app/docs/style.md", Kind::Import, When::Always),
                ("app/.claude/rules/all.md", Kind::Rule, When::Always),
                ("app/.claude/rules/tests.md", Kind::Rule, When::Files),
                ("app/CLAUDE.local.md", Kind::Private, When::Always),
                ("app/core/CLAUDE.md", Kind::Project, When::Folder),
            ]
            .map(|(path, kind, when)| (path.to_string(), kind, when))
        );
        assert_eq!(files[4].globs, ["**/*.test.ts"]);
        assert_eq!(files[2].parent, Some(scratch.0.join("app/CLAUDE.md")));
    }

    #[test]
    fn a_folder_inside_the_project_reads_its_own_file_every_time() {
        let scratch = Scratch::new("inside");
        scratch.write("app/CLAUDE.md", "App");
        scratch.write("app/core/CLAUDE.md", "Core");
        let files = scratch.find("app/core");
        assert_eq!(
            summary(&scratch.0, &files),
            [
                ("app/CLAUDE.md".into(), Kind::Project, When::Always),
                ("app/core/CLAUDE.md".into(), Kind::Project, When::Always),
            ]
        );
    }

    #[test]
    fn tells_what_git_shares() {
        let scratch = Scratch::new("shared");
        scratch.write("app/CLAUDE.md", "App");
        scratch.write("app/core/CLAUDE.md", "Core");
        scratch.write("app/skip/CLAUDE.md", "Skipped");
        scratch.write("app/.gitignore", "CLAUDE.md\n!/core/CLAUDE.md\nskip\n");
        worktree::git(&scratch.0.join("app"), &["init", "-q"]).unwrap();
        let files = scratch.find("app");
        let shared: Vec<_> = files.iter().map(|file| file.shared).collect();
        assert_eq!(shared, [false, true]);
    }

    #[test]
    fn stops_at_files_that_pull_in_each_other() {
        let scratch = Scratch::new("loop");
        scratch.write("app/CLAUDE.md", "@a.md");
        scratch.write("app/a.md", "@CLAUDE.md @a.md");
        assert_eq!(scratch.find("app").len(), 2);
    }

    #[test]
    fn reads_imports_outside_code_only() {
        let text = "Read @docs/a.md and @~/b.md#part.\n`@c.md`\n```\n@d.md\n```\nme@mail.com @my\\ file.md";
        assert_eq!(imports(text), ["docs/a.md", "~/b.md", "my file.md"]);
    }

    #[test]
    fn says_which_pulled_in_files_are_missing() {
        let scratch = Scratch::new("missing");
        scratch.write("app/docs/releases.md", "abc");
        let from = scratch.0.join("app/CLAUDE.md");
        let text = "@docs/releases.md @docs/relases.md @docs/other-thing.md @someone";
        let found: Vec<_> = check(&from, text, &scratch.0)
            .into_iter()
            .map(|import| (import.length, import.suggestion))
            .collect();
        assert_eq!(
            found,
            [
                (Some(3), None),
                (None, Some("docs/releases.md".into())),
                (None, None),
            ]
        );
    }

    #[test]
    fn reads_the_files_a_rule_is_for() {
        assert_eq!(
            globs_of("---\npaths: src/**/*.{ts,tsx}, \"*.css\"\n---\nx"),
            ["src/**/*.{ts,tsx}", "*.css"]
        );
        assert_eq!(globs_of("---\npaths: [a, b]\n---\n"), ["a", "b"]);
        assert!(globs_of("paths: a").is_empty());
    }

    #[test]
    fn finds_the_notes_of_a_project() {
        let scratch = Scratch::new("notes");
        scratch.write("app/.git/HEAD", "");
        let folder = memory_folder(&scratch.0.join("home/.claude"), &scratch.0.join("app/core"));
        assert!(folder.ends_with("memory"));
        let name = folder.parent().unwrap().file_name().unwrap();
        assert!(name.to_string_lossy().ends_with("-app"));
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("a.md"), "A").unwrap();
        fs::write(folder.join("MEMORY.md"), "Index").unwrap();
        let kinds: Vec<_> = notes(&folder).into_iter().map(|note| note.kind).collect();
        assert_eq!(kinds, [Kind::Memory, Kind::Note]);
    }
}
