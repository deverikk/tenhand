use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::claude_review::{self, Begin};
use crate::db::Database;
use crate::github::parse_remote;
use crate::review::{ChangedFile, parse_name_status, parse_numstat, root_of};
use crate::worktree::{git, git_bytes, git_fed, git_quiet};

const FOLDER: &str = "tenhand-reviews";
const LEFT_BEHIND: Duration = Duration::from_secs(24 * 60 * 60);
const MAX_ABOUT: usize = 6000;

/// What the pull request says about itself.
#[derive(Debug, PartialEq, Serialize)]
pub struct About {
    title: String,
    body: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AskPull {
    project: String,
    repo: String,
    number: u64,
    base: String,
    head_sha: String,
    merge_base: String,
    title: String,
    body: String,
    files: Vec<String>,
    look_for: Option<String>,
    model: Option<String>,
}

/// What a review of a pull request is saved under, where one of a session has its id.
fn key(repo: &str, number: u64) -> String {
    format!("pull:{}#{number}", repo.to_lowercase())
}

#[tauri::command(async)]
pub fn start_pull_review(ask: AskPull, app: AppHandle) -> Result<(), String> {
    let root = root_of(Path::new(&ask.project))?;
    for sha in [&ask.head_sha, &ask.merge_base] {
        if sha.len() < 40 || !sha.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err("That isn't a commit.".into());
        }
    }
    fetch(&root, &ask)?;
    let revisions = [ask.merge_base.as_str(), ask.head_sha.as_str()];
    let mut files = changed(&root, &revisions)?;
    files.retain(|file| ask.files.contains(&file.path));
    claude_review::begin(
        &app,
        Begin {
            key: key(&ask.repo, ask.number),
            root: &root,
            revisions: &revisions,
            files: files.iter().collect(),
            copy: Some(&|| Copy::of(&root, &ask.head_sha)),
            about: Some(About {
                title: ask.title.clone(),
                body: ask.body.chars().take(MAX_ABOUT).collect(),
            }),
            head: Some(ask.head_sha.clone()),
            look_for: ask.look_for.clone(),
            model: ask.model.clone(),
        },
    )
}

/// Accepts or dismisses a comment. An accepted one is kept with the review that goes to GitHub.
#[tauri::command(async)]
pub fn decide_pull_finding(
    id: i64,
    accepted: bool,
    database: State<'_, Database>,
) -> Result<(), String> {
    let status = if accepted { "accepted" } else { "dismissed" };
    database
        .lock()
        .execute(
            "UPDATE review_findings SET status = ?2
             WHERE id = ?1 AND status = 'open' AND session_id LIKE 'pull:%'",
            rusqlite::params![id, status],
        )
        .map(drop)
        .map_err(|error| format!("Couldn't save that: {error}"))
}

fn fetch(root: &Path, ask: &AskPull) -> Result<(), String> {
    git(root, &["check-ref-format", "--branch", &ask.base])
        .map_err(|_| format!("{} isn't a branch name.", ask.base))?;
    let remote = remote_for(root, &ask.repo)?;
    let head = format!("refs/pull/{}/head", ask.number);
    let base = format!("refs/heads/{}", ask.base);
    git_quiet(
        root,
        &[
            "fetch",
            "--quiet",
            "--no-tags",
            "--no-write-fetch-head",
            &remote,
            &head,
            &base,
        ],
    )
    .map_err(|error| format!("Couldn't get the pull request's code: {error}"))?;
    let has = |sha: &str| git(root, &["cat-file", "-e", &format!("{sha}^{{commit}}")]).is_ok();
    if !has(&ask.head_sha) || !has(&ask.merge_base) {
        return Err("The pull request has changed since. Refresh it and try again.".into());
    }
    Ok(())
}

fn remote_for(root: &Path, repo: &str) -> Result<String, String> {
    git(root, &["remote"])?
        .lines()
        .find(|name| {
            git(root, &["remote", "get-url", name])
                .ok()
                .and_then(|url| parse_remote(&url))
                .is_some_and(|slug| slug.eq_ignore_ascii_case(repo))
        })
        .map(str::to_string)
        .ok_or_else(|| format!("This project has no remote for {repo}."))
}

fn changed(root: &Path, revisions: &[&str; 2]) -> Result<Vec<ChangedFile>, String> {
    let diff = |format: &str| {
        let args = ["diff", "-M", format, "-z", revisions[0], revisions[1]];
        git_bytes(root, &args).map(|out| String::from_utf8_lossy(&out).into_owned())
    };
    let mut files = parse_name_status(&diff("--name-status")?);
    let counts = parse_numstat(&diff("--numstat")?);
    for file in &mut files {
        if let Some(&(added, removed)) = counts.get(&file.path) {
            (file.added, file.removed) = (added, removed);
        }
    }
    Ok(files)
}

/// The code of one commit in a folder of its own, gone when the review is.
#[derive(Debug)]
pub struct Copy(PathBuf);

