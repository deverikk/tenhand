use std::path::{Component, Path, PathBuf};

use serde::Serialize;

use crate::pull_conflicts::merge_in_progress;
use crate::review::root_of;
use crate::worktree::{git, git_bytes, git_output};

/// Bigger than git's usual 7 so markers already in a file can't be mistaken for these.
pub const MARKER_SIZE: usize = 23;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorFile {
    pub path: String,
    pub kind: String,
    /// Still conflicted in git's index.
    pub open: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeFiles {
    pub files: Vec<EditorFile>,
    /// Files the merge changed without a conflict.
    pub clean: Vec<String>,
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sides {
    pub base: Option<String>,
    pub ours: Option<String>,
    pub theirs: Option<String>,
    /// git's merge of the three in diff3 style, with markers of `MARKER_SIZE`.
    pub merged: Option<String>,
    /// The file in the worktree now, which is where someone else's resolution shows up.
    pub worktree: Option<String>,
    pub binary: bool,
}

/// Merges `origin/<base>` into the worktree's branch so its conflicts can be resolved there. Returns whether it
/// stopped with conflicts; a clean merge is committed straight away.
#[tauri::command(async)]
pub fn start_merge(path: String, base: String) -> Result<bool, String> {
    let root = root_of(Path::new(&path))?;
    if merge_in_progress(&root) {
        return Ok(true);
    }
    git(&root, &["check-ref-format", "--branch", &base])
        .map_err(|_| format!("{base} isn't a branch name."))?;
    let dirty = git(&root, &["status", "--porcelain", "--untracked-files=no"])?;
    if !dirty.is_empty() {
        return Err("The worktree has uncommitted changes. Commit or stash them first.".into());
    }
    let tracking = format!("refs/remotes/origin/{base}");
    git(
        &root,
        &[
            "fetch",
            "--no-tags",
            "--quiet",
            "origin",
            &format!("+refs/heads/{base}:{tracking}"),
        ],
    )
    .map_err(|error| format!("Couldn't fetch {base}: {error}"))?;
    let output = git_output(&root, &["merge", "--no-edit", &format!("origin/{base}")])?;
    if output.status.success() {
        return Ok(false);
    }
    if merge_in_progress(&root) {
        return Ok(true);
    }
    Err(format!(
        "Couldn't merge {base}: {}",
        String::from_utf8_lossy(&output.stderr).trim()
    ))
}

/// The files of the merge in progress: those that conflicted (open or settled) and those that merged cleanly.
#[tauri::command(async)]
pub fn merge_files(path: String) -> Result<Option<MergeFiles>, String> {
    let root = root_of(Path::new(&path))?;
    if !merge_in_progress(&root) {
        return Ok(None);
    }
    let output = git_output(
        &root,
        &["merge-tree", "--write-tree", "-z", "HEAD", "MERGE_HEAD"],
    )?;
    let conflicted =
        crate::pull_conflicts::conflicted_files(&String::from_utf8_lossy(&output.stdout));
    let open = unmerged_paths(&root)?;
    let files: Vec<EditorFile> = conflicted
        .into_iter()
        .map(|(path, kind)| EditorFile {
            open: open.contains(&path),
            path,
            kind,
        })
        .collect();
    let staged = git(&root, &["diff", "--cached", "--name-only", "-z", "HEAD"])?;
    let clean = staged
        .split('\0')
        .filter(|path| !path.is_empty() && !files.iter().any(|file| file.path == *path))
        .map(str::to_string)
        .collect();
    Ok(Some(MergeFiles { files, clean }))
}

/// A conflicted file's three versions and git's merge of them.
#[tauri::command(async)]
pub fn conflict_sides(path: String, file: String) -> Result<Sides, String> {
    let root = root_of(Path::new(&path))?;
    let target = inside(&root, &file)?;
    let mut ids: [Option<String>; 3] = [None, None, None];
    let listed = git(&root, &["ls-files", "-u", "-z", "--", &file])?;
    for entry in listed.split('\0').filter(|entry| !entry.is_empty()) {
        let Some((meta, _)) = entry.split_once('\t') else {
            continue;
        };
        let mut parts = meta.split(' ');
        let (_, oid, stage) = (parts.next(), parts.next(), parts.next());
        if let (Some(oid), Some(Ok(stage @ 1..=3))) = (oid, stage.map(str::parse::<usize>)) {
            ids[stage - 1] = Some(oid.to_string());
        }
    }
    let read = |id: &Option<String>| {
        id.as_ref()
            .and_then(|id| git_bytes(&root, &["cat-file", "blob", id]).ok())
    };
    let [base, ours, theirs] = [read(&ids[0]), read(&ids[1]), read(&ids[2])];
    let worktree = std::fs::read(&target).ok();
    let binary = [&base, &ours, &theirs, &worktree]
        .into_iter()
        .flatten()
        .any(|bytes| bytes.contains(&0));
    if binary {
        return Ok(Sides {
            binary: true,
            ..Sides::default()
        });
    }
    let merged = match (&ids[1], &ids[2]) {
        (Some(ours), Some(theirs)) => {
            const EMPTY_BLOB: &str = "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391";
            let base = ids[0].as_deref().unwrap_or(EMPTY_BLOB);
            let size = format!("--marker-size={MARKER_SIZE}");
            let output = git_output(
                &root,
                &[
                    "merge-file",
                    "-p",
                    "--diff3",
                    "--object-id",
                    &size,
                    "-L",
                    "ours",
                    "-L",
                    "base",
                    "-L",
                    "theirs",
                    ours,
                    base,
                    theirs,
                ],
            )?;
            // merge-file exits with the number of conflicts, so only a negative code is a failure.
            match output.status.code() {
                Some(code) if code >= 0 => {
                    Some(String::from_utf8_lossy(&output.stdout).into_owned())
                }
                _ => {
                    return Err(format!(
                        "Couldn't merge {file}: {}",
                        String::from_utf8_lossy(&output.stderr).trim()
                    ));
                }
            }
        }
        _ => None,
    };
    let text =
        |bytes: Option<Vec<u8>>| bytes.map(|bytes| String::from_utf8_lossy(&bytes).into_owned());
    Ok(Sides {
        base: text(base),
        ours: text(ours),
        theirs: text(theirs),
        merged,
        worktree: text(worktree),
        binary: false,
    })
}

/// Writes a file's resolution and marks it resolved. `None` resolves it by deleting the file.
#[tauri::command(async)]
pub fn save_resolution(path: String, file: String, content: Option<String>) -> Result<(), String> {
    let root = root_of(Path::new(&path))?;
    let target = inside(&root, &file)?;
    match content {
        Some(content) => std::fs::write(&target, content)
            .map_err(|error| format!("Couldn't save {file}: {error}"))?,
        None => {
            if target.exists() {
                std::fs::remove_file(&target)
                    .map_err(|error| format!("Couldn't delete {file}: {error}"))?;
            }
        }
    }
    git(&root, &["add", "-A", "--", &file]).map(|_| ())
}

/// Resolves a file by taking one side whole, which works for binary files and deletions too.
#[tauri::command(async)]
pub fn take_side(path: String, file: String, theirs: bool) -> Result<(), String> {
    let root = root_of(Path::new(&path))?;
    inside(&root, &file)?;
    let flag = if theirs { "--theirs" } else { "--ours" };
    if git(&root, &["checkout", flag, "--", &file]).is_err() {
        // That side deleted the file.
        git(&root, &["rm", "--quiet", "--", &file])?;
        return Ok(());
    }
    git(&root, &["add", "--", &file]).map(|_| ())
}

/// Puts a file back the way the merge left it, conflict markers and all.
#[tauri::command(async)]
pub fn reset_conflict(path: String, file: String) -> Result<(), String> {
    let root = root_of(Path::new(&path))?;
    inside(&root, &file)?;
    git(&root, &["checkout", "-m", "--", &file])
        .map(|_| ())
        .map_err(|error| format!("Couldn't restore {file}: {error}"))
}

#[tauri::command(async)]
pub fn commit_merge(path: String) -> Result<(), String> {
    let root = root_of(Path::new(&path))?;
    if !unmerged_paths(&root)?.is_empty() {
        return Err("Some files still have conflicts.".into());
    }
    git(&root, &["commit", "--no-edit", "--quiet"])
        .map(|_| ())
        .map_err(|error| format!("Couldn't commit the merge: {error}"))
}

#[tauri::command(async)]
pub fn abort_merge(path: String) -> Result<(), String> {
    let root = root_of(Path::new(&path))?;
    git(&root, &["merge", "--abort"])
        .map(|_| ())
        .map_err(|error| format!("Couldn't abort the merge: {error}"))
}

fn unmerged_paths(root: &Path) -> Result<Vec<String>, String> {
    let listed = git(root, &["diff", "--name-only", "--diff-filter=U", "-z"])?;
    let mut paths: Vec<String> = listed
        .split('\0')
        .filter(|path| !path.is_empty())
        .map(str::to_string)
        .collect();
    paths.dedup();
    Ok(paths)
}

fn inside(root: &Path, file: &str) -> Result<PathBuf, String> {
    let relative = Path::new(file);
    if file.is_empty()
        || !relative
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
    {
        return Err(format!("{file} isn't a file in this worktree."));
    }
    Ok(root.join(relative))
}

#[cfg(test)]
mod tests {
    use super::*;

    const AUTHOR: [&str; 4] = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];

    fn run(dir: &Path, args: &[&str]) {
        let mut all: Vec<&str> = AUTHOR.to_vec();
        all.extend_from_slice(args);
        let status = std::process::Command::new("git")
            .args(&all)
            .current_dir(dir)
            .env("GIT_AUTHOR_NAME", "Test")
            .env("GIT_AUTHOR_EMAIL", "test@example.com")
            .env("GIT_COMMITTER_NAME", "Test")
            .env("GIT_COMMITTER_EMAIL", "test@example.com")
            .status()
            .unwrap();
        assert!(status.success(), "git {args:?}");
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tenhand-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn lines(changed: &[(usize, &str)]) -> String {
        let mut out: Vec<String> = (1..=10).map(|n| format!("line {n}")).collect();
        for (at, text) in changed {
            out[at - 1] = text.to_string();
        }
        out.join("\n") + "\n"
    }

    #[test]
    fn resolves_a_merge_file_by_file_and_commits_it() {
        let temp = scratch("merge-editor");
        let origin = temp.join("origin");
        let work = temp.join("work");
        std::fs::create_dir(&origin).unwrap();
        run(&origin, &["init", "-q", "-b", "main"]);
        std::fs::write(origin.join("a.ts"), lines(&[])).unwrap();
        std::fs::write(origin.join("gone.rs"), "fn old() {}\n").unwrap();
        std::fs::write(origin.join("pic.bin"), b"\0one").unwrap();
        run(&origin, &["add", "-A"]);
        run(&origin, &["commit", "-qm", "base"]);
        run(&origin, &["clone", "-q", ".", work.to_str().unwrap()]);

        std::fs::write(
            origin.join("a.ts"),
            lines(&[(2, "main two"), (9, "main nine")]),
        )
        .unwrap();
        std::fs::write(origin.join("gone.rs"), "fn old() { main }\n").unwrap();
        std::fs::write(origin.join("pic.bin"), b"\0main").unwrap();
        std::fs::write(origin.join("clean.md"), "new\n").unwrap();
        run(&origin, &["add", "-A"]);
        run(&origin, &["commit", "-qm", "main"]);

        run(&work, &["checkout", "-qb", "feat"]);
        std::fs::write(
            work.join("a.ts"),
            lines(&[(2, "mine two"), (9, "mine nine")]),
        )
        .unwrap();
        std::fs::remove_file(work.join("gone.rs")).unwrap();
        std::fs::write(work.join("pic.bin"), b"\0mine").unwrap();
        run(&work, &["add", "-A"]);
        run(&work, &["commit", "-qm", "mine"]);
        std::fs::write(work.join("a.ts"), "dirty\n").unwrap();
        let path = work.to_string_lossy().to_string();

        assert!(
            start_merge(path.clone(), "main".into())
                .unwrap_err()
                .contains("uncommitted")
        );
        run(&work, &["checkout", "--", "a.ts"]);
        assert!(merge_files(path.clone()).unwrap().is_none());
        assert!(start_merge(path.clone(), "main".into()).unwrap());

        let state = merge_files(path.clone()).unwrap().unwrap();
        let mut names: Vec<_> = state
            .files
            .iter()
            .map(|f| (f.path.as_str(), f.open))
            .collect();
        names.sort();
        assert_eq!(
            names,
            [("a.ts", true), ("gone.rs", true), ("pic.bin", true)]
        );
        assert_eq!(state.clean, ["clean.md"]);

        let sides = conflict_sides(path.clone(), "a.ts".into()).unwrap();
        let merged = sides.merged.unwrap();
        let open = format!("{} ours", "<".repeat(MARKER_SIZE));
        assert_eq!(merged.matches(&open).count(), 2);
        assert!(merged.contains(&format!("{} base\nline 2\n", "|".repeat(MARKER_SIZE))));
        assert_eq!(
            sides.ours.unwrap(),
            lines(&[(2, "mine two"), (9, "mine nine")])
        );
        assert!(sides.worktree.unwrap().contains("<<<<<<< HEAD"));

        let deleted = conflict_sides(path.clone(), "gone.rs".into()).unwrap();
        assert_eq!((deleted.ours, deleted.merged), (None, None));
        assert!(deleted.theirs.is_some());
        assert!(
            conflict_sides(path.clone(), "pic.bin".into())
                .unwrap()
                .binary
        );
        assert!(conflict_sides(path.clone(), "../x".into()).is_err());

        save_resolution(
            path.clone(),
            "a.ts".into(),
            Some(lines(&[(2, "both two"), (9, "main nine")])),
        )
        .unwrap();
        take_side(path.clone(), "gone.rs".into(), false).unwrap();
        assert!(commit_merge(path.clone()).unwrap_err().contains("still"));
        take_side(path.clone(), "pic.bin".into(), true).unwrap();
        assert_eq!(std::fs::read(work.join("pic.bin")).unwrap(), b"\0main");
        assert!(!work.join("gone.rs").exists());

        reset_conflict(path.clone(), "a.ts".into()).unwrap();
        assert!(
            merge_files(path.clone())
                .unwrap()
                .unwrap()
                .files
                .iter()
                .any(|f| f.path == "a.ts" && f.open)
        );
        save_resolution(path.clone(), "a.ts".into(), Some(lines(&[(2, "both two")]))).unwrap();

        commit_merge(path.clone()).unwrap();
        assert!(merge_files(path.clone()).unwrap().is_none());
        assert_eq!(
            std::fs::read_to_string(work.join("a.ts")).unwrap(),
            lines(&[(2, "both two")])
        );
    }

    #[test]
    fn aborts_a_merge() {
        let temp = scratch("merge-abort");
        let dir = temp.as_path();
        run(dir, &["init", "-q", "-b", "main"]);
        std::fs::write(dir.join("a"), "one\n").unwrap();
        run(dir, &["add", "-A"]);
        run(dir, &["commit", "-qm", "base"]);
        run(dir, &["checkout", "-qb", "feat"]);
        std::fs::write(dir.join("a"), "feat\n").unwrap();
        run(dir, &["commit", "-qam", "feat"]);
        run(dir, &["checkout", "-q", "main"]);
        std::fs::write(dir.join("a"), "main\n").unwrap();
        run(dir, &["commit", "-qam", "main"]);
        run(dir, &["checkout", "-q", "feat"]);
        let _ = git_output(dir, &["merge", "main"]);
        let path = dir.to_string_lossy().to_string();
        assert!(merge_files(path.clone()).unwrap().is_some());
        abort_merge(path.clone()).unwrap();
        assert!(merge_files(path).unwrap().is_none());
        assert_eq!(
            std::fs::read_to_string(dir.join("a")).unwrap().trim_end(),
            "feat"
        );
    }
}
