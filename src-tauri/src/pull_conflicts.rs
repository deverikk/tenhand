use std::path::Path;

use serde::Serialize;

use crate::review::{FileVersions, root_of, versions_of};
use crate::worktree::{git, git_bytes, git_output};

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFile {
    pub path: String,
    /// How many conflicted blocks the file has; 0 when one side deleted or renamed it.
    pub hunks: u32,
    /// What git calls it: "contents", "modify/delete", "rename/rename" and so on.
    pub kind: String,
}

/// Lists the files a pull request's head would conflict in when merged into its base, by fetching both
/// and running a merge in memory. Nothing in any checkout changes.
#[tauri::command(async)]
pub fn pull_conflicts(
    project: String,
    number: u64,
    base: String,
    head_sha: String,
) -> Result<Vec<ConflictFile>, String> {
    if head_sha.len() < 7 || !head_sha.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("That isn't a commit id.".into());
    }
    let dir = Path::new(&project);
    git(dir, &["check-ref-format", "--branch", &base])
        .map_err(|_| format!("{base} isn't a branch name."))?;
    let tracking = format!("refs/remotes/origin/{base}");
    git(
        dir,
        &[
            "fetch",
            "--no-tags",
            "--quiet",
            "origin",
            &format!("+refs/heads/{base}:{tracking}"),
            &format!("refs/pull/{number}/head"),
        ],
    )
    .map_err(|error| format!("Couldn't fetch the pull request: {error}"))?;
    conflicts_between(dir, &tracking, &head_sha)
}

