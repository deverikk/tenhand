use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Branches {
    pub current: Option<String>,
    pub all: Vec<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub path: String,
    pub branch: String,
}

#[tauri::command]
pub async fn list_branches(repo: String) -> Result<Branches, String> {
    tauri::async_runtime::spawn_blocking(move || branches(Path::new(&repo)))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn create_worktree(
    repo: String,
    branch: String,
    start_from: String,
) -> Result<Worktree, String> {
    tauri::async_runtime::spawn_blocking(move || create(Path::new(&repo), &branch, &start_from))
        .await
        .map_err(|error| error.to_string())?
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeStatus {
    pub branch: Option<String>,
    pub ahead: u32,
    pub behind: u32,
}

#[tauri::command]
pub async fn worktree_status(path: String, base: String) -> Result<Option<WorktreeStatus>, String> {
    tauri::async_runtime::spawn_blocking(move || status(Path::new(&path), &base).ok())
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn open_terminal(path: String) -> Result<(), String> {
    if !Path::new(&path).is_dir() {
        return Err(format!("The folder {path} doesn't exist anymore."));
    }
    let terminal = Command::new("wt.exe").args(["-d", &path]).spawn();
    if terminal.is_ok() {
        return Ok(());
    }
    Command::new("cmd")
        .args(["/c", "start", "", "powershell.exe", "-NoExit"])
        .current_dir(&path)
        .spawn()
        .map(drop)
        .map_err(|error| format!("Couldn't open a terminal: {error}"))
}

fn status(path: &Path, base: &str) -> Result<WorktreeStatus, String> {
    let branch = git(path, &["branch", "--show-current"])?;
    let range = format!("{base}...HEAD");
    let counts = git(path, &["rev-list", "--left-right", "--count", &range])?;
    let (behind, ahead) = parse_counts(&counts);
    Ok(WorktreeStatus {
        branch: (!branch.is_empty()).then_some(branch),
        ahead,
        behind,
    })
}

fn parse_counts(counts: &str) -> (u32, u32) {
    let mut numbers = counts.split_whitespace().map(|n| n.parse().unwrap_or(0));
    (numbers.next().unwrap_or(0), numbers.next().unwrap_or(0))
}

fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let mut command = Command::new("git");
    command.arg("-C").arg(dir).args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command
        .output()
        .map_err(|error| format!("Couldn't run git: {error}"))?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
    }
}

fn branches(repo: &Path) -> Result<Branches, String> {
    let all = git(repo, &["branch", "--format=%(refname:short)"])?;
    let current = git(repo, &["branch", "--show-current"])?;
    Ok(Branches {
        current: (!current.is_empty()).then_some(current),
        all: all.lines().map(str::to_string).collect(),
    })
}

pub fn worktrees_folder(repo: &Path) -> PathBuf {
    let name = repo
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| "project".into());
    repo.with_file_name(format!("{name}-wt"))
}

fn folder_name(branch: &str) -> String {
    let last = branch.rsplit('/').next().unwrap_or(branch);
    last.chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' || c == '.' {
                c
            } else {
                '-'
            }
        })
        .collect()
}

fn free_name(branch: &str, taken: impl Fn(&str) -> bool) -> String {
    if !taken(branch) {
        return branch.to_string();
    }
    (2..)
        .map(|n| format!("{branch}-{n}"))
        .find(|name| !taken(name))
        .unwrap()
}

fn create(repo: &Path, branch: &str, start_from: &str) -> Result<Worktree, String> {
    git(repo, &["check-ref-format", "--branch", branch])
        .map_err(|_| format!("{branch} can't be used as a branch name."))?;
    let existing = branches(repo)?.all;
    let parent = worktrees_folder(repo);
    let branch = free_name(branch, |name| {
        existing.iter().any(|b| b == name) || parent.join(folder_name(name)).exists()
    });
    let path = parent.join(folder_name(&branch));
    let path_text = path.to_string_lossy().into_owned();
    git(
        repo,
        &["worktree", "add", "-b", &branch, &path_text, start_from],
    )
    .map_err(|error| format!("Couldn't create the worktree: {error}"))?;
    Ok(Worktree {
        path: path_text,
        branch,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn puts_worktrees_in_a_folder_next_to_the_project() {
        assert_eq!(
            worktrees_folder(Path::new(r"C:\Users\me\Documents\tenhand")),
            PathBuf::from(r"C:\Users\me\Documents\tenhand-wt")
        );
    }

    #[test]
    fn names_the_folder_after_the_last_part_of_the_branch() {
        assert_eq!(
            folder_name("feat/search-sessions-by-title"),
            "search-sessions-by-title"
        );
        assert_eq!(folder_name("fix/a:b"), "a-b");
    }

    #[test]
    fn adds_a_number_when_the_name_is_taken() {
        let taken = ["feat/x", "feat/x-2"];
        assert_eq!(free_name("feat/y", |n| taken.contains(&n)), "feat/y");
        assert_eq!(free_name("feat/x", |n| taken.contains(&n)), "feat/x-3");
    }

    #[test]
    fn creates_a_worktree_on_a_new_branch() {
        let root = std::env::temp_dir().join(format!("tenhand-wt-test-{}", std::process::id()));
        let repo = root.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        for args in [
            &["init", "-q", "-b", "main"][..],
            &[
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@t",
                "commit",
                "-q",
                "--allow-empty",
                "-m",
                "init",
            ],
        ] {
            git(&repo, args).unwrap();
        }

        let first = create(&repo, "feat/thing", "main").unwrap();
        let second = create(&repo, "feat/thing", "main").unwrap();

        assert_eq!(first.branch, "feat/thing");
        assert!(Path::new(&first.path).ends_with("repo-wt/thing"));
        assert_eq!(second.branch, "feat/thing-2");
        assert!(Path::new(&second.path).is_dir());
        assert!(create(&repo, "bad..name", "main").is_err());

        let commit = [
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@t",
            "commit",
            "-q",
            "--allow-empty",
            "-m",
            "work",
        ];
        git(Path::new(&first.path), &commit).unwrap();
        assert_eq!(
            status(Path::new(&first.path), "main").unwrap(),
            WorktreeStatus {
                branch: Some("feat/thing".into()),
                ahead: 1,
                behind: 0
            }
        );
        std::fs::remove_dir_all(&root).ok();
    }
}
