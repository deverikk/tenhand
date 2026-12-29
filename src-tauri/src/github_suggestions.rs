use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use serde::{Deserialize, Serialize};

use crate::commit::{Partly, commit_blobs, finishing_a_merge, last_commit_paths, undo};
use crate::commit_parts::{committed, is_filtered};
use crate::github_autofix::{fetch, on_branch, push};
use crate::github_threads::Credit;
use crate::review::root_of;
use crate::sync::SyncError;
use crate::worktree::{git, git_bytes, git_fed, git_output, parse_counts};

/// Lines of the pull request's last commit, and what a reviewer wants there instead.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Suggestion {
    key: String,
    file: String,
    line: usize,
    end_line: usize,
    /// What the reviewer saw in those lines, when that is known.
    was: Option<Vec<String>>,
    lines: Vec<String>,
    by: String,
    credit: Option<Credit>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Applied {
    #[serde(rename_all = "camelCase")]
    Done {
        sha: String,
        /// Every commit here that GitHub doesn't have, with this one.
        unpushed: u32,
    },
    /// Nothing was changed: the lines of these aren't what they were.
    Moved {
        keys: Vec<String>,
    },
    HookStopped {
        output: String,
    },
}

/// Commits the suggestions in the worktree that has the pull request's branch.
#[tauri::command(async)]
pub fn apply_suggestions(
    path: String,
    branch: String,
    head_sha: String,
    suggestions: Vec<Suggestion>,
) -> Result<Applied, String> {
    apply(
        &root_of(Path::new(&path))?,
        &branch,
        &head_sha,
        &suggestions,
    )
}

/// Takes the last commit back, in the files too.
#[tauri::command(async)]
pub fn undo_suggestions(path: String, sha: String) -> Result<(), String> {
    take_back(&root_of(Path::new(&path))?, &sha)
}

#[tauri::command(async)]
pub fn push_suggestions(path: String, branch: String, sha: String) -> Result<(), SyncError> {
    let root = root_of(Path::new(&path))?;
    if git(&root, &["merge-base", "--is-ancestor", &sha, "HEAD"]).is_err() {
        return Err("That commit isn't on the branch anymore."
            .to_string()
            .into());
    }
    push(&root, &branch, &sha)
}

struct Change {
    file: String,
    mode: String,
    blob: Vec<u8>,
    disk: PathBuf,
    disk_before: Vec<u8>,
    disk_after: Vec<u8>,
}

fn apply(
    root: &Path,
    branch: &str,
    head_sha: &str,
    suggestions: &[Suggestion],
) -> Result<Applied, String> {
    on_branch(root, branch)?;
    if finishing_a_merge(root)? {
        return Err("A merge is being finished in this worktree. Finish it first.".into());
    }
    catch_up(root, branch)?;
    let mut files: BTreeMap<&str, Vec<&Suggestion>> = BTreeMap::new();
    for one in suggestions {
        files.entry(&one.file).or_default().push(one);
    }
    let mut changes = Vec::new();
    let mut moved = Vec::new();
    for (file, list) in files {
        match change(root, head_sha, file, &list)? {
            Some(change) => changes.push(change),
            None => moved.extend(list.iter().map(|one| one.key.clone())),
        }
    }
    if !moved.is_empty() {
        return Ok(Applied::Moved { keys: moved });
    }
    let mut blobs = Vec::new();
    for change in &changes {
        let sha = git_fed(
            root,
            None,
            &["hash-object", "-w", "--stdin"],
            change.blob.clone(),
        )?;
        blobs.push(Partly {
            path: &change.file,
            mode: change.mode.clone(),
            sha: String::from_utf8_lossy(&sha).trim().to_string(),
        });
    }
    let put_back = || {
        for change in &changes {
            let _ = std::fs::write(&change.disk, &change.disk_before);
        }
    };
    for change in &changes {
        if let Err(error) = std::fs::write(&change.disk, &change.disk_after) {
            put_back();
            return Err(format!("Couldn't write {}: {error}", change.file));
        }
    }
    let sha = match commit_blobs(root, &blobs, &message(suggestions)) {
        Ok(Ok(sha)) => sha,
        Ok(Err(output)) => {
            put_back();
            return Ok(Applied::HookStopped { output });
        }
        Err(error) => {
            put_back();
            return Err(error);
        }
    };
    Ok(Applied::Done {
        sha,
        unpushed: ahead_behind(root, branch)?.0,
    })
}

fn ahead_behind(root: &Path, branch: &str) -> Result<(u32, u32), String> {
    let copy = git(root, &["rev-parse", "--abbrev-ref", "@{upstream}"])
        .unwrap_or_else(|_| format!("origin/{branch}"));
    let range = format!("HEAD...{copy}");
    git(root, &["rev-list", "--left-right", "--count", &range]).map(|counts| parse_counts(&counts))
}