fn conflicts_between(dir: &Path, base: &str, head: &str) -> Result<Vec<ConflictFile>, String> {
    let output = git_output(dir, &["merge-tree", "--write-tree", "-z", base, head])?;
    match output.status.code() {
        Some(0) => Ok(Vec::new()),
        Some(1) => {
            let parsed = parse_merge_tree(&String::from_utf8_lossy(&output.stdout));
            Ok(parsed
                .files
                .into_iter()
                .map(|(path, kind)| {
                    let hunks =
                        git_bytes(dir, &["cat-file", "-p", &format!("{}:{path}", parsed.tree)])
                            .map(|text| count_hunks(&String::from_utf8_lossy(&text)))
                            .unwrap_or(0);
                    ConflictFile { path, hunks, kind }
                })
                .collect())
        }
        _ => Err(format!(
            "Couldn't check for conflicts: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )),
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedFile {
    pub path: String,
    /// Conflicted blocks git left in it.
    pub hunks: u32,
    pub kind: String,
    /// Whether the file is free of conflict markers now.
    pub resolved: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Resolution {
    /// Still merging (nothing committed yet) or committed as a merge commit.
    pub committed: bool,
    /// The tree git would have written, conflict markers and all: the "before" of each file.
    pub tree: String,
    pub files: Vec<ResolvedFile>,
}

/// How a merge with conflicts was resolved in a worktree: during the merge, or once it's committed and not yet
/// pushed. `None` when there's no such merge.
#[tauri::command(async)]
pub fn merge_resolution(path: String, pushed: String) -> Result<Option<Resolution>, String> {
    resolution(Path::new(&path), &pushed)
}

/// One file of a resolution: as git left it with markers, and as it is now.
#[tauri::command(async)]
pub fn resolution_versions(
    path: String,
    tree: String,
    file: String,
    committed: bool,
) -> Result<FileVersions, String> {
    let root = root_of(Path::new(&path))?;
    let before = git_bytes(&root, &["cat-file", "-p", &format!("{tree}:{file}")]).ok();
    let after = if committed {
        git_bytes(&root, &["show", &format!("HEAD:{file}")]).ok()
    } else {
        std::fs::read(root.join(&file)).ok()
    };
    Ok(versions_of(before, after))
}

/// Pushes the worktree's branch to the branch it tracks. Never forces.
#[tauri::command(async)]
pub fn push_branch(path: String) -> Result<(), String> {
    let root = root_of(Path::new(&path))?;
    git(&root, &["push", "--quiet"])
        .map(|_| ())
        .map_err(|error| format!("Couldn't push: {error}"))
}

fn resolution(path: &Path, pushed: &str) -> Result<Option<Resolution>, String> {
    let root = root_of(path)?;
    let merging = git(&root, &["rev-parse", "-q", "--verify", "MERGE_HEAD"])
        .ok()
        .filter(|id| !id.is_empty());
    let (ours, theirs, committed) = match merging {
        Some(theirs) => ("HEAD".to_string(), theirs, false),
        None => {
            let head = git(&root, &["rev-parse", "HEAD"])?;
            if head == pushed {
                return Ok(None);
            }
            let Ok(parents) = git(&root, &["rev-parse", "HEAD^1", "HEAD^2"]) else {
                return Ok(None);
            };
            let mut parents = parents.lines().map(str::to_string);
            match (parents.next(), parents.next()) {
                (Some(ours), Some(theirs)) => (ours, theirs, true),
                _ => return Ok(None),
            }
        }
    };
    let output = git_output(&root, &["merge-tree", "--write-tree", "-z", &ours, &theirs])?;
    if output.status.code() != Some(1) {
        return Ok(None);
    }
    let parsed = parse_merge_tree(&String::from_utf8_lossy(&output.stdout));
    let files = parsed
        .files
        .into_iter()
        .map(|(path, kind)| {
            let before = git_bytes(
                &root,
                &["cat-file", "-p", &format!("{}:{path}", parsed.tree)],
            )
            .map(|text| count_hunks(&String::from_utf8_lossy(&text)))
            .unwrap_or(0);
            let now = if committed {
                git_bytes(&root, &["show", &format!("HEAD:{path}")]).ok()
            } else {
                std::fs::read(root.join(&path)).ok()
            };
            let left = now.map_or(0, |text| count_hunks(&String::from_utf8_lossy(&text)));
            ResolvedFile {
                resolved: left == 0 && (committed || !unmerged(&root, &path)),
                path,
                hunks: before,
                kind,
            }
        })
        .collect();
    Ok(Some(Resolution {
        committed,
        tree: parsed.tree,
        files,
    }))
}

pub(crate) fn merge_in_progress(root: &Path) -> bool {
    git(root, &["rev-parse", "-q", "--verify", "MERGE_HEAD"]).is_ok_and(|id| !id.is_empty())
}

/// The conflicted paths in `git merge-tree --write-tree -z` output, each with the kind of its first conflict.
pub(crate) fn conflicted_files(out: &str) -> Vec<(String, String)> {
    parse_merge_tree(out).files
}

/// Whether git still marks the file as conflicted, which it does until it's added.
fn unmerged(root: &Path, path: &str) -> bool {
    git(root, &["ls-files", "-u", "--", path]).is_ok_and(|out| !out.is_empty())
}

struct MergeTree {
    tree: String,
    /// Each conflicted path once, with the kind of its first conflict.
    files: Vec<(String, String)>,
}

/// `git merge-tree --write-tree -z` prints the tree id, the conflicted entries ("mode oid stage\tpath"), an empty
/// field, then messages as "count, paths…, type, message", all NUL-separated.
fn parse_merge_tree(out: &str) -> MergeTree {
    let mut fields = out.split('\0');
    let tree = fields.next().unwrap_or("").to_string();
    let mut files: Vec<(String, String)> = Vec::new();
    for entry in fields.by_ref() {
        if entry.is_empty() {
            break;
        }
        if let Some((_, path)) = entry.split_once('\t')
            && !files.iter().any(|(seen, _)| seen == path)
        {
            files.push((path.to_string(), String::new()));
        }
    }
    while let Some(count) = fields.next().and_then(|field| field.parse::<usize>().ok()) {
        let paths: Vec<&str> = fields.by_ref().take(count).collect();
        let kind = fields.next().unwrap_or("");
        fields.next();
        let Some(kind) = kind
            .strip_prefix("CONFLICT (")
            .and_then(|rest| rest.strip_suffix(')'))
        else {
            continue;
        };
        for path in paths {
            if let Some((_, seen)) = files.iter_mut().find(|(file, _)| file == path)
                && seen.is_empty()
            {
                *seen = kind.to_string();
            }
        }
    }
    MergeTree { tree, files }
}

fn count_hunks(text: &str) -> u32 {
    text.lines()
        .filter(|line| line.starts_with("<<<<<<< "))
        .count() as u32
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    const AUTHOR: [&str; 4] = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];

    fn commit(dir: &Path, message: &str) {
        git(dir, &["add", "-A"]).unwrap();
        let mut args = AUTHOR.to_vec();
        args.extend(["commit", "-q", "-m", message]);
        git(dir, &args).unwrap();
    }

    #[test]
    fn reads_conflicted_files_and_their_kinds() {
        let out = "tree1\x00100644 aaa 1\tsrc/a.ts\x00100644 bbb 2\tsrc/a.ts\x00100644 ccc 1\tb.rs\x00\x00\
            1\x00src/a.ts\x00Auto-merging\x00Auto-merging src/a.ts\n\x00\
            1\x00src/a.ts\x00CONFLICT (contents)\x00Merge conflict in src/a.ts\n\x00\
            1\x00b.rs\x00CONFLICT (modify/delete)\x00b.rs deleted in one side\n\x00";
        let parsed = parse_merge_tree(out);
        assert_eq!(parsed.tree, "tree1");
        assert_eq!(
            parsed.files,
            [
                ("src/a.ts".to_string(), "contents".to_string()),
                ("b.rs".to_string(), "modify/delete".to_string())
            ]
        );
        assert_eq!(
            count_hunks("a\n<<<<<<< x\nb\n=======\nc\n>>>>>>> y\n<<<<<<< x\n"),
            2
        );
    }

    #[test]
    fn finds_conflicts_between_two_commits() {
        let dir: PathBuf =
            std::env::temp_dir().join(format!("tenhand-conflicts-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        git(&dir, &["init", "-q", "-b", "main"]).unwrap();
        let lines = |first: &str, last: &str| format!("{first}\n2\n3\n4\n5\n6\n7\n8\n9\n{last}\n");
        std::fs::write(dir.join("a.ts"), lines("one", "ten")).unwrap();
        std::fs::write(dir.join("gone.rs"), "x\n").unwrap();
        std::fs::write(dir.join("calm.md"), "calm\n").unwrap();
        commit(&dir, "init");
        git(&dir, &["switch", "-q", "-c", "feat"]).unwrap();
        std::fs::write(dir.join("a.ts"), lines("ONE", "TEN")).unwrap();
        std::fs::write(dir.join("gone.rs"), "changed\n").unwrap();
        commit(&dir, "feat");
        git(&dir, &["switch", "-q", "main"]).unwrap();
        std::fs::write(dir.join("a.ts"), lines("uno", "diez")).unwrap();
        std::fs::remove_file(dir.join("gone.rs")).unwrap();
        std::fs::write(dir.join("calm.md"), "still calm\n").unwrap();
        commit(&dir, "main");

        let head = git(&dir, &["rev-parse", "feat"]).unwrap();
        let mut found = conflicts_between(&dir, "main", &head).unwrap();
        found.sort_by(|a, b| a.path.cmp(&b.path));
        assert_eq!(
            found,
            [
                ConflictFile {
                    path: "a.ts".into(),
                    hunks: 2,
                    kind: "contents".into()
                },
                ConflictFile {
                    path: "gone.rs".into(),
                    hunks: 0,
                    kind: "modify/delete".into()
                },
            ]
        );
        assert!(conflicts_between(&dir, "main", "main").unwrap().is_empty());

        git(&dir, &["switch", "-q", "feat"]).unwrap();
        let pushed = git(&dir, &["rev-parse", "HEAD"]).unwrap();
        assert_eq!(resolution(&dir, &pushed).unwrap(), None);
        let _ = git(&dir, &["merge", "-q", "main"]);
        let path = dir.to_string_lossy().to_string();
        let during = resolution(&dir, &pushed).unwrap().unwrap();
        assert!(!during.committed);
        assert!(during.files.iter().all(|file| !file.resolved));
        let before =
            resolution_versions(path.clone(), during.tree.clone(), "a.ts".into(), false).unwrap();
        assert!(before.before.unwrap().contains("<<<<<<< "));

        std::fs::write(dir.join("a.ts"), lines("ONE", "diez")).unwrap();
        git(&dir, &["add", "a.ts"]).unwrap();
        let halfway = resolution(&dir, &pushed).unwrap().unwrap();
        let state: Vec<_> = halfway
            .files
            .iter()
            .map(|file| (file.path.as_str(), file.resolved))
            .collect();
        assert!(state.contains(&("a.ts", true)) && state.contains(&("gone.rs", false)));

        git(&dir, &["rm", "-q", "gone.rs"]).unwrap();
        let mut args = AUTHOR.to_vec();
        args.extend(["commit", "-q", "--no-edit"]);
        git(&dir, &args).unwrap();
        let done = resolution(&dir, &pushed).unwrap().unwrap();
        assert!(done.committed && done.files.iter().all(|file| file.resolved));
        let after = resolution_versions(path, done.tree.clone(), "a.ts".into(), true).unwrap();
        assert_eq!(after.after.unwrap(), lines("ONE", "diez"));
        let head = git(&dir, &["rev-parse", "HEAD"]).unwrap();
        assert_eq!(
            resolution(&dir, &head).unwrap(),
            None,
            "a pushed merge needs no review"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
