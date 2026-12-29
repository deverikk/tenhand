use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use crate::{
    comments::{self, Side},
    db::{self, Database},
    pull_review::{About, Copy},
    review::{ChangedFile, changes, is_binary, root_of},
    sidecar::{Command, Sidecar},
    worktree::git_bytes,
};

/// About what Claude can read in one go; the rest waits for another review.
const MAX_CHANGES: usize = 240_000;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Patch {
    path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    old_path: Option<String>,
    status: String,
    patch: String,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Known {
    file: String,
    line: u32,
    title: String,
}

/// What a pull request does, for the person who has to decide on it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Summary {
    does: String,
    start: String,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Running {
    started_at: i64,
    files: Vec<String>,
    later: Vec<String>,
    unfit: Vec<String>,
    reading: Option<String>,
    done: Vec<String>,
    usd: Option<f64>,
    /// The pull request's last commit when it was read.
    head: Option<String>,
    summary: Option<Summary>,
    #[serde(skip)]
    _copy: Option<Arc<Copy>>,
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    reason: String,
    error: Option<String>,
    resets_at: Option<i64>,
    done: Vec<String>,
    unread: Vec<String>,
    unfit: Vec<String>,
    misplaced: u64,
    usd: Option<f64>,
    #[serde(default)]
    head: Option<String>,
    #[serde(default)]
    summary: Option<Summary>,
    at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Remark {
    file: String,
    side: Side,
    line: u32,
    end_line: u32,
    snippet: String,
    title: String,
    detail: String,
    importance: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    id: i64,
    file: String,
    side: Side,
    line: u32,
    end_line: u32,
    snippet: String,
    title: String,
    detail: String,
    importance: String,
    status: String,
    comment_id: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct Review {
    running: Option<Running>,
    outcome: Option<Outcome>,
    findings: Vec<Finding>,
}

#[derive(Default)]
pub struct Reviews(Mutex<HashMap<String, Running>>);

impl Reviews {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Running>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ask {
    session_id: String,
    path: String,
    base: Option<String>,
    branch: Option<String>,
    files: Vec<String>,
    look_for: Option<String>,
    model: Option<String>,
}

#[tauri::command(async)]
pub fn start_claude_review(ask: Ask, app: AppHandle) -> Result<(), String> {
    let root = root_of(Path::new(&ask.path))?;
    let found = changes(&root, ask.base.as_deref(), ask.branch.as_deref())?;
    let wanted: HashSet<&str> = ask.files.iter().map(String::as_str).collect();
    let files = found
        .files
        .iter()
        .filter(|file| wanted.contains(file.path.as_str()))
        .collect();
    begin(
        &app,
        Begin {
            key: ask.session_id,
            root: &root,
            revisions: &[&found.commit],
            files,
            copy: None,
            about: None,
            head: None,
            look_for: ask.look_for,
            model: ask.model,
        },
    )
}

pub struct Begin<'a> {
    /// The session, or what stands for a pull request.
    pub key: String,
    pub root: &'a Path,
    /// What the files are compared with, and a second commit when they aren't on disk.
    pub revisions: &'a [&'a str],
    pub files: Vec<&'a ChangedFile>,
    /// Makes the folder Claude reads in, when that isn't the project.
    pub copy: Option<&'a dyn Fn() -> Result<Copy, String>>,
    pub about: Option<About>,
    pub head: Option<String>,
    pub look_for: Option<String>,
    pub model: Option<String>,
}

pub fn begin(app: &AppHandle, ask: Begin) -> Result<(), String> {
    let gathered = gather(ask.root, ask.revisions, &ask.files, MAX_CHANGES)?;
    if gathered.patches.is_empty() {
        return Err(if gathered.unfit.is_empty() {
            "There are no changes to review.".into()
        } else {
            "These files are too long for Claude to review, or have no text.".into()
        });
    }
    let reviews = app.state::<Reviews>();
    {
        let mut running = reviews.lock();
        if running.contains_key(&ask.key) {
            return Err("Claude is already reviewing these changes.".into());
        }
        running.insert(
            ask.key.clone(),
            Running {
                started_at: db::now(),
                files: gathered
                    .patches
                    .iter()
                    .map(|one| one.path.clone())
                    .collect(),
                later: gathered.later,
                unfit: gathered.unfit,
                head: ask.head.clone(),
                ..Default::default()
            },
        );
    }
    let key = ask.key.clone();
    let sent = send(app, gathered.patches, ask);
    if sent.is_err() {
        reviews.lock().remove(&key);
    }
    sent
}

fn send(app: &AppHandle, files: Vec<Patch>, ask: Begin) -> Result<(), String> {
    let copy = ask.copy.map(|make| make()).transpose()?.map(Arc::new);
    let root = copy.as_ref().map_or(ask.root, |copy| copy.path());
    let cwd = root.display().to_string();
    let known = {
        let database = app.state::<Database>();
        let mut connection = database.lock();
        known(&connection, &ask.key, root)
            .and_then(|known| put_away(&mut connection, &ask.key).map(|()| known))
            .map_err(|error| format!("Couldn't read the earlier comments: {error}"))?
    };
    if let Some(running) = app.state::<Reviews>().lock().get_mut(&ask.key) {
        running._copy = copy;
    }
    let account = crate::accounts::in_use(app)?;
    app.state::<Sidecar>().send_as(
        &account,
        &Command::ReviewStart {
            session_id: ask.key,
            cwd,
            files,
            known,
            look_for: ask.look_for.filter(|text| !text.trim().is_empty()),
            model: ask.model,
            about: ask.about,
        },
    )
}

#[tauri::command(async)]
pub fn stop_claude_review(session_id: String, sidecar: State<'_, Sidecar>) -> Result<(), String> {
    sidecar.send(&Command::ReviewStop { session_id })
}

#[tauri::command(async)]
pub fn read_claude_review(
    session_id: String,
    reviews: State<'_, Reviews>,
    database: State<'_, Database>,
) -> Result<Review, String> {
    let running = reviews.lock().get(&session_id).cloned();
    let connection = database.lock();
    outcome(&connection, &session_id)
        .and_then(|outcome| {
            Ok(Review {
                running,
                outcome,
                findings: list(&connection, &session_id)?,
            })
        })
        .map_err(|error| format!("Couldn't load Claude's review: {error}"))
}

/// `line` and `end_line` are where the code is by now.
#[tauri::command(async)]
pub fn accept_finding(
    id: i64,
    line: u32,
    end_line: u32,
    database: State<'_, Database>,
) -> Result<(), String> {
    accept(&mut database.lock(), id, line, end_line, db::now())
        .map_err(|error| format!("Couldn't accept the comment: {error}"))
}

#[tauri::command(async)]
pub fn dismiss_finding(id: i64, database: State<'_, Database>) -> Result<(), String> {
    dismiss(&database.lock(), id).map_err(|error| format!("Couldn't dismiss the comment: {error}"))
}

#[tauri::command(async)]
pub fn reopen_finding(id: i64, database: State<'_, Database>) -> Result<(), String> {
    match reopen(&mut database.lock(), id) {
        Ok(true) => Ok(()),
        Ok(false) => Err("This comment was already sent to the agent.".into()),
        Err(error) => Err(format!("Couldn't undo that: {error}")),
    }
}

#[tauri::command(async)]
pub fn put_claude_review_away(
    session_id: String,
    database: State<'_, Database>,
) -> Result<(), String> {
    put_away(&mut database.lock(), &session_id)
        .map_err(|error| format!("Couldn't close the review: {error}"))
}

pub fn record(app: &AppHandle, kind: &str, payload: &Value) {
    let Some(session_id) = payload["sessionId"].as_str() else {
        return;
    };
    let reviews = app.state::<Reviews>();
    match kind {
        "review.progress" => {
            if let Some(running) = reviews.lock().get_mut(session_id) {
                running.reading = payload["reading"].as_str().map(Into::into);
                running.done = names(&payload["done"]);
                running.usd = payload["usd"].as_f64().or(running.usd);
            }
        }
        "review.summary" => {
            if let Some(running) = reviews.lock().get_mut(session_id) {
                running.summary = serde_json::from_value(payload["summary"].clone()).ok();
            }
        }
        "review.comment" => {
            let saved = serde_json::from_value::<Remark>(payload["comment"].clone())
                .map_err(|error| error.to_string())
                .and_then(|remark| {
                    add(
                        &app.state::<Database>().lock(),
                        session_id,
                        &remark,
                        db::now(),
                    )
                    .map_err(|error| error.to_string())
                });
            if let Err(error) = saved {
                log_error!("[review] could not save a comment: {error}");
            }
        }
        "review.ended" => {
            let running = reviews.lock().remove(session_id).unwrap_or_default();
            finish(app, session_id, ended(running, payload, db::now()));
        }
        _ => {}
    }
}

/// The reviews went away with the sidecar, so they are over.
pub fn cut_off(app: &AppHandle) {
    let running: Vec<_> = app.state::<Reviews>().lock().drain().collect();
    for (session_id, running) in running {
        let done = serde_json::to_value(&running.done).unwrap_or_default();
        let payload = serde_json::json!({
            "reason": "failed",
            "error": "The connection to Claude Code was lost.",
            "done": done,
        });
        finish(app, &session_id, ended(running, &payload, db::now()));
    }
}

fn finish(app: &AppHandle, session_id: &str, outcome: Outcome) {
    let saved = save_outcome(&app.state::<Database>().lock(), session_id, &outcome);
    if let Err(error) = saved {
        log_error!("[review] could not save how a review ended: {error}");
    }
}

fn names(list: &Value) -> Vec<String> {
    let list = list.as_array().into_iter().flatten();
    list.filter_map(|name| name.as_str().map(Into::into))
        .collect()
}

fn ended(running: Running, payload: &Value, now: i64) -> Outcome {
    let done = names(&payload["done"]);
    let unread = running
        .files
        .into_iter()
        .filter(|file| !done.contains(file))
        .chain(running.later)
        .collect();
    Outcome {
        reason: payload["reason"].as_str().unwrap_or("failed").into(),
        error: payload["error"].as_str().map(Into::into),
        resets_at: payload["resetsAt"].as_i64(),
        done,
        unread,
        unfit: running.unfit,
        misplaced: payload["misplaced"].as_u64().unwrap_or_default(),
        usd: payload["usd"].as_f64().or(running.usd),
        head: running.head,
        summary: running.summary,
        at: now,
    }
}

#[derive(Debug, Default)]
struct Gathered {
    patches: Vec<Patch>,
    later: Vec<String>,
    unfit: Vec<String>,
}

fn gather(
    root: &Path,
    revisions: &[&str],
    files: &[&ChangedFile],
    max: usize,
) -> Result<Gathered, String> {
    let mut found = Gathered::default();
    let mut size = 0;
    let mut tracked = patches(root, revisions)?;
    for file in files {
        let patch = if file.added.is_none() {
            None
        } else {
            match tracked.remove(&file.path) {
                Some(patch) => Some(patch),
                None if revisions.len() == 1 => new_file(root, &file.path),
                None => None,
            }
        };
        match patch {
            Some(patch) if patch.len() <= max => {
                if size + patch.len() > max {
                    found.later.push(file.path.clone());
                    continue;
                }
                size += patch.len();
                found.patches.push(Patch {
                    path: file.path.clone(),
                    old_path: file.old_path.clone(),
                    status: file.status.clone(),
                    patch,
                });
            }
            _ => found.unfit.push(file.path.clone()),
        }
    }
    Ok(found)
}

/// Every changed file git knows with its patch. A file that became a link, or the other way
/// around, has two patches, so it is left out.
fn patches(root: &Path, revisions: &[&str]) -> Result<HashMap<String, String>, String> {
    let diff = |args: &[&str]| {
        let mut all = vec!["diff", "-M", "--diff-filter=ACDMR", "--no-ext-diff"];
        all.extend(args);
        all.extend(revisions);
        git_bytes(root, &all)
    };
    let names = diff(&["--name-status", "-z"])?;
    let names = crate::review::parse_name_status(&String::from_utf8_lossy(&names));
    // GitHub takes comments only on the lines it shows, which are three around a change.
    let context = if revisions.len() == 1 { "-U5" } else { "-U3" };
    let text = diff(&["--no-color", "--no-textconv", "-p", context])?;
    let texts = split_patches(&String::from_utf8_lossy(&text));
    if names.len() != texts.len() {
        return Err("The files changed while they were read. Try again.".into());
    }
    Ok(names.into_iter().map(|file| file.path).zip(texts).collect())
}

/// Lines of a file always start with a mark, so only a new patch starts with these words.
fn split_patches(text: &str) -> Vec<String> {
    let mut patches: Vec<String> = Vec::new();
    for line in text.split_inclusive('\n') {
        if line.starts_with("diff --git ") {
            patches.push(String::new());
        }
        if let Some(patch) = patches.last_mut() {
            patch.push_str(line);
        }
    }
    patches
}

fn new_file(root: &Path, path: &str) -> Option<String> {
    let full = root.join(path);
    // A link could point at anything, also outside the project.
    if !full.symlink_metadata().ok()?.is_file() {
        return None;
    }
    let bytes = std::fs::read(full).ok()?;
    if is_binary(&bytes) {
        return None;
    }
    let text = String::from_utf8_lossy(&bytes);
    let lines: Vec<&str> = text.lines().collect();
    let body: String = lines.iter().map(|line| format!("+{line}\n")).collect();
    Some(match lines.len() {
        0 => String::new(),
        count => format!("@@ -0,0 +1,{count} @@\n{body}"),
    })
}

/// What was pointed out before and still stands, so it isn't said twice.
fn known(connection: &Connection, session_id: &str, root: &Path) -> rusqlite::Result<Vec<Known>> {
    let mut statement = connection.prepare(
        "SELECT file, line, title, side, snippet FROM review_findings WHERE session_id = ?1
         UNION ALL
         SELECT file, line, body, side, snippet FROM review_comments
         WHERE session_id = ?1 AND status != 'addressed'",
    )?;
    let rows = statement.query_map([session_id], |row| {
        let known = Known {
            file: row.get(0)?,
            line: row.get(1)?,
            title: row.get(2)?,
        };
        Ok((known, row.get::<_, String>(3)?, row.get::<_, String>(4)?))
    })?;
    let mut texts: HashMap<String, String> = HashMap::new();
    let mut found = Vec::new();
    for row in rows {
        let (known, side, snippet) = row?;
        let text = texts.entry(known.file.clone()).or_insert_with(|| {
            std::fs::read_to_string(root.join(&known.file))
                .unwrap_or_default()
                .replace("\r\n", "\n")
        });
        if side == "old" || text.contains(&snippet) {
            found.push(known);
        }
    }
    Ok(found)
}

fn list(connection: &Connection, session_id: &str) -> rusqlite::Result<Vec<Finding>> {
    connection
        .prepare(
            "SELECT id, file, side, line, end_line, snippet, title, detail, importance, status, comment_id
             FROM review_findings WHERE session_id = ?1 AND put_away = 0
             ORDER BY CASE importance WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, id",
        )?
        .query_map([session_id], |row| {
            Ok(Finding {
                id: row.get(0)?,
                file: row.get(1)?,
                side: Side::parse(&row.get::<_, String>(2)?),
                line: row.get(3)?,
                end_line: row.get(4)?,
                snippet: row.get(5)?,
                title: row.get(6)?,
                detail: row.get(7)?,
                importance: row.get(8)?,
                status: row.get(9)?,
                comment_id: row.get(10)?,
            })
        })?
        .collect()
}

/// Leaves out what was said before about the same code, and what comes in for a deleted session.
fn add(
    connection: &Connection,
    session_id: &str,
    remark: &Remark,
    now: i64,
) -> rusqlite::Result<()> {
    connection
        .execute(
            "INSERT INTO review_findings
             (session_id, file, side, line, end_line, snippet, title, detail, importance, created_at)
             SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
             WHERE (?1 LIKE 'pull:%' OR EXISTS (SELECT 1 FROM sessions WHERE id = ?1))
             AND NOT EXISTS (SELECT 1 FROM review_findings WHERE session_id = ?1
                 AND file = ?2 AND side = ?3 AND snippet = ?6 AND title = ?7)",
            params![
                session_id,
                remark.file,
                remark.side.as_str(),
                remark.line,
                remark.end_line.max(remark.line),
                remark.snippet,
                remark.title,
                remark.detail,
                remark.importance,
                now
            ],
        )
        .map(drop)
}

fn accept(
    connection: &mut Connection,
    id: i64,
    line: u32,
    end_line: u32,
    now: i64,
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    let found = transaction
        .query_row(
            "SELECT session_id, file, side, snippet, title, detail
             FROM review_findings WHERE id = ?1 AND status = 'open'",
            [id],
            |row| {
                let (title, detail): (String, String) = (row.get(4)?, row.get(5)?);
                Ok(comments::New {
                    session_id: row.get(0)?,
                    file: row.get(1)?,
                    side: Side::parse(&row.get::<_, String>(2)?),
                    line,
                    end_line,
                    snippet: row.get(3)?,
                    body: format!("{title}\n{detail}"),
                })
            },
        )
        .optional()?;
    let Some(new) = found else { return Ok(()) };
    let comment = comments::add(&transaction, new, now)?;
    transaction.execute(
        "UPDATE review_findings SET status = 'accepted', comment_id = ?2 WHERE id = ?1",
        params![id, comment.id()],
    )?;
    transaction.commit()
}

fn dismiss(connection: &Connection, id: i64) -> rusqlite::Result<()> {
    connection
        .execute(
            "UPDATE review_findings SET status = 'dismissed' WHERE id = ?1 AND status = 'open'",
            [id],
        )
        .map(drop)
}

/// Returns false when the comment it became is with the agent already.
fn reopen(connection: &mut Connection, id: i64) -> rusqlite::Result<bool> {
    let transaction = connection.transaction()?;
    let sent: bool = transaction.query_row(
        "SELECT EXISTS (SELECT 1 FROM review_comments WHERE status != 'pending'
             AND id = (SELECT comment_id FROM review_findings WHERE id = ?1))",
        [id],
        |row| row.get(0),
    )?;
    if sent {
        return Ok(false);
    }
    transaction.execute(
        "DELETE FROM review_comments WHERE id = (SELECT comment_id FROM review_findings WHERE id = ?1)",
        [id],
    )?;
    transaction.execute(
        "UPDATE review_findings SET status = 'open', comment_id = NULL WHERE id = ?1",
        [id],
    )?;
    transaction.commit()?;
    Ok(true)
}

/// Decided comments are kept out of sight, so a later review knows about them.
fn put_away(connection: &mut Connection, session_id: &str) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    transaction.execute(
        "UPDATE review_findings SET put_away = 1 WHERE session_id = ?1 AND status != 'open'",
        [session_id],
    )?;
    transaction.execute(
        "DELETE FROM review_outcomes WHERE session_id = ?1",
        [session_id],
    )?;
    transaction.commit()
}

