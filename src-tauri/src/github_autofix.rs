use std::collections::HashSet;
use std::path::Path;

use serde::Serialize;
use serde_json::{Value, json};
use tauri::State;

use crate::db::Database;
use crate::github_api::{self, ApiError};
use crate::pull_conflicts::merge_in_progress;
use crate::review::root_of;
use crate::sync::{SyncError, refused, remote_of};
use crate::worktree::{changed_count, git, git_bytes, git_quiet, parse_counts};

const BASE_QUERY: &str = r#"
query($owner: String!, $name: String!, $ref: String!) {
  repository(owner: $owner, name: $name) {
    ref(qualifiedName: $ref) { target { ... on Commit {
      statusCheckRollup { contexts(first: 100) { nodes {
        ... on CheckRun { name conclusion }
        ... on StatusContext { context state }
      } } }
    } } }
  }
}
"#;

fn is_login(login: &str) -> bool {
    !login.is_empty()
        && login
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn can_write(answer: &Value) -> bool {
    matches!(answer["permission"].as_str(), Some("admin" | "write"))
}

/// Which of these people can push to the repository.
#[tauri::command]
pub async fn github_writers(repo: String, logins: Vec<String>) -> Result<Vec<String>, ApiError> {
    github_api::blocking(repo.clone(), move || {
        let mut writers = Vec::new();
        for login in logins.into_iter().filter(|login| is_login(login)) {
            let path = format!("repos/{repo}/collaborators/{login}/permission");
            match github_api::get(&path) {
                Ok(answer) if can_write(&answer) => writers.push(login),
                Ok(_) | Err(ApiError::NoAccess) => {}
                Err(error) => return Err(error),
            }
        }
        Ok(writers)
    })
    .await
}

fn failing(reply: &Value) -> Vec<String> {
    let nodes =
        &reply["data"]["repository"]["ref"]["target"]["statusCheckRollup"]["contexts"]["nodes"];
    let failed = |check: &&Value| {
        matches!(
            check["conclusion"].as_str(),
            Some("FAILURE" | "TIMED_OUT" | "STARTUP_FAILURE" | "ACTION_REQUIRED")
        ) || matches!(check["state"].as_str(), Some("FAILURE" | "ERROR"))
    };
    nodes
        .as_array()
        .into_iter()
        .flatten()
        .filter(failed)
        .filter_map(|check| check["name"].as_str().or(check["context"].as_str()))
        .map(str::to_string)
        .collect()
}

/// The checks that fail on the branch itself, which a pull request into it can't be blamed for.
#[tauri::command]
pub async fn github_branch_failures(repo: String, branch: String) -> Result<Vec<String>, ApiError> {
    github_api::blocking(repo.clone(), move || {
        let (owner, name) = repo.split_once('/').ok_or(ApiError::NoAccess)?;
        let reply = github_api::graphql(
            BASE_QUERY,
            json!({ "owner": owner, "name": name, "ref": format!("refs/heads/{branch}") }),
        )?;
        match github_api::graphql_error(&reply) {
            Some(error) => Err(error),
            None => Ok(failing(&reply)),
        }
    })
    .await
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FixPlace {
    head: String,
    uncommitted: u32,
    merging: bool,
    /// Commits here that the pull request doesn't have.
    unpushed: u32,
}

/// Fetches the branch and brings the worktree up to it when nothing here would be touched by that.
#[tauri::command(async)]
pub fn fix_place(path: String, branch: String) -> Result<FixPlace, String> {
    place(&root_of(Path::new(&path))?, &branch)
}

pub(crate) fn fetch(root: &Path, branch: &str) -> Result<String, String> {
    git(root, &["check-ref-format", "--branch", branch])
        .map_err(|_| format!("{branch} isn't a branch name."))?;
    let remote = remote_of(root, branch).ok_or("This project has no remote.")?;
    let copy = format!("refs/remotes/{remote}/{branch}");
    git_quiet(
        root,
        &[
            "fetch",
            "--quiet",
            "--no-tags",
            &remote,
            &format!("+refs/heads/{branch}:{copy}"),
        ],
    )
    .map_err(|error| format!("Couldn't fetch {branch}: {error}"))?;
    Ok(copy)
}

pub(crate) fn on_branch(root: &Path, branch: &str) -> Result<(), String> {
    if git(root, &["branch", "--show-current"])? != branch {
        return Err(format!("The worktree isn't on {branch} anymore."));
    }
    Ok(())
}

fn place(root: &Path, branch: &str) -> Result<FixPlace, String> {
    on_branch(root, branch)?;
    let copy = fetch(root, branch)?;
    let uncommitted = changed_count(root)?;
    let merging = merge_in_progress(root);
    let range = format!("HEAD...{copy}");
    let counts = git(root, &["rev-list", "--left-right", "--count", &range])?;
    let (unpushed, behind) = parse_counts(&counts);
    if behind > 0 && unpushed == 0 && uncommitted == 0 && !merging {
        git(root, &["merge", "--quiet", "--ff-only", &copy])?;
    }
    Ok(FixPlace {
        head: git(root, &["rev-parse", "HEAD"])?,
        uncommitted,
        merging,
        unpushed,
    })
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FixOutcome {
    head: String,
    commits: u32,
    /// The last commit's first line.
    subject: String,
    uncommitted: u32,
    /// Commits that were there before are gone, so only a force push could publish this.
    rewritten: bool,
    /// Changed files that decide what the checks say.
    guarded: Vec<String>,
}

/// What a try left in the worktree.
#[tauri::command(async)]
pub fn fix_outcome(
    path: String,
    branch: String,
    before: String,
    base: String,
) -> Result<FixOutcome, String> {
    outcome(&root_of(Path::new(&path))?, &branch, &before, &base)
}

fn outcome(root: &Path, branch: &str, before: &str, base: &str) -> Result<FixOutcome, String> {
    on_branch(root, branch)?;
    let head = git(root, &["rev-parse", "HEAD"])?;
    let rewritten = git(root, &["merge-base", "--is-ancestor", before, &head]).is_err();
    let commits = git(root, &["rev-list", "--count", &format!("{before}..{head}")])?
        .parse()
        .unwrap_or(0);
    Ok(FixOutcome {
        commits,
        subject: git(root, &["log", "-1", "--format=%s"])?,
        uncommitted: changed_count(root)?,
        rewritten,
        guarded: if commits == 0 {
            Vec::new()
        } else {
            guarded(root, before, &head, &fetch(root, base)?)?
        },
        head,
    })
}

fn is_guarded(status: char, path: &str) -> bool {
    let path = path.to_ascii_lowercase();
    let (folders, name) = path.rsplit_once('/').unwrap_or(("", &path));
    let decides = [".github/", ".tenhand/", ".circleci/", ".husky/"]
        .iter()
        .any(|folder| path.starts_with(folder))
        || matches!(
            name,
            ".gitlab-ci.yml" | "azure-pipelines.yml" | "jenkinsfile"
        );
    let stem = name.split('.').next().unwrap_or(name);
    let is_test = folders.split('/').any(|part| {
        matches!(
            part,
            "test" | "tests" | "__tests__" | "__snapshots__" | "spec" | "specs" | "e2e"
        )
    }) || name.contains(".test.")
        || name.contains(".spec.")
        || stem.starts_with("test_")
        || stem.ends_with("_test")
        || stem.ends_with("_spec");
    decides || (is_test && status != 'A')
}

fn changed(root: &Path, from: &str, to: &str) -> Result<Vec<(char, String)>, String> {
    let args = ["diff", "--no-renames", "--name-status", "-z", from, to];
    let out = git_bytes(root, &args)?;
    let text = String::from_utf8_lossy(&out);
    let mut parts = text.split('\0');
    let mut files = Vec::new();
    while let (Some(status), Some(path)) = (parts.next(), parts.next()) {
        files.push((status.chars().next().unwrap_or('M'), path.to_string()));
    }
    Ok(files)
}

/// Files that came in unchanged with a merge of the base aren't Claude's doing.
fn guarded(root: &Path, before: &str, head: &str, base: &str) -> Result<Vec<String>, String> {
    let paths = |files: Vec<(char, String)>| -> HashSet<String> {
        files.into_iter().map(|(_, path)| path).collect()
    };
    let merged = git(root, &["merge-base", head, base])?;
    let left = git(root, &["merge-base", before, base])?;
    let brought = paths(changed(root, &left, &merged)?);
    let differs = paths(changed(root, &merged, head)?);
    Ok(changed(root, before, head)?
        .into_iter()
        .filter(|(_, path)| !brought.contains(path) || differs.contains(path))
        .filter(|(status, path)| is_guarded(*status, path))
        .map(|(_, path)| path)
        .collect())
}

/// Publishes exactly this commit on the pull request's branch. Never forces.
#[tauri::command(async)]
pub fn fix_push(path: String, branch: String, sha: String) -> Result<(), SyncError> {
    push(&root_of(Path::new(&path))?, &branch, &sha)
}

pub(crate) fn push(root: &Path, branch: &str, sha: &str) -> Result<(), SyncError> {
    on_branch(root, branch)?;
    if sha.len() < 40 || !sha.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("That isn't a commit.".to_string().into());
    }
    let remote = remote_of(root, branch)
        .ok_or_else(|| "This project has no remote to push to.".to_string())?;
    let spec = format!("{sha}:refs/heads/{branch}");
    git_quiet(root, &["push", "--quiet", &remote, &spec])
        .map(drop)
        .map_err(refused)
}

/// What the session has cost so far, over all its turns.
#[tauri::command(async)]
pub fn session_cost(session_id: String, database: State<'_, Database>) -> Result<f64, String> {
    database
        .lock()
        .query_row(
            "SELECT coalesce((SELECT cost_usd FROM sessions WHERE id = ?1), 0)",
            [session_id],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    struct Repos(PathBuf);

    impl Drop for Repos {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    impl Repos {
        fn new(name: &str) -> Self {
            let root =
                std::env::temp_dir().join(format!("tenhand-autofix-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(&root).unwrap();
            git(&root, &["init", "-q", "--bare", "-b", "main", "origin.git"]).unwrap();
            let repos = Repos(root);
            git(&repos.0, &["clone", "-q", "origin.git", "work"]).unwrap();
            let work = repos.work();
            for (key, value) in [
                ("user.name", "t"),
                ("user.email", "t@example.com"),
                ("core.autocrlf", "false"),
                ("commit.gpgsign", "false"),
            ] {
                git(&work, &["config", key, value]).unwrap();
            }
            git(&work, &["checkout", "-q", "-B", "main"]).unwrap();
            repos.commit("src/a.ts", "one");
            repos.commit("src/a.test.ts", "expect one");
            git(&work, &["push", "-q", "-u", "origin", "main"]).unwrap();
            git(&work, &["checkout", "-q", "-b", "feat/x"]).unwrap();
            repos.commit("src/b.ts", "b");
            git(&work, &["push", "-q", "-u", "origin", "feat/x"]).unwrap();
            repos
        }

        fn work(&self) -> PathBuf {
            self.0.join("work")
        }

        fn commit(&self, path: &str, text: &str) -> String {
            let work = self.work();
            let file = work.join(path);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, text).unwrap();
            git(&work, &["add", "."]).unwrap();
            git(&work, &["commit", "-q", "-m", &format!("edit {path}")]).unwrap();
            self.head()
        }

        fn head(&self) -> String {
            git(&self.work(), &["rev-parse", "HEAD"]).unwrap()
        }

        fn published(&self) -> String {
            git(&self.0.join("origin.git"), &["rev-parse", "feat/x"]).unwrap()
        }
    }

    #[test]
    fn asks_about_workflows_and_edited_tests_only() {
        for (status, path) in [
            ('M', ".github/workflows/ci.yml"),
            ('A', ".github/workflows/new.yml"),
            ('M', "src/a.test.ts"),
            ('D', "tests/list.rs"),
            ('M', "pkg/list_test.go"),
            ('M', "src/__snapshots__/a.snap"),
        ] {
            assert!(is_guarded(status, path), "{path}");
        }
        for (status, path) in [
            ('A', "src/new.test.ts"),
            ('M', "src/latest.ts"),
            ('M', "src/contest/a.ts"),
            ('M', "docs/github/ci.yml"),
        ] {
            assert!(!is_guarded(status, path), "{path}");
        }
    }

    #[test]
    fn reads_who_can_write_and_what_fails_on_the_base() {
        assert!(can_write(&json!({ "permission": "write" })));
        assert!(can_write(&json!({ "permission": "admin" })));
        assert!(!can_write(&json!({ "permission": "read" })));
        assert!(!can_write(&json!({})));
        assert!(is_login("mira-k"));
        assert!(!is_login("../x"));
        assert!(!is_login("bot[bot]"));
        let reply = json!({ "data": { "repository": { "ref": { "target": { "statusCheckRollup": {
            "contexts": { "nodes": [
                { "name": "lint", "conclusion": "SUCCESS" },
                { "name": "test / windows", "conclusion": "FAILURE" },
                { "context": "deploy", "state": "ERROR" },
                { "name": "build", "conclusion": null }
            ] }
        } } } } } });
        assert_eq!(failing(&reply), ["test / windows", "deploy"]);
        assert!(failing(&json!({})).is_empty());
    }

    #[test]
    fn publishes_a_fix_and_tells_what_it_touched() {
        let repos = Repos::new("push");
        let work = repos.work();
        let before = repos.head();
        repos.commit("src/a.ts", "fixed");
        let head = repos.commit("src/a.test.ts", "expect fixed");
        fs::write(work.join("loose.txt"), "x").unwrap();
        let left = outcome(&work, "feat/x", &before, "main").unwrap();
        assert_eq!(
            left,
            FixOutcome {
                head: head.clone(),
                commits: 2,
                subject: "edit src/a.test.ts".into(),
                uncommitted: 1,
                rewritten: false,
                guarded: vec!["src/a.test.ts".into()],
            }
        );
        push(&work, "feat/x", &head).unwrap();
        assert_eq!(repos.published(), head);
        assert!(outcome(&work, "other", &before, "main").is_err());
    }

    #[test]
    fn never_overwrites_the_branch() {
        let repos = Repos::new("force");
        let work = repos.work();
        let before = repos.head();
        git(&work, &["reset", "-q", "--hard", "HEAD~1"]).unwrap();
        let other = repos.commit("src/c.ts", "c");
        assert!(outcome(&work, "feat/x", &before, "main").unwrap().rewritten);
        assert_eq!(push(&work, "feat/x", &other), Err(SyncError::Behind));
        assert!(push(&work, "feat/x", "+HEAD").is_err());
        assert_eq!(repos.published(), before);
    }

    #[test]
    fn a_merge_of_the_base_only_answers_for_its_own_edits() {
        let repos = Repos::new("merge");
        let work = repos.work();
        git(&work, &["checkout", "-q", "main"]).unwrap();
        repos.commit(".github/workflows/ci.yml", "on: push");
        repos.commit("src/a.test.ts", "expect two");
        git(&work, &["push", "-q", "origin", "main"]).unwrap();
        git(&work, &["checkout", "-q", "feat/x"]).unwrap();
        let before = repos.head();
        git(&work, &["merge", "-q", "--no-edit", "origin/main"]).unwrap();
        assert!(
            outcome(&work, "feat/x", &before, "main")
                .unwrap()
                .guarded
                .is_empty()
        );
        repos.commit("src/a.test.ts", "expect nothing");
        assert_eq!(
            outcome(&work, "feat/x", &before, "main").unwrap().guarded,
            ["src/a.test.ts"]
        );
    }

    #[test]
    fn dropping_a_test_the_branch_added_is_asked_about() {
        let repos = Repos::new("drop");
        let work = repos.work();
        let before = repos.commit("src/b.test.ts", "expect b");
        git(&work, &["rm", "-q", "src/b.test.ts"]).unwrap();
        git(&work, &["commit", "-q", "-m", "drop"]).unwrap();
        assert_eq!(
            outcome(&work, "feat/x", &before, "main").unwrap().guarded,
            ["src/b.test.ts"]
        );
    }

    #[test]
    fn brings_a_clean_worktree_up_to_the_branch() {
        let repos = Repos::new("place");
        let work = repos.work();
        let newer = repos.commit("src/c.ts", "c");
        push(&work, "feat/x", &newer).unwrap();
        git(&work, &["reset", "-q", "--hard", "HEAD~1"]).unwrap();
        fs::write(work.join("loose.txt"), "x").unwrap();
        let held = place(&work, "feat/x").unwrap();
        assert_eq!((held.uncommitted, held.head == newer), (1, false));
        fs::remove_file(work.join("loose.txt")).unwrap();
        assert_eq!(
            place(&work, "feat/x").unwrap(),
            FixPlace {
                head: newer,
                uncommitted: 0,
                merging: false,
                unpushed: 0
            }
        );
        repos.commit("src/d.ts", "d");
        assert_eq!(place(&work, "feat/x").unwrap().unpushed, 1);
    }
}
