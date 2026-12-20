use serde::Serialize;
use serde_json::{Value, json};

use crate::github_api::{self, ApiError};

const QUERY: &str = r#"
query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed autoMergeAllowed
    deleteBranchOnMerge viewerDefaultMergeMethod
    pullRequest(number: $number) {
      id state isDraft mergeable mergeStateStatus reviewDecision
      headRefName headRefOid baseRefName isCrossRepository
      headRepositoryOwner { login }
      autoMergeRequest { mergeMethod }
      latestOpinionatedReviews(first: 20) { nodes { state author { login } } }
      reviewRequests(first: 20) {
        nodes { requestedReviewer { ... on User { login } ... on Team { name } ... on Bot { login } } }
      }
    }
  }
}"#;

const ENABLE_AUTO_MERGE: &str = r#"
mutation($id: ID!, $method: PullRequestMergeMethod!) {
  enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: $method }) { clientMutationId }
}"#;

const DISABLE_AUTO_MERGE: &str = r#"
mutation($id: ID!) {
  disablePullRequestAutoMerge(input: { pullRequestId: $id }) { clientMutationId }
}"#;

const UPDATE_BRANCH: &str = r#"
mutation($id: ID!, $sha: GitObjectID!, $method: PullRequestBranchUpdateMethod!) {
  updatePullRequestBranch(input: { pullRequestId: $id, expectedHeadOid: $sha, updateMethod: $method }) {
    pullRequest { headRefOid }
  }
}"#;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Methods {
    pub merge: bool,
    pub squash: bool,
    pub rebase: bool,
    pub auto_merge: bool,
    pub deletes_branch: bool,
    pub preferred: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeState {
    pub id: String,
    pub state: String,
    pub draft: bool,
    /// MERGEABLE, CONFLICTING, or UNKNOWN while GitHub works it out.
    pub mergeable: String,
    /// GitHub's mergeStateStatus: CLEAN, BLOCKED, BEHIND, DIRTY, UNSTABLE, HAS_HOOKS, DRAFT or UNKNOWN.
    pub status: String,
    pub review_decision: Option<String>,
    pub approved_by: Vec<String>,
    pub changes_requested_by: Vec<String>,
    pub waiting_on: Vec<String>,
    pub head: String,
    pub head_owner: String,
    pub head_sha: String,
    pub base: String,
    pub same_repo: bool,
    pub behind_by: Option<u32>,
    pub auto_merge: Option<String>,
    pub methods: Methods,
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or("").to_string()
}

