//! The pull requests that belong to each session, and how each was doing when GitHub last said.

use std::{
    collections::{BTreeMap, HashSet},
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
};

use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use tauri::{AppHandle, Manager, State};

use crate::{
    db::{self, Database},
    github, github_accounts,
    github_api::{self, ApiError},
    github_pulls::checks_of,
    sidecar,
};

/// How a pull request came to belong to a session. A removed one stays, so it isn't found again.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Branch,
    Opened,
    Added,
    Removed,
}

impl Source {
    fn name(self) -> &'static str {
        match self {
            Source::Branch => "branch",
            Source::Opened => "opened",
            Source::Added => "added",
            Source::Removed => "removed",
        }
    }

    fn by_hand(self) -> bool {
        matches!(self, Source::Added | Source::Removed)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mark {
    title: String,
    /// failed, ready, open, draft, merged or closed.
    state: String,
    failed: u32,
    running: u32,
    checks: u32,
    failed_names: Vec<String>,
    /// When it was merged or closed, or last changed.
    at: String,
    /// Its branch and that one's last commit. None in marks saved before these were.
    #[serde(default)]
    branch: Option<String>,
    #[serde(default)]
    head: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionPull {
    session_id: String,
    repo: String,
    number: u32,
    mark: Option<Mark>,
    checked_at: Option<i64>,
}

const FIELDS: &str = r#"
fragment Pull on PullRequest {
  number title state headRefName headRefOid isDraft isCrossRepository updatedAt mergedAt closedAt mergeStateStatus
  commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
    __typename
    ... on CheckRun { name status conclusion }
    ... on StatusContext { context state }
  } } } } } }
}
"#;

const PER_QUERY: usize = 25;
const PER_BRANCH: usize = 5;

#[tauri::command(async)]
pub fn session_pulls(database: State<'_, Database>) -> Result<Vec<SessionPull>, String> {
    list(&database.lock()).map_err(|error| format!("Couldn't load pull requests: {error}"))
}

#[tauri::command(async)]
pub fn link_session_pull(
    session_id: String,
    repo: String,
    number: u32,
    source: Source,
    database: State<'_, Database>,
) -> Result<(), String> {
    link(&database.lock(), &session_id, &repo, number, source)
        .map(drop)
        .map_err(|error| format!("Couldn't save the pull request: {error}"))
}

#[tauri::command]
pub async fn refresh_session_pulls(folder: String, app: AppHandle) -> Result<(), ApiError> {
    github_api::blocking(String::new(), move || refresh(&app, &folder)).await
}

/// The steps that are opening a pull request, until their result says which.
static OPENING: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Default::default);

