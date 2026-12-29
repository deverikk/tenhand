use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::discard::{Diff, compared};
use crate::review::{MAX_TEXT, root_of};
use crate::worktree::{git_bytes, git_fed};

/// Changes with at most this many unchanged lines between them are shown as one.
const CLOSE: usize = 3;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileParts {
    /// Differs whenever the changes do.
    seen: String,
    parts: Vec<Part>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Part {
    /// Where it is in the file on disk.
    line: u32,
    /// The function git found above it.
    heading: String,
    /// The unchanged lines since the part before, when they are close together.
    between: Option<Vec<String>>,
    removed: Vec<String>,
    added: Vec<String>,
}

/// Some of the changes in a file, by their place in the list the person was looking at.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Picked {
    pub(crate) path: String,
    seen: String,
    parts: Vec<usize>,
}

/// The changes in a file that can go in one by one, or None when it only goes in whole.
#[tauri::command(async)]
pub fn uncommitted_parts(path: String, file: String) -> Result<Option<FileParts>, String> {
    let root = root_of(Path::new(&path))?;
    Ok(look(&root, &file)?.map(|found| found.shown()))
}

struct Found {
    mode: String,
    head: Vec<u8>,
    diff: Diff,
    seen: String,
}

fn look(root: &Path, file: &str) -> Result<Option<Found>, String> {
    let Some((mode, sha)) = committed(root, file)? else {
        return Ok(None);
    };
    let too_big = |size: u64| size > MAX_TEXT as u64;
    let on_disk = std::fs::symlink_metadata(root.join(file));
    if !on_disk.is_ok_and(|meta| meta.is_file() && !too_big(meta.len())) || is_filtered(root, file)?
    {
        return Ok(None);
    }
    let head = git_bytes(root, &["cat-file", "blob", &sha])?;
    let diff = compared(root, file)?;
    if diff.whole_only || diff.hunks.is_empty() || too_big(head.len() as u64) {
        return Ok(None);
    }
    let mut hasher = DefaultHasher::new();
    sha.hash(&mut hasher);
    for hunk in &diff.hunks {
        (hunk.old, hunk.before, &hunk.body).hash(&mut hasher);
    }
    Ok(Some(Found {
        seen: format!("{:016x}", hasher.finish()),
        mode,
        head,
        diff,
    }))
}

/// The mode and blob the last commit has for a plain file.
pub(crate) fn committed(root: &Path, file: &str) -> Result<Option<(String, String)>, String> {
    let args = ["--literal-pathspecs", "ls-tree", "-z", "HEAD", "--", file];
    let Ok(listed) = git_bytes(root, &args) else {
        return Ok(None);
    };
    let listed = String::from_utf8_lossy(&listed);
    let mut words = listed.split([' ', '\t']);
    Ok(match (words.next(), words.next(), words.next()) {
        (Some(mode), Some("blob"), Some(sha)) if mode.starts_with("100") => {
            Some((mode.to_string(), sha.to_string()))
        }
        _ => None,
    })
}

/// Git keeps something else than the text for these, such as a pointer to a large file.
pub(crate) fn is_filtered(root: &Path, file: &str) -> Result<bool, String> {
    let found = git_bytes(root, &["check-attr", "-z", "filter", "--", file])?;
    let found = String::from_utf8_lossy(&found);
    let value = found.split('\0').nth(2).unwrap_or("unspecified");
    Ok(!matches!(value, "unspecified" | "unset"))
}

fn lines(text: &[u8]) -> Vec<&[u8]> {
    text.split_inclusive(|&byte| byte == b'\n').collect()
}

fn readable(line: &[u8]) -> String {
    String::from_utf8_lossy(line)
        .trim_end_matches(['\r', '\n'])
        .to_string()
}

impl Found {
    fn shown(&self) -> FileParts {
        let head = lines(&self.head);
        let mut after = None;
        let parts = self
            .diff
            .hunks
            .iter()
            .map(|hunk| {
                let side = |sign: u8| {
                    lines(&hunk.body)
                        .into_iter()
                        .filter(|line| line[0] == sign)
                        .map(|line| readable(&line[1..]))
                        .collect()
                };
                let start = hunk.old as usize;
                let between = after
                    .and_then(|after| head.get(after..start))
                    .filter(|unchanged| unchanged.len() <= CLOSE)
                    .map(|unchanged| unchanged.iter().map(|line| readable(line)).collect());
                after = Some(start + hunk.before as usize);
                Part {
                    line: hunk.lines.from,
                    heading: hunk.heading.clone(),
                    between,
                    removed: side(b'-'),
                    added: side(b'+'),
                }
            })
            .collect();
        FileParts {
            seen: self.seen.clone(),
            parts,
        }
    }