fn state_of(repo: &Value) -> MergeState {
    let pull = &repo["pullRequest"];
    let reviews = pull["latestOpinionatedReviews"]["nodes"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let by = |state: &str| {
        reviews
            .iter()
            .filter(|review| review["state"] == state)
            .filter_map(|review| review["author"]["login"].as_str().map(str::to_string))
            .collect::<Vec<_>>()
    };
    let requested = pull["reviewRequests"]["nodes"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let waiting_on = requested
        .iter()
        .filter_map(|request| {
            let who = &request["requestedReviewer"];
            who["login"]
                .as_str()
                .or(who["name"].as_str())
                .map(str::to_string)
        })
        .collect();
    MergeState {
        id: text(&pull["id"]),
        state: text(&pull["state"]),
        draft: pull["isDraft"] == true,
        mergeable: text(&pull["mergeable"]),
        status: text(&pull["mergeStateStatus"]),
        review_decision: pull["reviewDecision"].as_str().map(str::to_string),
        approved_by: by("APPROVED"),
        changes_requested_by: by("CHANGES_REQUESTED"),
        waiting_on,
        head: text(&pull["headRefName"]),
        head_owner: text(&pull["headRepositoryOwner"]["login"]),
        head_sha: text(&pull["headRefOid"]),
        base: text(&pull["baseRefName"]),
        same_repo: pull["isCrossRepository"] != true,
        behind_by: None,
        auto_merge: pull["autoMergeRequest"]["mergeMethod"]
            .as_str()
            .map(str::to_lowercase),
        methods: Methods {
            merge: repo["mergeCommitAllowed"] == true,
            squash: repo["squashMergeAllowed"] == true,
            rebase: repo["rebaseMergeAllowed"] == true,
            auto_merge: repo["autoMergeAllowed"] == true,
            deletes_branch: repo["deleteBranchOnMerge"] == true,
            preferred: text(&repo["viewerDefaultMergeMethod"]).to_lowercase(),
        },
    }
}

fn graphql_error(reply: &Value) -> Option<ApiError> {
    let first = &reply["errors"][0];
    if first.is_null() {
        return None;
    }
    Some(match (first["type"].as_str(), first["message"].as_str()) {
        (Some("NOT_FOUND" | "FORBIDDEN"), _) => ApiError::NoAccess,
        (_, Some(message)) => ApiError::failed(message),
        _ => ApiError::failed("GitHub refused."),
    })
}

fn fetch(repo: &str, number: u64) -> Result<MergeState, ApiError> {
    let (owner, name) = repo.split_once('/').ok_or(ApiError::NoAccess)?;
    let reply = github_api::graphql(
        QUERY,
        json!({ "owner": owner, "name": name, "number": number }),
    )?;
    let found = &reply["data"]["repository"];
    if found["pullRequest"].is_null() {
        return Err(graphql_error(&reply).unwrap_or(ApiError::NoAccess));
    }
    let mut state = state_of(found);
    if state.state == "OPEN" && !state.base.is_empty() && !state.head_sha.is_empty() {
        let compared = github_api::get(&format!(
            "repos/{repo}/compare/{}...{}?per_page=1",
            state.base, state.head_sha
        ));
        state.behind_by = compared
            .ok()
            .and_then(|compared| compared["behind_by"].as_u64())
            .map(|n| n as u32);
    }
    Ok(state)
}

fn merge_body(method: &str, sha: &str, title: Option<String>, message: Option<String>) -> Value {
    let mut body = json!({ "merge_method": method, "sha": sha });
    if method != "rebase" {
        if let Some(title) = title.filter(|title| !title.trim().is_empty()) {
            body["commit_title"] = json!(title.trim());
        }
        if let Some(message) = message {
            body["commit_message"] = json!(message);
        }
    }
    body
}

fn branch_path(branch: &str) -> String {
    branch
        .split('/')
        .map(|part| {
            part.bytes()
                .map(|b| match b {
                    b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' => {
                        (b as char).to_string()
                    }
                    _ => format!("%{b:02X}"),
                })
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn delete_branch(repo: &str, branch: &str) -> Result<(), ApiError> {
    match github_api::send(
        "DELETE",
        &format!("repos/{repo}/git/refs/heads/{}", branch_path(branch)),
        None,
    ) {
        Err(ApiError::Failed { message }) if message.contains("Reference does not exist") => Ok(()),
        other => other.map(drop),
    }
}

#[tauri::command]
pub async fn github_merge_state(repo: String, number: u64) -> Result<MergeState, ApiError> {
    github_api::blocking(move || fetch(&repo, number)).await
}

/// Merges only the commit you looked at: GitHub refuses if the branch moved since.
#[tauri::command]
pub async fn github_merge(
    repo: String,
    number: u64,
    method: String,
    sha: String,
    title: Option<String>,
    message: Option<String>,
) -> Result<(), ApiError> {
    github_api::blocking(move || {
        let body = merge_body(&method, &sha, title, message);
        github_api::send(
            "PUT",
            &format!("repos/{repo}/pulls/{number}/merge"),
            Some(body),
        )
        .map(drop)
    })
    .await
}

#[tauri::command]
pub async fn github_delete_branch(repo: String, branch: String) -> Result<(), ApiError> {
    github_api::blocking(move || delete_branch(&repo, &branch)).await
}

#[tauri::command]
pub async fn github_auto_merge(id: String, method: Option<String>) -> Result<(), ApiError> {
    github_api::blocking(move || {
        let reply = match method {
            Some(method) => github_api::graphql(
                ENABLE_AUTO_MERGE,
                json!({ "id": id, "method": method.to_uppercase() }),
            )?,
            None => github_api::graphql(DISABLE_AUTO_MERGE, json!({ "id": id }))?,
        };
        graphql_error(&reply).map_or(Ok(()), Err)
    })
    .await
}

/// Brings the base branch into the pull request's branch on GitHub; refuses if the branch moved
/// since `sha`. Returns the branch's new head.
#[tauri::command]
pub async fn github_update_branch(
    id: String,
    sha: String,
    rebase: bool,
) -> Result<String, ApiError> {
    github_api::blocking(move || {
        let method = if rebase { "REBASE" } else { "MERGE" };
        let reply = github_api::graphql(
            UPDATE_BRANCH,
            json!({ "id": id, "sha": sha, "method": method }),
        )?;
        if let Some(error) = graphql_error(&reply) {
            return Err(error);
        }
        Ok(
            reply["data"]["updatePullRequestBranch"]["pullRequest"]["headRefOid"]
                .as_str()
                .unwrap_or_default()
                .to_string(),
        )
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_stands_between_a_pull_request_and_its_base() {
        let repo = json!({
            "mergeCommitAllowed": true, "squashMergeAllowed": true, "rebaseMergeAllowed": false,
            "autoMergeAllowed": false, "deleteBranchOnMerge": true, "viewerDefaultMergeMethod": "SQUASH",
            "pullRequest": {
                "id": "PR_1", "state": "OPEN", "isDraft": false, "mergeable": "MERGEABLE",
                "mergeStateStatus": "BLOCKED", "reviewDecision": "CHANGES_REQUESTED",
                "headRefName": "feat/search", "headRefOid": "abc", "baseRefName": "main",
                "isCrossRepository": false, "headRepositoryOwner": { "login": "deverikk" },
                "autoMergeRequest": { "mergeMethod": "SQUASH" },
                "latestOpinionatedReviews": { "nodes": [
                    { "state": "APPROVED", "author": { "login": "jonas" } },
                    { "state": "CHANGES_REQUESTED", "author": { "login": "mira" } },
                    { "state": "COMMENTED", "author": { "login": "sam" } }
                ] },
                "reviewRequests": { "nodes": [
                    { "requestedReviewer": { "login": "ana" } },
                    { "requestedReviewer": { "name": "core" } }
                ] }
            }
        });
        let state = state_of(&repo);
        assert_eq!(state.approved_by, ["jonas"]);
        assert_eq!(state.changes_requested_by, ["mira"]);
        assert_eq!(state.waiting_on, ["ana", "core"]);
        assert_eq!(state.auto_merge.as_deref(), Some("squash"));
        assert!(state.same_repo);
        assert_eq!(state.head_owner, "deverikk");
        assert_eq!(
            state.methods,
            Methods {
                merge: true,
                squash: true,
                rebase: false,
                auto_merge: false,
                deletes_branch: true,
                preferred: "squash".into()
            }
        );
    }

    #[test]
    fn asks_for_the_merge_it_was_given() {
        let squash = merge_body("squash", "abc", Some(" Search (#1) ".into()), None);
        assert_eq!(
            squash,
            json!({ "merge_method": "squash", "sha": "abc", "commit_title": "Search (#1)" })
        );
        let rebase = merge_body("rebase", "abc", Some("ignored".into()), Some("too".into()));
        assert_eq!(rebase, json!({ "merge_method": "rebase", "sha": "abc" }));
        assert_eq!(
            merge_body("merge", "abc", Some("".into()), None),
            json!({ "merge_method": "merge", "sha": "abc" })
        );
    }

    #[test]
    fn names_branches_and_errors_as_github_does() {
        assert_eq!(
            branch_path("feat/ünï code#1"),
            "feat/%C3%BCn%C3%AF%20code%231"
        );
        assert_eq!(graphql_error(&json!({ "data": {} })), None);
        let refused =
            json!({ "errors": [{ "message": "Auto merge is not allowed for this repository" }] });
        assert_eq!(
            graphql_error(&refused),
            Some(ApiError::failed(
                "Auto merge is not allowed for this repository"
            ))
        );
        let hidden = json!({ "errors": [{ "type": "NOT_FOUND", "message": "x" }] });
        assert_eq!(graphql_error(&hidden), Some(ApiError::NoAccess));
    }
}
