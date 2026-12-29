use serde::Serialize;
use serde_json::{Value, json};

use crate::github::Checks;
use crate::github_api::{self, ApiError};
use crate::github_pages::{PAGE, Page, page_of, read_up_to, rows_of, search_words, typed_number};

const QUERY: &str = r#"
query($owner: String!, $name: String!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    open: pullRequests(states: OPEN, first: 50, orderBy: {field: UPDATED_AT, direction: DESC}) { ...Pulls }
    openIssues: issues(states: OPEN) { totalCount }
    merged: pullRequests(states: MERGED, first: 20, orderBy: {field: UPDATED_AT, direction: DESC}) { ...Pulls }
  }
}
fragment Pulls on PullRequestConnection { totalCount pageInfo { hasNextPage endCursor } nodes { ...Pull } }
"#;

const MORE: &str = r#"
query($owner: String!, $name: String!, $states: [PullRequestState!], $first: Int!, $after: String!) {
  repository(owner: $owner, name: $name) {
    pulls: pullRequests(states: $states, first: $first, after: $after, orderBy: {field: UPDATED_AT, direction: DESC}) {
      totalCount pageInfo { hasNextPage endCursor } nodes { ...Pull }
    }
  }
}
"#;

const SEARCH: &str = r#"
query($owner: String!, $name: String!, $search: String!, $number: Int!, $byNumber: Boolean!) {
  search(type: ISSUE, query: $search, first: 50) { issueCount nodes { ...Pull } }
  repository(owner: $owner, name: $name) {
    exact: pullRequest(number: $number) @include(if: $byNumber) { state ...Pull }
  }
}
"#;