    /// The last commit's text with only the picked changes in it.
    fn with_only(&self, picked: &[usize]) -> Vec<u8> {
        let head = lines(&self.head);
        let mut text = Vec::new();
        let mut at = 0;
        for (index, hunk) in self.diff.hunks.iter().enumerate() {
            if !picked.contains(&index) {
                continue;
            }
            let start = hunk.old as usize;
            text.extend(head[at..start].concat());
            text.extend(hunk.added());
            at = start + hunk.before as usize;
        }
        text.extend(head[at..].concat());
        text
    }
}

/// What a commit gets for a file: its mode and a new blob. None when the changes aren't the ones
/// that were picked from anymore.
pub(crate) fn entry(root: &Path, picked: &Picked) -> Result<Option<(String, String)>, String> {
    let Some(found) = look(root, &picked.path)? else {
        return Ok(None);
    };
    let known = |part: &usize| *part < found.diff.hunks.len();
    if found.seen != picked.seen || picked.parts.is_empty() || !picked.parts.iter().all(known) {
        return Ok(None);
    }
    let text = found.with_only(&picked.parts);
    let sha = git_fed(root, None, &["hash-object", "-w", "--stdin"], text)?;
    let sha = String::from_utf8_lossy(&sha).trim().to_string();
    Ok(Some((found.mode, sha)))
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use crate::commit::{CommitOutcome, commit, draft_diff, undo};
    use crate::worktree::git;

    struct Repo(PathBuf);

    impl Repo {
        fn with(name: &str, autocrlf: bool, text: &str) -> Self {
            let root =
                std::env::temp_dir().join(format!("tenhand-parts-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&root);
            std::fs::create_dir_all(&root).unwrap();
            let repo = Self(root);
            repo.git(&["init", "-q", "-b", "main"]);
            for (key, value) in [
                ("core.autocrlf", if autocrlf { "true" } else { "false" }),
                ("user.name", "t"),
                ("user.email", "t@t"),
            ] {
                repo.git(&["config", key, value]);
            }
            repo.write("a.ts", text);
            repo.write("other.ts", "1\n");
            repo.commit_all();
            repo
        }

        fn write(&self, path: &str, text: &str) {
            std::fs::write(self.0.join(path), text).unwrap();
        }

        fn read(&self, path: &str) -> String {
            std::fs::read_to_string(self.0.join(path)).unwrap()
        }

        fn git(&self, args: &[&str]) -> String {
            git(&self.0, args).unwrap()
        }

        fn commit_all(&self) {
            self.git(&["add", "-A"]);
            self.git(&["commit", "-q", "-m", "chore: start"]);
        }

        fn parts(&self) -> FileParts {
            look(&self.0, "a.ts").unwrap().unwrap().shown()
        }

        fn pick(&self, parts: &[usize]) -> Picked {
            Picked {
                path: "a.ts".into(),
                seen: self.parts().seen,
                parts: parts.to_vec(),
            }
        }

        fn commit(&self, picked: Picked, amend: Option<&str>) -> CommitOutcome {
            let files = ["a.ts".to_string()];
            commit(&self.0, &files, &[picked], "feat: part", amend, &[]).unwrap()
        }

        fn committed(&self) -> String {
            let blob = git_bytes(&self.0, &["show", "HEAD:a.ts"]).unwrap();
            String::from_utf8(blob).unwrap()
        }

        fn head(&self) -> String {
            self.git(&["rev-parse", "HEAD"])
        }

        fn hook(&self, script: &str) {
            let hook = self.0.join(".git/hooks/pre-commit");
            std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
            std::fs::write(&hook, format!("#!/bin/sh\n{script}\n")).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(hook, std::fs::Permissions::from_mode(0o755)).unwrap();
            }
        }
    }

    impl Drop for Repo {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn done(outcome: &CommitOutcome) -> bool {
        matches!(outcome, CommitOutcome::Done { hook_added, .. } if hook_added.is_empty())
    }

    fn text(lines: &[&str], end: &str) -> String {
        lines.iter().map(|line| format!("{line}{end}")).collect()
    }

    const START: &[&str] = &["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];
    /// The first line, a line put in, two lines gone and the last line.
    const EDITED: &[&str] = &["A", "b", "c", "c2", "d", "g", "h", "i", "J", "K"];

    #[test]
    fn lists_changes_with_the_lines_between_close_ones() {
        let start = "function one() {\n  a\n  b\n  c\n  d\n  e\n  f\n  g\n}\n";
        let repo = Repo::with("list", false, start);
        repo.write(
            "a.ts",
            "function one() {\n  a\n  B\n  c\n  d\n  e\n  f\n  G\n  H\n}\nlast\n",
        );
        let parts = repo.parts().parts;
        let lines: Vec<_> = parts.iter().map(|part| part.line).collect();
        assert_eq!(lines, [3, 8, 11]);
        assert_eq!(
            (&parts[0].removed, &parts[0].added),
            (&vec!["  b".into()], &vec!["  B".into()])
        );
        assert_eq!(parts[0].heading, "function one() {");
        assert_eq!((&parts[0].between, &parts[1].between), (&None, &None));
        assert_eq!(parts[2].between, Some(vec!["}".into()]));
    }

    #[test]
    fn commits_each_change_alone_and_together() {
        for (name, end, autocrlf) in [
            ("lf", "\n", false),
            ("crlf", "\r\n", false),
            ("autocrlf", "\r\n", true),
        ] {
            let expected: [(&[usize], &[&str]); 5] = [
                (&[0], &["A", "b", "c", "d", "e", "f", "g", "h", "i", "j"]),
                (
                    &[1],
                    &["a", "b", "c", "c2", "d", "e", "f", "g", "h", "i", "j"],
                ),
                (&[2], &["a", "b", "c", "d", "g", "h", "i", "j"]),
                (
                    &[3],
                    &["a", "b", "c", "d", "e", "f", "g", "h", "i", "J", "K"],
                ),
                (&[0, 1, 2, 3], EDITED),
            ];
            for (index, (picked, lines)) in expected.iter().enumerate() {
                let repo = Repo::with(&format!("{name}-{index}"), autocrlf, &text(START, end));
                repo.write("a.ts", &text(EDITED, end));
                assert!(done(&repo.commit(repo.pick(picked), None)));
                let stored = if autocrlf { "\n" } else { end };
                assert_eq!(repo.committed(), text(lines, stored));
                assert_eq!(repo.read("a.ts"), text(EDITED, end));
                assert_eq!(repo.git(&["diff", "--cached", "--name-only"]), "");
            }
        }
    }

    #[test]
    fn keeps_the_end_of_the_file_as_it_was_picked() {
        let cases: [(&str, &str, &[usize], &str); 5] = [
            ("a\nb\nc", "A\nb\nC", &[0], "A\nb\nc"),
            ("a\nb\nc", "A\nb\nC", &[1], "a\nb\nC"),
            ("a\nb\nc", "A\nb\nc\n", &[1], "a\nb\nc\n"),
            ("a\nb\nc\n", "A\nb\nc", &[1], "a\nb\nc"),
            ("a\nb\nc\n", "A\nb\nc", &[0], "A\nb\nc\n"),
        ];
        for (index, (start, edited, picked, expected)) in cases.iter().enumerate() {
            let repo = Repo::with(&format!("end-{index}"), false, start);
            repo.write("a.ts", edited);
            assert!(done(&repo.commit(repo.pick(picked), None)));
            assert_eq!(repo.committed(), *expected);
            assert_eq!(repo.read("a.ts"), *edited);
        }
    }

    #[test]
    fn leaves_what_is_staged_alone_until_it_commits() {
        let repo = Repo::with("staged", false, "a\nb\nc\n");
        repo.write("a.ts", "staged\nb\nc\n");
        repo.write("other.ts", "staged too\n");
        repo.git(&["add", "-A"]);
        repo.write("a.ts", "later\nb\nC\n");
        let staged = repo.git(&["ls-files", "--stage"]);

        repo.hook("echo no; exit 1");
        let stopped = repo.commit(repo.pick(&[1]), None);
        assert!(matches!(stopped, CommitOutcome::HookStopped { .. }));
        assert_eq!(repo.git(&["ls-files", "--stage"]), staged);

        std::fs::remove_file(repo.0.join(".git/hooks/pre-commit")).unwrap();
        assert!(done(&repo.commit(repo.pick(&[1]), None)));
        assert_eq!(repo.committed(), "a\nb\nC\n");
        assert_eq!(repo.read("a.ts"), "later\nb\nC\n");
        assert_eq!(repo.git(&["diff", "--cached", "--name-only"]), "other.ts");
    }

    #[test]
    fn a_failing_hook_changes_nothing() {
        let repo = Repo::with("hook", false, "a\nb\nc\n");
        repo.write("a.ts", "A\nb\nC\n");
        repo.hook("git show :a.ts; cat a.ts; exit 1");
        let before = repo.head();
        let CommitOutcome::HookStopped { output } = repo.commit(repo.pick(&[0]), None) else {
            panic!("the hook was passed over");
        };
        assert_eq!(output, "A\nb\nc\nA\nb\nC");
        assert_eq!((repo.head(), repo.parts().parts.len()), (before, 2));
        assert_eq!(repo.read("a.ts"), "A\nb\nC\n");
    }

    #[test]
    fn says_when_a_hook_put_the_rest_in() {
        let repo = Repo::with("hook-adds", false, "a\nb\nc\n");
        repo.write("a.ts", "A\nb\nC\n");
        repo.hook("git add a.ts");
        let CommitOutcome::Done { hook_added, .. } = repo.commit(repo.pick(&[0]), None) else {
            panic!("the commit was stopped");
        };
        assert_eq!(hook_added, ["a.ts"]);
    }

    #[test]
    fn commits_nothing_when_the_file_changed_underneath() {
        let repo = Repo::with("moved", false, "a\nb\nc\n");
        repo.write("a.ts", "A\nb\nC\n");
        let picked = repo.pick(&[0]);
        let before = repo.head();
        let moved = CommitOutcome::Moved {
            file: "a.ts".into(),
        };
        repo.write("a.ts", "A\nb\nC, again\n");
        assert_eq!(repo.commit(picked.clone(), None), moved);
        let files = ["a.ts".to_string()];
        assert!(draft_diff(&repo.0, &files, std::slice::from_ref(&picked)).is_err());
        repo.write("a.ts", "a\nb\nc\n");
        repo.write("other.ts", "2\n");
        assert_eq!(repo.commit(picked.clone(), None), moved);
        std::fs::remove_file(repo.0.join("a.ts")).unwrap();
        assert_eq!(repo.commit(picked.clone(), None), moved);
        assert_eq!(repo.head(), before);

        repo.write("a.ts", "A\nb\nC\n");
        assert_eq!(repo.commit(repo.pick(&[7]), None), moved);
        assert!(done(&repo.commit(picked, None)));
    }

    #[test]
    fn adds_a_change_to_the_last_commit_and_undoes_a_part() {
        let repo = Repo::with("amend", false, "a\nb\nc\nd\ne\n");
        repo.write("a.ts", "A\nb\nC\nd\nE\n");
        assert!(done(&repo.commit(repo.pick(&[0]), None)));
        let first = repo.head();
        assert!(done(&repo.commit(repo.pick(&[1]), Some(&first))));
        assert_eq!(repo.committed(), "A\nb\nc\nd\nE\n");
        assert_eq!(repo.git(&["rev-list", "--count", "HEAD"]), "2");

        undo(&repo.0, &repo.head()).unwrap();
        assert_eq!(repo.read("a.ts"), "A\nb\nC\nd\nE\n");
        assert_eq!(repo.parts().parts.len(), 3);
    }

    #[test]
    fn commits_a_part_beside_whole_files_and_drafts_from_the_same() {
        let repo = Repo::with("beside", false, "a\nb\nc\n");
        repo.write("a.ts", "A\nb\nC\n");
        repo.write("other.ts", "2\n");
        repo.write("new.ts", "new\n");
        let files = ["a.ts", "other.ts"].map(String::from);
        let picked = [repo.pick(&[1])];
        let diff = draft_diff(&repo.0, &files, &picked).unwrap();
        assert!(diff.contains("+C") && diff.contains("+2") && !diff.contains("+A"));
        let outcome = commit(&repo.0, &files, &picked, "feat: x", None, &[]).unwrap();
        assert!(matches!(outcome, CommitOutcome::Done { left: 2, .. }));
        assert_eq!(repo.committed(), "a\nb\nC\n");
        assert_eq!(repo.git(&["show", "HEAD:other.ts"]), "2");
    }

    #[test]
    fn takes_some_files_only_whole() {
        let repo = Repo::with("whole", false, "a\nb\nc\n");
        let whole = |path: &str| look(&repo.0, path).unwrap().is_none();
        assert!(whole("a.ts"));
        repo.write("new.ts", "new\n");
        repo.write("a.ts", "A\nb\nc\n");
        assert!(whole("new.ts") && !whole("a.ts"));
        repo.git(&["update-index", "--chmod=+x", "a.ts"]);
        assert!(whole("a.ts"));
        repo.git(&["update-index", "--chmod=-x", "a.ts"]);
        repo.write(".gitattributes", "a.ts filter=lfs\n");
        assert!(whole("a.ts"));
        repo.write(".gitattributes", "");
        repo.write("a.ts", "A\0b\n");
        assert!(whole("a.ts"));
        std::fs::remove_file(repo.0.join("a.ts")).unwrap();
        assert!(whole("a.ts"));
    }
}