/// The commit has to go on top of what GitHub has, or it couldn't be pushed.
fn catch_up(root: &Path, branch: &str) -> Result<(), String> {
    let copy = fetch(root, branch)?;
    let range = format!("HEAD...{copy}");
    let counts = git(root, &["rev-list", "--left-right", "--count", &range])?;
    let (ahead, behind) = parse_counts(&counts);
    if behind == 0 {
        return Ok(());
    }
    if ahead > 0 {
        return Err(format!(
            "{branch} has new commits here and on GitHub. Pull in its session first."
        ));
    }
    git(root, &["merge", "--quiet", "--ff-only", &copy])
        .map(drop)
        .map_err(|_| {
            format!("GitHub has newer commits on {branch}, and uncommitted changes are in the way.")
        })
}

/// None when the lines aren't what they were, in the last commit or on disk.
fn change(
    root: &Path,
    head_sha: &str,
    file: &str,
    list: &[&Suggestion],
) -> Result<Option<Change>, String> {
    let inside = Path::new(file)
        .components()
        .all(|part| matches!(part, Component::Normal(_)));
    let Some((mode, sha)) = committed(root, file)?.filter(|_| inside) else {
        return Ok(None);
    };
    if is_filtered(root, file)? {
        return Err(format!(
            "{file} is kept outside git, so it can't be changed here."
        ));
    }
    let Ok(seen) = git_bytes(root, &["cat-file", "blob", &format!("{head_sha}:{file}")]) else {
        return Ok(None);
    };
    let Some(wanted) = replaced(&seen, list) else {
        return Ok(None);
    };
    let head = git_bytes(root, &["cat-file", "blob", &sha])?;
    let Some(blob) = merged(&head, &seen, &wanted)? else {
        return Ok(None);
    };
    if blob == head {
        return Err("These changes are already there.".into());
    }
    let disk = root.join(file);
    if !std::fs::symlink_metadata(&disk).is_ok_and(|meta| meta.is_file()) {
        return Ok(None);
    }
    let disk_before = std::fs::read(&disk).map_err(|e| format!("Couldn't read {file}: {e}"))?;
    let Some(disk_after) = on_disk(&disk_before, &head, &blob)? else {
        return Ok(None);
    };
    Ok(Some(Change {
        file: file.to_string(),
        mode,
        blob,
        disk,
        disk_before,
        disk_after,
    }))
}

/// Carries the step between two committed versions over to the file on disk, which can have other
/// line endings and changes of its own.
fn on_disk(disk: &[u8], from: &[u8], to: &[u8]) -> Result<Option<Vec<u8>>, String> {
    let crlf = has_crlf(disk) && !has_crlf(from) && !has_crlf(to);
    if !crlf {
        return merged(disk, from, to);
    }
    let plain = String::from_utf8_lossy(disk).replace("\r\n", "\n");
    if plain.replace('\n', "\r\n").as_bytes() != disk {
        return Ok(None);
    }
    Ok(merged(plain.as_bytes(), from, to)?.map(|text| {
        String::from_utf8_lossy(&text)
            .replace('\n', "\r\n")
            .into_bytes()
    }))
}

fn has_crlf(text: &[u8]) -> bool {
    text.windows(2).any(|pair| pair == b"\r\n")
}

fn replaced(text: &[u8], list: &[&Suggestion]) -> Option<Vec<u8>> {
    let mut lines: Vec<Vec<u8>> = text
        .split_inclusive(|&byte| byte == b'\n')
        .map(<[u8]>::to_vec)
        .collect();
    let mut list = list.to_vec();
    list.sort_by_key(|one| one.line);
    if list.windows(2).any(|two| two[0].end_line >= two[1].line) {
        return None;
    }
    for one in list.iter().rev() {
        let range = one.line.checked_sub(1)?..one.end_line;
        let there = lines.get(range.clone())?;
        if there.is_empty() {
            return None;
        }
        let bare = |line: &[u8]| {
            String::from_utf8_lossy(line)
                .trim_end_matches(['\r', '\n'])
                .to_string()
        };
        let same = |was: &Vec<String>| {
            was.len() == there.len()
                && was
                    .iter()
                    .zip(there)
                    .all(|(was, line)| was.trim_end_matches('\r') == bare(line))
        };
        if !one.was.as_ref().is_none_or(same) {
            return None;
        }
        let ending: &[u8] = if text
            .split_inclusive(|&byte| byte == b'\n')
            .next()
            .is_some_and(|first| first.ends_with(b"\r\n"))
        {
            b"\r\n"
        } else {
            b"\n"
        };
        let unfinished = there.last().is_some_and(|line| !line.ends_with(b"\n"));
        let count = one.lines.len();
        let new = one.lines.iter().enumerate().map(|(at, line)| {
            let mut line = line.trim_end_matches('\r').as_bytes().to_vec();
            if !unfinished || at + 1 < count {
                line.extend_from_slice(ending);
            }
            line
        });
        lines.splice(range, new.collect::<Vec<_>>());
    }
    Some(lines.concat())
}

