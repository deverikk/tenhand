use serde::Serialize;
use serde_json::{Value, json};

use crate::github_api::{self, ApiError};

const LIST: &str = r#"
query($owner: String!, $name: String!, $states: [IssueState!]) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    issues(states: $states, first: 50, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes { ...Issue } }
  }
}
fragment Issue on Issue {
  number title url state stateReason createdAt updatedAt
  author { login }
  assignees(first: 10) { nodes { login } }
  labels(first: 10) { nodes { name color } }
  comments { totalCount }
  closedByPullRequestsReferences(first: 5, includeClosedPrs: true) { nodes { number title state url } }
}
"#;

const DETAIL: &str = r#"
query($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    issue(number: $number) {
      ...Issue
      body locked viewerCanUpdate viewerCanClose viewerCanReopen
      discussion: comments(first: 100) { nodes { id author { login } body createdAt } }
    }
  }
}
"#;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Label {
    pub name: String,
    pub color: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkedPull {
    pub number: u64,
    pub title: String,
    /// OPEN, CLOSED or MERGED.
    pub state: String,
    pub url: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub closed: bool,
    /// COMPLETED, NOT_PLANNED or DUPLICATE once closed.
    pub state_reason: Option<String>,
    pub author: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub assignees: Vec<String>,
    pub labels: Vec<Label>,
    pub comments: u32,
    pub linked: Vec<LinkedPull>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueList {
    pub viewer: String,
    pub issues: Vec<Issue>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueComment {
    pub id: String,
    pub author: Option<String>,
    pub body: String,
    pub created_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueDetail {
    #[serde(flatten)]
    pub issue: Issue,
    pub body: String,
    pub discussion: Vec<IssueComment>,
    pub can_close: bool,
    pub can_reopen: bool,
    pub can_comment: bool,
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or("").to_string()
}

fn nodes(value: &Value) -> &[Value] {
    value["nodes"].as_array().map_or(&[], Vec::as_slice)
}

fn issue_of(node: &Value) -> Issue {
    Issue {
        number: node["number"].as_u64().unwrap_or(0),
        title: text(&node["title"]),
        url: text(&node["url"]),
        closed: node["state"] == "CLOSED",
        state_reason: node["stateReason"].as_str().map(str::to_string),
        author: node["author"]["login"].as_str().map(str::to_string),
        created_at: text(&node["createdAt"]),
        updated_at: text(&node["updatedAt"]),
        assignees: nodes(&node["assignees"])
            .iter()
            .filter_map(|user| user["login"].as_str().map(str::to_string))
            .collect(),
        labels: nodes(&node["labels"])
            .iter()
            .map(|label| Label {
                name: text(&label["name"]),
                color: text(&label["color"]),
            })
            .collect(),
        comments: node["comments"]["totalCount"].as_u64().unwrap_or(0) as u32,
        linked: nodes(&node["closedByPullRequestsReferences"])
            .iter()
            .map(|pull| LinkedPull {
                number: pull["number"].as_u64().unwrap_or(0),
                title: text(&pull["title"]),
                state: text(&pull["state"]),
                url: text(&pull["url"]),
            })
            .collect(),
    }
}

fn detail_of(node: &Value) -> IssueDetail {
    let can_update = node["viewerCanUpdate"] == true;
    let discussion: Vec<IssueComment> = nodes(&node["discussion"])
        .iter()
        .map(|comment| IssueComment {
            id: text(&comment["id"]),
            author: comment["author"]["login"].as_str().map(str::to_string),
            body: text(&comment["body"]),
            created_at: text(&comment["createdAt"]),
        })
        .collect();
    IssueDetail {
        issue: issue_of(node),
        body: text(&node["body"]),
        discussion,
        can_close: node["viewerCanClose"] == true,
        can_reopen: node["viewerCanReopen"] == true,
        can_comment: node["locked"] != true || can_update,
    }
}

fn query(query: &str, repo: &str, mut variables: Value) -> Result<Value, ApiError> {
    let (owner, name) = repo.split_once('/').ok_or(ApiError::NoAccess)?;
    variables["owner"] = json!(owner);
    variables["name"] = json!(name);
    let reply = github_api::graphql(query, variables)?;
    if reply["data"]["repository"].is_null() {
        return Err(ApiError::NoAccess);
    }
    Ok(reply["data"].clone())
}

#[tauri::command]
pub async fn github_issues(repo: String, closed: bool) -> Result<IssueList, ApiError> {
    github_api::blocking(move || {
        let states = if closed { "CLOSED" } else { "OPEN" };
        let data = query(LIST, &repo, json!({ "states": [states] }))?;
        Ok(IssueList {
            viewer: text(&data["viewer"]["login"]),
            issues: nodes(&data["repository"]["issues"])
                .iter()
                .map(issue_of)
                .collect(),
        })
    })
    .await
}

#[tauri::command]
pub async fn github_issue(repo: String, number: u64) -> Result<IssueDetail, ApiError> {
    github_api::blocking(move || {
        let fragment = LIST.split_once("fragment").map_or("", |(_, rest)| rest);
        let data = query(
            &format!("{DETAIL}\nfragment{fragment}"),
            &repo,
            json!({ "number": number }),
        )?;
        let node = &data["repository"]["issue"];
        if node.is_null() {
            return Err(ApiError::failed(format!("#{number} isn't an issue here.")));
        }
        Ok(detail_of(node))
    })
    .await
}

#[tauri::command]
pub async fn github_comment_on_issue(
    repo: String,
    number: u64,
    body: String,
) -> Result<IssueComment, ApiError> {
    github_api::blocking(move || {
        let reply = github_api::send(
            "POST",
            &format!("repos/{repo}/issues/{number}/comments"),
            Some(json!({ "body": body })),
        )?;
        Ok(IssueComment {
            id: text(&reply["node_id"]),
            author: reply["user"]["login"].as_str().map(str::to_string),
            body: text(&reply["body"]),
            created_at: text(&reply["created_at"]),
        })
    })
    .await
}

/// The body GitHub wants to close an issue for a reason, or to reopen it.
fn state_body(open: bool, reason: Option<&str>) -> Result<Value, ApiError> {
    if open {
        return Ok(json!({ "state": "open" }));
    }
    match reason.unwrap_or("completed") {
        reason @ ("completed" | "not_planned") => {
            Ok(json!({ "state": "closed", "state_reason": reason }))
        }
        other => Err(ApiError::failed(format!(
            "Unknown reason to close: {other}"
        ))),
    }
}

#[tauri::command]
pub async fn github_set_issue_state(
    repo: String,
    number: u64,
    open: bool,
    reason: Option<String>,
) -> Result<(), ApiError> {
    github_api::blocking(move || {
        let body = state_body(open, reason.as_deref())?;
        github_api::send(
            "PATCH",
            &format!("repos/{repo}/issues/{number}"),
            Some(body),
        )?;
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_an_issue_and_its_discussion() {
        let node = json!({
            "number": 57, "title": "Terminal loses its colors", "url": "https://github.com/a/b/issues/57",
            "state": "OPEN", "stateReason": null, "createdAt": "2026-12-17T10:00:00Z", "updatedAt": "2026-12-19T10:00:00Z",
            "author": { "login": "jonas" },
            "assignees": { "nodes": [{ "login": "deverikk" }] },
            "labels": { "nodes": [{ "name": "bug", "color": "c0392b" }] },
            "closedByPullRequestsReferences": { "nodes": [{ "number": 60, "title": "Restore the atlas", "state": "OPEN", "url": "u" }] },
            "body": "After my laptop sleeps…", "locked": true, "viewerCanUpdate": false,
            "viewerCanClose": true, "viewerCanReopen": false,
            "comments": { "totalCount": 2 },
            "discussion": { "nodes": [
                { "id": "IC_1", "author": { "login": "deverikk" }, "body": "Reproduced.", "createdAt": "2026-12-18T10:00:00Z" },
                { "id": "IC_2", "author": null, "body": "Same here.", "createdAt": "2026-12-19T10:00:00Z" }
            ] }
        });
        let detail = detail_of(&node);
        assert_eq!(detail.issue.assignees, ["deverikk"]);
        assert_eq!(
            detail.issue.labels,
            [Label {
                name: "bug".into(),
                color: "c0392b".into()
            }]
        );
        assert_eq!(detail.issue.linked[0].number, 60);
        assert_eq!(detail.issue.comments, 2);
        assert_eq!(detail.discussion[1].author, None);
        assert!(detail.can_close && !detail.can_reopen);
        assert!(
            !detail.can_comment,
            "a locked issue takes comments only from people who can update it"
        );
        assert!(!detail.issue.closed);
    }

    #[test]
    fn closes_for_a_reason_or_reopens() {
        assert_eq!(state_body(true, None).unwrap(), json!({ "state": "open" }));
        assert_eq!(
            state_body(false, Some("not_planned")).unwrap(),
            json!({ "state": "closed", "state_reason": "not_planned" })
        );
        assert_eq!(
            state_body(false, None).unwrap()["state_reason"],
            "completed"
        );
        assert!(state_body(false, Some("duplicate")).is_err());
    }
}