/// Links a pull request to the chat whose Claude just opened it.
pub fn note_opened(app: &AppHandle, payload: &Value) {
    let Some(session) = payload["sessionId"].as_str() else {
        return;
    };
    let opened = opened_in(&payload["message"], &mut OPENING.lock().unwrap());
    if opened.is_empty() {
        return;
    }
    let linked = {
        let database = app.state::<Database>();
        let connection = database.lock();
        opened.iter().try_for_each(|(repo, number)| {
            link(&connection, session, repo, *number, Source::Opened).map(drop)
        })
    };
    match linked {
        Ok(()) => sidecar::sessions_changed(app),
        Err(error) => log_error!("[pulls] could not link a pull request: {error}"),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FoundPull {
    session_id: String,
    repo: String,
    number: u32,
}

/// Links the pull requests that transcripts say their sessions opened, also outside Tenhand.
pub fn found(app: &AppHandle, payload: &Value) {
    let linked = serde_json::from_value::<Vec<FoundPull>>(payload["pulls"].clone())
        .map_err(|error| error.to_string())
        .and_then(|pulls| {
            link_found(&app.state::<Database>().lock(), &pulls).map_err(|error| error.to_string())
        });
    match linked {
        Ok(true) => sidecar::sessions_changed(app),
        Ok(false) => {}
        Err(error) => log_error!("[pulls] could not link the pull requests found: {error}"),
    }
}

/// Whether any of them is new.
fn link_found(connection: &Connection, pulls: &[FoundPull]) -> rusqlite::Result<bool> {
    let transaction = connection.unchecked_transaction()?;
    let mut any = false;
    for pull in pulls {
        any |= link(
            &transaction,
            &pull.session_id,
            &pull.repo,
            pull.number,
            Source::Opened,
        )?;
    }
    transaction.commit()?;
    Ok(any)
}

fn opened_in(message: &Value, opening: &mut HashSet<String>) -> Vec<(String, u32)> {
    let mut opened = Vec::new();
    for block in message["message"]["content"]
        .as_array()
        .into_iter()
        .flatten()
    {
        if block["type"] == "tool_use" && opens_pull(block) {
            opening.extend(block["id"].as_str().map(str::to_string));
        } else if block["type"] == "tool_result"
            && block["tool_use_id"]
                .as_str()
                .is_some_and(|id| opening.remove(id))
            && block["is_error"] != true
        {
            let texts = block["content"].as_array().into_iter().flatten();
            let text: String = block["content"]
                .as_str()
                .into_iter()
                .chain(texts.filter_map(|part| part["text"].as_str()))
                .collect();
            opened.extend(pull_link(&text));
        }
    }
    opened
}

fn opens_pull(step: &Value) -> bool {
    let name = step["name"].as_str().unwrap_or_default();
    name.ends_with("create_pull_request")
        || step["input"]["command"].as_str().is_some_and(|command| {
            let words: Vec<&str> = command.split_whitespace().collect();
            words
                .windows(3)
                .any(|three| three == ["gh", "pr", "create"])
        })
}

/// The last one: gh prints the new pull request's address after anything else.
fn pull_link(text: &str) -> Option<(String, u32)> {
    text.split("https://github.com/")
        .skip(1)
        .filter_map(|rest| {
            let mut parts = rest.splitn(4, '/');
            let (owner, name, kind) = (parts.next()?, parts.next()?, parts.next()?);
            let digits = parts.next()?;
            let end = digits
                .find(|c: char| !c.is_ascii_digit())
                .unwrap_or(digits.len());
            let number = digits[..end].parse().ok()?;
            (kind == "pull").then(|| (format!("{owner}/{name}"), number))
        })
        .last()
}

fn refresh(app: &AppHandle, folder: &str) -> Result<(), ApiError> {
    let Some(repo) = github::origin(folder) else {
        return Ok(());
    };
    let database = app.state::<Database>();
    let (worktrees, mut numbers) = {
        let connection = database.lock();
        let read = || {
            Ok((
                worktrees_of(&connection, folder)?,
                unsettled(&connection, folder)?,
            ))
        };
        read().map_err(|error: rusqlite::Error| ApiError::failed(error.to_string()))?
    };
    let mut branches: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (session, worktree, started_on) in worktrees {
        if let Some(branch) = head_branch(Path::new(&worktree)).or(started_on) {
            branches.entry(branch).or_default().push(session);
        }
    }
    let names: Vec<&String> = branches.keys().collect();
    for part in names.chunks(PER_QUERY) {
        for (branch, pulls) in part.iter().zip(on_branches(&repo, part)?) {
            let connection = database.lock();
            for (number, mark) in pulls {
                numbers
                    .entry(repo.clone())
                    .or_default()
                    .retain(|other| *other != number);
                let saved = keep(&connection, &repo, number, &mark, db::now()).and_then(|()| {
                    branches[*branch].iter().try_for_each(|session| {
                        link(&connection, session, &repo, number, Source::Branch).map(drop)
                    })
                });
                saved.map_err(|error| ApiError::failed(error.to_string()))?;
            }
        }
    }
    for (repo, numbers) in numbers {
        for part in numbers.chunks(PER_QUERY) {
            let found = match by_number(&repo, part) {
                // Another repository's pull request may be out of reach without the others being so.
                Err(ApiError::NoAccess) => continue,
                found => found?,
            };
            let connection = database.lock();
            for (number, mark) in found {
                keep(&connection, &repo, number, &mark, db::now())
                    .map_err(|error| ApiError::failed(error.to_string()))?;
            }
        }
    }
    Ok(())
}

fn ask(
    repo: &str,
    fields: &str,
    declared: &str,
    mut variables: Map<String, Value>,
) -> Result<Value, ApiError> {
    let (owner, name) = repo.split_once('/').ok_or(ApiError::NoAccess)?;
    variables.insert("owner".into(), json!(owner));
    variables.insert("name".into(), json!(name));
    let query = format!(
        "query($owner: String!, $name: String!{declared}) {{
           repository(owner: $owner, name: $name) {{ {fields} }}
         }}{FIELDS}"
    );
    let reply = github_accounts::for_repo(repo, || {
        github_api::graphql(&query, Value::Object(variables))
    })?;
    let found = &reply["data"]["repository"];
    if found.is_null() {
        return Err(github_api::graphql_error(&reply).unwrap_or(ApiError::NoAccess));
    }
    Ok(found.clone())
}

