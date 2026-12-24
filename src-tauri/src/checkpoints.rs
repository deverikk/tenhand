//! Checkpoints live in a private git repository per project under the app's data folder. It shares
//! the project's working tree and ignore rules but has its own objects, index and refs, so taking
//! one never touches the project's own git: no commits, no stashes, nothing on any branch.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::commit::nul_separated;
use crate::discard::remove;
use crate::review::{Changes, FileVersions, parse_name_status, parse_numstat, versions_of};
use crate::worktree::{git, git_bytes, git_fed, git_output};

const IDENTITY: &[&str] = &[
    "-c",
    "user.name=Tenhand",
    "-c",
    "user.email=tenhand@localhost",
];

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Checkpoint {
    id: String,
    prompt: String,
    at: i64,
    files: u32,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Checkpoints {
    checkpoints: Vec<Checkpoint>,
    now_files: u32,
}

#[tauri::command(async)]
pub fn list_checkpoints(
    session_id: String,
    path: String,
    app: AppHandle,
) -> Result<Checkpoints, String> {
    let Some(shadow) = Shadow::open(&store_root(&app)?, Path::new(&path))? else {
        return Ok(Checkpoints {
            checkpoints: Vec::new(),
            now_files: 0,
        });
    };
    shadow.list(&session_id)
}

/// Taken before a message goes out. A failure only costs this checkpoint, never the message.
pub fn take(app: &AppHandle, session_id: &str, cwd: &str, prompt: &str) {
    let taken = store_root(app).and_then(|root| match Shadow::open(&root, Path::new(cwd))? {
        Some(shadow) => shadow.snapshot(session_id, prompt).map(drop),
        None => Ok(()),
    });
    if let Err(error) = taken {
        log_error!("[checkpoints] skipped one for {session_id}: {error}");
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoingBack {
    path: String,
    status: String,
    added: Option<u32>,
    removed: Option<u32>,
}

#[tauri::command(async)]
pub fn checkpoint_changes(
    path: String,
    checkpoint: String,
    app: AppHandle,
) -> Result<Vec<GoingBack>, String> {
    open_required(&app, &path)?.going_back(&checkpoint)
}

/// The files that differ between two checkpoints, or between one and the files as they are now.
#[tauri::command(async)]
pub fn compare_checkpoints(
    path: String,
    from: String,
    to: Option<String>,
    app: AppHandle,
) -> Result<Changes, String> {
    open_required(&app, &path)?.compare(&from, to.as_deref())
}

#[tauri::command(async)]
pub fn checkpoint_versions(
    path: String,
    from: String,
    to: Option<String>,
    file: String,
    old_file: Option<String>,
    status: String,
    app: AppHandle,
) -> Result<FileVersions, String> {
    let old = old_file.as_deref().unwrap_or(&file);
    open_required(&app, &path)?.versions(&from, to.as_deref(), old, &file, &status)
}

/// Saves where the files are now as a checkpoint of its own, then puts them back as they were.
#[tauri::command(async)]
pub fn rewind_code(
    session_id: String,
    path: String,
    checkpoint: String,
    label: String,
    app: AppHandle,
) -> Result<String, String> {
    let shadow = open_required(&app, &path)?;
    let saved = shadow.snapshot(&session_id, &label)?;
    shadow.restore(&checkpoint)?;
    Ok(saved)
}

/// The files that differ from when the session's first message went out, or None when that isn't known.
pub fn changed_since_start(
    app: &AppHandle,
    session_id: &str,
    path: &str,
) -> Option<HashSet<String>> {
    let store = store_root(app).ok()?;
    let shadow = Shadow::open(&store, Path::new(path)).ok()??;
    shadow.changed_since_start(session_id)
}

fn open_required(app: &AppHandle, path: &str) -> Result<Shadow, String> {
    Shadow::open(&store_root(app)?, Path::new(path))?
        .ok_or_else(|| "This folder isn't in a git project, so it has no checkpoints.".into())
}

pub fn forget(app: &AppHandle, session_id: &str, cwd: &str) {
    if let Ok(Some(shadow)) = store_root(app).and_then(|root| Shadow::open(&root, Path::new(cwd))) {
        let _ = shadow.run(&["update-ref", "-d", &session_ref(session_id)]);
    }
}

fn store_root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("checkpoints"))
}

fn session_ref(session_id: &str) -> String {
    format!("refs/sessions/{session_id}")
}

/// FNV-1a: a stable folder name per project that needs no extra dependency.
fn key(path: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in path.replace('\\', "/").to_lowercase().bytes() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{hash:016x}")
}

pub(crate) struct Shadow {
    git_dir: PathBuf,
    work_tree: PathBuf,
}

impl Shadow {
    /// None when the folder isn't in a git project: without its ignore rules a snapshot could
    /// swallow a whole home folder.
    pub(crate) fn open(store: &Path, folder: &Path) -> Result<Option<Shadow>, String> {
        if !folder.is_dir() {
            return Ok(None);
        }
        let Ok(top) = git(folder, &["rev-parse", "--show-toplevel"]) else {
            return Ok(None);
        };
        let work_tree = PathBuf::from(&top);
        let git_dir = store.join(format!("{}.git", key(&top)));
        if !git_dir.join("HEAD").exists() {
            std::fs::create_dir_all(&git_dir).map_err(|e| e.to_string())?;
            git(&git_dir, &["init", "-q", "--bare"])?;
        }
        let shadow = Shadow { git_dir, work_tree };
        shadow.copy_excludes(folder);
        Ok(Some(shadow))
    }

    fn copy_excludes(&self, folder: &Path) {
        let Ok(common) = git(
            folder,
            &["rev-parse", "--path-format=absolute", "--git-common-dir"],
        ) else {
            return;
        };
        let source = Path::new(&common).join("info").join("exclude");
        let target = self.git_dir.join("info").join("exclude");
        if let Ok(rules) = std::fs::read(source) {
            let _ = std::fs::create_dir_all(self.git_dir.join("info"));
            let _ = std::fs::write(target, rules);
        }
    }

    fn args<'a>(&'a self, git_dir: &'a str, work_tree: &'a str) -> Vec<&'a str> {
        vec![
            "--git-dir",
            git_dir,
            "--work-tree",
            work_tree,
            "-c",
            "core.bare=false",
            "-c",
            "core.autocrlf=false",
        ]
    }

    fn run(&self, extra: &[&str]) -> Result<String, String> {
        let git_dir = self.git_dir.to_string_lossy();
        let work_tree = self.work_tree.to_string_lossy();
        let mut args = self.args(&git_dir, &work_tree);
        args.extend_from_slice(extra);
        git(&self.work_tree, &args)
    }

    fn head(&self, session_id: &str) -> Option<String> {
        let spec = format!("{}^{{commit}}", session_ref(session_id));
        self.run(&["rev-parse", "--verify", "--quiet", &spec]).ok()
    }

    fn snapshot(&self, session_id: &str, prompt: &str) -> Result<String, String> {
        self.run(&["add", "-A", "--", "."])?;
        let tree = self.run(&["write-tree"])?;
        let message = if prompt.trim().is_empty() {
            "(empty message)"
        } else {
            prompt
        };
        let mut args: Vec<&str> = IDENTITY.to_vec();
        args.extend(["commit-tree", &tree, "-m", message]);
        let parent = self.head(session_id);
        if let Some(parent) = &parent {
            args.extend(["-p", parent]);
        }
        let commit = self.run(&args)?;
        self.run(&["update-ref", &session_ref(session_id), &commit])?;
        Ok(commit)
    }

    fn list(&self, session_id: &str) -> Result<Checkpoints, String> {
        let Some(head) = self.head(session_id) else {
            return Ok(Checkpoints {
                checkpoints: Vec::new(),
                now_files: 0,
            });
        };
        let git_dir = self.git_dir.to_string_lossy();
        let work_tree = self.work_tree.to_string_lossy();
        let mut args = self.args(&git_dir, &work_tree);
        args.extend([
            "log",
            "--reverse",
            "--no-renames",
            "--name-only",
            "-z",
            "--format=%x1e%H%x1f%ct%x1f%P%x1f%B%x1f",
            &head,
        ]);
        let output = git_output(&self.work_tree, &args)?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
        }
        let checkpoints = parse_log(&String::from_utf8_lossy(&output.stdout));
        self.run(&["add", "-A", "--", "."])?;
        let now_files = self
            .run(&["diff", "--cached", "--no-renames", "--name-only", &head])?
            .lines()
            .filter(|line| !line.is_empty())
            .count() as u32;
        Ok(Checkpoints {
            checkpoints,
            now_files,
        })
    }
}

