use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, State};

use crate::checkpoints::changed_since_start;
use crate::commit_parts::{Picked, entry};
use crate::review::{parse_name_status, parse_numstat, root_of};
use crate::sidecar::{Command, Sidecar};
use crate::worktree::{git, git_bytes, git_fed};

const MAX_DIFF: usize = 60_000;
const MAX_NEW_FILE_LINES: usize = 200;
const MAX_HOOK_LINES: usize = 200;
const RECENT_SUBJECTS: &str = "15";
const HOOKS: &[&str] = &["pre-commit", "prepare-commit-msg", "commit-msg"];

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingFile {
    path: String,
    old_path: Option<String>,
    status: String,
    added: Option<u32>,
    removed: Option<u32>,
    /// Differs whenever the file on disk was written again.
    stamp: String,
    /// Unchanged since before the session's first message.
    older: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Uncommitted {
    branch: Option<String>,
    /// The same for every worktree of a project.
    project: String,
    files: Vec<PendingFile>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum CommitOutcome {
    #[serde(rename_all = "camelCase")]
    Done {
        sha: String,
        left: usize,
        /// Files that a hook staged again, with changes that were left out.
        hook_added: Vec<String>,
    },
    HookStopped {
        output: String,
    },
    /// Nothing was committed, because the picked changes in this file aren't there anymore.
    Moved {
        file: String,
    },
}

#[tauri::command(async)]
pub fn uncommitted_files(
    path: String,
    session_id: Option<String>,
    app: AppHandle,
) -> Result<Uncommitted, String> {
    let root = root_of(Path::new(&path))?;
    let mut files = pending(&root)?;
    if let Some(changed) = session_id.and_then(|id| changed_since_start(&app, &id, &path)) {
        for file in &mut files {
            let touched = sides(file).any(|side| changed.contains(side));
            file.older = !touched;
        }
    }
    let branch = git(&root, &["branch", "--show-current"])?;
    Ok(Uncommitted {
        branch: (!branch.is_empty()).then_some(branch),
        project: git(
            &root,
            &["rev-parse", "--path-format=absolute", "--git-common-dir"],
        )?,
        files,
    })
}

#[tauri::command(async)]
pub fn draft_commit_message(
    path: String,
    files: Vec<String>,
    parts: Vec<Picked>,
    request_id: String,
    app: AppHandle,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    let root = root_of(Path::new(&path))?;
    let diff = draft_diff(&root, &files, &parts)?;
    if diff.trim().is_empty() {
        return Err("There's nothing to commit.".into());
    }
    sidecar.send_as(
        &crate::accounts::in_use(&app)?,
        &Command::CommitDraft {
            request_id,
            cwd: root.display().to_string(),
            diff,
            recent: recent_subjects(&root),
        },
    )
}

/// `parts` narrows some of the files down to the changes picked in them. `amend` is the last
/// commit, when the files are added to that one instead.
#[tauri::command(async)]
pub fn commit_changes(
    path: String,
    files: Vec<String>,
    parts: Vec<Picked>,
    message: String,
    amend: Option<String>,
) -> Result<CommitOutcome, String> {
    commit(
        &root_of(Path::new(&path))?,
        &files,
        &parts,
        &message,
        amend.as_deref(),
        &[],
    )
}

/// `before` is the commit that `sha` replaced, if it did.
#[tauri::command(async)]
pub fn undo_commit(path: String, sha: String, before: Option<String>) -> Result<(), String> {
    let root = root_of(Path::new(&path))?;
    match before {
        Some(before) => undo_amend(&root, &sha, &before),
        None => undo(&root, &sha),
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LastCommit {
    sha: String,
    message: String,
    /// Milliseconds since 1970.
    at: u64,
    /// Why nothing can be added to it.
    closed: Option<String>,
}

/// None before the first commit.
#[tauri::command(async)]
pub fn last_commit(path: String) -> Result<Option<LastCommit>, String> {
    last(&root_of(Path::new(&path))?)
}

fn last(root: &Path) -> Result<Option<LastCommit>, String> {
    if !has_commits(root) {
        return Ok(None);
    }
    let shown = git(
        root,
        &["log", "-1", "--format=%H%x1f%ct%x1f%P%x1f%B", "HEAD"],
    )?;
    let mut parts = shown.splitn(4, '\x1f');
    let mut next = || parts.next().unwrap_or_default().trim().to_string();
    let (sha, at, parents, message) = (next(), next(), next(), next());
    let closed = if finishing_a_merge(root)? {
        Some("A merge is being finished here")
    } else if parents.split_whitespace().count() > 1 {
        Some("It's a merge commit")
    } else if is_pushed(root, &sha)? {
        Some("Already pushed. Make a new commit instead")
    } else {
        None
    };
    Ok(Some(LastCommit {
        at: at.parse::<u64>().unwrap_or(0) * 1000,
        closed: closed.map(str::to_string),
        sha,
        message,
    }))
}

fn is_pushed(root: &Path, sha: &str) -> Result<bool, String> {
    Ok(!git(root, &["branch", "-r", "--contains", sha])?.is_empty())
}

/// An index file of our own beside git's, so what someone staged by hand is never touched.
struct ScratchIndex(PathBuf);

impl ScratchIndex {
    fn copy_of(root: &Path) -> Result<Self, String> {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let number = NEXT.fetch_add(1, Ordering::Relaxed);
        let name = format!("tenhand-{}-{number}.index", std::process::id());
        let scratch = Self(git_path(root, &name)?);
        let real = git_path(root, "index")?;
        if real.exists() {
            std::fs::copy(&real, &scratch.0)
                .map_err(|error| format!("Couldn't read what's staged: {error}"))?;
        }
        Ok(scratch)
    }

    /// The last commit plus the named files as they are on disk now, or as `partly` has them.
    fn with_only(
        root: &Path,
        files: &HashSet<&str>,
        gone: &HashSet<&str>,
        partly: &[Partly],
    ) -> Result<Self, String> {
        let files = &files
            .iter()
            .copied()
            .filter(|file| partly.iter().all(|one| one.path != *file))
            .collect::<HashSet<_>>();
        let scratch = Self::copy_of(root)?;
        let staged = git_bytes(root, &["ls-files", "--stage", "-z"])?;
        let base: &[&str] = if has_commits(root) {
            &["read-tree", "--reset", "HEAD"]
        } else {
            &["read-tree", "--empty"]
        };
        scratch.git(root, base, Vec::new())?;
        // Windows files have no executable bit, so a staged `chmod +x` only lives in the index.
        scratch.git(
            root,
            &["update-index", "-z", "--index-info"],
            staged_entries(&staged, files),
        )?;
        // A missing entry isn't enough to remove a path that only changed case, or that is now ignored.
        scratch.git(
            root,
            &["update-index", "--force-remove", "-z", "--stdin"],
            nul_separated(files.intersection(gone).copied()),
        )?;
        scratch.git(
            root,
            &[
                "update-index",
                "--add",
                "--remove",
                "--replace",
                "-z",
                "--stdin",
            ],
            nul_separated(files.difference(gone).copied()),
        )?;
        let entries: Vec<String> = partly.iter().map(Partly::index_info).collect();
        scratch.git(
            root,
            &["update-index", "-z", "--index-info"],
            nul_separated(entries.iter().map(String::as_str)),
        )?;
        Ok(scratch)
    }

    fn git(&self, root: &Path, args: &[&str], input: Vec<u8>) -> Result<Vec<u8>, String> {
        git_fed(root, Some(&self.0), args, input)
    }
}

impl Drop for ScratchIndex {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// A file with only some of its changes, already stored as a blob.
pub(crate) struct Partly<'a> {
    pub(crate) path: &'a str,
    pub(crate) mode: String,
    pub(crate) sha: String,
}

impl Partly<'_> {
    fn index_info(&self) -> String {
        format!("{} {}\t{}", self.mode, self.sha, self.path)
    }
}

/// Or the first file whose changes aren't the ones that were picked from anymore.
fn store<'a>(root: &Path, parts: &'a [Picked]) -> Result<Result<Vec<Partly<'a>>, &'a str>, String> {
    let mut stored = Vec::new();
    for picked in parts {
        let path = picked.path.as_str();
        let Some((mode, sha)) = entry(root, picked)? else {
            return Ok(Err(path));
        };
        stored.push(Partly { path, mode, sha });
    }
    Ok(Ok(stored))
}

fn git_path(root: &Path, name: &str) -> Result<PathBuf, String> {
    git(
        root,
        &["rev-parse", "--path-format=absolute", "--git-path", name],
    )
    .map(PathBuf::from)
}

fn has_commits(root: &Path) -> bool {
    git(root, &["rev-parse", "--verify", "--quiet", "HEAD"]).is_ok()
}

pub(crate) fn nul_separated<'a>(paths: impl Iterator<Item = &'a str>) -> Vec<u8> {
    paths
        .flat_map(|path| path.bytes().chain(std::iter::once(0)))
        .collect()
}

/// `git ls-files --stage -z` entries are "mode sha stage\tpath".
fn staged_entries(listed: &[u8], files: &HashSet<&str>) -> Vec<u8> {
    String::from_utf8_lossy(listed)
        .split('\0')
        .filter(|entry| {
            entry
                .split_once('\t')
                .is_some_and(|(info, path)| info.ends_with(" 0") && files.contains(path))
        })
        .flat_map(|entry| entry.bytes().chain(std::iter::once(0)))
        .collect()
}

pub(crate) fn sides(file: &PendingFile) -> impl Iterator<Item = &str> {
    std::iter::once(file.path.as_str()).chain(file.old_path.as_deref())
}

fn gone(files: &[PendingFile]) -> HashSet<&str> {
    files
        .iter()
        .filter_map(|file| match file.status.as_str() {
            "D" => Some(file.path.as_str()),
            _ => file.old_path.as_deref(),
        })
        .collect()
}

/// Everything on disk that differs from the last commit, whether or not it's staged.
pub(crate) fn pending(root: &Path) -> Result<Vec<PendingFile>, String> {
    let scratch = ScratchIndex::copy_of(root)?;
    let untracked = git_bytes(root, &["ls-files", "--others", "--exclude-standard", "-z"])?;
    let untracked = String::from_utf8_lossy(&untracked);
    // A repository inside this one is listed as a folder; its files aren't ours to commit.
    let new_files = nul_separated(
        untracked
            .split('\0')
            .filter(|path| !path.is_empty() && !path.ends_with('/')),
    );
    if !new_files.is_empty() {
        scratch.git(
            root,
            &[
                "--literal-pathspecs",
                "add",
                "--intent-to-add",
                "--pathspec-from-file=-",
                "--pathspec-file-nul",
            ],
            new_files,
        )?;
    }
    let base = if has_commits(root) {
        "HEAD".to_string()
    } else {
        let empty_tree = git_fed(root, None, &["mktree"], Vec::new())?;
        String::from_utf8_lossy(&empty_tree).trim().to_string()
    };
    let compare = |format: &str| {
        scratch
            .git(
                root,
                &[
                    "diff",
                    "-M",
                    "--no-ext-diff",
                    "--ignore-submodules=dirty",
                    format,
                    "-z",
                    &base,
                ],
                Vec::new(),
            )
            .map(|out| String::from_utf8_lossy(&out).into_owned())
    };
    let names = compare("--name-status")?;
    let counts = parse_numstat(&compare("--numstat")?);
    let mut seen = HashSet::new();
    let mut files: Vec<PendingFile> = parse_name_status(&names)
        .into_iter()
        .filter(|file| seen.insert(file.path.clone()))
        .map(|file| {
            let (added, removed) = counts.get(&file.path).copied().unwrap_or((None, None));
            PendingFile {
                stamp: stamp(&root.join(&file.path)),
                path: file.path,
                old_path: file.old_path,
                status: file.status,
                added,
                removed,
                older: false,
            }
        })
        .collect();
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

pub(crate) fn stamp(path: &Path) -> String {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return String::new();
    };
    let written = meta
        .modified()
        .ok()
        .and_then(|at| at.duration_since(UNIX_EPOCH).ok())
        .unwrap_or_default();
    format!("{}-{}", meta.len(), written.as_nanos())
}

fn recent_subjects(root: &Path) -> Vec<String> {
    git(root, &["log", "-n", RECENT_SUBJECTS, "--format=%s"])
        .map(|out| out.lines().map(str::to_string).collect())
        .unwrap_or_default()
}

/// What a commit of these files would contain, without staging anything.
pub(crate) fn draft_diff(
    root: &Path,
    files: &[String],
    parts: &[Picked],
) -> Result<String, String> {
    let pending = pending(root)?;
    let known: HashSet<&str> = pending.iter().flat_map(sides).collect();
    let chosen = files
        .iter()
        .map(String::as_str)
        .filter(|path| known.contains(path))
        .collect();
    let partly = store(root, parts)?.map_err(|file| format!("{file} changed in the meantime."))?;
    let scratch = ScratchIndex::with_only(root, &chosen, &gone(&pending), &partly)?;
    let diff = scratch.git(
        root,
        &[
            "-c",
            "core.quotePath=false",
            "diff",
            "--cached",
            "-M",
            "--no-color",
            "--no-ext-diff",
        ],
        Vec::new(),
    )?;
    Ok(cap(
        shorten_new_files(&String::from_utf8_lossy(&diff)),
        MAX_DIFF,
    ))
}

/// One long new file would otherwise push every other change out of the capped diff.
fn shorten_new_files(diff: &str) -> String {
    let mut short = String::new();
    let mut new_file = false;
    let mut lines = 0;
    for line in diff.split_inclusive('\n') {
        if line.starts_with("diff --git ") {
            (new_file, lines) = (false, 0);
        } else if line.starts_with("new file mode ") {
            new_file = true;
        } else if new_file && line.starts_with('+') {
            lines += 1;
        }
        if lines <= MAX_NEW_FILE_LINES {
            short.push_str(line);
        } else if lines == MAX_NEW_FILE_LINES + 1 && line.starts_with('+') {
            short.push_str("[rest of this new file left out]\n");
        }
    }
    short
}

pub(crate) fn cap(mut text: String, max: usize) -> String {
    if text.len() <= max {
        return text;
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    text.truncate(end);
    text.push_str("\n[diff cut short]");
    text
}

/// Each paragraph becomes its own `-m`, which git joins with blank lines as written.
fn paragraphs(message: &str) -> Vec<String> {
    message
        .replace("\r\n", "\n")
        .split("\n\n")
        .map(str::trim)
        .filter(|paragraph| !paragraph.is_empty())
        .map(str::to_string)
        .collect()
}

pub(crate) fn commit(
    root: &Path,
    files: &[String],
    parts: &[Picked],
    message: &str,
    amend: Option<&str>,
    config: &[&str],
) -> Result<CommitOutcome, String> {
    let paragraphs = paragraphs(message);
    if paragraphs.is_empty() {
        return Err("Write a commit message first.".into());
    }
    if let Some(amend) = amend {
        match last(root)? {
            Some(last) if last.sha != amend => {
                return Err("There's a newer commit now. Look at it before adding to it.".into());
            }
            Some(LastCommit {
                closed: Some(reason),
                ..
            }) => return Err(format!("Can't add to the last commit. {reason}.")),
            _ => {}
        }
    }
    if files.is_empty() && amend.is_none() {
        return Err("Tick at least one file.".into());
    }
    let pending_files = pending(root)?;
    if pending_files.is_empty() && amend.is_none() {
        return Err("There's nothing to commit.".into());
    }
    let chosen: HashSet<&str> = files.iter().map(String::as_str).collect();
    let known: HashSet<&str> = pending_files.iter().flat_map(sides).collect();
    let partly = match store(root, parts)? {
        Ok(partly) => partly,
        Err(file) => return Ok(CommitOutcome::Moved { file: file.into() }),
    };
    if let Some(path) = files.iter().find(|path| !known.contains(path.as_str())) {
        return Err(format!(
            "{path} has no changes to commit anymore. Check the list and try again."
        ));
    }
    if (known.len() > chosen.len() || !parts.is_empty()) && finishing_a_merge(root)? {
        return Err("A merge is being finished here, so every file has to go in whole.".into());
    }
    let scratch = ScratchIndex::with_only(root, &chosen, &gone(&pending_files), &partly)?;
    let mut args: Vec<&str> = config.to_vec();
    args.extend(["commit", "-q"]);
    if amend.is_some() {
        args.push("--amend");
    }
    for paragraph in &paragraphs {
        args.extend(["-m", paragraph.as_str()]);
    }
    if let Err(error) = scratch.git(root, &args, Vec::new()) {
        let unchanged = || {
            scratch
                .git(root, &["diff", "--cached", "--quiet"], Vec::new())
                .is_ok()
        };
        if error.is_empty() && amend.is_none() && unchanged() {
            return Err("There's nothing to commit.".into());
        }
        return if stopped_by_hook(root, &error) {
            Ok(CommitOutcome::HookStopped {
                output: last_lines(&error, MAX_HOOK_LINES),
            })
        } else {
            Err(error)
        };
    }
    let sha = git(root, &["rev-parse", "--short", "HEAD"])?;
    let hook_added = partly
        .iter()
        .filter(|one| {
            let now = git(root, &["rev-parse", &format!("HEAD:{}", one.path)]);
            now.is_ok_and(|sha| sha != one.sha)
        })
        .map(|one| one.path.to_string())
        .collect();
    let mut committed = last_commit_paths(root)?;
    committed.extend(files.iter().cloned());
    match_index_to_head(root, &committed).map_err(|error| {
        format!("Committed as {sha}, but git's staging area couldn't be updated: {error}")
    })?;
    Ok(CommitOutcome::Done {
        sha,
        left: pending(root).map(|files| files.len()).unwrap_or(0),
        hook_added,
    })
}

pub(crate) fn finishing_a_merge(root: &Path) -> Result<bool, String> {
    for name in ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"] {
        if git_path(root, name)?.exists() {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Commits these blobs on top of the last commit and nothing else. The outer result is git's, the
/// inner one holds what a hook said when it stopped the commit.
pub(crate) fn commit_blobs(
    root: &Path,
    blobs: &[Partly],
    message: &str,
) -> Result<Result<String, String>, String> {
    let scratch = ScratchIndex::with_only(root, &HashSet::new(), &HashSet::new(), blobs)?;
    if let Err(error) = scratch.git(root, &["commit", "-q", "-m", message], Vec::new()) {
        return if stopped_by_hook(root, &error) {
            Ok(Err(last_lines(&error, MAX_HOOK_LINES)))
        } else {
            Err(error)
        };
    }
    let sha = git(root, &["rev-parse", "HEAD"])?;
    let _ = match_index_to_head(root, &last_commit_paths(root)?);
    Ok(Ok(sha))
}

/// Git passes a hook's own words through without saying they came from one.
fn stopped_by_hook(root: &Path, error: &str) -> bool {
    let from_git = error.lines().any(|line| line.starts_with("fatal: "));
    !from_git
        && HOOKS
            .iter()
            .any(|hook| git_path(root, &format!("hooks/{hook}")).is_ok_and(|path| path.exists()))
}

fn last_lines(text: &str, max: usize) -> String {
    let lines: Vec<&str> = text.lines().collect();
    lines[lines.len().saturating_sub(max)..].join("\n")
}

pub(crate) fn last_commit_paths(root: &Path) -> Result<Vec<String>, String> {
    let out = git_bytes(
        root,
        &[
            "diff-tree",
            "--root",
            "--no-commit-id",
            "--name-only",
            "--no-renames",
            "-r",
            "-z",
            "HEAD",
        ],
    )?;
    Ok(String::from_utf8_lossy(&out)
        .split('\0')
        .filter(|path| !path.is_empty())
        .map(str::to_string)
        .collect())
}

pub(crate) fn match_index_to_head(root: &Path, paths: &[String]) -> Result<(), String> {
    let mut attempts = 0;
    loop {
        let reset = git_fed(
            root,
            None,
            &[
                "--literal-pathspecs",
                "reset",
                "-q",
                "--pathspec-from-file=-",
                "--pathspec-file-nul",
            ],
            nul_separated(paths.iter().map(String::as_str)),
        );
        match reset {
            // An agent's own git command can hold the lock for a moment.
            Err(error) if error.contains("index.lock") && attempts < 20 => {
                attempts += 1;
                std::thread::sleep(Duration::from_millis(100));
            }
            other => return other.map(drop),
        }
    }
}

pub(crate) fn undo(root: &Path, sha: &str) -> Result<(), String> {
    let head = git(root, &["rev-parse", "HEAD"])?;
    if git(root, &["rev-parse", "--verify", "--quiet", sha]).ok() != Some(head.clone()) {
        return Err("There are newer commits, so this one can't be undone here.".into());
    }
    let parents = git(root, &["rev-list", "--parents", "-n", "1", "HEAD"])?;
    match parents.split_whitespace().count() {
        1 => return Err("This is the first commit, so there's nothing to go back to.".into()),
        2 => {}
        _ => return Err("This commit finished a merge, so it can't be undone here.".into()),
    }
    if is_pushed(root, &head)? {
        return Err("This commit is already pushed, so it can't be undone here.".into());
    }
    let paths = last_commit_paths(root)?;
    git(root, &["reset", "-q", "--soft", "HEAD~1"])?;
    match_index_to_head(root, &paths)
}

/// Puts the commit from before back, and leaves what was added to it uncommitted.
fn undo_amend(root: &Path, sha: &str, before: &str) -> Result<(), String> {
    let head = git(root, &["rev-parse", "HEAD"])?;
    if git(root, &["rev-parse", "--verify", "--quiet", sha]).ok() != Some(head.clone()) {
        return Err("There are newer commits, so this can't be undone here.".into());
    }
    if is_pushed(root, &head)? {
        return Err("This commit is already pushed, so it can't be undone here.".into());
    }
    let changed = git_bytes(
        root,
        &["diff", "--name-only", "--no-renames", "-z", before, &head],
    )?;
    git(root, &["reset", "-q", "--soft", before])?;
    let paths: Vec<String> = String::from_utf8_lossy(&changed)
        .split('\0')
        .filter(|path| !path.is_empty())
        .map(str::to_string)
        .collect();
    if paths.is_empty() {
        return Ok(());
    }
    match_index_to_head(root, &paths)
}

#[cfg(test)]
mod tests {
    use super::*;

    const AUTHOR: &[&str] = &["-c", "user.name=t", "-c", "user.email=t@t"];

    struct Repo(PathBuf);

    impl Repo {
        fn empty(name: &str) -> Self {
            let root =
                std::env::temp_dir().join(format!("tenhand-commit-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&root);
            std::fs::create_dir_all(&root).unwrap();
            git(&root, &["init", "-q", "-b", "main"]).unwrap();
            git(&root, &["config", "core.autocrlf", "false"]).unwrap();
            Self(root)
        }

        fn with(name: &str, files: &[(&str, &str)]) -> Self {
            let repo = Self::empty(name);
            for (path, text) in files {
                repo.write(path, text);
            }
            repo.git(&["add", "-A"]);
            let mut args = AUTHOR.to_vec();
            args.extend(["commit", "-q", "-m", "chore: start"]);
            repo.git(&args);
            repo
        }

        fn write(&self, path: &str, text: &str) {
            let file = self.0.join(path);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, text).unwrap();
        }

        fn remove(&self, path: &str) {
            std::fs::remove_file(self.0.join(path)).unwrap();
        }

        fn git(&self, args: &[&str]) -> String {
            git(&self.0, args).unwrap()
        }

        fn pending(&self) -> Vec<(String, String)> {
            pending(&self.0)
                .unwrap()
                .into_iter()
                .map(|file| (file.status, file.path))
                .collect()
        }

        fn commit(&self, files: &[&str]) -> Result<CommitOutcome, String> {
            let files: Vec<String> = files.iter().map(|file| file.to_string()).collect();
            commit(&self.0, &files, &[], "feat: chosen", None, AUTHOR)
        }

        fn committed(&self) -> Vec<String> {
            last_commit_paths(&self.0).unwrap()
        }

        fn staged(&self) -> String {
            self.git(&["diff", "--cached", "--name-only"])
        }

        fn scratch_files(&self) -> usize {
            std::fs::read_dir(self.0.join(".git"))
                .unwrap()
                .flatten()
                .filter(|entry| entry.file_name().to_string_lossy().starts_with("tenhand-"))
                .count()
        }
    }

    impl Drop for Repo {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn left(outcome: CommitOutcome) -> usize {
        match outcome {
            CommitOutcome::Done { left, .. } => left,
            other => panic!("{other:?}"),
        }
    }

    fn pair(status: &str, path: &str) -> (String, String) {
        (status.into(), path.into())
    }

    #[test]
    fn splits_a_message_into_paragraphs() {
        assert_eq!(
            paragraphs("feat: x\r\n\r\nWhy it matters.\n\n\n  "),
            ["feat: x", "Why it matters."]
        );
        assert!(paragraphs("  \n ").is_empty());
    }

    #[test]
    fn cuts_a_long_diff_on_a_character_boundary() {
        assert_eq!(cap("ab".into(), 5), "ab");
        assert_eq!(cap("aéb".into(), 2), "a\n[diff cut short]");
    }

    #[test]
    fn shortens_a_long_new_file_but_not_an_edited_one() {
        let long = "+x\n".repeat(MAX_NEW_FILE_LINES + 50);
        let diff =
            format!("diff --git a b\nnew file mode 100644\n{long}diff --git c d\n{long}+end\n");
        let short = shorten_new_files(&diff);
        assert_eq!(short.matches("[rest of this new file left out]").count(), 1);
        assert_eq!(short.matches("+x\n").count(), MAX_NEW_FILE_LINES * 2 + 50);
        assert!(short.ends_with("+end\n"));
    }

    #[test]
    fn makes_the_first_commit_from_chosen_files() {
        let repo = Repo::empty("first");
        repo.write("a.ts", "one\n");
        repo.write("b.ts", "two\n");
        assert_eq!(repo.pending(), [pair("A", "a.ts"), pair("A", "b.ts")]);
        assert_eq!(left(repo.commit(&["a.ts"]).unwrap()), 1);
        assert_eq!(repo.committed(), ["a.ts"]);
        assert_eq!(repo.git(&["status", "--porcelain"]), "?? b.ts");
        let sha = repo.git(&["rev-parse", "HEAD"]);
        assert!(undo(&repo.0, &sha).unwrap_err().contains("first commit"));
    }

    #[test]
    fn commits_only_chosen_edits_deletions_and_new_files() {
        let repo = Repo::with(
            "chosen",
            &[
                ("edit.ts", "1\n"),
                ("keep.ts", "1\n"),
                ("gone.ts", "aaa\n"),
                ("later.ts", "bbb\n"),
            ],
        );
        repo.write("edit.ts", "2\n");
        repo.write("keep.ts", "2\n");
        repo.remove("gone.ts");
        repo.remove("later.ts");
        repo.write("new.ts", "new\n");
        repo.write("note.md", "note\n");

        assert_eq!(
            left(repo.commit(&["edit.ts", "gone.ts", "new.ts"]).unwrap()),
            3
        );
        assert_eq!(repo.committed(), ["edit.ts", "gone.ts", "new.ts"]);
        assert_eq!(
            repo.pending(),
            [
                pair("M", "keep.ts"),
                pair("D", "later.ts"),
                pair("A", "note.md")
            ]
        );
        assert_eq!(repo.staged(), "");
        assert_eq!(
            std::fs::read_to_string(repo.0.join("keep.ts")).unwrap(),
            "2\n"
        );
        assert_eq!(repo.scratch_files(), 0);
    }

    #[test]
    fn keeps_both_sides_of_a_rename_together() {
        let text = "one\ntwo\nthree\nfour\n";
        let repo = Repo::with("rename", &[("old name.ts", text), ("other.ts", "1\n")]);
        std::fs::rename(repo.0.join("old name.ts"), repo.0.join("new name.ts")).unwrap();
        repo.write("other.ts", "2\n");
        let files = pending(&repo.0).unwrap();
        assert_eq!(files[0].old_path.as_deref(), Some("old name.ts"));
        assert_eq!((files[0].status.as_str(), files.len()), ("R", 2));

        assert_eq!(
            left(repo.commit(&["new name.ts", "old name.ts"]).unwrap()),
            1
        );
        assert_eq!(
            repo.git(&["show", "-M", "--format=", "--name-status", "HEAD"]),
            "R100\told name.ts\tnew name.ts"
        );
        assert_eq!(repo.pending(), [pair("M", "other.ts")]);
    }

    #[test]
    fn commits_a_rename_that_only_changes_case() {
        let repo = Repo::with("case", &[("readme.md", "one\ntwo\nthree\n")]);
        repo.git(&["mv", "readme.md", "README.md"]);
        repo.commit(&["README.md", "readme.md"]).unwrap();
        assert_eq!(repo.git(&["ls-tree", "--name-only", "HEAD"]), "README.md");
        assert!(repo.pending().is_empty());
    }

    #[test]
    fn takes_names_with_spaces_other_letters_and_wildcards_literally() {
        let repo = Repo::with("names", &[("i.tsx", "1\n"), ("[id].tsx", "1\n")]);
        repo.write("i.tsx", "2\n");
        repo.write("[id].tsx", "2\n");
        repo.write("žalias katinas/日本 ąč.md", "labas\n");
        repo.write("žalias katinas/kitas.md", "ne\n");

        let chosen = ["[id].tsx", "žalias katinas/日本 ąč.md"];
        let diff = draft_diff(&repo.0, &chosen.map(String::from), &[]).unwrap();
        assert!(diff.contains("日本 ąč.md") && !diff.contains("kitas"));
        assert_eq!(left(repo.commit(&chosen).unwrap()), 2);
        assert_eq!(repo.committed(), chosen);
        assert_eq!(
            repo.pending(),
            [pair("M", "i.tsx"), pair("A", "žalias katinas/kitas.md")]
        );
    }

    #[test]
    fn leaves_files_staged_by_hand_staged() {
        let repo = Repo::with("staged", &[("mine.ts", "1\n"), ("theirs.ts", "1\n")]);
        repo.write("theirs.ts", "staged\n");
        repo.write("added.ts", "added\n");
        repo.git(&["add", "theirs.ts", "added.ts"]);
        repo.write("theirs.ts", "edited after staging\n");
        repo.write("mine.ts", "2\n");

        assert_eq!(left(repo.commit(&["mine.ts"]).unwrap()), 2);
        assert_eq!(repo.committed(), ["mine.ts"]);
        assert_eq!(repo.staged(), "added.ts\ntheirs.ts");
        assert_eq!(repo.git(&["show", ":theirs.ts"]), "staged");

        repo.commit(&["theirs.ts"]).unwrap();
        assert_eq!(
            repo.git(&["show", "HEAD:theirs.ts"]),
            "edited after staging"
        );
        assert_eq!(repo.staged(), "added.ts");
    }

    #[test]
    fn keeps_a_staged_executable_bit_and_an_ignored_file_that_was_added() {
        let repo = Repo::with("modes", &[(".env", "x\n")]);
        repo.write(".gitignore", "*.log\n.env\n");
        repo.write("run.sh", "echo\n");
        repo.write("kept.log", "log\n");
        repo.git(&["add", "-f", "kept.log", "run.sh"]);
        repo.git(&["update-index", "--chmod=+x", "run.sh"]);
        repo.git(&["rm", "-q", "--cached", ".env"]);
        assert!(repo.pending().contains(&pair("D", ".env")));

        repo.commit(&["run.sh", "kept.log", ".env", ".gitignore"])
            .unwrap();
        assert!(
            repo.git(&["ls-tree", "HEAD", "run.sh"])
                .starts_with("100755")
        );
        assert_eq!(
            repo.git(&["ls-tree", "--name-only", "HEAD"]),
            ".gitignore\nkept.log\nrun.sh"
        );
        assert!(repo.0.join(".env").exists());
    }

    #[test]
    fn commits_thousands_of_files() {
        let repo = Repo::with("many", &[("a.ts", "1\n")]);
        let names: Vec<String> = (0..3000)
            .map(|n| format!("a folder with a long name/another one/generated file {n:05}.txt"))
            .collect();
        for name in &names {
            repo.write(name, "x\n");
        }
        let chosen: Vec<&str> = names[1..].iter().map(String::as_str).collect();
        assert_eq!(left(repo.commit(&chosen).unwrap()), 1);
        assert_eq!(repo.committed().len(), 2999);
        assert_eq!(repo.pending(), [pair("A", &names[0])]);
    }

    #[test]
    fn commits_files_as_they_are_now_and_nothing_that_arrived_since() {
        let repo = Repo::with("moving", &[("a.ts", "1\n"), ("b.ts", "1\n")]);
        repo.write("a.ts", "2\n");
        repo.write("b.ts", "2\n");
        let before = pending(&repo.0).unwrap();
        repo.write("a.ts", "changed again\n");
        repo.write("late.ts", "late\n");
        let after = pending(&repo.0).unwrap();
        assert_ne!(before[0].stamp, after[0].stamp);
        assert_eq!(before[1], after[1]);

        assert_eq!(left(repo.commit(&["a.ts", "b.ts"]).unwrap()), 1);
        assert_eq!(repo.git(&["show", "HEAD:a.ts"]), "changed again");
        assert_eq!(repo.pending(), [pair("A", "late.ts")]);

        repo.write("a.ts", "3\n");
        let gone = repo.commit(&["a.ts", "b.ts"]).unwrap_err();
        assert!(gone.starts_with("b.ts has no changes to commit anymore."));
        assert!(repo.pending().contains(&pair("M", "a.ts")));
    }

    #[test]
    fn drafts_from_the_chosen_files_only_and_stages_nothing() {
        let repo = Repo::with("draft", &[("a.ts", "1\n"), ("b.ts", "1\n")]);
        repo.write("a.ts", "2\n");
        repo.write("b.ts", "2\n");
        repo.write(".env", "TOKEN=secret\n");
        repo.git(&["add", "b.ts"]);
        let diff = draft_diff(&repo.0, &["a.ts".into(), "vanished.ts".into()], &[]).unwrap();
        assert!(diff.contains("a.ts") && diff.contains("+2"));
        assert!(!diff.contains("b.ts") && !diff.contains("secret"));
        assert_eq!(repo.staged(), "b.ts");
        assert_eq!(recent_subjects(&repo.0), ["chore: start"]);
        assert_eq!(repo.scratch_files(), 0);
    }

    #[test]
    fn tells_the_window_how_a_commit_went() {
        let done = CommitOutcome::Done {
            sha: "a1".into(),
            left: 2,
            hook_added: vec!["b.ts".into()],
        };
        assert_eq!(
            serde_json::to_value(done).unwrap(),
            serde_json::json!({ "state": "done", "sha": "a1", "left": 2, "hookAdded": ["b.ts"] })
        );
        let stopped = CommitOutcome::HookStopped {
            output: "no".into(),
        };
        assert_eq!(
            serde_json::to_value(stopped).unwrap(),
            serde_json::json!({ "state": "hookStopped", "output": "no" })
        );
    }

    #[test]
    fn says_why_it_cannot_commit() {
        let repo = Repo::with("refuse", &[("a.ts", "1\n")]);
        assert_eq!(
            repo.commit(&["a.ts"]).unwrap_err(),
            "There's nothing to commit."
        );
        repo.write("a.ts", "2\n");
        assert_eq!(repo.commit(&[]).unwrap_err(), "Tick at least one file.");
        assert_eq!(
            commit(&repo.0, &["a.ts".into()], &[], "  ", None, AUTHOR).unwrap_err(),
            "Write a commit message first."
        );
    }

    #[test]
    fn a_failing_hook_changes_nothing() {
        let repo = Repo::with("hook", &[("a.ts", "1\n")]);
        repo.write("a.ts", "2\n");
        repo.write("new.ts", "new\n");
        repo.write(
            ".git/hooks/pre-commit",
            "#!/bin/sh\ngit diff --cached --name-only\necho 'never used' >&2\nexit 1\n",
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let hook = repo.0.join(".git/hooks/pre-commit");
            std::fs::set_permissions(hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        assert_eq!(
            repo.commit(&["new.ts"]).unwrap(),
            CommitOutcome::HookStopped {
                output: "new.ts\nnever used".into()
            }
        );
        assert_eq!(repo.staged(), "");
        assert_eq!(repo.pending(), [pair("M", "a.ts"), pair("A", "new.ts")]);
        assert_eq!(repo.scratch_files(), 0);
    }

    #[cfg(windows)]
    #[test]
    fn a_hook_that_fails_without_a_word_still_counts() {
        let repo = Repo::with("quiet", &[("a.ts", "1\n")]);
        repo.write("a.ts", "2\n");
        repo.write(".git/hooks/pre-commit", "#!/bin/sh\nexit 1\n");
        assert_eq!(
            repo.commit(&["a.ts"]).unwrap(),
            CommitOutcome::HookStopped { output: "".into() }
        );
    }

    #[test]
    fn finishes_a_merge_only_with_every_file() {
        let repo = Repo::with("merge", &[("a.ts", "1\n"), ("b.ts", "1\n")]);
        let commit_all = |message: &str| {
            let mut args = AUTHOR.to_vec();
            args.extend(["commit", "-q", "-a", "-m", message]);
            repo.git(&args);
        };
        repo.git(&["switch", "-q", "-c", "side"]);
        repo.write("a.ts", "side\n");
        repo.write("b.ts", "side\n");
        commit_all("side");
        repo.git(&["switch", "-q", "main"]);
        repo.write("a.ts", "main\n");
        commit_all("main");
        let mut args = AUTHOR.to_vec();
        args.extend(["merge", "side"]);
        assert!(git(&repo.0, &args).is_err());
        repo.write("a.ts", "both\n");

        assert_eq!(repo.pending(), [pair("M", "a.ts"), pair("M", "b.ts")]);
        assert!(
            repo.commit(&["a.ts"])
                .unwrap_err()
                .contains("every file has to go in whole")
        );
        assert_eq!(left(repo.commit(&["a.ts", "b.ts"]).unwrap()), 0);
        let parents = repo.git(&["rev-list", "--parents", "-n", "1", "HEAD"]);
        assert_eq!(parents.split_whitespace().count(), 3);
        assert_eq!(repo.git(&["status", "--porcelain"]), "");
    }

    #[test]
    fn adds_to_the_last_commit_and_takes_it_back() {
        let repo = Repo::with("amend", &[("a.ts", "1\n"), ("b.ts", "1\n")]);
        repo.write("a.ts", "2\n");
        repo.commit(&["a.ts"]).unwrap();
        let first = last(&repo.0).unwrap().unwrap();
        assert_eq!(
            (first.message.as_str(), &first.closed),
            ("feat: chosen", &None)
        );

        repo.write("b.ts", "2\n");
        repo.write("later.ts", "later\n");
        let amend = |files: &[&str], message: &str, sha: &str| {
            let files: Vec<String> = files.iter().map(|file| file.to_string()).collect();
            commit(&repo.0, &files, &[], message, Some(sha), AUTHOR)
        };
        let done = amend(&["b.ts"], "feat: both\n\nWith a body", &first.sha).unwrap();
        let CommitOutcome::Done { sha, left, .. } = done else {
            panic!("the commit was stopped");
        };
        assert_eq!(
            (left, repo.git(&["rev-list", "--count", "HEAD"])),
            (1, "2".into())
        );
        assert_eq!(
            repo.git(&["show", "--format=", "--name-only", "HEAD"]),
            "a.ts\nb.ts"
        );
        assert_eq!(
            last(&repo.0).unwrap().unwrap().message,
            "feat: both\n\nWith a body"
        );
        assert!(amend(&["later.ts"], "feat: x", &first.sha).is_err());

        undo_amend(&repo.0, &sha, &first.sha).unwrap();
        assert_eq!(last(&repo.0).unwrap().unwrap().sha, first.sha);
        assert_eq!(repo.git(&["diff", "--name-only"]), "b.ts");
        assert_eq!(repo.staged(), "");

        amend(&[], "feat: reworded", &first.sha).unwrap();
        let reworded = last(&repo.0).unwrap().unwrap();
        assert_eq!(reworded.message, "feat: reworded");
        repo.git(&["update-ref", "refs/remotes/origin/main", "HEAD"]);
        assert!(last(&repo.0).unwrap().unwrap().closed.is_some());
        assert!(
            amend(&["b.ts"], "feat: x", &reworded.sha)
                .unwrap_err()
                .contains("pushed")
        );
    }

    #[test]
    fn undoes_a_commit_and_keeps_the_changes() {
        let repo = Repo::with("undo", &[("a.ts", "1\n"), ("staged.ts", "1\n")]);
        repo.write("a.ts", "2\n");
        repo.write("new.ts", "new\n");
        repo.write("staged.ts", "2\n");
        repo.git(&["add", "staged.ts"]);
        let before = repo.pending();
        let CommitOutcome::Done { sha, .. } = repo.commit(&["a.ts", "new.ts"]).unwrap() else {
            panic!("the commit was stopped");
        };
        undo(&repo.0, &sha).unwrap();
        assert_eq!(repo.pending(), before);
        assert_eq!(repo.staged(), "staged.ts");
        assert_eq!(repo.git(&["rev-list", "--count", "HEAD"]), "1");
        assert!(undo(&repo.0, &sha).unwrap_err().contains("newer commits"));

        repo.commit(&["a.ts"]).unwrap();
        repo.git(&["update-ref", "refs/remotes/origin/main", "HEAD"]);
        let pushed = repo.git(&["rev-parse", "HEAD"]);
        assert!(
            undo(&repo.0, &pushed)
                .unwrap_err()
                .contains("already pushed")
        );
    }

    #[test]
    fn leaves_out_a_repository_inside_this_one() {
        let repo = Repo::with("nested", &[("a.ts", "1\n")]);
        repo.write("a.ts", "2\n");
        std::fs::create_dir_all(repo.0.join("inner")).unwrap();
        git(&repo.0.join("inner"), &["init", "-q"]).unwrap();
        repo.write("inner/file.ts", "x\n");
        assert_eq!(repo.pending(), [pair("M", "a.ts")]);
    }
}
