use std::path::Path;

use serde::Serialize;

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
        let _ = std::fs::remove_dir_all(&dir);
    }
}
