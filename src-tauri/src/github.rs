use std::process::Command;

use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Checks {
    pub passed: u32,
    pub failed: u32,
    pub running: u32,
    pub failed_names: Vec<String>,
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkState {
    /// open, draft, merged, closed, commit or unknown.
    pub state: String,
    /// pull or issue, once GitHub has said which a number is.
    pub kind: Option<String>,
    pub title: Option<String>,
    pub head: Option<String>,
    pub base: Option<String>,
    pub files: Option<u32>,
    pub checks: Option<Checks>,
    pub merged_at: Option<String>,
    /// Why the state couldn't be read, in one line.
    pub reason: Option<String>,
}

fn unknown(reason: String) -> LinkState {
    LinkState {
        state: "unknown".into(),
        reason: Some(reason),
        ..LinkState::default()
    }
}

fn gh(slug: &str, args: &[&str]) -> Result<Value, String> {
    let mut command = Command::new("gh");
    command.args(args);
    if let Some((token, _)) = crate::github_accounts::for_repo(slug, crate::github_accounts::token)
    {
        command.env("GH_TOKEN", token);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command
        .output()
        .map_err(|_| "gh isn't installed.".to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).into_owned());
    }
    serde_json::from_slice(&output.stdout).map_err(|error| error.to_string())
}

fn explain(error: &str, slug: &str) -> String {
    if error == "gh isn't installed." {
        error.to_string()
    } else if error.contains("HTTP 404")
        || error.contains("HTTP 403")
        || error.contains("auth login")
    {
        format!("gh isn't signed in to an account that can see {slug}.")
    } else if error.contains("connect") || error.contains("dial tcp") || error.contains("timeout") {
        "Couldn't reach GitHub.".to_string()
    } else {
        format!(
            "Couldn't read this from GitHub: {}",
            error.lines().next().unwrap_or("").trim()
        )
    }
}

fn str_of(value: &Value) -> Option<String> {
    value.as_str().map(str::to_string)
}

fn checks_of(runs: &Value) -> Checks {
    let mut checks = Checks::default();
    for run in runs["check_runs"].as_array().into_iter().flatten() {
        if run["status"] != "completed" {
            checks.running += 1;
            continue;
        }
        match run["conclusion"].as_str().unwrap_or("") {
            "success" | "neutral" | "skipped" => checks.passed += 1,
            _ => {
                checks.failed += 1;
                if let Some(name) = run["name"].as_str() {
                    checks.failed_names.push(name.to_string());
                }
            }
        }
    }
    checks
}

fn pull_state(pull: &Value) -> LinkState {
    let state = if pull["merged"] == true || !pull["merged_at"].is_null() {
        "merged"
    } else if pull["state"] == "closed" {
        "closed"
    } else if pull["draft"] == true {
        "draft"
    } else {
        "open"
    };
    LinkState {
        state: state.into(),
        kind: Some("pull".into()),
        title: str_of(&pull["title"]),
        head: str_of(&pull["head"]["ref"]),
        base: str_of(&pull["base"]["ref"]),
        files: pull["changed_files"].as_u64().map(|n| n as u32),
        merged_at: str_of(&pull["merged_at"]),
        ..LinkState::default()
    }
}

fn issue_state(issue: &Value) -> LinkState {
    LinkState {
        state: if issue["state"] == "closed" {
            "closed"
        } else {
            "open"
        }
        .into(),
        kind: Some("issue".into()),
        title: str_of(&issue["title"]),
        ..LinkState::default()
    }
}

fn commit_state(commit: &Value) -> LinkState {
    let message = commit["commit"]["message"].as_str().unwrap_or("");
    LinkState {
        state: "commit".into(),
        title: message.lines().next().map(str::to_string),
        files: commit["files"].as_array().map(|files| files.len() as u32),
        ..LinkState::default()
    }
}

fn read_pull(slug: &str, id: &str) -> Result<LinkState, String> {
    let pull = gh(slug, &["api", &format!("repos/{slug}/pulls/{id}")])?;
    let mut state = pull_state(&pull);
    // Checks only matter while the pull request can still change.
    let sha = pull["head"]["sha"].as_str();
    if let (true, Some(sha)) = (matches!(state.state.as_str(), "open" | "draft"), sha) {
        let runs = gh(
            slug,
            &[
                "api",
                &format!("repos/{slug}/commits/{sha}/check-runs?per_page=100"),
            ],
        );
        state.checks = runs.ok().map(|runs| checks_of(&runs));
    }
    Ok(state)
}

/// A bare #123 may be either, and GitHub numbers issues and pull requests together.
fn read_issue(slug: &str, id: &str) -> Result<LinkState, String> {
    let issue = gh(slug, &["api", &format!("repos/{slug}/issues/{id}")])?;
    if issue["pull_request"].is_object() {
        return read_pull(slug, id);
    }
    Ok(issue_state(&issue))
}