fn save_outcome(
    connection: &Connection,
    session_id: &str,
    outcome: &Outcome,
) -> rusqlite::Result<()> {
    connection
        .execute(
            "INSERT OR REPLACE INTO review_outcomes (session_id, outcome)
             SELECT ?1, ?2 WHERE ?1 LIKE 'pull:%' OR EXISTS (SELECT 1 FROM sessions WHERE id = ?1)",
            params![session_id, serde_json::to_string(outcome).unwrap()],
        )
        .map(drop)
}

fn outcome(connection: &Connection, session_id: &str) -> rusqlite::Result<Option<Outcome>> {
    let saved: Option<String> = connection
        .query_row(
            "SELECT outcome FROM review_outcomes WHERE session_id = ?1",
            [session_id],
            |row| row.get(0),
        )
        .optional()?;
    Ok(saved.and_then(|text| serde_json::from_str(&text).ok()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::worktree::git;
    use serde_json::json;

    fn with_session() -> Connection {
        let connection = db::in_memory();
        connection
            .execute(
                "INSERT INTO sessions (id, created_at, updated_at) VALUES ('s', 0, 0)",
                [],
            )
            .unwrap();
        connection
    }

    fn remark(title: &str, importance: &str) -> Remark {
        serde_json::from_value(json!({
            "file": "a.ts", "side": "new", "line": 3, "endLine": 4, "snippet": "one\ntwo",
            "title": title, "detail": "It fails.", "importance": importance,
        }))
        .unwrap()
    }

    fn states(connection: &Connection) -> Vec<(String, String)> {
        let findings = list(connection, "s").unwrap();
        findings.into_iter().map(|f| (f.title, f.status)).collect()
    }

    #[test]
    fn lists_the_most_serious_first_and_nothing_twice() {
        let connection = with_session();
        for (title, importance) in [("c", "low"), ("a", "high"), ("b", "medium"), ("a", "low")] {
            add(&connection, "s", &remark(title, importance), 1).unwrap();
        }
        add(&connection, "gone", &remark("d", "high"), 1).unwrap();
        let titles: Vec<_> = states(&connection).into_iter().map(|(t, _)| t).collect();
        assert_eq!(titles, ["a", "b", "c"]);
        assert!(list(&connection, "gone").unwrap().is_empty());
    }

    #[test]
    fn an_accepted_comment_becomes_the_users_until_it_is_undone() {
        let mut connection = with_session();
        add(&connection, "s", &remark("Wrong", "high"), 1).unwrap();
        let id = list(&connection, "s").unwrap()[0].id;
        accept(&mut connection, id, 7, 8, 2).unwrap();
        accept(&mut connection, id, 7, 8, 2).unwrap();
        let mine = serde_json::to_value(comments::list(&connection, "s").unwrap()).unwrap();
        assert_eq!(mine.as_array().unwrap().len(), 1);
        assert_eq!(mine[0]["body"], "Wrong\nIt fails.");
        assert_eq!(
            (&mine[0]["line"], &mine[0]["status"]),
            (&json!(7), &json!("pending"))
        );

        assert!(reopen(&mut connection, id).unwrap());
        assert!(comments::list(&connection, "s").unwrap().is_empty());
        assert_eq!(states(&connection), [("Wrong".into(), "open".into())]);

        accept(&mut connection, id, 7, 8, 3).unwrap();
        connection
            .execute("UPDATE review_comments SET status = 'sent'", [])
            .unwrap();
        assert!(!reopen(&mut connection, id).unwrap());
        assert_eq!(states(&connection), [("Wrong".into(), "accepted".into())]);
    }

    #[test]
    fn keeps_a_pull_requests_review_without_a_session() {
        let connection = db::in_memory();
        add(&connection, "pull:acme/app#4", &remark("Wrong", "high"), 1).unwrap();
        assert_eq!(list(&connection, "pull:acme/app#4").unwrap().len(), 1);
        let running = Running {
            head: Some("abc".into()),
            ..Default::default()
        };
        let outcome = ended(running, &json!({ "reason": "completed", "done": [] }), 5);
        save_outcome(&connection, "pull:acme/app#4", &outcome).unwrap();
        let kept = super::outcome(&connection, "pull:acme/app#4").unwrap();
        assert_eq!(kept.unwrap().head.as_deref(), Some("abc"));
    }

    #[test]
    fn a_dismissed_comment_never_reaches_the_users_own() {
        let mut connection = with_session();
        add(&connection, "s", &remark("Wrong", "high"), 1).unwrap();
        add(&connection, "s", &remark("Open", "low"), 1).unwrap();
        let id = list(&connection, "s").unwrap()[0].id;
        dismiss(&connection, id).unwrap();
        accept(&mut connection, id, 1, 1, 2).unwrap();
        assert!(comments::list(&connection, "s").unwrap().is_empty());
        put_away(&mut connection, "s").unwrap();
        assert_eq!(states(&connection), [("Open".into(), "open".into())]);
        add(&connection, "s", &remark("Wrong", "high"), 3).unwrap();
        assert_eq!(states(&connection).len(), 1);
    }

    #[test]
    fn says_which_files_were_not_read() {
        let running = Running {
            files: vec!["a".into(), "b".into()],
            later: vec!["c".into()],
            unfit: vec!["d".into()],
            usd: Some(0.2),
            ..Default::default()
        };
        let payload = json!({ "reason": "limit", "resetsAt": 900, "done": ["a"], "misplaced": 1 });
        let outcome = ended(running, &payload, 5);
        assert_eq!(outcome.unread, ["b", "c"]);
        assert_eq!(outcome.unfit, ["d"]);
        assert_eq!((outcome.resets_at, outcome.usd), (Some(900), Some(0.2)));

        let connection = with_session();
        save_outcome(&connection, "s", &outcome).unwrap();
        assert_eq!(super::outcome(&connection, "s").unwrap(), Some(outcome));
        connection.execute("DELETE FROM sessions", []).unwrap();
        assert_eq!(super::outcome(&connection, "s").unwrap(), None);
    }

    #[test]
    fn gathers_patches_up_to_a_size_and_names_the_rest() {
        let root =
            std::env::temp_dir().join(format!("tenhand-claude-review-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        git(&root, &["init", "-q", "-b", "main"]).unwrap();
        git(&root, &["config", "core.autocrlf", "false"]).unwrap();
        std::fs::write(root.join("a b.ts"), "one\ntwo\n").unwrap();
        std::fs::write(root.join("old.ts"), "1\n2\n3\n4\n5\n").unwrap();
        git(&root, &["add", "-A"]).unwrap();
        let author = ["-c", "user.name=t", "-c", "user.email=t@t"];
        let commit = [&author[..], &["commit", "-q", "-m", "x"]].concat();
        git(&root, &commit).unwrap();
        std::fs::write(root.join("a b.ts"), "one\ndiff --git a/x b/x\n").unwrap();
        std::fs::rename(root.join("old.ts"), root.join("ėnew.ts")).unwrap();
        git(&root, &["add", "-A"]).unwrap();
        std::fs::write(root.join("fresh.ts"), "x\r\ny").unwrap();
        std::fs::write(root.join("long.ts"), "word\n".repeat(200)).unwrap();
        std::fs::write(root.join("raw.bin"), [0, 1, 2]).unwrap();
        std::fs::write(root.join("second.ts"), "z\n".repeat(150)).unwrap();
        std::fs::write(root.join("third.ts"), "z\n".repeat(150)).unwrap();

        let found = changes(&root, None, None).unwrap();
        let files: Vec<_> = found.files.iter().collect();
        let gathered = gather(&root, &[&found.commit], &files, 900).unwrap();
        let of = |path: &str| gathered.patches.iter().find(|one| one.path == path);
        assert!(of("a b.ts").unwrap().patch.contains("+diff --git a/x b/x"));
        assert_eq!(of("ėnew.ts").unwrap().old_path.as_deref(), Some("old.ts"));
        assert_eq!(of("fresh.ts").unwrap().patch, "@@ -0,0 +1,2 @@\n+x\n+y\n");
        assert_eq!(gathered.unfit, ["long.ts", "raw.bin"]);
        assert_eq!(gathered.later, ["third.ts"]);

        let connection = with_session();
        let mut kept = remark("Still there", "low");
        (kept.file, kept.snippet) = ("fresh.ts".into(), "x\ny".into());
        add(&connection, "s", &kept, 1).unwrap();
        add(&connection, "s", &remark("Changed since", "low"), 1).unwrap();
        let known = known(&connection, "s", &root).unwrap();
        assert_eq!(known.len(), 1);
        assert_eq!(known[0].title, "Still there");
        std::fs::remove_dir_all(&root).ok();
    }
}
