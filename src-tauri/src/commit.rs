use std::path::Path;

use serde::Serialize;
use tauri::State;

use crate::review::root_of;
use crate::sidecar::{Command, Sidecar};
use crate::worktree::{git, git_bytes};

const MAX_DIFF: usize = 60_000;
const MAX_NEW_FILE_LINES: usize = 200;
const RECENT_SUBJECTS: &str = "15";

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Uncommitted {
    branch: Option<String>,
    files: Vec<String>,
}

#[tauri::command(async)]
pub fn uncommitted_files(path: String) -> Result<Uncommitted, String> {
    let root = root_of(Path::new(&path))?;
    let branch = git(&root, &["branch", "--show-current"])?;
    Ok(Uncommitted {
        branch: (!branch.is_empty()).then_some(branch),
        files: status_paths(&root)?,
    })
}

#[tauri::command(async)]
pub fn draft_commit_message(
    path: String,
    request_id: String,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    let root = root_of(Path::new(&path))?;
    let diff = draft_diff(&root)?;
    if diff.trim().is_empty() {
        return Err("There's nothing to commit.".into());
    }
    sidecar.send(&Command::CommitDraft {
        request_id,
        cwd: root.display().to_string(),
        diff,
        recent: recent_subjects(&root),
    })
}

#[tauri::command(async)]
pub fn commit_changes(path: String, message: String) -> Result<String, String> {
    commit(&root_of(Path::new(&path))?, &message, &[])
}

fn status_paths(root: &Path) -> Result<Vec<String>, String> {
    let out = git_bytes(
        root,
        &["status", "--porcelain=v1", "-z", "--untracked-files=all"],
    )?;
    Ok(parse_status(&String::from_utf8_lossy(&out)))
}

/// `git status -z` entries are "XY path", and a rename or copy is followed by its old path.
fn parse_status(out: &str) -> Vec<String> {
    let mut paths = Vec::new();
    let mut entries = out.split('\0').filter(|entry| !entry.is_empty());
    while let Some(entry) = entries.next() {
        let Some((code, path)) = entry.split_at_checked(3) else {
            continue;
        };
        if code.starts_with('R') || code.starts_with('C') {
            entries.next();
        }
        paths.push(path.to_string());
    }
    paths
}

fn recent_subjects(root: &Path) -> Vec<String> {
    git(root, &["log", "-n", RECENT_SUBJECTS, "--format=%s"])
        .map(|out| out.lines().map(str::to_string).collect())
        .unwrap_or_default()
}

/// What the commit would contain, without staging anything: tracked changes plus the start of each new file.
fn draft_diff(root: &Path) -> Result<String, String> {
    let tracked = git(root, &["diff", "HEAD", "--no-color", "--no-ext-diff"])
        .or_else(|_| git(root, &["diff", "--cached", "--no-color", "--no-ext-diff"]))?;
    let mut diff = tracked;
    let untracked = git_bytes(root, &["ls-files", "--others", "--exclude-standard", "-z"])?;
    for path in String::from_utf8_lossy(&untracked)
        .split('\0')
        .filter(|path| !path.is_empty())
    {
        diff.push_str(&format!("\n\nnew file: {path}\n"));
        match std::fs::read(root.join(path)) {
            Ok(bytes) if !bytes.contains(&0) => {
                let text = String::from_utf8_lossy(&bytes);
                for line in text.lines().take(MAX_NEW_FILE_LINES) {
                    diff.push('+');
                    diff.push_str(line);
                    diff.push('\n');
                }
            }
            _ => diff.push_str("(binary)\n"),
        }
        if diff.len() > MAX_DIFF {
            break;
        }
    }
    Ok(cap(diff, MAX_DIFF))
}

pub(crate) fn cap(mut text: String, max: usize) -> String {
    if text.len() <= max {
        return text;
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    text.truncate(end);
    text.push_str("\n[diff cut short]");
    text
}

/// Each paragraph becomes its own `-m`, which git joins with blank lines as written.
fn paragraphs(message: &str) -> Vec<String> {
    message
        .replace("\r\n", "\n")
        .split("\n\n")
        .map(str::trim)
        .filter(|paragraph| !paragraph.is_empty())
        .map(str::to_string)
        .collect()
}

fn commit(root: &Path, message: &str, config: &[&str]) -> Result<String, String> {
    let paragraphs = paragraphs(message);
    if paragraphs.is_empty() {
        return Err("Write a commit message first.".into());
    }
    if status_paths(root)?.is_empty() {
        return Err("There's nothing to commit.".into());
    }
    git(root, &["add", "-A"])?;
    let mut args: Vec<&str> = config.to_vec();
    args.extend(["commit", "-q"]);
    for paragraph in &paragraphs {
        args.extend(["-m", paragraph.as_str()]);
    }
    git(root, &args)?;
    git(root, &["rev-parse", "--short", "HEAD"])
}

#[cfg(test)]
mod tests {
    use super::*;

    const AUTHOR: &[&str] = &["-c", "user.name=t", "-c", "user.email=t@t"];

    #[test]
    fn reads_changed_paths_and_skips_old_names_of_renames() {
        let out = " M src/a.ts\0?? new.ts\0R  b.ts\0old-b.ts\0D  gone.ts\0";
        assert_eq!(parse_status(out), ["src/a.ts", "new.ts", "b.ts", "gone.ts"]);
    }

    #[test]
    fn splits_a_message_into_paragraphs() {
        assert_eq!(
            paragraphs("feat: x\r\n\r\nWhy it matters.\n\n\n  "),
            ["feat: x", "Why it matters."]
        );
        assert!(paragraphs("  \n ").is_empty());
    }

    #[test]
    fn cuts_a_long_diff_on_a_character_boundary() {
        assert_eq!(cap("ab".into(), 5), "ab");
        assert_eq!(cap("aéb".into(), 2), "a\n[diff cut short]");
    }

    #[test]
    fn commits_everything_including_new_files() {
        let repo = std::env::temp_dir().join(format!("tenhand-commit-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&repo);
        std::fs::create_dir_all(&repo).unwrap();
        git(&repo, &["init", "-q", "-b", "main"]).unwrap();
        std::fs::write(repo.join("a.ts"), "one\n").unwrap();
        let mut first = AUTHOR.to_vec();
        first.extend(["commit", "-q", "--allow-empty", "-m", "chore: start"]);
        git(&repo, &first).unwrap();

        std::fs::write(repo.join("b.ts"), "two\n").unwrap();
        assert_eq!(status_paths(&repo).unwrap(), ["a.ts", "b.ts"]);
        let diff = draft_diff(&repo).unwrap();
        assert!(diff.contains("new file: a.ts\n+one"));
        assert_eq!(recent_subjects(&repo), ["chore: start"]);

        assert_eq!(
            commit(&repo, "  ", AUTHOR).unwrap_err(),
            "Write a commit message first."
        );
        commit(&repo, "feat: add files\n\nBoth of them.", AUTHOR).unwrap();
        assert!(status_paths(&repo).unwrap().is_empty());
        assert_eq!(
            git(&repo, &["log", "-1", "--format=%B"]).unwrap(),
            "feat: add files\n\nBoth of them."
        );
        assert_eq!(
            commit(&repo, "fix: again", AUTHOR).unwrap_err(),
            "There's nothing to commit."
        );
        std::fs::remove_dir_all(&repo).unwrap();
    }
}
