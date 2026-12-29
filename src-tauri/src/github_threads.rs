use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::github_api::{self, ApiError};

const QUERY: &str = r#"
query($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100) {
        nodes {
          id isResolved isOutdated path diffSide line startLine originalLine
          resolvedBy { login }
          viewerCanReply viewerCanResolve viewerCanUnresolve
          comments(first: 100) {
            nodes {
              fullDatabaseId state body createdAt diffHunk
              author { login ... on User { databaseId name } }
            }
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

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Credit {
    pub id: u64,
    pub name: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadComment {
    pub id: String,
    pub author: String,
    /// Who to credit for a change they suggested. None for apps and deleted accounts.
    pub credit: Option<Credit>,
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
    pub start_line: u32,
    /// The code the thread is about, when the part of the diff GitHub sends has all of it.
    pub code: Option<Vec<String>>,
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

/// A comment's hunk ends at the line the comment is on.
fn last_new_lines(hunk: &str, count: usize) -> Option<Vec<String>> {
    let lines: Vec<String> = hunk
        .lines()
        .skip(1)
        .filter(|line| !line.starts_with(['-', '\\']))
        .map(|line| line.get(1..).unwrap_or_default().to_string())
        .collect();
    (lines.len() >= count).then(|| lines[lines.len() - count..].to_vec())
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
            credit: comment["author"]["databaseId"].as_u64().map(|id| Credit {
                id,
                name: text(&comment["author"]["name"]),
            }),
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
    let start_line = node["startLine"]
        .as_u64()
        .map_or(line, |start| line.min(start as u32));
    let hunk = text(&node["comments"]["nodes"][0]["diffHunk"]);
    Some(ReviewThread {
        id: text(&node["id"]),
        path: text(&node["path"]),
        side: if node["diffSide"] == "LEFT" {
            "old"
        } else {
            "new"
        },
        line,
        start_line,
        code: last_new_lines(&hunk, (line - start_line + 1) as usize),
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
    github_api::blocking(repo.clone(), move || {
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
    github_api::blocking(repo.clone(), move || {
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
pub async fn github_resolve_thread(
    repo: String,
    id: String,
    resolved: bool,
) -> Result<(), ApiError> {
    github_api::blocking(repo, move || {
        let reply = github_api::graphql(
            if resolved { RESOLVE } else { UNRESOLVE },
            json!({ "id": id }),
        )?;
        github_api::graphql_error(&reply).map_or(Ok(()), Err)
    })
    .await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LineComment {
    path: String,
    side: String,
    line: u64,
    end_line: u64,
    body: String,
}

fn review_body(
    commit: &str,
    verdict: &str,
    body: &str,
    comments: &[LineComment],
) -> Result<Value, ApiError> {
    let event = match verdict {
        "approve" => "APPROVE",
        "request" => "REQUEST_CHANGES",
        "comment" => "COMMENT",
        _ => {
            return Err(ApiError::failed(
                "Pick Comment, Approve or Request changes.",
            ));
        }
    };
    let body = body.trim();
    if event == "REQUEST_CHANGES" && body.is_empty() {
        return Err(ApiError::failed("Say what should change."));
    }
    if event == "COMMENT" && body.is_empty() && comments.is_empty() {
        return Err(ApiError::failed("Write a comment first."));
    }
    let comments: Vec<Value> = comments
        .iter()
        .map(|comment| {
            let side = if comment.side == "old" {
                "LEFT"
            } else {
                "RIGHT"
            };
            let mut line = json!({
                "path": comment.path,
                "body": comment.body.trim(),
                "side": side,
                "line": comment.end_line.max(comment.line),
            });
            if comment.end_line > comment.line {
                line["start_line"] = json!(comment.line);
                line["start_side"] = json!(side);
            }
            line
        })
        .collect();
    let mut review = json!({ "commit_id": commit, "event": event, "comments": comments });
    if !body.is_empty() {
        review["body"] = json!(body);
    }
    Ok(review)
}

/// Sends a verdict with its line comments as one review, so reviewers get a single notification.
#[tauri::command]
pub async fn github_submit_review(
    repo: String,
    number: u64,
    commit: String,
    verdict: String,
    body: String,
    comments: Vec<LineComment>,
) -> Result<(), ApiError> {
    github_api::blocking(repo.clone(), move || {
        let review = review_body(&commit, &verdict, &body, &comments)?;
        github_api::send(
            "POST",
            &format!("repos/{repo}/pulls/{number}/reviews"),
            Some(review),
        )
        .map(drop)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(side: &str, line: u64, end_line: u64) -> LineComment {
        LineComment {
            path: "src/toast.ts".into(),
            side: side.into(),
            line,
            end_line,
            body: " Swap them. ".into(),
        }
    }

    #[test]
    fn builds_one_review_with_its_line_comments() {
        let review = review_body(
            "abc",
            "request",
            " Swap the buttons. ",
            &[line("new", 23, 23), line("old", 4, 6)],
        )
        .unwrap();
        assert_eq!(
            review,
            json!({
                "commit_id": "abc",
                "event": "REQUEST_CHANGES",
                "body": "Swap the buttons.",
                "comments": [
                    { "path": "src/toast.ts", "body": "Swap them.", "side": "RIGHT", "line": 23 },
                    { "path": "src/toast.ts", "body": "Swap them.", "side": "LEFT", "line": 6, "start_line": 4, "start_side": "LEFT" },
                ],
            })
        );
        assert_eq!(
            review_body("abc", "approve", "  ", &[]).unwrap(),
            json!({ "commit_id": "abc", "event": "APPROVE", "comments": [] })
        );
        assert!(review_body("abc", "request", " ", &[]).is_err());
        assert!(review_body("abc", "comment", "", &[]).is_err());
        assert!(review_body("abc", "comment", "", &[line("new", 1, 1)]).is_ok());
        assert!(review_body("abc", "merge", "x", &[]).is_err());
    }

    #[test]
    fn finds_the_code_a_comment_is_about() {
        let hunk = "@@ -1,3 +1,4 @@ fn a\n one\n-two\n+2\n+three";
        assert_eq!(last_new_lines(hunk, 2).unwrap(), ["2", "three"]);
        assert_eq!(last_new_lines(hunk, 4), None);
    }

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