fn read(owner: &str, repo: &str, kind: &str, id: &str) -> LinkState {
    let slug = format!("{owner}/{repo}");
    let found = match kind {
        "pull" => read_pull(&slug, id),
        "issue" => read_issue(&slug, id),
        "commit" => gh(&slug, &["api", &format!("repos/{slug}/commits/{id}")])
            .map(|commit| commit_state(&commit)),
        _ => Err(format!("Unknown link kind {kind}")),
    };
    found.unwrap_or_else(|error| unknown(explain(&error, &slug)))
}

#[tauri::command]
pub async fn github_link(
    owner: String,
    repo: String,
    kind: String,
    id: String,
) -> Result<LinkState, String> {
    tauri::async_runtime::spawn_blocking(move || read(&owner, &repo, &kind, &id))
        .await
        .map_err(|error| error.to_string())
}

/// owner/name of the folder's origin on GitHub, so links to it can drop the owner.
pub(crate) fn parse_remote(url: &str) -> Option<String> {
    let rest = url
        .trim()
        .strip_prefix("https://github.com/")
        .or_else(|| url.trim().strip_prefix("git@github.com:"))
        .or_else(|| url.trim().strip_prefix("ssh://git@github.com/"))?;
    let slug = rest.trim_end_matches('/').trim_end_matches(".git");
    (slug.split('/').count() == 2).then(|| slug.to_string())
}

pub(crate) fn origin(path: &str) -> Option<String> {
    let mut command = Command::new("git");
    command.args(["-C", path, "remote", "get-url", "origin"]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command.output().ok()?;
    output
        .status
        .success()
        .then(|| parse_remote(&String::from_utf8_lossy(&output.stdout)))
        .flatten()
}

#[tauri::command]
pub async fn github_repo(path: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || origin(&path))
        .await
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_a_pull_requests_state() {
        let open = json!({ "state": "open", "draft": false, "merged": false, "merged_at": null, "title": "feat: x",
            "head": { "ref": "feat/x" }, "base": { "ref": "main" }, "changed_files": 3 });
        let state = pull_state(&open);
        assert_eq!(state.state, "open");
        assert_eq!(state.kind.as_deref(), Some("pull"));
        assert_eq!(state.head.as_deref(), Some("feat/x"));
        assert_eq!(state.files, Some(3));
        assert_eq!(
            pull_state(&json!({ "state": "open", "draft": true })).state,
            "draft"
        );
        assert_eq!(
            pull_state(&json!({ "state": "closed", "merged_at": "2026-12-01T00:00:00Z" })).state,
            "merged"
        );
        assert_eq!(
            pull_state(&json!({ "state": "closed", "merged_at": null })).state,
            "closed"
        );
    }

    #[test]
    fn counts_checks_and_names_the_failures() {
        let runs = json!({ "check_runs": [
            { "name": "lint", "status": "completed", "conclusion": "success" },
            { "name": "test / windows", "status": "completed", "conclusion": "failure" },
            { "name": "docs", "status": "completed", "conclusion": "skipped" },
            { "name": "build", "status": "in_progress", "conclusion": null },
        ]});
        assert_eq!(
            checks_of(&runs),
            Checks {
                passed: 2,
                failed: 1,
                running: 1,
                failed_names: vec!["test / windows".into()]
            }
        );
    }

    #[test]
    fn reads_issues_and_commits() {
        let issue = issue_state(&json!({ "state": "closed", "title": "bug" }));
        assert_eq!(issue.state, "closed");
        assert_eq!(issue.kind.as_deref(), Some("issue"));
        let commit = commit_state(
            &json!({ "commit": { "message": "fix: thing\n\nbody" }, "files": [{}, {}] }),
        );
        assert_eq!(commit.title.as_deref(), Some("fix: thing"));
        assert_eq!(commit.files, Some(2));
    }

    #[test]
    fn explains_why_a_link_cant_be_read() {
        assert_eq!(
            explain("gh: Not Found (HTTP 404)", "acme/api"),
            "gh isn't signed in to an account that can see acme/api."
        );
        assert_eq!(explain("gh isn't installed.", "a/b"), "gh isn't installed.");
    }

    #[test]
    fn finds_the_repository_of_a_remote() {
        assert_eq!(
            parse_remote("https://github.com/deverikk/tenhand.git\n").as_deref(),
            Some("deverikk/tenhand")
        );
        assert_eq!(
            parse_remote("git@github.com:deverikk/tenhand.git").as_deref(),
            Some("deverikk/tenhand")
        );
        assert_eq!(parse_remote("https://gitlab.com/a/b.git"), None);
    }
}
