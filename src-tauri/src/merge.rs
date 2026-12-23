use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::review::root_of;
use crate::worktree::{changed_count, git, git_output, parse_worktrees};

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeCheck {
    branch: String,
    target: String,
    main_path: String,
    commits: u32,
    uncommitted: u32,
    main_uncommitted: u32,
    conflicts: Vec<String>,
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Merged {
    branch: String,
    target: String,
    main_path: String,
    folder: String,
    folder_removed: bool,
    left_behind: u32,
    before: String,
    after: String,
}

#[tauri::command(async)]
pub fn check_merge(path: String) -> Result<MergeCheck, String> {
    check(Path::new(&path))
}

#[tauri::command(async)]
pub fn merge_worktree(path: String) -> Result<Merged, String> {
    merge(Path::new(&path), &[])
}

#[tauri::command(async)]
pub fn undo_merge(merged: Merged) -> Result<(), String> {
    undo(&merged)
}

fn same_folder(a: &str, b: &str) -> bool {
    let plain = |path: &str| {
        path.replace('/', "\\")
            .trim_end_matches('\\')
            .to_lowercase()
    };
    plain(a) == plain(b)
}

/// `git merge-tree -z --name-only` prints the tree id, then each conflicted file, all NUL-separated.
fn parse_conflicts(out: &str) -> Vec<String> {
    let mut files: Vec<String> = Vec::new();
    for name in out.split('\0').skip(1).filter(|name| !name.is_empty()) {
        if !files.iter().any(|seen| seen == name) {
            files.push(name.to_string());
        }
    }
    files
}

pub(crate) fn conflicts(main: &Path, target: &str, branch: &str) -> Result<Vec<String>, String> {
    let output = git_output(
        main,
        &[
            "merge-tree",
            "--write-tree",
            "--name-only",
            "--no-messages",
            "-z",
            target,
            branch,
        ],
    )?;
    match output.status.code() {
        Some(0) => Ok(Vec::new()),
        Some(1) => Ok(parse_conflicts(&String::from_utf8_lossy(&output.stdout))),
        _ => Err(format!(
            "Couldn't check for conflicts: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )),
    }
}

fn check(path: &Path) -> Result<MergeCheck, String> {
    let root = root_of(path)?;
    let branch = git(&root, &["branch", "--show-current"])?;
    if branch.is_empty() {
        return Err("This folder isn't on a branch, so there's nothing to merge.".into());
    }
    let listed = parse_worktrees(&git(&root, &["worktree", "list", "--porcelain"])?);
    let Some((main_path, main_branch, _)) = listed.into_iter().next() else {
        return Err("Couldn't find your main checkout.".into());
    };
    if same_folder(&main_path, &root.to_string_lossy()) {
        return Err("This session runs in your main checkout, so there's nothing to merge.".into());
    }
    let target = main_branch
        .ok_or("Your main checkout isn't on a branch, so there's nothing to merge into.")?;
    let main = PathBuf::from(&main_path);
    let commits = git(
        &main,
        &["rev-list", "--count", &format!("{target}..{branch}")],
    )?
    .parse()
    .unwrap_or(0);
    Ok(MergeCheck {
        conflicts: conflicts(&main, &target, &branch)?,
        uncommitted: changed_count(&root)?,
        main_uncommitted: changed_count(&main)?,
        branch,
        target,
        main_path,
        commits,
    })
}

fn blocker(check: &MergeCheck) -> Option<String> {
    let files = |n: u32| format!("{n} {}", if n == 1 { "file" } else { "files" });
    let one = |n: u32, single: &str, many: &str| if n == 1 { single } else { many }.to_string();
    if check.commits == 0 && check.uncommitted > 0 {
        let n = check.uncommitted;
        Some(format!(
            "{} here {} committed yet.",
            files(n),
            one(n, "isn't", "aren't")
        ))
    } else if check.main_uncommitted > 0 {
        Some(format!(
            "{} has {} not committed. Commit or stash them first.",
            check.target,
            files(check.main_uncommitted)
        ))
    } else if !check.conflicts.is_empty() {
        let n = check.conflicts.len() as u32;
        Some(format!(
            "{} {} with {}.",
            files(n),
            one(n, "conflicts", "conflict"),
            check.target
        ))
    } else if check.commits == 0 {
        Some(format!(
            "There are no commits to merge into {}.",
            check.target
        ))
    } else {
        None
    }
}

fn merge(path: &Path, config: &[&str]) -> Result<Merged, String> {
    let root = root_of(path)?;
    let check = check(&root)?;
    if let Some(reason) = blocker(&check) {
        return Err(reason);
    }
    let main = PathBuf::from(&check.main_path);
    let before = git(&main, &["rev-parse", "HEAD"])?;
    let mut args: Vec<&str> = config.to_vec();
    args.extend(["merge", "--no-edit", &check.branch]);
    if let Err(error) = git(&main, &args) {
        let _ = git(&main, &["merge", "--abort"]);
        return Err(format!("Couldn't merge: {error}"));
    }
    let after = git(&main, &["rev-parse", "HEAD"])?;
    let folder = root.to_string_lossy().replace('/', "\\");
    let left_behind = changed_count(&root)?;
    let folder_removed = left_behind == 0 && git(&main, &["worktree", "remove", &folder]).is_ok();
    Ok(Merged {
        branch: check.branch,
        target: check.target,
        main_path: check.main_path,
        folder,
        folder_removed,
        left_behind,
        before,
        after,
    })
}

fn undo(merged: &Merged) -> Result<(), String> {
    let main = Path::new(&merged.main_path);
    if git(main, &["rev-parse", "HEAD"])? != merged.after {
        return Err(format!(
            "{} has moved on since the merge, so it can't be undone here.",
            merged.target
        ));
    }
    if changed_count(main)? > 0 {
        return Err(format!(
            "{} has changes that aren't committed. Commit or stash them first.",
            merged.target
        ));
    }
    git(main, &["reset", "--keep", &merged.before])?;
    if merged.folder_removed && !Path::new(&merged.folder).exists() {
        git(main, &["worktree", "add", &merged.folder, &merged.branch]).map_err(|error| {
            format!("The merge was undone, but the folder couldn't be made again: {error}")
        })?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const AUTHOR: &[&str] = &["-c", "user.name=t", "-c", "user.email=t@t"];

    fn commit(dir: &Path, message: &str) {
        git(dir, &["add", "-A"]).unwrap();
        let mut args = AUTHOR.to_vec();
        args.extend(["commit", "-q", "-m", message]);
        git(dir, &args).unwrap();
    }

    fn repo(name: &str) -> (PathBuf, PathBuf) {
        let root =
            std::env::temp_dir().join(format!("tenhand-merge-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let main = root.join("app");
        std::fs::create_dir_all(&main).unwrap();
        git(&main, &["init", "-q", "-b", "main"]).unwrap();
        std::fs::write(main.join("a.ts"), "one\n").unwrap();
        commit(&main, "init");
        let tree = root.join("app-wt").join("x");
        git(
            &main,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                "feat/x",
                &tree.to_string_lossy(),
                "main",
            ],
        )
        .unwrap();
        (main, tree)
    }

    #[test]
    fn reads_conflicted_files_once_each() {
        assert_eq!(
            parse_conflicts("abc123\0a.ts\0a.ts\0b.ts\0"),
            ["a.ts", "b.ts"]
        );
        assert!(parse_conflicts("abc123\0").is_empty());
    }

    #[test]
    fn merges_into_main_removes_the_folder_and_undoes() {
        let (main, tree) = repo("clean");
        assert_eq!(
            merge(&tree, AUTHOR).unwrap_err(),
            "There are no commits to merge into main."
        );
        std::fs::write(tree.join("b.ts"), "two\n").unwrap();
        assert_eq!(
            merge(&tree, AUTHOR).unwrap_err(),
            "1 file here isn't committed yet."
        );
        commit(&tree, "feat: b");

        let checked = check(&tree).unwrap();
        assert_eq!((checked.commits, checked.target.as_str()), (1, "main"));
        assert!(checked.conflicts.is_empty());

        let merged = merge(&tree, AUTHOR).unwrap();
        assert!(merged.folder_removed && !tree.exists());
        assert!(main.join("b.ts").exists());
        assert_eq!(
            git(&main, &["branch", "--list", "feat/x"]).unwrap(),
            "feat/x"
        );

        undo(&merged).unwrap();
        assert!(!main.join("b.ts").exists());
        assert!(tree.join("b.ts").exists());
        std::fs::remove_dir_all(main.parent().unwrap()).unwrap();
    }

    #[test]
    fn merges_past_files_left_behind_and_keeps_them() {
        let (main, tree) = repo("behind");
        std::fs::write(tree.join("b.ts"), "two\n").unwrap();
        commit(&tree, "feat: b");
        std::fs::write(tree.join("a.ts"), "edited\n").unwrap();
        std::fs::create_dir_all(tree.join("notes")).unwrap();
        std::fs::write(tree.join("notes/one.md"), "1\n").unwrap();
        std::fs::write(tree.join("notes/two.md"), "2\n").unwrap();
        git(&tree, &["config", "status.showUntrackedFiles", "no"]).unwrap();
        assert_eq!(check(&tree).unwrap().uncommitted, 3);

        let merged = merge(&tree, AUTHOR).unwrap();
        assert_eq!((merged.left_behind, merged.folder_removed), (3, false));
        assert!(main.join("b.ts").exists() && !main.join("notes").exists());
        assert_eq!(
            std::fs::read_to_string(main.join("a.ts")).unwrap().trim(),
            "one"
        );
        assert_eq!(
            std::fs::read_to_string(tree.join("a.ts")).unwrap(),
            "edited\n"
        );
        assert!(tree.join("notes/two.md").exists());

        undo(&merged).unwrap();
        assert!(!main.join("b.ts").exists() && tree.join("notes/one.md").exists());
        std::fs::remove_dir_all(main.parent().unwrap()).unwrap();
    }

    #[test]
    fn finds_conflicts_and_refuses_to_merge() {
        let (main, tree) = repo("conflict");
        std::fs::write(tree.join("a.ts"), "mine\n").unwrap();
        commit(&tree, "feat: mine");
        std::fs::write(main.join("a.ts"), "theirs\n").unwrap();
        commit(&main, "fix: theirs");

        assert_eq!(check(&tree).unwrap().conflicts, ["a.ts"]);
        assert_eq!(
            merge(&tree, AUTHOR).unwrap_err(),
            "1 file conflicts with main."
        );
        assert_eq!(changed_count(&main).unwrap(), 0);
        assert!(check(&main).is_err());
        std::fs::remove_dir_all(main.parent().unwrap()).unwrap();
    }
}