fn on_branches(repo: &str, branches: &[&String]) -> Result<Vec<Vec<(u32, Mark)>>, ApiError> {
    let mut fields = String::new();
    let mut declared = String::new();
    let mut variables = Map::new();
    for (index, branch) in branches.iter().enumerate() {
        fields += &format!(
            "b{index}: pullRequests(headRefName: $b{index}, first: {PER_BRANCH}, \
             orderBy: {{field: CREATED_AT, direction: DESC}}) {{ nodes {{ ...Pull }} }} "
        );
        declared += &format!(", $b{index}: String!");
        variables.insert(format!("b{index}"), json!(branch));
    }
    let found = ask(repo, &fields, &declared, variables)?;
    Ok((0..branches.len())
        .map(|index| own_pulls(&found[format!("b{index}")]["nodes"]))
        .collect())
}

/// A fork can have a branch of the same name.
fn own_pulls(nodes: &Value) -> Vec<(u32, Mark)> {
    nodes
        .as_array()
        .into_iter()
        .flatten()
        .filter(|node| node["isCrossRepository"] != true)
        .filter_map(mark_of)
        .collect()
}

fn by_number(repo: &str, numbers: &[u32]) -> Result<Vec<(u32, Mark)>, ApiError> {
    let fields: String = numbers
        .iter()
        .map(|number| format!("p{number}: pullRequest(number: {number}) {{ ...Pull }} "))
        .collect();
    let found = ask(repo, &fields, "", Map::new())?;
    Ok(numbers
        .iter()
        .filter_map(|number| mark_of(&found[format!("p{number}")]))
        .collect())
}

fn mark_of(node: &Value) -> Option<(u32, Mark)> {
    let number = u32::try_from(node["number"].as_u64()?).ok()?;
    let checks =
        checks_of(&node["commits"]["nodes"][0]["commit"]["statusCheckRollup"]["contexts"]["nodes"])
            .unwrap_or_default();
    let state = match node["state"].as_str() {
        Some("MERGED") => "merged",
        Some("CLOSED") => "closed",
        _ if checks.failed > 0 => "failed",
        _ if node["isDraft"] == true => "draft",
        _ if checks.running == 0
            && matches!(
                node["mergeStateStatus"].as_str(),
                Some("CLEAN" | "HAS_HOOKS")
            ) =>
        {
            "ready"
        }
        _ => "open",
    };
    let at = ["mergedAt", "closedAt", "updatedAt"]
        .iter()
        .find_map(|key| node[key].as_str());
    Some((
        number,
        Mark {
            title: node["title"].as_str().unwrap_or_default().into(),
            state: state.into(),
            failed: checks.failed,
            running: checks.running,
            checks: checks.passed + checks.failed + checks.running,
            failed_names: checks.failed_names,
            at: at.unwrap_or_default().into(),
            branch: node["headRefName"].as_str().map(str::to_string),
            head: node["headRefOid"].as_str().map(str::to_string),
        },
    ))
}

/// Read from its file: starting git for every worktree of a project would take seconds.
fn head_branch(worktree: &Path) -> Option<String> {
    let link = std::fs::read_to_string(worktree.join(".git")).ok()?;
    let folder = PathBuf::from(link.strip_prefix("gitdir:")?.trim());
    let folder = if folder.is_absolute() {
        folder
    } else {
        worktree.join(folder)
    };
    let head = std::fs::read_to_string(folder.join("HEAD")).ok()?;
    Some(head.trim().strip_prefix("ref: refs/heads/")?.to_string())
}

