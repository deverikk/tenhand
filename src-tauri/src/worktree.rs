use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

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

#[tauri::command]
pub async fn checkout_worktree(repo: String, branch: String) -> Result<Worktree, String> {
    tauri::async_runtime::spawn_blocking(move || checkout(Path::new(&repo), &branch))
        .await
        .map_err(|error| error.to_string())?
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanUp {
    pub removed_worktree: Option<String>,
    pub kept_worktree: Option<String>,
    pub deleted_branch: bool,
    pub kept_branch: Option<String>,
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pulled {
    pub path: Option<String>,
    pub moved: bool,
    pub kept: Option<String>,
}

/// After GitHub updated a branch: moves the local copy from `old_sha` to `new_sha`, unless that
/// would lose work.
#[tauri::command]
pub async fn pull_updated_branch(
    repo: String,
    branch: String,
    old_sha: String,
    new_sha: String,
) -> Result<Pulled, String> {
    tauri::async_runtime::spawn_blocking(move || {
        pull_updated(Path::new(&repo), &branch, &old_sha, &new_sha)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// After a merge: removes the branch's worktree and local branch, unless that would lose work.
#[tauri::command]
pub async fn clean_merged_branch(
    repo: String,
    branch: String,
    head_sha: String,
) -> Result<CleanUp, String> {
    tauri::async_runtime::spawn_blocking(move || clean_merged(Path::new(&repo), &branch, &head_sha))
        .await
        .map_err(|error| error.to_string())?
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeStatus {
    pub branch: Option<String>,
    pub base: String,
    pub ahead: u32,
    pub behind: u32,
}

#[tauri::command]
pub async fn worktree_status(
    path: String,
    base: String,
    branch: Option<String>,
) -> Result<Option<WorktreeStatus>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        status(Path::new(&path), &base, branch.as_deref()).ok()
    })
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

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listed {
    pub path: String,
    pub branch: Option<String>,
    pub main: bool,
    pub missing: bool,
    pub locked: bool,
    pub changed: u32,
    pub added: u32,
    pub removed: u32,
    pub ahead: u32,
    pub behind: u32,
}

#[tauri::command]
pub async fn list_worktrees(repo: String) -> Result<Vec<Listed>, String> {
    tauri::async_runtime::spawn_blocking(move || list(Path::new(&repo)))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn count_worktrees(repo: String) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git(Path::new(&repo), &["worktree", "list", "--porcelain"])
            .map(|out| parse_worktrees(&out).len().saturating_sub(1))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn folder_size(path: String) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || size_of(Path::new(&path)))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn keep_worktree(repo: String, path: String, keep: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || set_kept(Path::new(&repo), &path, keep))
        .await
        .map_err(|error| error.to_string())?
}

fn set_kept(repo: &Path, path: &str, keep: bool) -> Result<(), String> {
    let args: &[&str] = if keep {
        &["worktree", "lock", "--reason", "Kept in Tenhand", path]
    } else {
        &["worktree", "unlock", path]
    };
    git(repo, args).map(drop)
}

#[tauri::command]
pub async fn remove_worktree(repo: String, path: String, force: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || remove(Path::new(&repo), &path, force))
        .await
        .map_err(|error| error.to_string())?
}

fn list(repo: &Path) -> Result<Vec<Listed>, String> {
    let entries = parse_worktrees(&git(repo, &["worktree", "list", "--porcelain"])?);
    let main_branch = crate::sync::main_branch(repo);
    Ok(entries
        .into_iter()
        .enumerate()
        .map(|(index, (path, branch, locked))| {
            let dir = Path::new(&path);
            let mut listed = Listed {
                missing: !dir.is_dir(),
                main: index == 0,
                locked,
                path: path.clone(),
                branch,
                changed: 0,
                added: 0,
                removed: 0,
                ahead: 0,
                behind: 0,
            };
            if listed.missing {
                return listed;
            }
            listed.changed = changed_count(dir).unwrap_or(0);
            if let (false, Some(main)) = (listed.main, main_branch.as_deref()) {
                if let Ok(counts) = git(
                    dir,
                    &[
                        "rev-list",
                        "--left-right",
                        "--count",
                        &format!("{main}...HEAD"),
                    ],
                ) {
                    (listed.behind, listed.ahead) = parse_counts(&counts);
                }
                if let Ok(base) = git(dir, &["merge-base", main, "HEAD"]) {
                    let stat = git(dir, &["diff", "--shortstat", &base]).unwrap_or_default();
                    (listed.added, listed.removed) = parse_shortstat(&stat);
                }
            }
            listed
        })
        .collect())
}

pub(crate) fn parse_worktrees(porcelain: &str) -> Vec<(String, Option<String>, bool)> {
    porcelain
        .split("\n\n")
        .filter_map(|block| {
            let mut path = None;
            let mut branch = None;
            let mut locked = false;
            for line in block.lines() {
                if let Some(rest) = line.strip_prefix("worktree ") {
                    path = Some(rest.replace('/', "\\"));
                } else if let Some(rest) = line.strip_prefix("branch ") {
                    branch = Some(rest.trim_start_matches("refs/heads/").to_string());
                } else if line == "locked" || line.starts_with("locked ") {
                    locked = true;
                }
            }
            path.map(|path| (path, branch, locked))
        })
        .collect()
}

fn parse_shortstat(stat: &str) -> (u32, u32) {
    let count = |word: &str| {
        stat.split(", ")
            .find(|part| part.contains(word))
            .and_then(|part| part.split_whitespace().next())
            .and_then(|n| n.parse().ok())
            .unwrap_or(0)
    };
    (count("insertion"), count("deletion"))
}

fn size_of(path: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(path) else {
        return 0;
    };
    entries
        .flatten()
        .map(|entry| match entry.file_type() {
            Ok(kind) if kind.is_dir() => size_of(&entry.path()),
            Ok(kind) if kind.is_file() => entry.metadata().map(|meta| meta.len()).unwrap_or(0),
            _ => 0,
        })
        .sum()
}

pub(crate) fn remove(repo: &Path, path: &str, force: bool) -> Result<(), String> {
    let top = git(repo, &["rev-parse", "--show-toplevel"])?.replace('/', "\\");
    if top.eq_ignore_ascii_case(path.trim_end_matches('\\')) {
        return Err("Your main checkout can't be removed.".into());
    }
    let mut args = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.push(path);
    git(repo, &args).map(drop).or_else(|error| {
        if Path::new(path).exists() {
            Err(format!("Couldn't remove the worktree: {error}"))
        } else {
            git(repo, &["worktree", "prune"]).map(drop)
        }
    })
}

fn status(path: &Path, base: &str, started_on: Option<&str>) -> Result<WorktreeStatus, String> {
    let branch = git(path, &["branch", "--show-current"])?;
    let base = compared_to(path, &branch, base, started_on);
    let range = format!("{base}...HEAD");
    let counts = git(path, &["rev-list", "--left-right", "--count", &range])?;
    let (behind, ahead) = parse_counts(&counts);
    Ok(WorktreeStatus {
        branch: (!branch.is_empty()).then_some(branch),
        base,
        ahead,
        behind,
    })
}

/// A worktree moved to another branch no longer relates to the base it started from.
pub(crate) fn compared_to(
    path: &Path,
    branch: &str,
    base: &str,
    started_on: Option<&str>,
) -> String {
    let moved = started_on.is_some_and(|started| started != branch);
    match moved.then(|| main_ref(path)).flatten() {
        Some(main) => main,
        None => base.to_string(),
    }
}

pub(crate) fn main_ref(path: &Path) -> Option<String> {
    let porcelain = git(path, &["worktree", "list", "--porcelain"]).ok()?;
    let (_, main, _) = parse_worktrees(&porcelain).into_iter().next()?;
    let main = main?;
    let upstream = format!("{main}@{{upstream}}");
    Some(git(path, &["rev-parse", "--abbrev-ref", &upstream]).unwrap_or(main))
}

pub(crate) fn parse_counts(counts: &str) -> (u32, u32) {
    let mut numbers = counts.split_whitespace().map(|n| n.parse().unwrap_or(0));
    (numbers.next().unwrap_or(0), numbers.next().unwrap_or(0))
}

pub(crate) fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    git_bytes(dir, args).map(|out| String::from_utf8_lossy(&out).trim().to_string())
}

pub(crate) fn git_bytes(dir: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let output = git_output(dir, args)?;
    if output.status.success() {
        Ok(output.stdout)
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
    }
}

/// For talking to a remote: fails instead of waiting for a password nobody can type.
pub(crate) fn git_quiet(dir: &Path, args: &[&str]) -> Result<String, String> {
    let mut command = git_command(dir, args);
    command.env("GIT_TERMINAL_PROMPT", "0").stdin(Stdio::null());
    if std::env::var_os("GIT_SSH_COMMAND").is_none()
        && git(dir, &["config", "core.sshCommand"]).is_err()
    {
        command.env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes");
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

pub(crate) fn git_output(dir: &Path, args: &[&str]) -> Result<std::process::Output, String> {
    git_command(dir, args)
        .output()
        .map_err(|error| format!("Couldn't run git: {error}"))
}

fn git_command(dir: &Path, args: &[&str]) -> Command {
    let mut command = Command::new("git");
    command.arg("-C").arg(dir).args(args);
    crate::github_accounts::sign_in_git(&mut command, dir, args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// Runs git with an index file of its own when `index` is given, feeding it `input`.
pub(crate) fn git_fed(
    dir: &Path,
    index: Option<&Path>,
    args: &[&str],
    input: Vec<u8>,
) -> Result<Vec<u8>, String> {
    let failed = |error: std::io::Error| format!("Couldn't run git: {error}");
    let mut command = git_command(dir, args);
    if let Some(index) = index {
        command.env("GIT_INDEX_FILE", index);
    }
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(failed)?;
    let mut stdin = child.stdin.take().expect("stdin is piped");
    // Written from another thread, because git blocks once its own output fills the pipe.
    let feeding = std::thread::spawn(move || {
        let _ = stdin.write_all(&input);
    });
    let output = child.wait_with_output().map_err(failed)?;
    let _ = feeding.join();
    if output.status.success() {
        Ok(output.stdout)
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
    }
}

/// Asks for untracked files by name, so a folder of new files isn't counted as one and a
/// `status.showUntrackedFiles` setting can't hide them.
pub(crate) fn changed_count(dir: &Path) -> Result<u32, String> {
    Ok(
        git(dir, &["status", "--porcelain", "--untracked-files=all"])?
            .lines()
            .filter(|line| !line.is_empty())
            .count() as u32,
    )
}

fn branches(repo: &Path) -> Result<Branches, String> {
    let all = git(repo, &["branch", "--format=%(refname:short)"])?;
    let current = git(repo, &["branch", "--show-current"])?;
    Ok(Branches {
        current: (!current.is_empty()).then_some(current),
        all: all.lines().map(str::to_string).collect(),
    })
}

/// The project a linked worktree belongs to; None for any other folder. The `.git` file says so,
/// and once the folder is gone, the place Claude Code keeps its worktrees still does.
pub fn main_repo(folder: &Path) -> Option<String> {
    let linked = std::fs::read_to_string(folder.join(".git"))
        .ok()
        .and_then(|link| {
            let git_dir = PathBuf::from(link.strip_prefix("gitdir:")?.trim());
            let worktrees = git_dir.parent()?;
            let common = worktrees.parent()?;
            (git_dir.is_absolute() && worktrees.ends_with("worktrees") && common.ends_with(".git"))
                .then(|| common.parent().map(Path::to_path_buf))?
        });
    let repo = linked.or_else(|| {
        let worktrees = folder.parent()?;
        (!folder.exists() && worktrees.ends_with(r".claude\worktrees"))
            .then(|| worktrees.parent()?.parent().map(Path::to_path_buf))?
    })?;
    Some(repo.to_string_lossy().replace('/', "\\"))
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

pub(crate) fn free_name(branch: &str, taken: impl Fn(&str) -> bool) -> String {
    if !taken(branch) {
        return branch.to_string();
    }
    (2..)
        .map(|n| format!("{branch}-{n}"))
        .find(|name| !taken(name))
        .unwrap()
}

static CREATING: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn create(repo: &Path, branch: &str, start_from: &str) -> Result<Worktree, String> {
    let _one_at_a_time = CREATING.lock().unwrap_or_else(|e| e.into_inner());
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

fn plural(n: usize, word: &str) -> String {
    format!("{n} {word}{}", if n == 1 { "" } else { "s" })
}

fn pull_updated(repo: &Path, branch: &str, old_sha: &str, new_sha: &str) -> Result<Pulled, String> {
    let mut done = Pulled::default();
    let local = format!("refs/heads/{branch}");
    let Ok(tip) = git(repo, &["rev-parse", "--verify", "-q", &local]) else {
        return Ok(done);
    };
    if tip == new_sha {
        return Ok(done);
    }
    if tip != old_sha {
        done.kept = Some("Your copy has commits that aren't on GitHub.".into());
        return Ok(done);
    }
    if git(repo, &["cat-file", "-e", &format!("{new_sha}^{{commit}}")]).is_err() {
        git(repo, &["fetch", "-q", "origin", branch])?;
        git(repo, &["cat-file", "-e", &format!("{new_sha}^{{commit}}")])
            .map_err(|_| "GitHub's update hasn't arrived yet.".to_string())?;
    }
    let entries = parse_worktrees(&git(repo, &["worktree", "list", "--porcelain"])?);
    match entries
        .iter()
        .find(|(path, on, _)| on.as_deref() == Some(branch) && Path::new(path).is_dir())
    {
        Some((path, _, _)) => {
            done.path = Some(path.clone());
            match git(Path::new(path), &["reset", "-q", "--keep", new_sha]) {
                Ok(_) => done.moved = true,
                Err(_) => {
                    done.kept = Some("Uncommitted changes touch the same files.".into());
                }
            }
        }
        None => {
            git(repo, &["update-ref", &local, new_sha, old_sha])?;
            done.moved = true;
        }
    }
    Ok(done)
}

fn clean_merged(repo: &Path, branch: &str, head_sha: &str) -> Result<CleanUp, String> {
    let mut done = CleanUp::default();
    let entries = parse_worktrees(&git(repo, &["worktree", "list", "--porcelain"])?);
    if entries
        .first()
        .is_some_and(|(_, on, _)| on.as_deref() == Some(branch))
    {
        done.kept_branch = Some("It's checked out in your main folder.".into());
        return Ok(done);
    }
    if let Some((path, _, locked)) = entries
        .iter()
        .skip(1)
        .find(|(path, on, _)| on.as_deref() == Some(branch) && Path::new(path).is_dir())
    {
        let changed = changed_count(Path::new(path)).unwrap_or(0) as usize;
        let kept = if *locked {
            Some("you chose to keep it".to_string())
        } else if changed > 0 {
            Some(plural(changed, "uncommitted file"))
        } else {
            remove(repo, path, false).err()
        };
        match kept {
            Some(reason) => {
                done.kept_worktree = Some(reason);
                done.kept_branch = Some("Its worktree is still there.".into());
                return Ok(done);
            }
            None => done.removed_worktree = Some(path.clone()),
        }
    }
    let local = format!("refs/heads/{branch}");
    if git(repo, &["rev-parse", "--verify", "-q", &local]).is_err() {
        return Ok(done);
    }
    if git(repo, &["cat-file", "-e", &format!("{head_sha}^{{commit}}")]).is_err() {
        let _ = git(repo, &["fetch", "-q", "origin", head_sha]);
    }
    let merged = git(repo, &["merge-base", "--is-ancestor", &local, head_sha]).is_ok();
    if !merged {
        done.kept_branch = Some("It has commits that weren't in the pull request.".into());
    } else if let Err(error) = git(repo, &["branch", "-D", branch]) {
        done.kept_branch = Some(error);
    } else {
        done.deleted_branch = true;
    }
    Ok(done)
}

/// A worktree on an existing branch, such as a pull request's: the one that already has it
/// checked out, or a new one tracking origin's copy.
fn checkout(repo: &Path, branch: &str) -> Result<Worktree, String> {
    let _one_at_a_time = CREATING.lock().unwrap_or_else(|e| e.into_inner());
    git(repo, &["check-ref-format", "--branch", branch])
        .map_err(|_| format!("{branch} can't be used as a branch name."))?;
    let listed = git(repo, &["worktree", "list", "--porcelain"])?;
    if let Some((path, _, _)) = parse_worktrees(&listed)
        .into_iter()
        .find(|(path, on, _)| on.as_deref() == Some(branch) && Path::new(path).is_dir())
    {
        return Ok(Worktree {
            path,
            branch: branch.to_string(),
        });
    }
    let fetched = git(repo, &["fetch", "-q", "origin", branch]).is_ok();
    let parent = worktrees_folder(repo);
    let name = free_name(&folder_name(branch), |name| parent.join(name).exists());
    let path_text = parent.join(name).to_string_lossy().into_owned();
    let local = git(
        repo,
        &[
            "rev-parse",
            "--verify",
            "-q",
            &format!("refs/heads/{branch}"),
        ],
    )
    .is_ok();
    let remote = format!("origin/{branch}");
    let added = if local {
        git(repo, &["worktree", "add", &path_text, branch])
    } else if fetched {
        git(
            repo,
            &[
                "worktree", "add", "--track", "-b", branch, &path_text, &remote,
            ],
        )
    } else {
        return Err(format!("Couldn't find {branch} here or on origin."));
    };
    added.map_err(|error| format!("Couldn't create the worktree: {error}"))?;
    if local && fetched {
        let _ = git(
            Path::new(&path_text),
            &["merge", "-q", "--ff-only", &remote],
        );
    }
    Ok(Worktree {
        path: path_text,
        branch: branch.to_string(),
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
    fn reads_how_many_lines_changed() {
        assert_eq!(
            parse_shortstat(" 3 files changed, 184 insertions(+), 22 deletions(-)"),
            (184, 22)
        );
        assert_eq!(parse_shortstat(" 1 file changed, 1 deletion(-)"), (0, 1));
        assert_eq!(parse_shortstat(""), (0, 0));
    }

    #[test]
    fn reads_worktrees_and_their_branches() {
        let porcelain = "worktree C:/work/app\nHEAD 1\nbranch refs/heads/main\n\nworktree C:/work/app-wt/x\nHEAD 2\ndetached\nlocked Kept in Tenhand";
        assert_eq!(
            parse_worktrees(porcelain),
            vec![
                (r"C:\work\app".to_string(), Some("main".to_string()), false),
                (r"C:\work\app-wt\x".to_string(), None, true)
            ]
        );
    }

    #[test]
    fn adds_a_number_when_the_name_is_taken() {
        let taken = ["feat/x", "feat/x-2"];
        assert_eq!(free_name("feat/y", |n| taken.contains(&n)), "feat/y");
        assert_eq!(free_name("feat/x", |n| taken.contains(&n)), "feat/x-3");
    }

    #[test]
    fn finds_the_project_of_a_worktree() {
        let root = std::env::temp_dir().join(format!("tenhand-main-repo-{}", std::process::id()));
        let linked = |name: &str, git_dir: &str| {
            let folder = root.join(name);
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(folder.join(".git"), format!("gitdir: {git_dir}\n")).unwrap();
            main_repo(&folder)
        };
        let worktree = linked("tree", "C:/work/app/.git/worktrees/tree");
        let submodule = linked("module", "C:/work/app/.git/modules/module");
        std::fs::create_dir_all(root.join("repo/.git")).unwrap();
        let repo = main_repo(&root.join("repo"));
        std::fs::remove_dir_all(&root).unwrap();
        assert_eq!(worktree.as_deref(), Some(r"C:\work\app"));
        assert_eq!(submodule, None);
        assert_eq!(repo, None);
    }

    #[test]
    fn finds_the_project_of_a_deleted_claude_code_worktree() {
        let gone = |path: &str| main_repo(Path::new(path));
        assert_eq!(
            gone(r"C:\nowhere\app\.claude\worktrees\fox-1").as_deref(),
            Some(r"C:\nowhere\app")
        );
        assert_eq!(gone(r"C:\nowhere\app\src"), None);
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

        let (first, second) = std::thread::scope(|scope| {
            let a = scope.spawn(|| create(&repo, "feat/thing", "main").unwrap());
            let b = scope.spawn(|| create(&repo, "feat/thing", "main").unwrap());
            let mut made = [a.join().unwrap(), b.join().unwrap()];
            made.sort_by(|x, y| x.branch.cmp(&y.branch));
            let [first, second] = made;
            (first, second)
        });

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
        std::fs::write(Path::new(&first.path).join("a.txt"), "one\ntwo\n").unwrap();
        let listed = list(&repo).unwrap();
        assert_eq!(listed.len(), 3);
        assert!(listed[0].main);
        assert_eq!(listed[1].branch.as_deref(), Some("feat/thing"));
        assert_eq!((listed[1].ahead, listed[1].changed), (1, 1));
        assert_eq!(
            status(Path::new(&first.path), "main", Some("feat/thing")).unwrap(),
            WorktreeStatus {
                branch: Some("feat/thing".into()),
                base: "main".into(),
                ahead: 1,
                behind: 0
            }
        );
        git(Path::new(&second.path), &["switch", "-q", "-c", "fix/next"]).unwrap();
        assert_eq!(
            status(Path::new(&second.path), "feat/thing", Some("feat/thing-2"))
                .unwrap()
                .base,
            "main"
        );

        set_kept(&repo, &listed[1].path, true).unwrap();
        assert!(list(&repo).unwrap()[1].locked);
        set_kept(&repo, &listed[1].path, false).unwrap();
        assert!(!list(&repo).unwrap()[1].locked);
        assert!(remove(&repo, &listed[0].path, false).is_err());
        assert!(remove(&repo, &listed[1].path, false).is_err());
        remove(&repo, &listed[1].path, true).unwrap();
        assert!(!Path::new(&first.path).exists());
        assert_eq!(list(&repo).unwrap().len(), 2);
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn checks_out_a_pull_requests_branch() {
        let root =
            std::env::temp_dir().join(format!("tenhand-checkout-test-{}", std::process::id()));
        let origin = root.join("origin");
        std::fs::create_dir_all(&origin).unwrap();
        let commit = |dir: &Path, message: &str| {
            let args = [
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@t",
                "commit",
                "-q",
                "--allow-empty",
                "-m",
                message,
            ];
            git(dir, &args).unwrap();
        };
        git(&origin, &["init", "-q", "-b", "main"]).unwrap();
        commit(&origin, "init");
        git(&origin, &["switch", "-q", "-c", "feat/pr"]).unwrap();
        commit(&origin, "pr work");
        git(&origin, &["switch", "-q", "main"]).unwrap();
        let origin_text = origin.to_string_lossy().into_owned();
        git(&root, &["clone", "-q", &origin_text, "repo"]).unwrap();
        let repo = root.join("repo");

        let made = checkout(&repo, "feat/pr").unwrap();
        assert_eq!(made.branch, "feat/pr");
        assert!(Path::new(&made.path).ends_with("repo-wt/pr"));
        let head = git(Path::new(&made.path), &["log", "-1", "--format=%s"]).unwrap();
        assert_eq!(head, "pr work");
        let upstream = git(
            Path::new(&made.path),
            &["rev-parse", "--abbrev-ref", "@{u}"],
        )
        .unwrap();
        assert_eq!(upstream, "origin/feat/pr");

        let again = checkout(&repo, "feat/pr").unwrap();
        assert_eq!(Path::new(&again.path), Path::new(&made.path));

        let ahead = || list(&repo).unwrap()[1].ahead;
        assert_eq!(ahead(), 1);
        git(&repo, &["switch", "-q", "-c", "other", "origin/feat/pr"]).unwrap();
        assert_eq!(ahead(), 1, "compares with main, not with the open branch");

        git(&repo, &["branch", "fix/local"]).unwrap();
        let local = checkout(&repo, "fix/local").unwrap();
        assert!(Path::new(&local.path).ends_with("repo-wt/local"));
        assert!(checkout(&repo, "feat/missing").is_err());
        assert!(checkout(&repo, "bad..name").is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn cleans_up_after_a_merge_without_losing_work() {
        let root = std::env::temp_dir().join(format!("tenhand-clean-test-{}", std::process::id()));
        let repo = root.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        let commit = |dir: &Path, message: &str| {
            let args = [
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@t",
                "commit",
                "-q",
                "--allow-empty",
                "-m",
                message,
            ];
            git(dir, &args).unwrap();
        };
        git(&repo, &["init", "-q", "-b", "main"]).unwrap();
        commit(&repo, "init");

        let done = create(&repo, "feat/done", "main").unwrap();
        commit(Path::new(&done.path), "work");
        let head = git(Path::new(&done.path), &["rev-parse", "HEAD"]).unwrap();
        let cleaned = clean_merged(&repo, "feat/done", &head).unwrap();
        assert_eq!(
            cleaned.removed_worktree.as_deref(),
            Some(done.path.as_str())
        );
        assert!(cleaned.deleted_branch && cleaned.kept_branch.is_none());
        assert!(!Path::new(&done.path).exists());

        let dirty = create(&repo, "feat/dirty", "main").unwrap();
        let dirty_head = git(Path::new(&dirty.path), &["rev-parse", "HEAD"]).unwrap();
        std::fs::write(Path::new(&dirty.path).join("a.txt"), "x").unwrap();
        let kept = clean_merged(&repo, "feat/dirty", &dirty_head).unwrap();
        assert_eq!(kept.kept_worktree.as_deref(), Some("1 uncommitted file"));
        assert!(!kept.deleted_branch && Path::new(&dirty.path).exists());

        let ahead = create(&repo, "feat/ahead", "main").unwrap();
        let merged_head = git(Path::new(&ahead.path), &["rev-parse", "HEAD"]).unwrap();
        commit(Path::new(&ahead.path), "not in the pull request");
        git(&repo, &["worktree", "remove", &ahead.path]).unwrap();
        let ahead_kept = clean_merged(&repo, "feat/ahead", &merged_head).unwrap();
        assert_eq!(ahead_kept.removed_worktree, None);
        assert!(!ahead_kept.deleted_branch);
        assert!(
            ahead_kept
                .kept_branch
                .unwrap()
                .contains("weren't in the pull request")
        );

        let on_main = clean_merged(&repo, "main", &merged_head).unwrap();
        assert!(on_main.kept_branch.unwrap().contains("main folder"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn pulls_an_updated_branch_without_losing_work() {
        let root = std::env::temp_dir().join(format!("tenhand-pull-test-{}", std::process::id()));
        let repo = root.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        let commit = |dir: &Path, message: &str| {
            let args = [
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@t",
                "commit",
                "-q",
                "--allow-empty",
                "-m",
                message,
            ];
            git(dir, &args).unwrap();
            git(dir, &["rev-parse", "HEAD"]).unwrap()
        };
        git(&repo, &["init", "-q", "-b", "main"]).unwrap();
        commit(&repo, "init");

        let tree = create(&repo, "feat/a", "main").unwrap();
        let dir = Path::new(&tree.path);
        let old = commit(dir, "work");
        std::fs::write(dir.join("notes.txt"), "mine").unwrap();
        let new = commit(&repo, "main moved");
        let pulled = pull_updated(&repo, "feat/a", &old, &new).unwrap();
        assert!(pulled.moved && pulled.kept.is_none());
        assert_eq!(git(dir, &["rev-parse", "HEAD"]).unwrap(), new);
        assert!(dir.join("notes.txt").exists());

        let ahead = commit(dir, "not pushed");
        let kept = pull_updated(&repo, "feat/a", &new, &old).unwrap();
        assert!(!kept.moved && kept.kept.unwrap().contains("aren't on GitHub"));
        assert_eq!(git(dir, &["rev-parse", "HEAD"]).unwrap(), ahead);

        git(&repo, &["branch", "feat/b", &old]).unwrap();
        let moved = pull_updated(&repo, "feat/b", &old, &new).unwrap();
        assert!(moved.moved && moved.path.is_none());
        assert_eq!(git(&repo, &["rev-parse", "feat/b"]).unwrap(), new);

        let none = pull_updated(&repo, "feat/none", &old, &new).unwrap();
        assert_eq!(none, Pulled::default());
        let _ = std::fs::remove_dir_all(&root);
    }
}