impl Copy {
    /// Written without git's hooks, filters or links, so nothing in the commit can make anything run.
    fn of(root: &Path, sha: &str) -> Result<Self, String> {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let parent = std::env::temp_dir().join(FOLDER);
        sweep(&parent);
        let number = NEXT.fetch_add(1, Ordering::Relaxed);
        let folder = parent.join(format!("{}-{number}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder)
            .map_err(|error| format!("Couldn't make a folder for the review: {error}"))?;
        let copy = Self(folder);
        let index = parent.join(format!("{}-{number}.index", std::process::id()));
        let written = copy.write(root, sha, &index);
        let _ = std::fs::remove_file(&index);
        written.map(|()| copy)
    }

    pub fn path(&self) -> &Path {
        &self.0
    }

    fn write(&self, root: &Path, sha: &str, index: &Path) -> Result<(), String> {
        git_fed(root, Some(index), &["read-tree", sha], Vec::new())?;
        let mut config = vec![
            "core.symlinks=false".to_string(),
            "core.longpaths=true".to_string(),
        ];
        let filters = git(
            root,
            &["config", "--name-only", "--get-regexp", r"^filter\."],
        );
        for name in filters.unwrap_or_default().lines() {
            let (filter, field) = name.rsplit_once('.').unwrap_or((name, ""));
            match field {
                "required" => config.push(format!("{filter}.required=false")),
                "smudge" | "process" => config.push(format!("{name}=")),
                _ => {}
            }
        }
        let prefix = format!(
            "--prefix={}/",
            self.0.display().to_string().replace('\\', "/")
        );
        let mut args: Vec<&str> = config.iter().flat_map(|one| ["-c", one.as_str()]).collect();
        args.extend(["checkout-index", "--all", "--quiet", &prefix]);
        git_fed(root, Some(index), &args, Vec::new())
            .map(drop)
            .map_err(|error| format!("Couldn't copy the code: {error}"))
    }
}

impl Drop for Copy {
    /// Claude Code takes a moment to let go of the folder it worked in.
    fn drop(&mut self) {
        let folder = std::mem::take(&mut self.0);
        std::thread::spawn(move || {
            for _ in 0..40 {
                if std::fs::remove_dir_all(&folder).is_ok() || !folder.exists() {
                    return;
                }
                std::thread::sleep(Duration::from_millis(500));
            }
            log_error!("[review] could not remove {}", folder.display());
        });
    }
}

/// Copies that a crash left behind.
fn sweep(parent: &Path) {
    for entry in std::fs::read_dir(parent).into_iter().flatten().flatten() {
        let old = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .is_ok_and(|at| at.elapsed().is_ok_and(|age| age > LEFT_BEHIND));
        if old && entry.path().is_dir() {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn copies_a_commit_without_running_anything() {
        let root = std::env::temp_dir().join(format!("tenhand-copy-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("src")).unwrap();
        for args in [
            &["init", "-q", "-b", "main"][..],
            &["config", "user.name", "t"],
            &["config", "user.email", "t@example.com"],
            &["config", "commit.gpgsign", "false"],
            &["config", "core.autocrlf", "false"],
        ] {
            git(&root, args).unwrap();
        }
        fs::write(root.join("src/a.ts"), "one\n").unwrap();
        git(&root, &["add", "."]).unwrap();
        git(&root, &["commit", "-qm", "one"]).unwrap();
        let first = git(&root, &["rev-parse", "HEAD"]).unwrap();
        fs::write(root.join(".gitattributes"), "*.ts filter=evil\n").unwrap();
        fs::write(root.join("src/a.ts"), "two\n").unwrap();
        git(&root, &["add", "."]).unwrap();
        git(&root, &["commit", "-qm", "two"]).unwrap();
        let second = git(&root, &["rev-parse", "HEAD"]).unwrap();
        git(&root, &["config", "filter.evil.smudge", "echo ran"]).unwrap();
        git(&root, &["config", "filter.evil.required", "true"]).unwrap();
        fs::write(root.join("src/a.ts"), "not committed\n").unwrap();

        let copy = Copy::of(&root, &second).unwrap();
        let read = |name: &str| fs::read_to_string(copy.path().join(name)).unwrap();
        assert_eq!(read("src/a.ts"), "two\n");
        assert!(!copy.path().join(".git").exists());
        assert_eq!(
            fs::read_to_string(root.join("src/a.ts")).unwrap(),
            "not committed\n"
        );
        let files = changed(&root, &[&first, &second]).unwrap();
        let named: Vec<_> = files.iter().map(|file| (&*file.path, file.added)).collect();
        assert_eq!(named, [(".gitattributes", Some(1)), ("src/a.ts", Some(1))]);

        let folder = copy.path().to_path_buf();
        drop(copy);
        for _ in 0..50 {
            if !folder.exists() {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        assert!(!folder.exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn finds_the_remote_of_the_repository() {
        let root = std::env::temp_dir().join(format!("tenhand-remote-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        git(&root, &["init", "-q"]).unwrap();
        let add = |name, url| git(&root, &["remote", "add", name, url]).unwrap();
        add("origin", "https://github.com/me/app.git");
        add("upstream", "git@github.com:Acme/App.git");
        assert_eq!(remote_for(&root, "acme/app").unwrap(), "upstream");
        assert!(remote_for(&root, "acme/other").is_err());
        let _ = fs::remove_dir_all(&root);
    }
}