impl Shadow {
    pub(crate) fn required(app: &AppHandle, path: &str) -> Result<Shadow, String> {
        open_required(app, path)
    }

    /// Takes a checkpoint, and fails when it wouldn't have one of `paths` that is on disk now.
    pub(crate) fn keep(
        &self,
        session_id: &str,
        label: &str,
        paths: &[String],
    ) -> Result<String, String> {
        let checkpoint = self.snapshot(session_id, label)?;
        let kept = self.files_in(&checkpoint)?;
        let on_disk = |path: &&String| self.work_tree.join(path).symlink_metadata().is_ok();
        match paths.iter().filter(on_disk).find(|p| !kept.contains(*p)) {
            Some(path) => Err(format!(
                "Tenhand can't keep a copy of {path}, so it won't discard it."
            )),
            None => Ok(checkpoint),
        }
    }

    /// Puts only `paths` back as they were at a checkpoint.
    pub(crate) fn bring_back(&self, checkpoint: &str, paths: &[String]) -> Result<(), String> {
        let kept = self.files_in(checkpoint)?;
        let (old, new): (Vec<&String>, Vec<&String>) =
            paths.iter().partition(|path| kept.contains(*path));
        for path in new {
            remove(&self.work_tree, path)?;
        }
        if old.is_empty() {
            return Ok(());
        }
        let git_dir = self.git_dir.to_string_lossy();
        let work_tree = self.work_tree.to_string_lossy();
        let mut args = vec!["--literal-pathspecs"];
        args.extend(self.args(&git_dir, &work_tree));
        args.extend([
            "checkout",
            "-q",
            checkpoint,
            "--pathspec-from-file=-",
            "--pathspec-file-nul",
        ]);
        let wanted = nul_separated(old.into_iter().map(String::as_str));
        git_fed(&self.work_tree, None, &args, wanted)
            .map(drop)
            .map_err(|error| format!("Couldn't bring the files back: {error}"))
    }

