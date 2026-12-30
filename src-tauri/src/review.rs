use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::checkpoints::Shadow;
use crate::worktree::{compared_to, git, git_bytes};

pub const MAX_TEXT: usize = 1024 * 1024;
const MAX_PICTURE: usize = 25 * 1024 * 1024;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub path: String,
    pub old_path: Option<String>,
    pub status: String,
    pub added: Option<u32>,
    pub removed: Option<u32>,
    pub similarity: Option<u32>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changes {
    pub base: Option<String>,
    pub commit: String,
    pub branch: Option<String>,
    pub files: Vec<ChangedFile>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileVersions {
    pub before: Option<String>,
    pub after: Option<String>,
    pub binary: bool,
    pub too_big: bool,
}

#[tauri::command]
pub async fn changed_files(
    path: String,
    base: Option<String>,
    branch: Option<String>,
) -> Result<Changes, String> {
    tauri::async_runtime::spawn_blocking(move || {
        changes(Path::new(&path), base.as_deref(), branch.as_deref())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Debug, Deserialize)]
pub struct Compared {
    path: String,
    base: Option<String>,
    branch: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Repository {
    /// The folder it was found by.
    path: String,
    root: PathBuf,
    files: usize,
}

/// The git projects among some folders, each once, with how many files changed there.
#[tauri::command]
pub async fn changed_repositories(places: Vec<Compared>) -> Result<Vec<Repository>, String> {
    tauri::async_runtime::spawn_blocking(move || repositories(&places))
        .await
        .map_err(|error| error.to_string())
}

fn repositories(places: &[Compared]) -> Vec<Repository> {
    let mut found: Vec<Repository> = Vec::new();
    for place in places {
        let Ok(root) = root_of(Path::new(&place.path)) else {
            continue;
        };
        if found.iter().any(|one| one.root == root) {
            continue;
        }
        let changes = changes(&root, place.base.as_deref(), place.branch.as_deref());
        found.push(Repository {
            path: place.path.clone(),
            files: changes.map_or(0, |changes| changes.files.len()),
            root,
        });
    }
    found
}

#[tauri::command]
pub async fn file_versions(
    path: String,
    commit: String,
    file: String,
    old_file: Option<String>,
    status: String,
) -> Result<FileVersions, String> {
    tauri::async_runtime::spawn_blocking(move || {
        versions(
            Path::new(&path),
            &commit,
            &file,
            old_file.as_deref(),
            &status,
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

/// The bytes of a picture at a commit of the project, at a checkpoint, or as it is on disk now.
#[tauri::command(async)]
pub fn read_compared_picture(
    path: String,
    file: String,
    commit: Option<String>,
    checkpoint: Option<String>,
    app: tauri::AppHandle,
) -> Result<tauri::ipc::Response, String> {
    let bytes = match checkpoint {
        Some(checkpoint) => Shadow::required(&app, &path)?.blob(&checkpoint, &file)?,
        None => picture(Path::new(&path), &file, commit.as_deref())?,
    };
    if bytes.len() > MAX_PICTURE {
        return Err("This picture is too big to show here.".into());
    }
    Ok(tauri::ipc::Response::new(bytes))
}

fn picture(path: &Path, file: &str, commit: Option<&str>) -> Result<Vec<u8>, String> {
    let root = root_of(path)?;
    match commit {
        Some(commit) => git_bytes(&root, &["cat-file", "blob", &format!("{commit}:{file}")]),
        None => {
            std::fs::read(root.join(file)).map_err(|error| format!("Couldn't read {file}: {error}"))
        }
    }
}

pub(crate) fn root_of(path: &Path) -> Result<PathBuf, String> {
    if !path.is_dir() {
        return Err(format!(
            "The folder {} doesn't exist anymore.",
            path.display()
        ));
    }
    git(path, &["rev-parse", "--show-toplevel"]).map(PathBuf::from)
}

pub fn changes(
    path: &Path,
    base: Option<&str>,
    started_on: Option<&str>,
) -> Result<Changes, String> {
    let root = root_of(path)?;
    let branch = git(&root, &["branch", "--show-current"])?;
    let base = base.map(|base| compared_to(&root, &branch, base, started_on));
    let commit = match &base {
        Some(base) => git(&root, &["merge-base", base, "HEAD"])
            .map_err(|_| format!("Couldn't find where this branch left {base}."))?,
        None => git(&root, &["rev-parse", "HEAD"])
            .map_err(|_| "This folder has no commits to compare with yet.".to_string())?,
    };

    let names = git_bytes(&root, &["diff", "-M", "--name-status", "-z", &commit])?;
    let counts = git_bytes(&root, &["diff", "-M", "--numstat", "-z", &commit])?;
    let mut files = parse_name_status(&String::from_utf8_lossy(&names));
    let counts = parse_numstat(&String::from_utf8_lossy(&counts));
    for file in &mut files {
        if let Some(&(added, removed)) = counts.get(&file.path) {
            (file.added, file.removed) = (added, removed);
        }
    }

    let untracked = git_bytes(&root, &["ls-files", "--others", "--exclude-standard", "-z"])?;
    for name in String::from_utf8_lossy(&untracked)
        .split('\0')
        .filter(|n| !n.is_empty())
    {
        let added = std::fs::read(root.join(name))
            .ok()
            .and_then(|bytes| line_count(&bytes));
        files.push(ChangedFile {
            path: name.to_string(),
            old_path: None,
            status: "A".into(),
            added,
            removed: added.map(|_| 0),
            similarity: None,
        });
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));

    Ok(Changes {
        base,
        commit,
        branch: (!branch.is_empty()).then_some(branch),
        files,
    })
}

pub(crate) fn parse_name_status(output: &str) -> Vec<ChangedFile> {
    let mut tokens = output.split('\0').filter(|token| !token.is_empty());
    let mut files = Vec::new();
    while let Some(code) = tokens.next() {
        let renamed = code.starts_with('R');
        let old_path = if renamed { tokens.next() } else { None };
        let Some(path) = tokens.next() else { break };
        let status = match code.chars().next() {
            Some('A') | Some('C') => "A",
            Some('D') => "D",
            Some('R') => "R",
            _ => "M",
        };
        files.push(ChangedFile {
            path: path.to_string(),
            old_path: old_path.map(str::to_string),
            status: status.into(),
            added: None,
            removed: None,
            similarity: renamed.then(|| code[1..].parse().ok()).flatten(),
        });
    }
    files
}

/// Binary files have no line counts, so they map to None.
pub(crate) fn parse_numstat(output: &str) -> HashMap<String, (Option<u32>, Option<u32>)> {
    let mut tokens = output.split('\0');
    let mut counts = HashMap::new();
    while let Some(record) = tokens.next() {
        let mut parts = record.splitn(3, '\t');
        let (Some(added), Some(removed), Some(path)) = (parts.next(), parts.next(), parts.next())
        else {
            continue;
        };
        let path = if path.is_empty() {
            tokens.next();
            tokens.next().unwrap_or_default()
        } else {
            path
        };
        counts.insert(path.to_string(), (added.parse().ok(), removed.parse().ok()));
    }
    counts
}

pub fn is_binary(bytes: &[u8]) -> bool {
    bytes[..bytes.len().min(8000)].contains(&0)
}

fn line_count(bytes: &[u8]) -> Option<u32> {
    if is_binary(bytes) {
        return None;
    }
    let newlines = bytes.iter().filter(|&&b| b == b'\n').count();
    let unterminated = bytes.last().is_some_and(|&b| b != b'\n');
    Some((newlines + usize::from(unterminated)) as u32)
}

fn versions(
    path: &Path,
    commit: &str,
    file: &str,
    old_file: Option<&str>,
    status: &str,
) -> Result<FileVersions, String> {
    let root = root_of(path)?;
    let before = match status {
        "A" => None,
        _ => {
            let spec = format!("{commit}:{}", old_file.unwrap_or(file));
            Some(git_bytes(&root, &["show", &spec])?)
        }
    };
    let after = match status {
        "D" => None,
        _ => Some(
            std::fs::read(root.join(file))
                .map_err(|error| format!("Couldn't read {file}: {error}"))?,
        ),
    };
    Ok(versions_of(before, after))
}

pub(crate) fn versions_of(before: Option<Vec<u8>>, after: Option<Vec<u8>>) -> FileVersions {
    let sides = [&before, &after];
    let binary = sides
        .iter()
        .any(|side| side.as_deref().is_some_and(is_binary));
    let too_big = sides
        .iter()
        .any(|side| side.as_ref().is_some_and(|b| b.len() > MAX_TEXT));
    let text = |side: Option<Vec<u8>>| {
        (!binary && !too_big)
            .then(|| side.map(|b| String::from_utf8_lossy(&b).into_owned()))
            .flatten()
    };
    FileVersions {
        before: text(before),
        after: text(after),
        binary,
        too_big,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_happened_to_each_file() {
        let files = parse_name_status("M\0src/a.ts\0A\0b.ts\0D\0c.ts\0R092\0old.tsx\0new.tsx\0");
        let summary: Vec<_> = files
            .iter()
            .map(|f| {
                (
                    f.status.as_str(),
                    f.path.as_str(),
                    f.old_path.as_deref(),
                    f.similarity,
                )
            })
            .collect();
        assert_eq!(
            summary,
            vec![
                ("M", "src/a.ts", None, None),
                ("A", "b.ts", None, None),
                ("D", "c.ts", None, None),
                ("R", "new.tsx", Some("old.tsx"), Some(92)),
            ]
        );
    }

    #[test]
    fn reads_line_counts_and_spots_binary_files() {
        let counts = parse_numstat(concat!(
            "48\t6\tsrc/a.ts\0",
            "-\t-\tlogo.png\0",
            "3\t1\t\0old.tsx\0new.tsx\0"
        ));
        assert_eq!(counts["src/a.ts"], (Some(48), Some(6)));
        assert_eq!(counts["logo.png"], (None, None));
        assert_eq!(counts["new.tsx"], (Some(3), Some(1)));
    }

    #[test]
    fn counts_lines_of_new_files() {
        assert_eq!(line_count(b"one\ntwo\n"), Some(2));
        assert_eq!(line_count(b"one\ntwo"), Some(2));
        assert_eq!(line_count(b""), Some(0));
        assert_eq!(line_count(b"\x89PNG\0\0"), None);
    }

    #[test]
    fn finds_each_project_once_and_skips_plain_folders() {
        let root = std::env::temp_dir().join(format!("tenhand-review-many-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        for name in ["web", "shared-ui"] {
            let repo = root.join(name);
            std::fs::create_dir_all(repo.join("src")).unwrap();
            git(&repo, &["init", "-q"]).unwrap();
            git(
                &repo,
                &[
                    "-c",
                    "user.name=t",
                    "-c",
                    "user.email=t@t",
                    "commit",
                    "-q",
                    "--allow-empty",
                    "-m",
                    "start",
                ],
            )
            .unwrap();
        }
        std::fs::write(root.join("shared-ui/src/a.ts"), "a").unwrap();
        let places = ["web", "web/src", "shared-ui", "", "gone"].map(|name| Compared {
            path: root.join(name).display().to_string(),
            base: None,
            branch: None,
        });
        let found: Vec<_> = repositories(&places)
            .into_iter()
            .map(|one| (one.root.file_name().unwrap().to_owned(), one.files))
            .collect();
        std::fs::remove_dir_all(&root).unwrap();
        assert_eq!(found, [("web".into(), 0), ("shared-ui".into(), 1)]);
    }

    #[test]
    fn lists_changes_against_where_the_branch_started() {
        let root = std::env::temp_dir().join(format!("tenhand-review-test-{}", std::process::id()));
        let repo = root.join("repo");
        std::fs::create_dir_all(repo.join("src")).unwrap();
        let commit = |message: &str| {
            git(&repo, &["add", "-A"]).unwrap();
            git(
                &repo,
                &[
                    "-c",
                    "user.name=t",
                    "-c",
                    "user.email=t@t",
                    "commit",
                    "-q",
                    "-m",
                    message,
                ],
            )
            .unwrap();
        };
        git(&repo, &["init", "-q", "-b", "main"]).unwrap();
        std::fs::write(repo.join("src/keep.ts"), "a\nb\nc\n").unwrap();
        std::fs::write(repo.join("gone.ts"), "x\n").unwrap();
        commit("init");
        git(&repo, &["switch", "-q", "-c", "feat/x"]).unwrap();
        std::fs::write(repo.join("src/keep.ts"), "a\nB\nc\nd\n").unwrap();
        commit("work");
        std::fs::remove_file(repo.join("gone.ts")).unwrap();
        std::fs::write(repo.join("new.ts"), "one\ntwo\n").unwrap();

        let found = changes(&repo.join("src"), Some("main"), Some("feat/x")).unwrap();
        assert_eq!(found.base.as_deref(), Some("main"));
        assert_eq!(found.branch.as_deref(), Some("feat/x"));
        let summary: Vec<_> = found
            .files
            .iter()
            .map(|f| (f.status.as_str(), f.path.as_str(), f.added, f.removed))
            .collect();
        assert_eq!(
            summary,
            vec![
                ("D", "gone.ts", Some(0), Some(1)),
                ("A", "new.ts", Some(2), Some(0)),
                ("M", "src/keep.ts", Some(2), Some(1)),
            ]
        );

        let keep = versions(&repo, &found.commit, "src/keep.ts", None, "M").unwrap();
        assert_eq!(keep.before.as_deref(), Some("a\nb\nc\n"));
        assert_eq!(keep.after.as_deref(), Some("a\nB\nc\nd\n"));
        let gone = versions(&repo, &found.commit, "gone.ts", None, "D").unwrap();
        assert_eq!((gone.before.as_deref(), gone.after), (Some("x\n"), None));

        let plain = changes(&repo, None, None).unwrap();
        assert_eq!(plain.base, None);
        assert_eq!(plain.files.len(), 2);
        std::fs::remove_dir_all(&root).ok();
    }
}