type Worktree = (String, String, Option<String>);

fn worktrees_of(connection: &Connection, folder: &str) -> rusqlite::Result<Vec<Worktree>> {
    connection
        .prepare(
            "SELECT id, worktree, worktree_branch FROM sessions
             WHERE worktree IS NOT NULL AND folder_key(folder) = folder_key(?1)",
        )?
        .query_map([folder], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
        .collect()
}

// A task's pull request belongs to the session that worked on the task.
const LINKS: &str = "
    WITH links AS (
        SELECT session_id, repo, number FROM session_pulls WHERE source <> 'removed'
        UNION
        SELECT session_id, pull_repo, pull_number FROM cards
        WHERE session_id IS NOT NULL AND pull_number IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM session_pulls AS other
            WHERE other.session_id = cards.session_id AND other.repo = cards.pull_repo
                AND other.number = cards.pull_number AND other.source = 'removed'
        )
    )";

/// Linked pull requests that can still change or whose last commit is unknown, by repository.
fn unsettled(
    connection: &Connection,
    folder: &str,
) -> rusqlite::Result<BTreeMap<String, Vec<u32>>> {
    let mut found: BTreeMap<String, Vec<u32>> = BTreeMap::new();
    let mut statement = connection.prepare(&format!(
        "{LINKS}
         SELECT DISTINCT links.repo, links.number FROM links
         JOIN sessions ON sessions.id = links.session_id
         LEFT JOIN pull_marks ON pull_marks.repo = links.repo AND pull_marks.number = links.number
         WHERE folder_key(sessions.folder) = folder_key(?1)
             AND (coalesce(json_extract(pull_marks.mark, '$.state'), '') <> 'merged'
                 OR json_extract(pull_marks.mark, '$.head') IS NULL)"
    ))?;
    let mut rows = statement.query([folder])?;
    while let Some(row) = rows.next()? {
        found.entry(row.get(0)?).or_default().push(row.get(1)?);
    }
    Ok(found)
}

/// The last commits of the merged pull requests from a branch of this name.
pub fn merged_heads(connection: &Connection, branch: &str) -> rusqlite::Result<Vec<String>> {
    connection
        .prepare(
            "SELECT DISTINCT json_extract(mark, '$.head') FROM pull_marks
             WHERE json_extract(mark, '$.state') = 'merged'
                 AND json_extract(mark, '$.branch') = ?1
                 AND json_extract(mark, '$.head') IS NOT NULL",
        )?
        .query_map([branch], |row| row.get(0))?
        .collect()
}

fn list(connection: &Connection) -> rusqlite::Result<Vec<SessionPull>> {
    connection
        .prepare(&format!(
            "{LINKS}
             SELECT links.session_id, links.repo, links.number, pull_marks.mark, pull_marks.checked_at
             FROM links
             LEFT JOIN pull_marks ON pull_marks.repo = links.repo AND pull_marks.number = links.number
             ORDER BY links.session_id, links.number DESC"
        ))?
        .query_map([], |row| {
            let mark: Option<String> = row.get(3)?;
            Ok(SessionPull {
                session_id: row.get(0)?,
                repo: row.get(1)?,
                number: row.get(2)?,
                mark: mark.and_then(|text| serde_json::from_str(&text).ok()),
                checked_at: row.get(4)?,
            })
        })?
        .collect()
}

/// Whether that changed anything.
fn link(
    connection: &Connection,
    session: &str,
    repo: &str,
    number: u32,
    source: Source,
) -> rusqlite::Result<bool> {
    connection
        .execute(
            "INSERT INTO session_pulls (session_id, repo, number, source) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (session_id, repo, number) DO UPDATE SET source = excluded.source WHERE ?5",
            params![session, repo, number, source.name(), source.by_hand()],
        )
        .map(|changed| changed > 0)
}

