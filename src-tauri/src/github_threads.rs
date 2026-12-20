use serde::Serialize;
use serde_json::{Value, json};

use crate::github_api::{self, ApiError};

const QUERY: &str = r#"
query($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100) {
        nodes {
          id isResolved isOutdated path diffSide line originalLine
          resolvedBy { login }
          viewerCanReply viewerCanResolve viewerCanUnresolve
          comments(first: 100) {
            nodes { fullDatabaseId state body createdAt author { login } }
          }
        }
      }
    }
  }
}"#;

const RESOLVE: &str = r#"
mutation($id: ID!) { resolveReviewThread(input: { threadId: $id }) { thread { isResolved } } }"#;

const UNRESOLVE: &str = r#"
mutation($id: ID!) { unresolveReviewThread(input: { threadId: $id }) { thread { isResolved } } }"#;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadComment {
    pub id: String,
    pub author: String,
    pub body: String,
    pub created_at: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewThread {
    pub id: String,
    pub path: String,
    pub side: &'static str,
    pub line: u32,
    pub outdated: bool,
    pub resolved: bool,
    pub resolved_by: Option<String>,
    pub can_reply: bool,
    pub can_resolve: bool,
    pub can_unresolve: bool,
    pub comments: Vec<ThreadComment>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Threads {
    pub viewer: String,
    pub threads: Vec<ReviewThread>,
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().to_string()
}

fn thread_of(node: &Value) -> Option<ReviewThread> {
    let comments: Vec<ThreadComment> = node["comments"]["nodes"]
        .as_array()?
        .iter()
        .filter(|comment| comment["state"] != "PENDING")
        .map(|comment| ThreadComment {
            id: text(&comment["fullDatabaseId"]),
            author: comment["author"]["login"]
                .as_str()
                .unwrap_or("ghost")
                .to_string(),
            body: text(&comment["body"]),
            created_at: text(&comment["createdAt"]),
        })
        .collect();
    if comments.is_empty() {
        return None;
    }
    let line = node["line"]
        .as_u64()
        .or_else(|| node["originalLine"].as_u64())
        .unwrap_or(1) as u32;
    Some(ReviewThread {
        id: text(&node["id"]),
        path: text(&node["path"]),
        side: if node["diffSide"] == "LEFT" {
            "old"
        } else {
            "new"
        },
        line,
        outdated: node["isOutdated"].as_bool().unwrap_or(false),
        resolved: node["isResolved"].as_bool().unwrap_or(false),
        resolved_by: node["resolvedBy"]["login"].as_str().map(str::to_string),
        can_reply: node["viewerCanReply"].as_bool().unwrap_or(false),
        can_resolve: node["viewerCanResolve"].as_bool().unwrap_or(false),
        can_unresolve: node["viewerCanUnresolve"].as_bool().unwrap_or(false),
        comments,
    })
}

fn threads_of(reply: &Value) -> Threads {
    let nodes = &reply["data"]["repository"]["pullRequest"]["reviewThreads"]["nodes"];
    Threads {
        viewer: text(&reply["data"]["viewer"]["login"]),
        threads: nodes
            .as_array()
            .map(|nodes| nodes.iter().filter_map(thread_of).collect())
            .unwrap_or_default(),
    }
}

#[tauri::command]
pub async fn github_review_threads(repo: String, number: u64) -> Result<Threads, ApiError> {
    github_api::blocking(move || {
        let (owner, name) = repo.split_once('/').ok_or(ApiError::NoAccess)?;
        let reply = github_api::graphql(
            QUERY,
            json!({ "owner": owner, "name": name, "number": number }),
        )?;
        if reply["data"]["repository"]["pullRequest"].is_null() {
            return Err(github_api::graphql_error(&reply).unwrap_or(ApiError::NoAccess));
        }
        Ok(threads_of(&reply))
    })
    .await
}

/// Posts a reply straight away, outside any review you have pending.
#[tauri::command]
pub async fn github_reply_thread(
    repo: String,
    number: u64,
    comment_id: String,
    body: String,
) -> Result<(), ApiError> {
    github_api::blocking(move || {
        if !comment_id.chars().all(|c| c.is_ascii_digit()) || comment_id.is_empty() {
            return Err(ApiError::failed("That comment can't be replied to."));
        }
        github_api::send(
            "POST",
            &format!("repos/{repo}/pulls/{number}/comments/{comment_id}/replies"),
            Some(json!({ "body": body })),
        )
        .map(drop)
    })
    .await
}

#[tauri::command]
pub async fn github_resolve_thread(id: String, resolved: bool) -> Result<(), ApiError> {
    github_api::blocking(move || {
        let reply = github_api::graphql(
            if resolved { RESOLVE } else { UNRESOLVE },
            json!({ "id": id }),
        )?;
        github_api::graphql_error(&reply).map_or(Ok(()), Err)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_review_threads() {
        let reply = json!({ "data": {
            "viewer": { "login": "deverikk" },
            "repository": { "pullRequest": { "reviewThreads": { "nodes": [
                {
                    "id": "T1", "isResolved": false, "isOutdated": false, "path": "src/toast.ts",
                    "diffSide": "RIGHT", "line": 23, "originalLine": 21, "resolvedBy": null,
                    "viewerCanReply": true, "viewerCanResolve": true, "viewerCanUnresolve": false,
                    "comments": { "nodes": [
                        { "fullDatabaseId": "101", "state": "SUBMITTED", "body": "Swap these", "createdAt": "2026-12-19T10:00:00Z", "author": { "login": "mira" } },
                        { "fullDatabaseId": "102", "state": "PENDING", "body": "draft", "createdAt": "2026-12-19T11:00:00Z", "author": { "login": "deverikk" } },
                        { "fullDatabaseId": "103", "state": "SUBMITTED", "body": "Done", "createdAt": "2026-12-19T12:00:00Z", "author": null }
                    ] }
                },
                {
                    "id": "T2", "isResolved": true, "isOutdated": true, "path": "src/lib.rs",
                    "diffSide": "LEFT", "line": null, "originalLine": 7, "resolvedBy": { "login": "deverikk" },
                    "viewerCanReply": true, "viewerCanResolve": false, "viewerCanUnresolve": true,
                    "comments": { "nodes": [
                        { "fullDatabaseId": "201", "state": "SUBMITTED", "body": "Old", "createdAt": "", "author": { "login": "mira" } }
                    ] }
                },
                {
                    "id": "T3", "isResolved": false, "isOutdated": false, "path": "a", "diffSide": "RIGHT",
                    "line": 1, "comments": { "nodes": [
                        { "fullDatabaseId": "301", "state": "PENDING", "body": "only mine", "createdAt": "", "author": { "login": "deverikk" } }
                    ] }
                }
            ] } } }
        } });
        let read = threads_of(&reply);
        assert_eq!(read.viewer, "deverikk");
        assert_eq!(read.threads.len(), 2);
        let open = &read.threads[0];
        assert_eq!((open.side, open.line, open.resolved), ("new", 23, false));
        assert_eq!(
            open.comments
                .iter()
                .map(|c| c.author.as_str())
                .collect::<Vec<_>>(),
            ["mira", "ghost"]
        );
        let old = &read.threads[1];
        assert_eq!((old.side, old.line, old.outdated), ("old", 7, true));
        assert_eq!(old.resolved_by.as_deref(), Some("deverikk"));
    }
}