    fn files_in(&self, checkpoint: &str) -> Result<HashSet<String>, String> {
        let listed = self.run(&["ls-tree", "-r", "-z", "--name-only", checkpoint])?;
        Ok(listed.split('\0').map(str::to_string).collect())
    }

    fn going_back(&self, checkpoint: &str) -> Result<Vec<GoingBack>, String> {
        self.run(&["add", "-A", "--", "."])?;
        let status = self.run(&[
            "diff",
            "--cached",
            "-R",
            "--no-renames",
            "--name-status",
            "-z",
            checkpoint,
        ])?;
        let counts = self.run(&[
            "diff",
            "--cached",
            "-R",
            "--no-renames",
            "--numstat",
            "-z",
            checkpoint,
        ])?;
        Ok(parse_going_back(&status, &counts))
    }

    fn bytes(&self, extra: &[&str]) -> Result<Vec<u8>, String> {
        let git_dir = self.git_dir.to_string_lossy();
        let work_tree = self.work_tree.to_string_lossy();
        let mut args = self.args(&git_dir, &work_tree);
        args.extend_from_slice(extra);
        git_bytes(&self.work_tree, &args)
    }

    fn compare(&self, from: &str, to: Option<&str>) -> Result<Changes, String> {
        let commit = format!("{from}^{{commit}}");
        self.run(&["rev-parse", "--verify", "--quiet", &commit])
            .map_err(|_| "That checkpoint isn't there anymore.".to_string())?;
        if to.is_none() {
            self.run(&["add", "-A", "--", "."])?;
        }
        let other = to.unwrap_or("--cached");
        let diff = |format: &str| self.bytes(&["diff", "-M", format, "-z", from, other, "--"]);
        let mut files = parse_name_status(&String::from_utf8_lossy(&diff("--name-status")?));
        let counts = parse_numstat(&String::from_utf8_lossy(&diff("--numstat")?));
        for file in &mut files {
            if let Some(&(added, removed)) = counts.get(&file.path) {
                (file.added, file.removed) = (added, removed);
            }
        }
        let branch = git(&self.work_tree, &["branch", "--show-current"])?;
        Ok(Changes {
            base: None,
            commit: from.to_string(),
            branch: (!branch.is_empty()).then_some(branch),
            files,
        })
    }

    pub(crate) fn blob(&self, checkpoint: &str, file: &str) -> Result<Vec<u8>, String> {
        self.bytes(&["cat-file", "blob", &format!("{checkpoint}:{file}")])
    }

