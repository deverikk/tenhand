use std::collections::HashMap;
use std::path::Path;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::Database;
use crate::merge::conflicts;
use crate::pull_conflicts::merge_in_progress;
use crate::review::root_of;
use crate::session_pulls::merged_heads;
use crate::worktree::{changed_count, git, git_quiet, main_ref, parse_counts};

/// How long a look at the remote counts for the sessions that share a repository.
const FRESH: Duration = Duration::from_secs(120);

static LOOKED: LazyLock<Mutex<HashMap<String, Instant>>> = LazyLock::new(Mutex::default);

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncState {
    branch: String,
    /// "GitHub", or the remote's own name. None without a remote.
    remote: Option<String>,
    /// Whether the remote has this branch.
    pushed: bool,
    to_push: u32,
    to_pull: u32,
    /// The project's main branch. None on that branch itself.
    main: Option<String>,
    behind_main: u32,
    /// Whether main already has everything on it.
    empty: bool,
    /// Whether a merged pull request has all of its commits.
    merged: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SyncError {
    /// The remote has commits this branch doesn't.
    Behind,
    Protected {
        text: String,
    },
    Denied {
        text: String,
    },
    Unreachable {
        text: String,
    },
    Uncommitted,
    Conflicts {
        from: String,
        files: Vec<String>,
    },
    Other {
        text: String,
    },
}

impl From<String> for SyncError {
    fn from(text: String) -> Self {
        SyncError::Other { text }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Brought {
    from: String,
    commits: u32,
    before: String,
    after: String,
}

/// How the folder's branch stands against its remote and main. None outside a branch.
#[tauri::command(async)]
pub fn sync_state(path: String, database: State<'_, Database>) -> Option<SyncState> {
    let root = root_of(Path::new(&path)).ok()?;
    let now = state(&root)?;
    let heads = merged_heads(&database.lock(), &now.branch).unwrap_or_default();
    Some(SyncState {
        merged: in_one_of(&root, &heads),
        ..now
    })
}

/// A squash merge leaves the branch's own commits out of main, so only the pull request can tell.
fn in_one_of(root: &Path, heads: &[String]) -> bool {
    heads
        .iter()
        .any(|head| git(root, &["merge-base", "--is-ancestor", "HEAD", head]).is_ok())
}

/// Asks the remote what's new, without changing any branch. Skips it when that was done a moment
/// ago, unless `now`.
#[tauri::command(async)]
pub fn sync_look(path: String, now: bool) -> Result<(), SyncError> {
    let root = root_of(Path::new(&path))?;
    let shared = git(
        &root,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?;
    {
        let mut looked = LOOKED.lock().unwrap_or_else(|e| e.into_inner());
        if !now && looked.get(&shared).is_some_and(|at| at.elapsed() < FRESH) {
            return Ok(());
        }
        looked.insert(shared, Instant::now());
    }
    look(&root)
}

#[tauri::command(async)]
pub fn sync_push(path: String) -> Result<(), SyncError> {
    push(&root_of(Path::new(&path))?)
}

#[tauri::command(async)]
pub fn sync_pull(path: String) -> Result<Brought, SyncError> {
    let root = root_of(Path::new(&path))?;
    look(&root)?;
    pull(&root, &[])
}

/// Merges the project's main branch into this one.
#[tauri::command(async)]
pub fn sync_update(path: String) -> Result<Brought, SyncError> {
    let root = root_of(Path::new(&path))?;
    if remote_of(&root, &branch_of(&root)?).is_some() {
        look(&root)?;
    }
    update(&root, &[])
}

#[tauri::command(async)]
pub fn sync_undo(path: String, brought: Brought) -> Result<(), String> {
    undo(&root_of(Path::new(&path))?, &brought)
}

fn branch_of(root: &Path) -> Result<String, String> {
    let branch = git(root, &["branch", "--show-current"])?;
    if branch.is_empty() {
        return Err("This folder isn't on a branch.".into());
    }
    Ok(branch)
}

pub(crate) fn remote_of(root: &Path, branch: &str) -> Option<String> {
    let listed = git(root, &["remote"]).ok()?;
    let has = |name: &str| listed.lines().any(|line| line == name);
    let own = git(root, &["config", &format!("branch.{branch}.remote")]).unwrap_or_default();
    [own.as_str(), "origin"]
        .into_iter()
        .find(|name| has(name))
        .or_else(|| listed.lines().next())
        .map(str::to_string)
}

/// The remote's copy under the same name. A branch made from origin/main follows that one, which
/// isn't its copy.
fn theirs(root: &Path, branch: &str) -> Option<String> {
    let copy = format!("refs/remotes/{}/{branch}", remote_of(root, branch)?);
    exists(root, &copy).then_some(copy)
}

fn exists(root: &Path, name: &str) -> bool {
    git(root, &["rev-parse", "--verify", "--quiet", name]).is_ok()
}

fn short(name: &str) -> &str {
    name.trim_start_matches("refs/remotes/")
        .trim_start_matches("refs/heads/")
}

fn between(root: &Path, other: &str) -> (u32, u32) {
    let range = format!("HEAD...{other}");
    git(root, &["rev-list", "--left-right", "--count", &range])
        .map(|counts| parse_counts(&counts))
        .unwrap_or_default()
}

/// What finished work ends up in, whichever branch the project's folder is on.
pub(crate) fn main_branch(root: &Path) -> Option<String> {
    main_of(root, "").map(|found| short(&found).to_string())
}

/// The remote's main branch, or the local one when that is ahead of it.
fn main_of(root: &Path, branch: &str) -> Option<String> {
    let remote = remote_of(root, branch);
    let on_remote = remote.as_ref().and_then(|remote| {
        let head = format!("refs/remotes/{remote}/HEAD");
        git(root, &["symbolic-ref", "--quiet", &head]).ok()
    });
    let found = match on_remote {
        Some(theirs) => {
            let name = theirs.strip_prefix(&format!("refs/remotes/{}/", remote?))?;
            let local = format!("refs/heads/{name}");
            let ahead = exists(root, &local)
                && git(root, &["merge-base", "--is-ancestor", &theirs, &local]).is_ok();
            if ahead { local } else { theirs }
        }
        None => main_ref(root)?,
    };
    let own = [format!("refs/heads/{branch}"), branch.to_string()];
    let same_name =
        remote_of(root, branch).is_some_and(|remote| short(&found) == format!("{remote}/{branch}"));
    (!own.contains(&found) && !same_name).then_some(found)
}

fn state(root: &Path) -> Option<SyncState> {
    let branch = branch_of(root).ok()?;
    if !exists(root, "HEAD") {
        return None;
    }
    let remote = remote_of(root, &branch);
    let copy = theirs(root, &branch);
    let main = main_of(root, &branch);
    let (to_push, to_pull) = copy
        .as_deref()
        .map(|copy| between(root, copy))
        .unwrap_or_default();
    let (own, behind_main) = main
        .as_deref()
        .map(|main| between(root, main))
        .unwrap_or_default();
    Some(SyncState {
        pushed: copy.is_some(),
        to_push,
        to_pull,
        behind_main,
        empty: main.is_some() && own == 0,
        main: main.map(|main| {
            let own = format!("refs/remotes/{}/", remote.as_deref().unwrap_or_default());
            short(main.strip_prefix(&own).unwrap_or(&main)).to_string()
        }),
        remote: remote.map(|name| {
            let url = git(root, &["remote", "get-url", &name]).unwrap_or_default();
            if url.contains("github.com") {
                "GitHub".into()
            } else {
                name
            }
        }),
        branch,
        merged: false,
    })
}

fn look(root: &Path) -> Result<(), SyncError> {
    let Some(remote) = remote_of(root, &branch_of(root)?) else {
        return Ok(());
    };
    git_quiet(root, &["fetch", "--quiet", &remote])
        .map(drop)
        .map_err(refused)
}

fn push(root: &Path) -> Result<(), SyncError> {
    let branch = branch_of(root)?;
    let remote = remote_of(root, &branch)
        .ok_or_else(|| "This project has no remote to push to.".to_string())?;
    let name = format!("refs/heads/{branch}");
    git_quiet(
        root,
        &["push", "--quiet", "-u", &remote, &format!("{name}:{name}")],
    )
    .map(drop)
    .map_err(refused)
}

pub(crate) fn refused(text: String) -> SyncError {
    let has = |words: &[&str]| words.iter().any(|word| text.contains(word));
    if has(&["protected branch", "GH006", "GH013"]) {
        SyncError::Protected { text }
    } else if has(&["non-fast-forward", "fetch first"]) {
        SyncError::Behind
    } else if has(&[
        "Permission to",
        "Permission denied",
        "error: 403",
        "Authentication failed",
        "could not read Username",
        "Repository not found",
    ]) {
        SyncError::Denied { text }
    } else if has(&[
        "Could not resolve host",
        "Failed to connect",
        "Couldn't connect",
        "Connection timed out",
        "unable to access",
    ]) {
        SyncError::Unreachable { text }
    } else {
        SyncError::Other { text }
    }
}

fn pull(root: &Path, config: &[&str]) -> Result<Brought, SyncError> {
    let branch = branch_of(root)?;
    let copy = theirs(root, &branch).ok_or_else(|| {
        "This branch isn't on the remote yet, so there's nothing to pull.".to_string()
    })?;
    bring_in(root, &copy, config)
}

fn update(root: &Path, config: &[&str]) -> Result<Brought, SyncError> {
    let main = main_of(root, &branch_of(root)?)
        .ok_or_else(|| "Couldn't find this project's main branch.".to_string())?;
    bring_in(root, &main, config)
}

/// Merges `from` into the branch. Clashes are found on the side first, so the folder is never left
/// half merged.
fn bring_in(root: &Path, from: &str, config: &[&str]) -> Result<Brought, SyncError> {
    if merge_in_progress(root) {
        return Err("A merge isn't finished here. Finish it first."
            .to_string()
            .into());
    }
    let before = git(root, &["rev-parse", "HEAD"])?;
    let (ours, commits) = between(root, from);
    let mut args = config.to_vec();
    if ours == 0 {
        args.extend(["merge", "--quiet", "--ff-only", from]);
    } else {
        let files = conflicts(root, "HEAD", from)?;
        if !files.is_empty() {
            return Err(SyncError::Conflicts {
                from: short(from).to_string(),
                files,
            });
        }
        // Only a merge on a clean folder can be taken back whole when a hook stops it.
        if commits > 0 && changed_count(root)? > 0 {
            return Err(SyncError::Uncommitted);
        }
        args.extend(["merge", "--quiet", "--no-edit", from]);
    }
    if let Err(error) = git(root, &args) {
        if merge_in_progress(root) {
            let _ = git(root, &["merge", "--abort"]);
        }
        return Err(if error.contains("would be overwritten") {
            SyncError::Uncommitted
        } else {
            error.into()
        });
    }
    Ok(Brought {
        from: short(from).to_string(),
        commits,
        before,
        after: git(root, &["rev-parse", "HEAD"])?,
    })
}

fn undo(root: &Path, brought: &Brought) -> Result<(), String> {
    if git(root, &["rev-parse", "HEAD"])? != brought.after {
        return Err("There are newer commits, so this can't be undone here.".into());
    }
    git(root, &["reset", "--quiet", "--keep", &brought.before])
        .map(drop)
        .map_err(|_| {
            "Uncommitted changes touch the same files, so this can't be undone here.".into()
        })
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    const AUTHOR: &[&str] = &["-c", "user.name=t", "-c", "user.email=t@t"];

    /// Two clones of one remote.
    struct Clones {
        base: PathBuf,
        mine: PathBuf,
        other: PathBuf,
    }

    impl Clones {
        fn new(name: &str) -> Self {
            let base =
                std::env::temp_dir().join(format!("tenhand-sync-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&base);
            std::fs::create_dir_all(&base).unwrap();
            git(&base, &["init", "-q", "--bare", "-b", "main", "hub.git"]).unwrap();
            let (mine, other) = (base.join("mine"), base.join("other"));
            git(&base, &["clone", "-q", "hub.git", "other"]).unwrap();
            let clones = Self { base, mine, other };
            commit(&clones.other, "a.ts", "one\n");
            push(&clones.other).unwrap();
            git(&clones.base, &["clone", "-q", "hub.git", "mine"]).unwrap();
            clones
        }
    }

    impl Drop for Clones {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.base);
        }
    }

    fn commit(root: &Path, file: &str, text: &str) {
        std::fs::write(root.join(file), text).unwrap();
        git(root, &["add", "-A"]).unwrap();
        let mut args = AUTHOR.to_vec();
        args.extend(["commit", "-q", "-m", "chore: change"]);
        git(root, &args).unwrap();
    }

    fn counts(root: &Path) -> (bool, u32, u32, u32) {
        let now = state(root).unwrap();
        (now.pushed, now.to_push, now.to_pull, now.behind_main)
    }

    #[test]
    fn pushes_and_pulls_a_branch() {
        let c = Clones::new("push");
        assert_eq!(state(&c.mine).unwrap().main, None);
        assert!(!state(&c.mine).unwrap().empty);
        commit(&c.mine, "b.ts", "mine\n");
        assert_eq!(counts(&c.mine), (true, 1, 0, 0));

        commit(&c.other, "c.ts", "theirs\n");
        push(&c.other).unwrap();
        assert_eq!(push(&c.mine), Err(SyncError::Behind));
        look(&c.mine).unwrap();
        assert_eq!(counts(&c.mine), (true, 1, 1, 0));

        let brought = pull(&c.mine, AUTHOR).unwrap();
        assert_eq!((brought.commits, brought.from.as_str()), (1, "origin/main"));
        push(&c.mine).unwrap();
        assert_eq!(counts(&c.mine), (true, 0, 0, 0));
        look(&c.other).unwrap();
        pull(&c.other, &[]).unwrap();
        assert!(c.other.join("b.ts").exists());
    }

    #[test]
    fn a_branch_made_from_main_is_not_pushed_until_it_is() {
        let c = Clones::new("new-branch");
        git(&c.mine, &["switch", "-q", "-c", "feat/x", "origin/main"]).unwrap();
        assert!(state(&c.mine).unwrap().empty);
        commit(&c.mine, "b.ts", "mine\n");
        assert!(!state(&c.mine).unwrap().empty);
        assert_eq!(counts(&c.mine), (false, 0, 0, 0));
        push(&c.mine).unwrap();
        assert_eq!(counts(&c.mine), (true, 0, 0, 0));
        assert!(!exists(&c.other, "refs/remotes/origin/feat/x"));

        commit(&c.other, "c.ts", "theirs\n");
        push(&c.other).unwrap();
        look(&c.mine).unwrap();
        assert_eq!(counts(&c.mine), (true, 0, 0, 1));
        assert_eq!(state(&c.mine).unwrap().main.as_deref(), Some("main"));
        std::fs::write(c.mine.join("b.ts"), "not committed\n").unwrap();
        assert_eq!(update(&c.mine, AUTHOR), Err(SyncError::Uncommitted));
        git(&c.mine, &["checkout", "-q", "b.ts"]).unwrap();

        let brought = update(&c.mine, AUTHOR).unwrap();
        assert!(c.mine.join("c.ts").exists());
        undo(&c.mine, &brought).unwrap();
        assert!(!c.mine.join("c.ts").exists() && c.mine.join("b.ts").exists());
        update(&c.mine, AUTHOR).unwrap();
        commit(&c.mine, "d.ts", "later\n");
        assert!(undo(&c.mine, &brought).is_err());
    }

    #[test]
    fn tells_a_merged_branch_from_one_with_newer_commits() {
        let c = Clones::new("merged");
        git(&c.mine, &["switch", "-q", "-c", "feat/x"]).unwrap();
        commit(&c.mine, "b.ts", "mine\n");
        let head = git(&c.mine, &["rev-parse", "HEAD"]).unwrap();
        let unknown = "1".repeat(40);
        assert!(!in_one_of(&c.mine, &[]));
        assert!(!in_one_of(&c.mine, std::slice::from_ref(&unknown)));
        assert!(in_one_of(&c.mine, &[unknown, head.clone()]));

        commit(&c.mine, "c.ts", "newer\n");
        assert!(!in_one_of(&c.mine, std::slice::from_ref(&head)));
        let newer = git(&c.mine, &["rev-parse", "HEAD"]).unwrap();
        git(&c.mine, &["reset", "-q", "--hard", &head]).unwrap();
        assert!(in_one_of(&c.mine, &[newer]));
    }

    #[test]
    fn a_clash_changes_nothing() {
        let c = Clones::new("clash");
        commit(&c.mine, "a.ts", "mine\n");
        commit(&c.other, "a.ts", "theirs\n");
        push(&c.other).unwrap();
        look(&c.mine).unwrap();
        let clash = SyncError::Conflicts {
            from: "origin/main".into(),
            files: vec!["a.ts".into()],
        };
        assert_eq!(pull(&c.mine, AUTHOR), Err(clash));
        assert_eq!(
            std::fs::read_to_string(c.mine.join("a.ts")).unwrap(),
            "mine\n"
        );
        assert_eq!(git(&c.mine, &["status", "--porcelain"]).unwrap(), "");
    }

    #[test]
    fn tells_why_a_push_was_refused() {
        let kind = |text: &str| refused(text.to_string());
        assert!(matches!(
            kind("remote: error: GH006: Protected branch update failed"),
            SyncError::Protected { .. }
        ));
        assert!(matches!(
            kind("fatal: unable to access 'https://x/': Could not resolve host: x"),
            SyncError::Unreachable { .. }
        ));
        assert!(matches!(
            kind("fatal: unable to access 'https://x/': The requested URL returned error: 403"),
            SyncError::Denied { .. }
        ));
        assert_eq!(kind("! [rejected] a -> a (fetch first)"), SyncError::Behind);
    }
}