fn keep(
    connection: &Connection,
    repo: &str,
    number: u32,
    mark: &Mark,
    now: i64,
) -> rusqlite::Result<()> {
    connection
        .execute(
            "INSERT INTO pull_marks (repo, number, mark, checked_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (repo, number) DO UPDATE SET
                 mark = excluded.mark, checked_at = excluded.checked_at",
            params![repo, number, json!(mark).to_string(), now],
        )
        .map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sessions;

    const REPO: &str = "deverikk/tenhand";

    fn with_sessions(ids: &[&str]) -> Connection {
        let connection = db::in_memory();
        for id in ids {
            let settings = sessions::Settings::default();
            sessions::started(&connection, id, Some(r"C:\work"), "Hi", &settings, 1).unwrap();
        }
        connection
    }

    fn node(fields: Value) -> Value {
        let mut node = json!({
            "number": 7, "title": "Search", "state": "OPEN", "isDraft": false,
            "updatedAt": "2026-12-20T10:00:00Z", "mergeStateStatus": "BLOCKED",
            "headRefName": "feat/search", "headRefOid": "abc",
            "commits": { "nodes": [] }
        });
        node.as_object_mut()
            .unwrap()
            .extend(fields.as_object().unwrap().clone());
        node
    }

    fn checks(outcomes: &[Option<&str>]) -> Value {
        let nodes: Vec<Value> = outcomes
            .iter()
            .map(|outcome| match outcome {
                Some(conclusion) => json!({
                    "__typename": "CheckRun", "name": "test", "status": "COMPLETED", "conclusion": conclusion
                }),
                None => json!({ "__typename": "CheckRun", "name": "build", "status": "IN_PROGRESS" }),
            })
            .collect();
        json!({ "nodes": [{ "commit": { "statusCheckRollup": { "contexts": { "nodes": nodes } } } }] })
    }

    fn state(fields: Value) -> String {
        mark_of(&node(fields)).unwrap().1.state
    }

    #[test]
    fn names_the_state_that_matters_most() {
        assert_eq!(state(json!({})), "open");
        assert_eq!(state(json!({ "isDraft": true })), "draft");
        assert_eq!(state(json!({ "mergeStateStatus": "CLEAN" })), "ready");
        assert_eq!(state(json!({ "state": "CLOSED" })), "closed");
        let failing = checks(&[Some("SUCCESS"), Some("FAILURE"), None]);
        assert_eq!(
            state(json!({ "commits": failing, "isDraft": true })),
            "failed"
        );
        assert_eq!(
            state(json!({ "commits": failing, "state": "MERGED" })),
            "merged"
        );
        let running = checks(&[Some("SUCCESS"), None]);
        assert_eq!(
            state(json!({ "commits": running, "mergeStateStatus": "CLEAN" })),
            "open"
        );
    }

    #[test]
    fn counts_checks_and_says_when_it_was_merged() {
        let (number, mark) = mark_of(&node(json!({
            "state": "MERGED", "mergedAt": "2026-12-21T08:00:00Z",
            "commits": checks(&[Some("SUCCESS"), Some("FAILURE"), None])
        })))
        .unwrap();
        assert_eq!(
            (number, mark.failed, mark.running, mark.checks),
            (7, 1, 1, 3)
        );
        assert_eq!(mark.failed_names, ["test"]);
        assert_eq!(mark.at, "2026-12-21T08:00:00Z");
    }

    #[test]
    fn leaves_out_a_forks_branch_of_the_same_name() {
        let nodes = json!([
            node(json!({ "isCrossRepository": true })),
            node(json!({ "number": 8 }))
        ]);
        let numbers: Vec<u32> = own_pulls(&nodes)
            .iter()
            .map(|(number, _)| *number)
            .collect();
        assert_eq!(numbers, [8]);
    }

    #[test]
    fn notices_the_pull_request_claude_opens() {
        let mut opening = HashSet::new();
        let mut read =
            |blocks: Value| opened_in(&json!({ "message": { "content": blocks } }), &mut opening);
        let step = |id: &str, command: &str| json!([{ "type": "tool_use", "id": id, "name": "Bash", "input": { "command": command } }]);
        let result = |id: &str, text: &str| json!([{ "type": "tool_result", "tool_use_id": id, "content": [{ "type": "text", "text": text }] }]);
        let link = "Warning: 1 uncommitted change\nhttps://github.com/deverikk/tenhand/pull/154\n";

        assert!(read(step("a", "git push && gh pr create --fill")).is_empty());
        assert_eq!(read(result("a", link)), [(REPO.to_string(), 154)]);
        assert!(read(result("a", link)).is_empty());

        read(step("b", "gh pr view 154"));
        assert!(read(result("b", link)).is_empty());
        assert!(read(json!("https://github.com/deverikk/tenhand/pull/154")).is_empty());
    }

    #[test]
    fn a_removed_pull_request_is_not_found_again() {
        let connection = with_sessions(&["s1"]);
        link(&connection, "s1", REPO, 7, Source::Branch).unwrap();
        assert_eq!(list(&connection).unwrap().len(), 1);
        link(&connection, "s1", REPO, 7, Source::Removed).unwrap();
        link(&connection, "s1", REPO, 7, Source::Opened).unwrap();
        assert!(list(&connection).unwrap().is_empty());
        link(&connection, "s1", REPO, 7, Source::Added).unwrap();
        assert_eq!(list(&connection).unwrap().len(), 1);
    }

    #[test]
    fn links_what_transcripts_say_once_and_never_a_removed_one() {
        let connection = with_sessions(&["s1"]);
        link(&connection, "s1", REPO, 7, Source::Removed).unwrap();
        let pulls = |numbers: &[u32]| -> Vec<FoundPull> {
            let found = numbers
                .iter()
                .map(|number| json!({ "sessionId": "s1", "repo": REPO, "number": number }))
                .collect();
            serde_json::from_value(Value::Array(found)).unwrap()
        };
        assert!(!link_found(&connection, &pulls(&[7])).unwrap());
        assert!(link_found(&connection, &pulls(&[7, 8])).unwrap());
        assert!(!link_found(&connection, &pulls(&[7, 8])).unwrap());
        let shown: Vec<u32> = list(&connection)
            .unwrap()
            .iter()
            .map(|pull| pull.number)
            .collect();
        assert_eq!(shown, [8]);
    }

    #[test]
    fn asks_again_only_about_pull_requests_that_can_change() {
        let connection = with_sessions(&["s1"]);
        for (number, state) in [(1, "MERGED"), (2, "OPEN")] {
            link(&connection, "s1", REPO, number, Source::Opened).unwrap();
            let (_, mark) = mark_of(&node(json!({ "state": state }))).unwrap();
            keep(&connection, REPO, number, &mark, 5).unwrap();
        }
        link(&connection, "s1", "other/repo", 3, Source::Added).unwrap();
        let open = unsettled(&connection, r"C:\work").unwrap();
        assert_eq!(open[REPO], [2]);
        assert_eq!(open["other/repo"], [3]);
        assert!(unsettled(&connection, r"C:\elsewhere").unwrap().is_empty());
    }

    #[test]
    fn asks_again_about_a_merged_one_saved_without_its_last_commit() {
        let connection = with_sessions(&["s1"]);
        link(&connection, "s1", REPO, 1, Source::Opened).unwrap();
        let merged = node(json!({ "state": "MERGED" }));
        let old = r#"{"title":"","state":"merged","failed":0,"running":0,"checks":0,"failedNames":[],"at":""}"#;
        let old: Mark = serde_json::from_str(old).unwrap();
        keep(&connection, REPO, 1, &old, 5).unwrap();
        assert_eq!(unsettled(&connection, r"C:\work").unwrap()[REPO], [1]);
        assert!(merged_heads(&connection, "feat/search").unwrap().is_empty());

        keep(&connection, REPO, 1, &mark_of(&merged).unwrap().1, 6).unwrap();
        assert!(unsettled(&connection, r"C:\work").unwrap().is_empty());
        assert_eq!(merged_heads(&connection, "feat/search").unwrap(), ["abc"]);
        assert!(merged_heads(&connection, "feat/other").unwrap().is_empty());
    }

    #[test]
    fn a_deleted_session_takes_its_links_along() {
        let connection = with_sessions(&["s1"]);
        link(&connection, "s1", REPO, 7, Source::Opened).unwrap();
        sessions::delete(&connection, "s1").unwrap();
        assert!(list(&connection).unwrap().is_empty());
    }
}