    fn versions(
        &self,
        from: &str,
        to: Option<&str>,
        old_file: &str,
        file: &str,
        status: &str,
    ) -> Result<FileVersions, String> {
        let before = (status != "A")
            .then(|| self.blob(from, old_file))
            .transpose()?;
        let after = (status != "D")
            .then(|| match to {
                Some(to) => self.blob(to, file),
                None => std::fs::read(self.work_tree.join(file))
                    .map_err(|error| format!("Couldn't read {file}: {error}")),
            })
            .transpose()?;
        Ok(versions_of(before, after))
    }

    fn changed_since_start(&self, session_id: &str) -> Option<HashSet<String>> {
        let head = self.head(session_id)?;
        let first = self
            .run(&["rev-list", "--max-parents=0", "-n", "1", &head])
            .ok()?;
        let changed = self.going_back(&first).ok()?;
        Some(changed.into_iter().map(|file| file.path).collect())
    }

    fn restore(&self, checkpoint: &str) -> Result<(), String> {
        let commit = format!("{checkpoint}^{{commit}}");
        self.run(&["rev-parse", "--verify", "--quiet", &commit])
            .map_err(|_| "That checkpoint isn't there anymore.".to_string())?;
        self.run(&["read-tree", "--reset", "-u", checkpoint])
            .map(drop)
            .map_err(|error| format!("Couldn't put the files back: {error}"))
    }
}

/// `--name-status -z` gives status and path pairs; `--numstat -z` gives "added\tremoved\tpath",
/// with "-" for binary files.
fn parse_going_back(status: &str, counts: &str) -> Vec<GoingBack> {
    let mut lines = std::collections::HashMap::new();
    for entry in counts.split('\0').filter(|entry| !entry.is_empty()) {
        let mut parts = entry.splitn(3, '\t');
        if let (Some(added), Some(removed), Some(path)) = (parts.next(), parts.next(), parts.next())
        {
            lines.insert(path.to_string(), (added.parse().ok(), removed.parse().ok()));
        }
    }
    let mut fields = status.split('\0').filter(|field| !field.is_empty());
    let mut files = Vec::new();
    while let (Some(code), Some(path)) = (fields.next(), fields.next()) {
        let (added, removed) = lines.get(path).copied().unwrap_or((None, None));
        files.push(GoingBack {
            path: path.to_string(),
            status: code.chars().next().unwrap_or('M').to_string(),
            added,
            removed,
        });
    }
    files
}