const FIELDS: &str = r#"
fragment Pull on PullRequest {
  number title url isDraft updatedAt mergedAt headRefName mergeable
  author { login }
  reviewDecision
  comments(last: 1) { totalCount nodes { createdAt author { login } } }
  reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } } } }
  latestReviews(first: 20) { nodes { state author { login } } }
  reviewThreads(first: 100) { nodes { isResolved comments(last: 1) { totalCount nodes { createdAt author { login } } } } }
  commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
    __typename
    ... on CheckRun { name status conclusion }
    ... on StatusContext { context state }
  } } } } } }
}
"#;

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequest {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub draft: bool,
    pub merged: bool,
    pub author: Option<String>,
    pub head: String,
    pub updated_at: String,
    pub merged_at: Option<String>,
    /// APPROVED, CHANGES_REQUESTED or REVIEW_REQUIRED, when the repo asks for reviews.
    pub review_decision: Option<String>,
    pub review_requested: Vec<String>,
    pub changes_requested_by: Vec<String>,
    pub approved_by: Vec<String>,
    pub unresolved_threads: u32,
    pub checks: Option<Checks>,
    /// MERGEABLE, CONFLICTING or UNKNOWN while GitHub works it out.
    pub mergeable: Option<String>,
    /// Comments on the conversation and in review threads together.
    pub comments: u32,
    pub last_commenter: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullList {
    pub viewer: String,
    pub pulls: Vec<PullRequest>,
    pub open_issues: u32,
    pub open_pulls: u32,
    pub next_open: Option<String>,
    pub next_merged: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundPulls {
    pub pulls: Vec<PullRequest>,
    pub total: u32,
}

fn logins(nodes: &Value, pick: impl Fn(&Value) -> Option<&Value>) -> Vec<String> {
    nodes
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|node| pick(node)?.as_str().map(str::to_string))
        .collect()
}

fn reviewers_with(reviews: &Value, state: &str) -> Vec<String> {
    logins(reviews, |review| {
        (review["state"] == state).then(|| &review["author"]["login"])
    })
}

pub fn checks_of(contexts: &Value) -> Option<Checks> {
    let nodes = contexts.as_array()?;
    if nodes.is_empty() {
        return None;
    }
    let mut checks = Checks::default();
    for node in nodes {
        let (name, outcome) = if node["__typename"] == "StatusContext" {
            (&node["context"], node["state"].as_str().unwrap_or(""))
        } else if node["status"] != "COMPLETED" {
            (&node["name"], "PENDING")
        } else {
            (&node["name"], node["conclusion"].as_str().unwrap_or(""))
        };
        match outcome {
            "PENDING" | "EXPECTED" => checks.running += 1,
            "SUCCESS" | "NEUTRAL" | "SKIPPED" => checks.passed += 1,
            _ => {
                checks.failed += 1;
                if let Some(name) = name.as_str() {
                    checks.failed_names.push(name.to_string());
                }
            }
        }
    }
    Some(checks)
}

/// How many comments there are in all, and who wrote the newest one.
fn comments_of(node: &Value) -> (u32, Option<String>) {
    let mut total = 0;
    let mut newest: Option<(&str, &str)> = None;
    let threads = node["reviewThreads"]["nodes"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    let lists =
        std::iter::once(&node["comments"]).chain(threads.iter().map(|thread| &thread["comments"]));
    for list in lists {
        total += list["totalCount"].as_u64().unwrap_or(0) as u32;
        let last = &list["nodes"][0];
        if let (Some(at), Some(login)) =
            (last["createdAt"].as_str(), last["author"]["login"].as_str())
            && newest.is_none_or(|(seen, _)| at > seen)
        {
            newest = Some((at, login));
        }
    }
    (total, newest.map(|(_, login)| login.to_string()))
}

fn pull_of(node: &Value) -> PullRequest {
    let text = |value: &Value| value.as_str().unwrap_or("").to_string();
    let merged_at = node["mergedAt"].as_str().map(str::to_string);
    let reviews = &node["latestReviews"]["nodes"];
    let (comments, last_commenter) = comments_of(node);
    PullRequest {
        number: node["number"].as_u64().unwrap_or(0),
        title: text(&node["title"]),
        url: text(&node["url"]),
        draft: node["isDraft"] == true,
        merged: merged_at.is_some(),
        author: node["author"]["login"].as_str().map(str::to_string),
        head: text(&node["headRefName"]),
        updated_at: text(&node["updatedAt"]),
        merged_at,
        review_decision: node["reviewDecision"].as_str().map(str::to_string),
        review_requested: logins(&node["reviewRequests"]["nodes"], |request| {
            Some(&request["requestedReviewer"]["login"])
        }),
        changes_requested_by: reviewers_with(reviews, "CHANGES_REQUESTED"),
        approved_by: reviewers_with(reviews, "APPROVED"),
        unresolved_threads: node["reviewThreads"]["nodes"]
            .as_array()
            .map_or(0, |threads| {
                threads
                    .iter()
                    .filter(|thread| thread["isResolved"] == false)
                    .count() as u32
            }),
        checks: checks_of(
            &node["commits"]["nodes"][0]["commit"]["statusCheckRollup"]["contexts"]["nodes"],
        ),
        mergeable: node["mergeable"].as_str().map(str::to_string),
        comments,
        last_commenter,
    }
}

fn list_of(data: &Value, open: Page<PullRequest>) -> PullList {
    let merged = page_of(&data["repository"]["merged"], pull_of);
    PullList {
        viewer: data["viewer"]["login"].as_str().unwrap_or("").to_string(),
        open_issues: data["repository"]["openIssues"]["totalCount"]
            .as_u64()
            .unwrap_or(0) as u32,
        open_pulls: open.total,
        next_open: open.next,
        next_merged: merged.next,
        pulls: open.rows.into_iter().chain(merged.rows).collect(),
    }
}

fn query(query: &str, repo: &str, mut variables: Value) -> Result<Value, ApiError> {
    let (owner, name) = repo.split_once('/').ok_or(ApiError::NoAccess)?;
    variables["owner"] = json!(owner);
    variables["name"] = json!(name);
    let reply = github_api::graphql(&format!("{query}{FIELDS}"), variables)?;
    if reply["data"]["repository"].is_null() {
        let not_found = reply["errors"][0]["type"] == "NOT_FOUND";
        return Err(if not_found || reply["errors"].is_null() {
            ApiError::NoAccess
        } else {
            ApiError::failed(
                reply["errors"][0]["message"]
                    .as_str()
                    .unwrap_or("GitHub sent no pull requests."),
            )
        });
    }
    Ok(reply["data"].clone())
}

fn more(
    repo: &str,
    merged: bool,
    first: usize,
    after: &str,
) -> Result<Page<PullRequest>, ApiError> {
    let states = if merged { "MERGED" } else { "OPEN" };
    let data = query(
        MORE,
        repo,
        json!({ "states": [states], "first": first, "after": after }),
    )?;
    let pulls = &data["repository"]["pulls"];
    if pulls.is_null() {
        return Err(ApiError::failed("GitHub sent no pull requests."));
    }
    Ok(page_of(pulls, pull_of))
}

fn fetch(repo: &str, count: usize) -> Result<PullList, ApiError> {
    let data = query(QUERY, repo, json!({}))?;
    let open = page_of(&data["repository"]["open"], pull_of);
    let open = read_up_to(open, count, PAGE, |first, after| {
        more(repo, false, first, after)
    })?;
    Ok(list_of(&data, open))
}

/// The newest `count` open pull requests, and the newest merged ones.
#[tauri::command]
pub async fn github_pull_requests(repo: String, count: usize) -> Result<PullList, ApiError> {
    github_api::blocking(repo.clone(), move || fetch(&repo, count)).await
}

#[tauri::command]
pub async fn github_more_pulls(
    repo: String,
    merged: bool,
    after: String,
) -> Result<Page<PullRequest>, ApiError> {
    github_api::blocking(repo.clone(), move || more(&repo, merged, PAGE, &after)).await
}

fn search_for(repo: &str, filter: &str, text: &str) -> String {
    let whose = match filter {
        "yours" => " author:@me",
        "review" => " review-requested:@me",
        _ => "",
    };
    format!(
        "repo:{repo} is:pr is:open{whose} sort:updated-desc in:title {}",
        search_words(text)
    )
}

fn found_in(data: &Value) -> FoundPulls {
    let mut pulls = rows_of(&data["search"], pull_of);
    let mut total = data["search"]["issueCount"].as_u64().unwrap_or(0) as u32;
    let exact = &data["repository"]["exact"];
    if exact["state"] == "OPEN" && !pulls.iter().any(|pull| pull.number == exact["number"]) {
        pulls.insert(0, pull_of(exact));
        total += 1;
    }
    FoundPulls { pulls, total }
}

/// Every open pull request GitHub finds for the filter box, not only the loaded ones.
#[tauri::command]
pub async fn github_search_pulls(
    repo: String,
    filter: String,
    text: String,
) -> Result<FoundPulls, ApiError> {
    github_api::blocking(repo.clone(), move || {
        let number = typed_number(&text);
        let data = query(
            SEARCH,
            &repo,
            json!({
                "search": search_for(&repo, &filter, &text),
                "number": number.unwrap_or(1),
                "byNumber": number.is_some(),
            }),
        )?;
        if data["search"].is_null() {
            return Err(ApiError::failed("GitHub couldn't search."));
        }
        Ok(found_in(&data))
    })
    .await
}

/// Whether any pull request changed since the last check. An unchanged answer doesn't count against the limit,
/// so this can run often; it misses checks finishing, which polling covers separately.
#[tauri::command]
pub async fn github_pulls_changed(repo: String) -> Result<bool, ApiError> {
    github_api::blocking(repo.clone(), move || {
        github_api::get_fresh(&format!(
            "repos/{repo}/pulls?state=all&sort=updated&direction=desc&per_page=30"
        ))
        .map(|(_, fresh)| fresh)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_pull_request() {
        let node = json!({
            "number": 112, "title": "Search sessions", "url": "https://github.com/a/b/pull/112",
            "isDraft": false, "updatedAt": "2026-12-20T10:00:00Z", "mergedAt": null, "headRefName": "feat/search",
            "author": { "login": "deverikk" }, "reviewDecision": "CHANGES_REQUESTED",
            "reviewRequests": { "nodes": [{ "requestedReviewer": { "login": "sam" } }, { "requestedReviewer": {} }] },
            "latestReviews": { "nodes": [
                { "state": "CHANGES_REQUESTED", "author": { "login": "mira" } },
                { "state": "APPROVED", "author": { "login": "lee" } }
            ] },
            "mergeable": "CONFLICTING",
            "comments": { "totalCount": 2, "nodes": [{ "createdAt": "2026-12-20T09:00:00Z", "author": { "login": "deverikk" } }] },
            "reviewThreads": { "nodes": [
                { "isResolved": false, "comments": { "totalCount": 3, "nodes": [{ "createdAt": "2026-12-20T09:30:00Z", "author": { "login": "mira" } }] } },
                { "isResolved": true },
                { "isResolved": false }
            ] },
            "commits": { "nodes": [{ "commit": { "statusCheckRollup": { "contexts": { "nodes": [
                { "__typename": "CheckRun", "name": "lint", "status": "COMPLETED", "conclusion": "SUCCESS" },
                { "__typename": "CheckRun", "name": "test / windows", "status": "COMPLETED", "conclusion": "FAILURE" },
                { "__typename": "CheckRun", "name": "build", "status": "IN_PROGRESS", "conclusion": null },
                { "__typename": "StatusContext", "context": "ci/legacy", "state": "PENDING" }
            ] } } } }] }
        });
        let pull = pull_of(&node);
        assert_eq!(pull.number, 112);
        assert!(!pull.merged);
        assert_eq!(pull.review_requested, vec!["sam"]);
        assert_eq!(pull.changes_requested_by, vec!["mira"]);
        assert_eq!(pull.approved_by, vec!["lee"]);
        assert_eq!(pull.unresolved_threads, 2);
        assert_eq!(pull.mergeable.as_deref(), Some("CONFLICTING"));
        assert_eq!(
            (pull.comments, pull.last_commenter.as_deref()),
            (5, Some("mira"))
        );
        assert_eq!(
            pull.checks,
            Some(Checks {
                passed: 1,
                failed: 1,
                running: 2,
                failed_names: vec!["test / windows".into()]
            })
        );
    }

    #[test]
    fn a_pull_request_without_checks_has_none() {
        let pull = pull_of(
            &json!({ "number": 1, "mergedAt": "2026-12-19T00:00:00Z", "commits": { "nodes": [] } }),
        );
        assert!(pull.merged);
        assert_eq!(pull.checks, None);
    }

    #[test]
    fn lists_open_then_merged() {
        let data = json!({ "viewer": { "login": "me" }, "repository": {
            "openIssues": { "totalCount": 9 },
            "open": {
                "totalCount": 137, "pageInfo": { "hasNextPage": true, "endCursor": "o" },
                "nodes": [{ "number": 2 }]
            },
            "merged": { "nodes": [{ "number": 1, "mergedAt": "x" }] }
        }});
        let list = list_of(&data, page_of(&data["repository"]["open"], pull_of));
        assert_eq!(list.viewer, "me");
        assert_eq!((list.open_issues, list.open_pulls), (9, 137));
        assert_eq!(list.next_open.as_deref(), Some("o"));
        assert_eq!(list.next_merged, None);
        assert_eq!(
            list.pulls
                .iter()
                .map(|pull| pull.number)
                .collect::<Vec<_>>(),
            vec![2, 1]
        );
    }

    #[test]
    fn searches_the_repo_for_the_filter() {
        assert_eq!(
            search_for("a/b", "yours", "dark color"),
            "repo:a/b is:pr is:open author:@me sort:updated-desc in:title dark color"
        );
        assert!(search_for("a/b", "review", "").contains(" review-requested:@me "));
    }

    #[test]
    fn a_typed_number_is_found_once_and_only_while_open() {
        let found = |exact: Value| {
            let data = json!({
                "search": { "issueCount": 1, "nodes": [{ "number": 40 }] },
                "repository": { "exact": exact }
            });
            let found = found_in(&data);
            let numbers: Vec<_> = found.pulls.iter().map(|pull| pull.number).collect();
            (numbers, found.total)
        };
        assert_eq!(
            found(json!({ "number": 12, "state": "OPEN" })),
            (vec![12, 40], 2)
        );
        assert_eq!(
            found(json!({ "number": 40, "state": "OPEN" })),
            (vec![40], 1)
        );
        assert_eq!(
            found(json!({ "number": 12, "state": "CLOSED" })),
            (vec![40], 1)
        );
    }

    #[test]
    fn errors_carry_their_kind() {
        assert_eq!(
            serde_json::to_value(ApiError::SignedOut).unwrap(),
            json!({ "kind": "signedOut" })
        );
        assert_eq!(
            serde_json::to_value(ApiError::failed("x")).unwrap(),
            json!({ "kind": "failed", "message": "x" })
        );
    }
}