struct Folder(PathBuf);

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// `text` with the step from `from` to `to`, or None when both changed the same lines.
fn merged(text: &[u8], from: &[u8], to: &[u8]) -> Result<Option<Vec<u8>>, String> {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    if text == from {
        return Ok(Some(to.to_vec()));
    }
    let number = NEXT.fetch_add(1, Ordering::Relaxed);
    let name = format!("tenhand-suggestion-{}-{number}", std::process::id());
    let folder = Folder(std::env::temp_dir().join(name));
    let failed = |error: std::io::Error| format!("Couldn't compare the versions: {error}");
    std::fs::create_dir_all(&folder.0).map_err(failed)?;
    for (name, content) in [("now", text), ("from", from), ("to", to)] {
        std::fs::write(folder.0.join(name), content).map_err(failed)?;
    }
    let output = git_output(&folder.0, &["merge-file", "-p", "-q", "now", "from", "to"])?;
    match output.status.code() {
        Some(0) => Ok(Some(output.stdout)),
        Some(1..=127) => Ok(None),
        _ => Err(String::from_utf8_lossy(&output.stderr).trim().to_string()),
    }
}

fn message(suggestions: &[Suggestion]) -> String {
    let mut people: Vec<&str> = Vec::new();
    let mut credits: Vec<String> = Vec::new();
    for one in suggestions {
        if !people.contains(&one.by.as_str()) {
            people.push(&one.by);
        }
        let Some(credit) = &one.credit else { continue };
        let name: String = credit
            .name
            .chars()
            .filter(|c| !c.is_control() && !matches!(c, '<' | '>'))
            .collect();
        let name = if name.trim().is_empty() {
            &one.by
        } else {
            name.trim()
        };
        let line = format!(
            "Co-authored-by: {name} <{}+{}@users.noreply.github.com>",
            credit.id, one.by
        );
        if !credits.contains(&line) {
            credits.push(line);
        }
    }
    let title = match people[..] {
        [one] if suggestions.len() == 1 => format!("Apply suggestion from @{one}"),
        [one] => format!("Apply suggestions from @{one}"),
        _ => "Apply suggestions from code review".into(),
    };
    if credits.is_empty() {
        title
    } else {
        format!("{title}\n\n{}", credits.join("\n"))
    }
}

