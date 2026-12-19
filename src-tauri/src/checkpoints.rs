//! Checkpoints live in a private git repository per project under the app's data folder. It shares
//! the project's working tree and ignore rules but has its own objects, index and refs, so taking
//! one never touches the project's own git: no commits, no stashes, nothing on any branch.

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::worktree::{git, git_output};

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
        eprintln!("checkpoint for {session_id} skipped: {error}");
    }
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

struct Shadow {
    git_dir: PathBuf,
    work_tree: PathBuf,
}

impl Shadow {
    /// None when the folder isn't in a git project: without its ignore rules a snapshot could
    /// swallow a whole home folder.
    fn open(store: &Path, folder: &Path) -> Result<Option<Shadow>, String> {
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
        std::fs::remove_dir_all(&base).unwrap();
    }
}