/// Records start with \x1e; fields end with \x1f; the files the commit changed follow, NUL-separated.
fn parse_log(out: &str) -> Vec<Checkpoint> {
    out.split('\x1e')
        .filter(|record| !record.trim_matches(['\0', '\n']).is_empty())
        .filter_map(|record| {
            let mut fields = record.splitn(5, '\x1f');
            let id = fields.next()?.trim().to_string();
            let at = fields.next()?.trim().parse::<i64>().ok()? * 1000;
            let parents = fields.next()?.trim();
            let prompt = fields.next()?.trim_end().to_string();
            let files = if parents.is_empty() {
                0
            } else {
                fields
                    .next()
                    .unwrap_or("")
                    .split(['\0', '\n'])
                    .filter(|name| !name.is_empty())
                    .count() as u32
            };
            Some(Checkpoint {
                id,
                prompt,
                at,
                files,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_a_project_the_same_however_its_path_is_written() {
        assert_eq!(key(r"C:\Work\App"), key("c:/work/app"));
        assert_ne!(key("c:/work/app"), key("c:/work/other"));
    }

    #[test]
    fn reads_checkpoints_with_how_many_files_each_turn_changed() {
        let out = "\x1eaaa\x1f100\x1f\x1fFirst\x1f\0a.ts\0b.ts\0\x1ebbb\x1f160\x1faaa\x1fSecond\nline\n\x1f\0\na.ts\0";
        assert_eq!(
            parse_log(out),
            vec![
                Checkpoint {
                    id: "aaa".into(),
                    prompt: "First".into(),
                    at: 100_000,
                    files: 0
                },
                Checkpoint {
                    id: "bbb".into(),
                    prompt: "Second\nline".into(),
                    at: 160_000,
                    files: 1
                },
            ]
        );
    }

    #[test]
    fn reads_the_files_that_go_back() {
        let files = parse_going_back(
            "M\x00a.ts\x00D\x00new.ts\x00A\x00logo.png\x00",
            "2\t9\ta.ts\x000\t3\tnew.ts\x00-\t-\tlogo.png\x00",
        );
        let summary: Vec<_> = files
            .iter()
            .map(|f| (f.status.as_str(), f.path.as_str(), f.added, f.removed))
            .collect();
        assert_eq!(
            summary,
            [
                ("M", "a.ts", Some(2), Some(9)),
                ("D", "new.ts", Some(0), Some(3)),
                ("A", "logo.png", None, None),
            ]
        );
    }

    #[test]
    fn snapshots_outside_the_project_git() {
        let base = std::env::temp_dir().join(format!("tenhand-checkpoints-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let repo = base.join("app");
        std::fs::create_dir_all(&repo).unwrap();
        git(&repo, &["init", "-q", "-b", "main"]).unwrap();
        std::fs::write(repo.join(".gitignore"), "dist/\n").unwrap();
        std::fs::create_dir_all(repo.join("dist")).unwrap();
        std::fs::write(repo.join("dist/big.js"), "built").unwrap();
        std::fs::write(repo.join("a.ts"), "one\n").unwrap();

        let store = base.join("store");
        assert!(Shadow::open(&store, &base).unwrap().is_none());
        let shadow = Shadow::open(&store, &repo).unwrap().unwrap();
        shadow.snapshot("s1", "Start").unwrap();
        std::fs::write(repo.join("a.ts"), "two\n").unwrap();
        std::fs::write(repo.join("b.ts"), "new\n").unwrap();
        let second = shadow.snapshot("s1", "Change things").unwrap();
        std::fs::write(repo.join("c.ts"), "later\n").unwrap();

        let listed = shadow.list("s1").unwrap();
        let summary: Vec<_> = listed
            .checkpoints
            .iter()
            .map(|c| (c.prompt.as_str(), c.files))
            .collect();
        assert_eq!(summary, [("Start", 0), ("Change things", 2)]);
        assert_eq!(listed.checkpoints[1].id, second);
        assert_eq!(listed.now_files, 1);

        let tree = shadow
            .run(&["ls-tree", "-r", "--name-only", &second])
            .unwrap();
        assert!(!tree.contains("dist/") && tree.contains(".gitignore"));
        assert_eq!(git(&repo, &["for-each-ref"]).unwrap(), "");
        assert_eq!(git(&repo, &["stash", "list"]).unwrap(), "");
        assert!(shadow.list("other").unwrap().checkpoints.is_empty());

        let first = listed.checkpoints[0].id.clone();
        let back: Vec<_> = shadow
            .going_back(&first)
            .unwrap()
            .into_iter()
            .map(|f| (f.status, f.path))
            .collect();
        assert_eq!(
            back,
            [
                ("M".to_string(), "a.ts".to_string()),
                ("D".to_string(), "b.ts".to_string()),
                ("D".to_string(), "c.ts".to_string()),
            ]
        );
        let summary = |changes: Changes| -> Vec<(String, String, Option<u32>)> {
            let files = changes.files.into_iter();
            files.map(|f| (f.status, f.path, f.added)).collect()
        };
        let row = |status: &str, path: &str| (status.to_string(), path.to_string(), Some(1));
        assert_eq!(
            summary(shadow.compare(&first, Some(&second)).unwrap()),
            [row("M", "a.ts"), row("A", "b.ts")]
        );
        assert_eq!(
            summary(shadow.compare(&second, None).unwrap()),
            [row("A", "c.ts")]
        );
        assert!(shadow.compare("0123456789", None).is_err());
        let then = shadow
            .versions(&first, Some(&second), "a.ts", "a.ts", "M")
            .unwrap();
        assert_eq!(then.before.as_deref(), Some("one\n"));
        assert_eq!(then.after.as_deref(), Some("two\n"));
        let now = shadow.versions(&second, None, "c.ts", "c.ts", "A").unwrap();
        assert_eq!((now.before, now.after.as_deref()), (None, Some("later\n")));
        assert_eq!(shadow.blob(&first, "a.ts").unwrap(), b"one\n");
        let changed = shadow.changed_since_start("s1").unwrap();
        assert!(changed.contains("a.ts") && !changed.contains(".gitignore"));
        assert!(shadow.changed_since_start("other").is_none());
        shadow.snapshot("s1", "Before rewinding").unwrap();
        shadow.restore(&first).unwrap();
        assert_eq!(std::fs::read_to_string(repo.join("a.ts")).unwrap(), "one\n");
        assert!(!repo.join("b.ts").exists() && !repo.join("c.ts").exists());
        assert!(repo.join("dist/big.js").exists());
        assert_eq!(shadow.list("s1").unwrap().checkpoints.len(), 3);
        std::fs::remove_dir_all(&base).unwrap();
    }
}
