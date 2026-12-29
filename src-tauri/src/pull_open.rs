use std::path::Path;

use serde::Serialize;
use serde_json::{Value, json};
use tauri::{AppHandle, State};

use crate::commit::cap;
use crate::github_accounts;
use crate::github_api::{self, ApiError};
use crate::review::root_of;
use crate::sidecar::{Command, Sidecar};
use crate::worktree::git;

pub const MAX_DIFF: usize = 40_000;
const MAX_TEMPLATE: usize = 20_000;
const EXAMPLES: usize = 3;
pub const MAX_EXAMPLE: usize = 3_000;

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
    template: Option<String>,
    request_id: String,
    app: AppHandle,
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
    sidecar.send_as(
        &crate::accounts::in_use(&app)?,
        &Command::PullDraft {
            request_id,
            cwd: root.display().to_string(),
            title,
            task,
            log,
            diff: cap(diff, MAX_DIFF),
            examples: repo
                .as_deref()
                .filter(|_| template.is_none())
                .map(merged_examples)
                .unwrap_or_default(),
            template,
            current: None,
        },
    )
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Template {
    name: String,
    body: String,
}

/// The repository's pull request templates on the base branch, from the places GitHub looks in. When it has
/// none, GitHub is asked, which also knows the ones an organization shares.
#[tauri::command(async)]
pub fn pull_templates(
    path: String,
    base: String,
    repo: Option<String>,
) -> Result<Vec<Template>, String> {
    let root = root_of(Path::new(&path))?;
    let own = own_templates(&root, &base);
    if !own.is_empty() {
        return Ok(own);
    }
    Ok(repo.as_deref().map(shared_templates).unwrap_or_default())
}

/// 0 for the template GitHub fills in by itself, 1 for one of several to choose from.
fn template_rank(path: &str) -> Option<u8> {
    let path = path.to_lowercase();
    let inside = ["", ".github/", "docs/"].iter().find_map(|place| {
        path.strip_prefix(place)
            .filter(|rest| rest.starts_with("pull_request_template"))
    })?;
    match inside.strip_prefix("pull_request_template")? {
        "" | ".md" | ".txt" => Some(0),
        rest => {
            let file = rest.strip_prefix('/')?;
            (!file.contains('/') && (file.ends_with(".md") || file.ends_with(".txt"))).then_some(1)
        }
    }
}

fn own_templates(root: &Path, base: &str) -> Vec<Template> {
    let remote = format!("refs/remotes/origin/{base}");
    let Some((tree, listed)) = [remote.as_str(), base].iter().find_map(|tree| {
        git(root, &["ls-tree", "-r", "-z", "--name-only", tree])
            .ok()
            .map(|listed| (tree.to_string(), listed))
    }) else {
        return Vec::new();
    };
    let mut found: Vec<(u8, &str)> = listed
        .split('\0')
        .filter_map(|path| template_rank(path).map(|rank| (rank, path)))
        .collect();
    found.sort();
    found
        .into_iter()
        .filter_map(|(_, path)| {
            let body = git(root, &["show", &format!("{tree}:{path}")]).ok()?;
            template(path, body)
        })
        .collect()
}

fn template(path: &str, body: String) -> Option<Template> {
    (!body.trim().is_empty()).then(|| Template {
        name: path.rsplit('/').next().unwrap_or(path).into(),
        body: cap(body.replace("\r\n", "\n"), MAX_TEMPLATE),
    })
}

fn shared_templates(repo: &str) -> Vec<Template> {
    let Some((owner, name)) = repo.split_once('/') else {
        return Vec::new();
    };
    let ask = || {
        github_api::graphql(
            "query($owner: String!, $name: String!) {
           repository(owner: $owner, name: $name) { pullRequestTemplates { filename body } } }",
            json!({ "owner": owner, "name": name }),
        )
    };
    let reply = github_accounts::for_repo(repo, ask).unwrap_or(Value::Null);
    reply["data"]["repository"]["pullRequestTemplates"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|one| {
            template(
                one["filename"].as_str().unwrap_or("Template"),
                one["body"].as_str()?.to_string(),
            )
        })
        .collect()
}

fn merged_examples(repo: &str) -> Vec<String> {
    let path = format!("repos/{repo}/pulls?state=closed&sort=updated&direction=desc&per_page=20");
    github_accounts::for_repo(repo, || github_api::get(&path))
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
        let pull =
            json!({ "title": title, "body": body, "head": branch, "base": base, "draft": draft });
        let path = format!("repos/{repo}/pulls");
        let reply =
            github_accounts::for_repo(&repo, || github_api::send("POST", &path, Some(pull)))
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
    fn finds_templates_where_github_does() {
        for path in [
            "pull_request_template.md",
            ".github/PULL_REQUEST_TEMPLATE.md",
            "docs/pull_request_template.txt",
        ] {
            assert_eq!(template_rank(path), Some(0), "{path}");
        }
        assert_eq!(
            template_rank(".github/PULL_REQUEST_TEMPLATE/feature.md"),
            Some(1)
        );
        for path in [
            "src/pull_request_template.md",
            ".github/PULL_REQUEST_TEMPLATE/old/feature.md",
            ".github/PULL_REQUEST_TEMPLATE/logo.png",
            "pull_request_template_notes.md",
            "README.md",
        ] {
            assert_eq!(template_rank(path), None, "{path}");
        }
    }

    #[test]
    fn reads_templates_from_the_base_branch() {
        let root = std::env::temp_dir().join(format!("tenhand-templates-{}", std::process::id()));
        std::fs::create_dir_all(root.join(".github/PULL_REQUEST_TEMPLATE")).unwrap();
        let write = |path: &str, text: &str| std::fs::write(root.join(path), text).unwrap();
        write(".github/PULL_REQUEST_TEMPLATE/feature.md", "## What\r\n");
        write(".github/PULL_REQUEST_TEMPLATE/bug.md", "## Bug\n");
        write(".github/PULL_REQUEST_TEMPLATE/empty.md", "\n");
        write(".github/pull_request_template.md", "## Usual\n");
        for args in [
            &["init", "-q", "-b", "main"][..],
            &["config", "user.email", "a@example.com"],
            &["config", "user.name", "a"],
            &["config", "core.autocrlf", "false"],
            &["add", "."],
            &["commit", "-q", "-m", "templates"],
            &["checkout", "-q", "-b", "feat"],
            &["rm", "-rq", ".github"],
            &["commit", "-q", "-m", "none here"],
        ] {
            git(&root, args).unwrap();
        }
        let found = own_templates(&root, "main");
        let names: Vec<_> = found.iter().map(|one| one.name.as_str()).collect();
        assert_eq!(names, ["pull_request_template.md", "bug.md", "feature.md"]);
        assert_eq!(found[2].body.trim_end(), "## What");
        assert!(own_templates(&root, "nowhere").is_empty());
        let _ = std::fs::remove_dir_all(root);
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
