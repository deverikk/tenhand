//! Throws a task's worktree away so its agent can begin again, with a copy of the work if asked.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use crate::worktree::{changed_count, free_name, git, git_fed, parse_worktrees, remove};

#[tauri::command]
pub async fn branch_copy_name(repo: String, branch: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || copy_name(Path::new(&repo), &branch))
        .await
        .map_err(|error| error.to_string())?
}

/// Returns the branch name the next try can take.
#[tauri::command]
pub async fn throw_away_worktree(
    repo: String,
    path: String,
    branch: String,
    copy: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        throw_away(Path::new(&repo), &path, &branch, copy.as_deref())
    })
    .await
    .map_err(|error| error.to_string())?
}

fn commit_of(repo: &Path, name: &str) -> Option<String> {
    let commit = format!("{name}^{{commit}}");
    git(repo, &["rev-parse", "--verify", "-q", &commit]).ok()
}

fn local(branch: &str) -> String {
    format!("refs/heads/{branch}")
}

fn copy_name(repo: &Path, branch: &str) -> Result<String, String> {
    git(repo, &["rev-parse", "--git-dir"])?;
    Ok((1..)
        .map(|n| format!("{branch}-{n}"))
        .find(|name| commit_of(repo, &local(name)).is_none())
        .unwrap())
}

fn temp_path(name: &str) -> PathBuf {
    static MADE: AtomicU32 = AtomicU32::new(0);
    let count = MADE.fetch_add(1, Ordering::Relaxed);
    std::env::temp_dir().join(format!("{name}-{}-{count}", std::process::id()))
}

/// The worktree's last commit, with whatever isn't committed yet in one more on top.
fn everything_in(worktree: &Path) -> Result<String, String> {
    let head = git(worktree, &["rev-parse", "HEAD"])?;
    if changed_count(worktree)? == 0 {
        return Ok(head);
    }
    let index = temp_path("tenhand-copy");
    let run = |args: &[&str]| {
        git_fed(worktree, Some(&index), args, Vec::new())
            .map(|out| String::from_utf8_lossy(&out).trim().to_string())
    };
    let tree = run(&["read-tree", "HEAD"])
        .and_then(|_| run(&["add", "-A"]))
        .and_then(|_| run(&["write-tree"]));
    let _ = std::fs::remove_file(&index);
    let message = "Keep work that wasn't committed";
    git(
        worktree,
        &["commit-tree", &tree?, "-p", &head, "-m", message],
    )
}