fn take_back(root: &Path, sha: &str) -> Result<(), String> {
    if git(root, &["rev-parse", "HEAD"])? != sha {
        return Err("There are newer commits, so this one can't be undone here.".into());
    }
    let mut writes = Vec::new();
    for file in last_commit_paths(root)? {
        let blob =
            |commit: &str| git_bytes(root, &["cat-file", "blob", &format!("{commit}:{file}")]);
        let disk = root.join(&file);
        let now = std::fs::read(&disk).map_err(|e| format!("Couldn't read {file}: {e}"))?;
        let Some(before) = on_disk(&now, &blob("HEAD")?, &blob("HEAD~1")?)? else {
            return Err(format!(
                "Those lines in {file} were changed again, so this can't be undone here."
            ));
        };
        writes.push((disk, before));
    }
    undo(root, sha)?;
    for (disk, before) in writes {
        std::fs::write(&disk, before)
            .map_err(|error| format!("Couldn't write {}: {error}", disk.display()))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    struct Repos(Folder);

    impl Repos {
        fn new(name: &str) -> Self {
            let root =
                std::env::temp_dir().join(format!("tenhand-suggest-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(&root).unwrap();
            git(&root, &["init", "-q", "--bare", "-b", "main", "origin.git"]).unwrap();
            git(&root, &["clone", "-q", "origin.git", "work"]).unwrap();
            let repos = Self(Folder(root));
            let work = repos.work();
            for (key, value) in [
                ("user.name", "t"),
                ("user.email", "t@example.com"),
                ("core.autocrlf", "false"),
                ("commit.gpgsign", "false"),
            ] {
                git(&work, &["config", key, value]).unwrap();
            }
            git(&work, &["checkout", "-q", "-B", "feat/x"]).unwrap();
            fs::write(work.join("a.ts"), "1\n2\n3\n4\n5\n6\n7\n8\n").unwrap();
            git(&work, &["add", "."]).unwrap();
            git(&work, &["commit", "-qm", "first"]).unwrap();
            git(&work, &["push", "-q", "-u", "origin", "feat/x"]).unwrap();
            repos
        }

        fn work(&self) -> PathBuf {
            self.0.0.join("work")
        }

        fn head(&self) -> String {
            git(&self.work(), &["rev-parse", "HEAD"]).unwrap()
        }

        fn text(&self) -> String {
            fs::read_to_string(self.work().join("a.ts")).unwrap()
        }
    }

    fn suggest(line: usize, end_line: usize, was: &[&str], lines: &[&str]) -> Suggestion {
        let owned = |list: &[&str]| list.iter().map(|one| one.to_string()).collect();
        Suggestion {
            key: format!("k{line}"),
            file: "a.ts".into(),
            line,
            end_line,
            was: Some(owned(was)),
            lines: owned(lines),
            by: "mira".into(),
            credit: Some(Credit {
                id: 7,
                name: "Mira <K>".into(),
            }),
        }
    }

    #[test]
    fn commits_only_the_suggestions_and_undoes_them() {
        let repos = Repos::new("apply");
        let work = repos.work();
        let before = repos.head();
        fs::write(work.join("a.ts"), "1\n2\n3\n4\n5\n6\n7\n8\nmine\n").unwrap();
        fs::write(work.join("other.ts"), "new").unwrap();
        let list = [
            suggest(2, 3, &["2", "3"], &["two"]),
            suggest(5, 5, &["5"], &[]),
        ];
        let Applied::Done { sha, unpushed } = apply(&work, "feat/x", &before, &list).unwrap()
        else {
            panic!("not applied");
        };
        assert_eq!((sha.as_str(), unpushed), (repos.head().as_str(), 1));
        assert_eq!(
            git(&work, &["show", "HEAD:a.ts"]).unwrap(),
            "1\ntwo\n4\n6\n7\n8"
        );
        assert_eq!(repos.text(), "1\ntwo\n4\n6\n7\n8\nmine\n");
        assert_eq!(
            git(&work, &["log", "-1", "--format=%B"]).unwrap(),
            "Apply suggestions from @mira\n\nCo-authored-by: Mira K <7+mira@users.noreply.github.com>"
        );
        take_back(&work, &sha).unwrap();
        assert_eq!(repos.head(), before);
        assert_eq!(repos.text(), "1\n2\n3\n4\n5\n6\n7\n8\nmine\n");
    }

    #[test]
    fn leaves_everything_alone_when_the_lines_changed() {
        let repos = Repos::new("moved");
        let work = repos.work();
        let head = repos.head();
        let moved = |list: &[Suggestion]| apply(&work, "feat/x", &head, list).unwrap();
        let gone = Applied::Moved {
            keys: vec!["k2".into()],
        };
        assert_eq!(moved(&[suggest(2, 2, &["other"], &["x"])]), gone);
        fs::write(work.join("a.ts"), "1\nmine\n3\n4\n5\n6\n7\n8\n").unwrap();
        assert_eq!(moved(&[suggest(2, 2, &["2"], &["x"])]), gone);
        assert_eq!(repos.text(), "1\nmine\n3\n4\n5\n6\n7\n8\n");
        assert_eq!(repos.head(), head);
    }

    #[test]
    fn finds_the_lines_after_other_commits_here() {
        let repos = Repos::new("shifted");
        let work = repos.work();
        let head = repos.head();
        fs::write(work.join("a.ts"), "0\n1\n2\n3\n4\n5\n6\n7\n8\n").unwrap();
        git(&work, &["commit", "-qam", "second"]).unwrap();
        let done = apply(&work, "feat/x", &head, &[suggest(6, 6, &["6"], &["six"])]).unwrap();
        assert!(matches!(done, Applied::Done { unpushed: 2, .. }));
        assert_eq!(repos.text(), "0\n1\n2\n3\n4\n5\nsix\n7\n8\n");
    }

    #[test]
    fn keeps_line_endings() {
        let one = suggest(2, 2, &["b"], &["x", "y"]);
        assert_eq!(
            replaced(b"a\r\nb\r\n", &[&one]).unwrap(),
            b"a\r\nx\r\ny\r\n"
        );
        assert_eq!(replaced(b"a\nb", &[&one]).unwrap(), b"a\nx\ny");
        assert_eq!(replaced(b"a\n", &[&one]), None);
        assert_eq!(
            on_disk(b"a\r\nb\r\n", b"a\nb\n", b"a\nc\n")
                .unwrap()
                .unwrap(),
            b"a\r\nc\r\n"
        );
    }
}
