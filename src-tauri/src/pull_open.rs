use std::path::Path;

use serde::Serialize;
use serde_json::{Value, json};
use tauri::State;

use crate::commit::cap;
use crate::github_api::{self, ApiError};
use crate::review::root_of;
use crate::sidecar::{Command, Sidecar};
use crate::worktree::git;

const MAX_DIFF: usize = 40_000;
const EXAMPLES: usize = 3;
const MAX_EXAMPLE: usize = 3_000;

/// What opening a pull request from a worktree would do.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullPlan {
    branch: String,
    repo: Option<String>,
    unpushed: u32,
    uncommitted: u32,
}

#[derive(Debug, Serialize)]
pub struct OpenedPull {
    number: u64,
    url: String,
}

#[tauri::command(async)]
pub fn pull_plan(path: String, base: String) -> Result<PullPlan, String> {
    let root = root_of(Path::new(&path))?;
    let branch = git(&root, &["branch", "--show-current"])?;
    if branch.is_empty() {
        return Err("The worktree isn't on a branch.".into());
    }
    let unpushed = git(&root, &["rev-list", "--count", "@{upstream}..HEAD"])
        .or_else(|_| git(&root, &["rev-list", "--count", &format!("{base}..HEAD")]))
        .ok()
        .and_then(|count| count.parse().ok())
        .unwrap_or(0);
    let uncommitted = git(&root, &["status", "--porcelain"])
        .map(|out| out.lines().filter(|line| !line.is_empty()).count() as u32)
        .unwrap_or(0);
    Ok(PullPlan {
        branch,
        repo: crate::github::origin(&root.to_string_lossy()),
        unpushed,
        uncommitted,
    })
}

/// Asks Claude for a description in the style of the repository's recent merged pull requests.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn draft_pull_description(
    path: String,
    base: String,
    repo: Option<String>,
    title: String,
    task: String,
    request_id: String,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    let root = root_of(Path::new(&path))?;
    let log = git(
        &root,
        &[
            "log",
            "--reverse",
            "--format=%s%n%b",
            &format!("{base}..HEAD"),
        ],
    )
    .unwrap_or_default();
    let diff = git(
        &root,
        &[
            "diff",
            "--no-color",
            "--no-ext-diff",
            "--stat",
            "--patch",
            &format!("{base}...HEAD"),
        ],
    )?;
    if diff.trim().is_empty() {
        return Err(format!("This branch has no changes beyond {base} yet."));
    }
    sidecar.send(&Command::PullDraft {
        request_id,
        cwd: root.display().to_string(),
        title,
        task,
        log,
        diff: cap(diff, MAX_DIFF),
        examples: repo.as_deref().map(merged_examples).unwrap_or_default(),
    })
}

fn merged_examples(repo: &str) -> Vec<String> {
    github_api::get(&format!(
        "repos/{repo}/pulls?state=closed&sort=updated&direction=desc&per_page=20"
    ))
    .map(|reply| examples_from(&reply))
    .unwrap_or_default()
}

fn examples_from(pulls: &Value) -> Vec<String> {
    pulls
        .as_array()
        .into_iter()
        .flatten()
        .filter(|pull| !pull["merged_at"].is_null())
        .filter_map(|pull| pull["body"].as_str().map(str::trim))
        .filter(|body| !body.is_empty())
        .take(EXAMPLES)
        .map(|body| cap(body.to_string(), MAX_EXAMPLE))
        .collect()
}

/// Pushes the worktree's branch, never forcing, then opens the pull request on GitHub.
#[tauri::command]
pub async fn open_pull_request(
    path: String,
    repo: String,
    base: String,
    title: String,
    body: String,
    draft: bool,
) -> Result<OpenedPull, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = root_of(Path::new(&path))?;
        let branch = git(&root, &["branch", "--show-current"])?;
        git(&root, &["push", "--quiet", "-u", "origin", &branch])
            .map_err(|error| format!("Couldn't push {branch}: {error}"))?;
        let reply = github_api::send(
            "POST",
            &format!("repos/{repo}/pulls"),
            Some(json!({ "title": title, "body": body, "head": branch, "base": base, "draft": draft })),
        )
        .map_err(|error| describe(&error))?;
        opened(&reply)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn opened(reply: &Value) -> Result<OpenedPull, String> {
    Ok(OpenedPull {
        number: reply["number"]
            .as_u64()
            .ok_or("GitHub didn't say which number it gave the pull request.")?,
        url: reply["html_url"].as_str().unwrap_or_default().into(),
    })
}

fn describe(error: &ApiError) -> String {
    match error {
        ApiError::SignedOut => "Sign in to GitHub in Settings › Account.".into(),
        ApiError::NoAccess => "Your account can't open pull requests on this repository.".into(),
        ApiError::Offline => "Couldn't reach GitHub.".into(),
        ApiError::RateLimited { .. } => {
            "GitHub asked us to slow down. Try again in a minute.".into()
        }
        ApiError::Failed { message } => format!("GitHub refused: {message}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follows_only_merged_pull_requests_that_have_a_description() {
        let pulls = json!([
            { "merged_at": null, "body": "closed unmerged" },
            { "merged_at": "2026-12-01T00:00:00Z", "body": "  " },
            { "merged_at": "2026-12-02T00:00:00Z", "body": "## What\nA" },
            { "merged_at": "2026-12-03T00:00:00Z", "body": null },
            { "merged_at": "2026-12-04T00:00:00Z", "body": "## What\nB" },
            { "merged_at": "2026-12-05T00:00:00Z", "body": "## What\nC" },
            { "merged_at": "2026-12-06T00:00:00Z", "body": "## What\nD" }
        ]);
        assert_eq!(
            examples_from(&pulls),
            ["## What\nA", "## What\nB", "## What\nC"]
        );
    }

    #[test]
    fn reads_the_number_github_gave() {
        let pull = opened(&json!({ "number": 118, "html_url": "https://github.com/a/b/pull/118" }))
            .unwrap();
        assert_eq!(
            (pull.number, pull.url.as_str()),
            (118, "https://github.com/a/b/pull/118")
        );
        assert!(opened(&json!({})).is_err());
    }
}