fn throw_away(repo: &Path, path: &str, branch: &str, copy: Option<&str>) -> Result<String, String> {
    let same = |other: &str| other.eq_ignore_ascii_case(path.trim_end_matches('\\'));
    let worktrees =
        || git(repo, &["worktree", "list", "--porcelain"]).map(|listed| parse_worktrees(&listed));
    let before = worktrees()?;
    let listed = before.iter().find(|(other, _, _)| same(other));
    if listed.is_some_and(|(_, _, locked)| *locked) {
        return Err("You chose to keep its worktree. Stop keeping it in Worktrees first.".into());
    }
    let there = listed.is_some() && Path::new(path).is_dir();

    let mut kept = None;
    if let Some(copy) = copy {
        kept = if there {
            Some(everything_in(Path::new(path)))
        } else {
            commit_of(repo, &local(branch)).map(Ok)
        }
        .transpose()
        .map_err(|error| format!("Couldn't keep a copy of the branch: {error}"))?;
        if let Some(commit) = &kept {
            git(repo, &["branch", "--no-track", copy, commit])
                .map_err(|error| format!("Couldn't keep a copy of the branch: {error}"))?;
        }
    }

    if there {
        // A program with the folder open can leave it behind empty; the next try gets a new one.
        if let Err(error) = remove(repo, path, true)
            && worktrees()?.iter().any(|(other, _, _)| same(other))
        {
            return Err(error);
        }
    } else if listed.is_some() {
        git(repo, &["worktree", "prune"])?;
    }

    let name = local(branch);
    let elsewhere = worktrees()?
        .iter()
        .any(|(_, on, _)| on.as_deref() == Some(branch));
    let copied =
        |commit: &String| git(repo, &["merge-base", "--is-ancestor", &name, commit]).is_ok();
    if !elsewhere
        && commit_of(repo, &name).is_some()
        && (copy.is_none() || kept.as_ref().is_some_and(copied))
    {
        git(repo, &["branch", "-D", branch])?;
    }
    // A pushed branch still holds the old commits, so new work can't go there.
    Ok(free_name(branch, |name| {
        commit_of(repo, &local(name)).is_some()
            || commit_of(repo, &format!("refs/remotes/origin/{name}")).is_some()
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Project {
        root: PathBuf,
        repo: PathBuf,
        tree: String,
    }

    impl Drop for Project {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.root).ok();
        }
    }

    /// A task's worktree with one commit, one changed file and one new file.
    fn project() -> Project {
        let root = temp_path("tenhand-over");
        let repo = root.join("app");
        std::fs::create_dir_all(&repo).unwrap();
        git(&repo, &["init", "-q", "-b", "main"]).unwrap();
        git(&repo, &["config", "user.name", "t"]).unwrap();
        git(&repo, &["config", "user.email", "t@t"]).unwrap();
        std::fs::write(repo.join("a.txt"), "one\n").unwrap();
        git(&repo, &["add", "-A"]).unwrap();
        git(&repo, &["commit", "-q", "-m", "init"]).unwrap();
        let tree = root.join("app-wt").join("pdf");
        let tree = tree.to_string_lossy().into_owned();
        git(
            &repo,
            &["worktree", "add", "-q", "-b", "feat/pdf", &tree, "main"],
        )
        .unwrap();
        let folder = Path::new(&tree);
        std::fs::write(folder.join("b.txt"), "committed\n").unwrap();
        git(folder, &["add", "-A"]).unwrap();
        git(folder, &["commit", "-q", "-m", "work"]).unwrap();
        std::fs::write(folder.join("a.txt"), "two\n").unwrap();
        std::fs::write(folder.join("c.txt"), "new\n").unwrap();
        Project { root, repo, tree }
    }

    #[test]
    fn the_copy_has_committed_and_uncommitted_work() {
        let Project { repo, tree, .. } = &project();
        let copy = copy_name(repo, "feat/pdf").unwrap();
        assert_eq!(copy, "feat/pdf-1");
        let next = throw_away(repo, tree, "feat/pdf", Some(&copy)).unwrap();

        assert_eq!(next, "feat/pdf");
        assert!(!Path::new(tree).exists());
        assert!(commit_of(repo, "refs/heads/feat/pdf").is_none());
        let read = |file: &str| git(repo, &["show", &format!("feat/pdf-1:{file}")]).unwrap();
        assert_eq!(
            [read("a.txt"), read("b.txt"), read("c.txt")],
            ["two", "committed", "new"]
        );
        assert_eq!(copy_name(repo, "feat/pdf").unwrap(), "feat/pdf-2");
    }

    #[test]
    fn without_a_copy_the_branch_goes_too() {
        let Project { repo, tree, .. } = &project();
        throw_away(repo, tree, "feat/pdf", None).unwrap();
        assert_eq!(
            git(repo, &["branch", "--format=%(refname:short)"]).unwrap(),
            "main"
        );
    }

    #[test]
    fn a_pushed_branch_isnt_used_again() {
        let Project { repo, tree, .. } = &project();
        git(
            repo,
            &["update-ref", "refs/remotes/origin/feat/pdf", "feat/pdf"],
        )
        .unwrap();
        assert_eq!(
            throw_away(repo, tree, "feat/pdf", None).unwrap(),
            "feat/pdf-2"
        );
    }

    #[test]
    fn keeps_a_branch_whose_commits_arent_in_the_copy() {
        let Project { repo, tree, .. } = &project();
        let folder = Path::new(tree);
        git(folder, &["switch", "-q", "-f", "-c", "try", "main"]).unwrap();
        let next = throw_away(repo, tree, "feat/pdf", Some("feat/pdf-1")).unwrap();
        assert!(commit_of(repo, "refs/heads/feat/pdf").is_some());
        assert_eq!(next, "feat/pdf-2");
    }

    #[test]
    fn leaves_a_kept_worktree_and_the_main_checkout_alone() {
        let Project { repo, tree, .. } = &project();
        git(repo, &["worktree", "lock", tree]).unwrap();
        assert!(throw_away(repo, tree, "feat/pdf", Some("feat/pdf-1")).is_err());
        assert!(Path::new(tree).join("c.txt").exists());
        assert!(commit_of(repo, "refs/heads/feat/pdf-1").is_none());

        let main = repo.to_string_lossy();
        assert!(throw_away(repo, &main, "main", None).is_err());
        assert!(repo.join("a.txt").exists());
    }

    #[test]
    fn copies_the_branch_of_a_worktree_that_is_gone() {
        let Project { repo, tree, .. } = &project();
        std::fs::remove_dir_all(tree).unwrap();
        let next = throw_away(repo, tree, "feat/pdf", Some("feat/pdf-1")).unwrap();
        assert_eq!(next, "feat/pdf");
        assert_eq!(
            git(repo, &["show", "feat/pdf-1:b.txt"]).unwrap(),
            "committed"
        );
    }
}
