use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use std::path::Path;

use crate::db::{self, Database};
use crate::worktree::git;
use crate::{review, sessions, sidecar};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    title: String,
    prompt: String,
    #[serde(default)]
    plan_first: bool,
    #[serde(default)]
    waits_for: Option<i64>,
    #[serde(default)]
    auto_start: bool,
    /// Left out, these follow the project.
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    effort: Option<String>,
    #[serde(default)]
    permission_mode: Option<String>,
    /// Files and links that go with the first message, as the board recorded them.
    #[serde(default)]
    attachments: Option<String>,
    #[serde(default)]
    links: Option<String>,
    /// The GitHub issue a card is made from; only set when the card is created.
    #[serde(default)]
    issue: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Card {
    id: i64,
    title: String,
    prompt: String,
    status: String,
    position: f64,
    created_at: i64,
    updated_at: i64,
    session_id: Option<String>,
    branch: Option<String>,
    worktree: Option<String>,
    base: Option<String>,
    cost_usd: f64,
    run_ms: i64,
    running_since: Option<i64>,
    files_changed: Option<i64>,
    lines_added: Option<i64>,
    lines_removed: Option<i64>,
    plan_first: bool,
    plan: Option<String>,
    checks: Option<String>,
    waits_for: Option<i64>,
    auto_start: bool,
    pull_repo: Option<String>,
    pull_number: Option<i64>,
    issue_number: Option<i64>,
    /// Why it couldn't start, until it's started again or moved away.
    #[serde(default)]
    start_failure: Option<String>,
    /// When it started by itself; cleared once you open the card.
    #[serde(default)]
    self_started_at: Option<i64>,
    /// Its place in the line of cards waiting to start, which every project shares.
    #[serde(default)]
    queue_position: Option<f64>,
    /// How to start it when its turn comes, as the board recorded it.
    #[serde(default)]
    start_choice: Option<String>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    effort: Option<String>,
    #[serde(default)]
    permission_mode: Option<String>,
    /// What you said each time you sent it back, as the board recorded it.
    #[serde(default)]
    notes: Option<String>,
    #[serde(default)]
    attachments: Option<String>,
    #[serde(default)]
    links: Option<String>,
}

/// A waiting card that can start by itself now, with what it needs from its own project.
#[derive(Debug, Serialize)]
pub struct Ready {
    card: Card,
    project: String,
    /// The card it waited for.
    blocker: String,
}

/// A card in line, with the project it starts in.
#[derive(Debug, Serialize)]
pub struct Queued {
    card: Card,
    project: String,
}

const COLUMNS: &str =
    "id, title, prompt, status, position, created_at, updated_at, session_id, branch,
    worktree, base, cost_usd, run_ms, running_since, files_changed, lines_added, lines_removed, plan_first, plan, checks,
    waits_for, auto_start, pull_repo, pull_number, issue_number, start_failure, self_started_at,
    queue_position, start_choice, model, effort, permission_mode, notes, attachments, links";

/// Running time only counts in Running. Needs ?2 to be the new status; `now` names the time parameter.
fn timed(now: &str) -> String {
    format!(
        "run_ms = run_ms + CASE WHEN status = 'running' AND ?2 <> 'running' THEN coalesce({now} - running_since, 0) ELSE 0 END,
         running_since = CASE WHEN ?2 <> 'running' THEN NULL WHEN status = 'running' THEN running_since ELSE {now} END"
    )
}

fn from_row(row: &Row) -> rusqlite::Result<Card> {
    Ok(Card {
        id: row.get(0)?,
        title: row.get(1)?,
        prompt: row.get(2)?,
        status: row.get(3)?,
        position: row.get(4)?,
        created_at: row.get(5)?,
        updated_at: row.get(6)?,
        session_id: row.get(7)?,
        branch: row.get(8)?,
        worktree: row.get(9)?,
        base: row.get(10)?,
        cost_usd: row.get(11)?,
        run_ms: row.get(12)?,
        running_since: row.get(13)?,
        files_changed: row.get(14)?,
        lines_added: row.get(15)?,
        lines_removed: row.get(16)?,
        plan_first: row.get(17)?,
        plan: row.get(18)?,
        checks: row.get(19)?,
        waits_for: row.get(20)?,
        auto_start: row.get(21)?,
        pull_repo: row.get(22)?,
        pull_number: row.get(23)?,
        issue_number: row.get(24)?,
        start_failure: row.get(25)?,
        self_started_at: row.get(26)?,
        queue_position: row.get(27)?,
        start_choice: row.get(28)?,
        model: row.get(29)?,
        effort: row.get(30)?,
        permission_mode: row.get(31)?,
        notes: row.get(32)?,
        attachments: row.get(33)?,
        links: row.get(34)?,
    })
}

#[tauri::command(async)]
pub fn list_cards(project: String, database: State<'_, Database>) -> Result<Vec<Card>, String> {
    list(&database.lock(), &project).map_err(|error| format!("Couldn't load the board: {error}"))
}

#[tauri::command(async)]
pub fn create_card(
    project: String,
    draft: Draft,
    database: State<'_, Database>,
) -> Result<Card, String> {
    check(&draft)?;
    let connection = database.lock();
    let key: String = connection
        .query_row("SELECT folder_key(?1)", [&project], |row| row.get(0))
        .map_err(|error| error.to_string())?;
    check_wait(&connection, &key, None, draft.waits_for)?;
    create(&connection, &project, draft, db::now())
        .map_err(|error| format!("Couldn't add the task: {error}"))
}

/// Makes a card for a session that already works in its own worktree; the session goes on as it is.
#[tauri::command(async)]
pub fn card_from_session(
    session_id: String,
    draft: Draft,
    status: String,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<Card, String> {
    check(&draft)?;
    let saved = sessions::saved(&database.lock(), &session_id)
        .map_err(|error| error.to_string())?
        .ok_or("This session isn't saved anymore.")?;
    let (project, worktree) = place_of(session_id, saved)?;
    let card = {
        let connection = database.lock();
        check_free(&connection, &worktree)?;
        adopt(&connection, &project, draft, &worktree, &status, db::now())
            .map_err(|error| format!("Couldn't move the session to the board: {error}"))?
    };
    sidecar::sessions_changed(&app);
    Ok(card)
}

#[tauri::command(async)]
pub fn update_card(id: i64, draft: Draft, database: State<'_, Database>) -> Result<Card, String> {
    check(&draft)?;
    let connection = database.lock();
    let key: String = connection
        .query_row("SELECT project_key FROM cards WHERE id = ?1", [id], |row| {
            row.get(0)
        })
        .map_err(|error| error.to_string())?;
    check_wait(&connection, &key, Some(id), draft.waits_for)?;
    update(&connection, id, draft, db::now())
        .map_err(|error| format!("Couldn't save the task: {error}"))
}

#[tauri::command(async)]
pub fn move_card(
    id: i64,
    status: String,
    position: f64,
    database: State<'_, Database>,
) -> Result<Card, String> {
    move_to(&database.lock(), id, &status, position, db::now())
        .map_err(|error| format!("Couldn't move the task: {error}"))
}

#[tauri::command(async)]
pub fn start_card(
    id: i64,
    worktree: Worktree,
    database: State<'_, Database>,
) -> Result<Card, String> {
    start(&database.lock(), id, &worktree, db::now())
        .map_err(|error| format!("Couldn't start the task: {error}"))
}

/// Every project's waiting cards whose turn has come. `open` is the project on screen.
#[tauri::command(async)]
pub fn ready_cards(
    open: Option<String>,
    database: State<'_, Database>,
) -> Result<Vec<Ready>, String> {
    ready(&database.lock(), open.as_deref()).map_err(|error| error.to_string())
}

/// Every project's cards in line, first to start first. `open` is the project on screen.
#[tauri::command(async)]
pub fn queued_cards(
    open: Option<String>,
    database: State<'_, Database>,
) -> Result<Vec<Queued>, String> {
    queued(&database.lock(), open.as_deref()).map_err(|error| error.to_string())
}

/// Puts a card in line, or moves it there; the end of the line without a position.
#[tauri::command(async)]
pub fn queue_card(
    id: i64,
    choice: Option<String>,
    position: Option<f64>,
    database: State<'_, Database>,
) -> Result<Card, String> {
    enqueue(&database.lock(), id, choice.as_deref(), position, db::now())
        .map_err(|error| format!("Couldn't put the task in line: {error}"))
}

#[tauri::command(async)]
pub fn unqueue_card(id: i64, database: State<'_, Database>) -> Result<Card, String> {
    unqueue(&database.lock(), id)
        .map_err(|error| format!("Couldn't take the task out of line: {error}"))
}

/// Stops or restarts the running time of the card in this session, while it waits for a plan limit.
#[tauri::command(async)]
pub fn card_waits(
    session_id: String,
    waiting: bool,
    database: State<'_, Database>,
) -> Result<Option<Card>, String> {
    pause_clock(&database.lock(), &session_id, waiting, db::now())
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn fail_card_start(
    id: i64,
    reason: String,
    database: State<'_, Database>,
) -> Result<Card, String> {
    fail_start(&database.lock(), id, &reason, db::now()).map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn card_seen(id: i64, database: State<'_, Database>) -> Result<Card, String> {
    seen(&database.lock(), id).map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn card_cost(
    session_id: String,
    cost_usd: f64,
    database: State<'_, Database>,
) -> Result<Option<Card>, String> {
    record_cost(&database.lock(), &session_id, cost_usd, db::now())
        .map_err(|error| error.to_string())
}

/// Counts what the card's worktree changed against where it started.
#[tauri::command(async)]
pub fn refresh_card_files(id: i64, database: State<'_, Database>) -> Result<Card, String> {
    let card = get(&database.lock(), id).map_err(|error| error.to_string())?;
    let (Some(worktree), Some(base)) = (&card.worktree, &card.base) else {
        return Ok(card);
    };
    let changes = review::changes(Path::new(worktree), Some(base), card.branch.as_deref())?;
    let added = changes
        .files
        .iter()
        .filter_map(|file| file.added)
        .sum::<u32>();
    let removed = changes
        .files
        .iter()
        .filter_map(|file| file.removed)
        .sum::<u32>();
    let connection = database.lock();
    let now = get(&connection, id).map_err(|error| error.to_string())?;
    if now.worktree != card.worktree {
        return Ok(now);
    }
    record_files(&connection, id, changes.files.len(), added, removed)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn follow_session_card(
    session_id: String,
    status: String,
    database: State<'_, Database>,
) -> Result<Option<Card>, String> {
    follow_session(&database.lock(), &session_id, &status, db::now())
        .map_err(|error| format!("Couldn't move the task: {error}"))
}

/// The plan you approved, kept on the card after its session moves on.
#[tauri::command(async)]
pub fn keep_card_plan(
    session_id: String,
    plan: String,
    database: State<'_, Database>,
) -> Result<Option<Card>, String> {
    keep_plan(&database.lock(), &session_id, &plan, db::now())
        .map_err(|error| format!("Couldn't save the plan: {error}"))
}

#[tauri::command(async)]
pub fn card_for_session(
    session_id: String,
    database: State<'_, Database>,
) -> Result<Option<Card>, String> {
    for_session(&database.lock(), &session_id).map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn save_card_pull(
    id: i64,
    repo: String,
    number: i64,
    database: State<'_, Database>,
) -> Result<Card, String> {
    record_pull(&database.lock(), id, &repo, number).map_err(|error| error.to_string())
}

/// The last quality-gate run, as the board recorded it.
#[tauri::command(async)]
pub fn save_card_checks(
    id: i64,
    checks: String,
    database: State<'_, Database>,
) -> Result<Card, String> {
    record_checks(&database.lock(), id, &checks).map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn save_card_notes(
    id: i64,
    notes: String,
    database: State<'_, Database>,
) -> Result<Card, String> {
    record_notes(&database.lock(), id, &notes).map_err(|error| error.to_string())
}

/// Puts a card back in Backlog as if it never ran, once its worktree is gone.
#[tauri::command(async)]
pub fn reset_card(id: i64, prompt: String, database: State<'_, Database>) -> Result<Card, String> {
    reset(&database.lock(), id, prompt.trim(), db::now())
        .map_err(|error| format!("Couldn't start the task over: {error}"))
}

#[tauri::command(async)]
pub fn delete_card(id: i64, app: AppHandle, database: State<'_, Database>) -> Result<(), String> {
    delete(&database.lock(), id).map_err(|error| format!("Couldn't delete the task: {error}"))?;
    sidecar::sessions_changed(&app);
    Ok(())
}

#[tauri::command(async)]
pub fn restore_card(
    project: String,
    card: Card,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<(), String> {
    restore(&database.lock(), &project, &card)
        .map_err(|error| format!("Couldn't bring the task back: {error}"))?;
    sidecar::sessions_changed(&app);
    Ok(())
}

/// A card may wait for another card of its own project, as long as nothing ends up waiting for itself.
fn check_wait(
    connection: &Connection,
    project_key: &str,
    id: Option<i64>,
    waits_for: Option<i64>,
) -> Result<(), String> {
    let Some(target) = waits_for else {
        return Ok(());
    };
    let other: Option<String> = connection
        .query_row(
            "SELECT project_key FROM cards WHERE id = ?1",
            [target],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    if other.as_deref() != Some(project_key) {
        return Err("That task isn't on this board anymore.".into());
    }
    let mut next = Some(target);
    while let Some(current) = next {
        if Some(current) == id {
            return Err("Those tasks would end up waiting for each other.".into());
        }
        next = connection
            .query_row(
                "SELECT waits_for FROM cards WHERE id = ?1",
                [current],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn place_of(session_id: String, saved: sessions::Saved) -> Result<(String, Worktree), String> {
    let (Some(project), Some(path)) = (saved.folder, saved.worktree) else {
        return Err("This session doesn't work in a worktree of its own.".into());
    };
    if !Path::new(&path).is_dir() {
        return Err("This session's worktree is gone.".into());
    }
    let branch_in = |folder: &str| {
        git(Path::new(folder), &["branch", "--show-current"])
            .ok()
            .filter(|branch| !branch.is_empty())
    };
    let branch = saved
        .worktree_branch
        .or_else(|| branch_in(&path))
        .ok_or("This session's worktree isn't on a branch.")?;
    let base = saved
        .worktree_base
        .or_else(|| branch_in(&project))
        .ok_or("Tenhand can't tell which branch this session started from.")?;
    let worktree = Worktree {
        session_id,
        branch,
        path,
        base,
        by_itself: false,
    };
    Ok((project, worktree))
}

/// Starting a card over throws its worktree away, so no two cards share one.
fn check_free(connection: &Connection, worktree: &Worktree) -> Result<(), String> {
    let taken: Option<String> = connection
        .query_row(
            "SELECT title FROM cards WHERE session_id = ?1 OR folder_key(worktree) = folder_key(?2)",
            [&worktree.session_id, &worktree.path],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    match taken {
        Some(title) => Err(format!(
            "“{title}” on the board already works in this worktree."
        )),
        None => Ok(()),
    }
}

fn clean(draft: &Draft) -> (String, String) {
    (
        draft.title.trim().to_string(),
        draft.prompt.trim().to_string(),
    )
}

fn check(draft: &Draft) -> Result<(), String> {
    if draft.title.trim().is_empty() {
        return Err("A task needs a title.".into());
    }
    Ok(())
}

pub fn list(connection: &Connection, project: &str) -> rusqlite::Result<Vec<Card>> {
    let mut statement = connection.prepare(&format!(
        "SELECT {COLUMNS} FROM cards WHERE project_key = folder_key(?1) ORDER BY position, id"
    ))?;
    statement.query_map([project], from_row)?.collect()
}

/// New tasks go to the bottom of Backlog.
pub fn create(
    connection: &Connection,
    project: &str,
    draft: Draft,
    now: i64,
) -> rusqlite::Result<Card> {
    let (title, prompt) = clean(&draft);
    let last: Option<f64> = connection.query_row(
        "SELECT MAX(position) FROM cards WHERE project_key = folder_key(?1) AND status = 'backlog'",
        [project],
        |row| row.get(0),
    )?;
    let position = last.map_or(0.0, |last| last + 1.0);
    connection.query_row(
        &format!(
            "INSERT INTO cards
             (project_key, title, prompt, plan_first, position, created_at, updated_at, waits_for, auto_start,
              issue_number, model, effort, permission_mode, attachments, links)
             VALUES (folder_key(?1), ?2, ?3, ?4, ?5, ?6, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14) RETURNING {COLUMNS}"
        ),
        params![
            project,
            title,
            prompt,
            draft.plan_first,
            position,
            now,
            draft.waits_for,
            draft.waits_for.is_some() && draft.auto_start,
            draft.issue,
            draft.model,
            draft.effort,
            draft.permission_mode,
            draft.attachments,
            draft.links
        ],
        from_row,
    )
}

pub fn update(connection: &Connection, id: i64, draft: Draft, now: i64) -> rusqlite::Result<Card> {
    let (title, prompt) = clean(&draft);
    connection
        .query_row(
            &format!(
                "UPDATE cards SET title = ?2, prompt = ?3, plan_first = ?4, updated_at = ?5,
                 waits_for = ?6, auto_start = ?7, model = ?8, effort = ?9, permission_mode = ?10,
                 attachments = ?11, links = ?12,
                 queue_position = CASE WHEN EXISTS
                     (SELECT 1 FROM cards AS other WHERE other.id = ?6 AND other.status <> 'done')
                     THEN NULL ELSE queue_position END
                 WHERE id = ?1 RETURNING {COLUMNS}"
            ),
            params![
                id,
                title,
                prompt,
                draft.plan_first,
                now,
                draft.waits_for,
                draft.waits_for.is_some() && draft.auto_start,
                draft.model,
                draft.effort,
                draft.permission_mode,
                draft.attachments,
                draft.links
            ],
            from_row,
        )
        .optional()?
        .ok_or(rusqlite::Error::QueryReturnedNoRows)
}

pub fn move_to(
    connection: &Connection,
    id: i64,
    status: &str,
    position: f64,
    now: i64,
) -> rusqlite::Result<Card> {
    connection
        .query_row(
            &format!(
                "UPDATE cards SET status = ?2, position = ?3, updated_at = ?4,
                 start_failure = CASE WHEN ?2 = 'needs-you' THEN start_failure END,
                 queue_position = NULL, start_choice = NULL, {}
                 WHERE id = ?1 RETURNING {COLUMNS}",
                timed("?4")
            ),
            params![id, status, position, now],
            from_row,
        )
        .optional()?
        .ok_or(rusqlite::Error::QueryReturnedNoRows)
}

// The bottom of the column the row is moving to, given as ?2.
const BOTTOM_OF_TARGET: &str = "coalesce((SELECT max(position) + 1 FROM cards AS other
    WHERE other.project_key = cards.project_key AND other.status = ?2), 0)";

/// Where a card's session works, saved when it starts.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub session_id: String,
    pub branch: String,
    pub path: String,
    pub base: String,
    #[serde(default)]
    pub by_itself: bool,
}

fn joined_columns() -> String {
    COLUMNS
        .split(',')
        .map(|column| format!("cards.{}", column.trim()))
        .collect::<Vec<_>>()
        .join(", ")
}

/// Cards of a removed project stay put, unless it's `open` again.
fn ready(connection: &Connection, open: Option<&str>) -> rusqlite::Result<Vec<Ready>> {
    let columns = joined_columns();
    let mut statement = connection.prepare(&format!(
        "SELECT {columns}, cards.project_key, blocker.title AS blocker FROM cards
         JOIN cards AS blocker ON blocker.id = cards.waits_for AND blocker.status = 'done'
         LEFT JOIN projects ON projects.key = cards.project_key
         WHERE cards.auto_start AND cards.status = 'backlog' AND cards.session_id IS NULL
           AND cards.queue_position IS NULL
           AND (NOT coalesce(projects.removed, 0) OR cards.project_key = folder_key(?1))
         ORDER BY cards.position, cards.id"
    ))?;
    statement
        .query_map([open], |row| {
            Ok(Ready {
                card: from_row(row)?,
                project: true_path(row.get("project_key")?),
                blocker: row.get("blocker")?,
            })
        })?
        .collect()
}

/// A card whose blocker was put back to work keeps its place but isn't up yet.
fn queued(connection: &Connection, open: Option<&str>) -> rusqlite::Result<Vec<Queued>> {
    let columns = joined_columns();
    let mut statement = connection.prepare(&format!(
        "SELECT {columns}, cards.project_key FROM cards
         LEFT JOIN cards AS blocker ON blocker.id = cards.waits_for
         LEFT JOIN projects ON projects.key = cards.project_key
         WHERE cards.queue_position IS NOT NULL AND cards.status = 'backlog'
           AND coalesce(blocker.status, 'done') = 'done'
           AND (NOT coalesce(projects.removed, 0) OR cards.project_key = folder_key(?1))
         ORDER BY cards.queue_position, cards.id"
    ))?;
    statement
        .query_map([open], |row| {
            Ok(Queued {
                card: from_row(row)?,
                project: true_path(row.get("project_key")?),
            })
        })?
        .collect()
}

/// Without a choice, one it already has is kept.
fn enqueue(
    connection: &Connection,
    id: i64,
    choice: Option<&str>,
    position: Option<f64>,
    now: i64,
) -> rusqlite::Result<Card> {
    connection.query_row(
        &format!(
            "UPDATE cards SET status = 'backlog', start_failure = NULL, updated_at = ?4,
             start_choice = coalesce(?2, start_choice),
             queue_position = coalesce(?3, (SELECT max(queue_position) + 1 FROM cards), 0)
             WHERE id = ?1 AND session_id IS NULL RETURNING {COLUMNS}"
        ),
        params![id, choice, position, now],
        from_row,
    )
}

fn unqueue(connection: &Connection, id: i64) -> rusqlite::Result<Card> {
    connection.query_row(
        &format!(
            "UPDATE cards SET queue_position = NULL, start_choice = NULL
             WHERE id = ?1 RETURNING {COLUMNS}"
        ),
        [id],
        from_row,
    )
}

fn pause_clock(
    connection: &Connection,
    session_id: &str,
    waiting: bool,
    now: i64,
) -> rusqlite::Result<Option<Card>> {
    connection
        .query_row(
            &format!(
                "UPDATE cards SET
                 run_ms = run_ms + CASE WHEN ?2 THEN coalesce(?3 - running_since, 0) ELSE 0 END,
                 running_since = CASE WHEN ?2 THEN NULL ELSE coalesce(running_since, ?3) END
                 WHERE session_id = ?1 AND status = 'running' RETURNING {COLUMNS}"
            ),
            params![session_id, waiting, now],
            from_row,
        )
        .optional()
}

/// A board only knows its folder in lower case; the disk knows how the name is written.
fn true_path(key: String) -> String {
    std::fs::canonicalize(&key)
        .ok()
        .and_then(|path| path.to_str()?.strip_prefix(r"\\?\").map(str::to_string))
        .filter(|path| path.to_lowercase() == key)
        .unwrap_or(key)
}

/// Puts a card that couldn't start at the bottom of Needs you, saying why.
fn fail_start(connection: &Connection, id: i64, reason: &str, now: i64) -> rusqlite::Result<Card> {
    connection.query_row(
        &format!(
            "UPDATE cards SET status = ?2, start_failure = ?3, updated_at = ?4,
             position = {BOTTOM_OF_TARGET}, queue_position = NULL, start_choice = NULL, {}
             WHERE id = ?1 RETURNING {COLUMNS}",
            timed("?4")
        ),
        params![id, "needs-you", reason, now],
        from_row,
    )
}

fn seen(connection: &Connection, id: i64) -> rusqlite::Result<Card> {
    connection.query_row(
        &format!("UPDATE cards SET self_started_at = NULL WHERE id = ?1 RETURNING {COLUMNS}"),
        [id],
        from_row,
    )
}

/// Links the card to its session and moves it to the bottom of Running.
pub fn start(
    connection: &Connection,
    id: i64,
    worktree: &Worktree,
    now: i64,
) -> rusqlite::Result<Card> {
    connection
        .query_row(
            &format!(
                "UPDATE cards SET status = ?2, session_id = ?3, branch = ?4, worktree = ?5, base = ?6,
                     updated_at = ?7, position = {BOTTOM_OF_TARGET}, start_failure = NULL,
                     self_started_at = CASE WHEN ?8 THEN ?7 END,
                     queue_position = NULL, start_choice = NULL, {}
                 WHERE id = ?1 RETURNING {COLUMNS}",
                timed("?7")
            ),
            params![
                id,
                "running",
                worktree.session_id,
                worktree.branch,
                worktree.path,
                worktree.base,
                now,
                worktree.by_itself
            ],
            from_row,
        )
        .optional()?
        .ok_or(rusqlite::Error::QueryReturnedNoRows)
}

fn adopt(
    connection: &Connection,
    project: &str,
    draft: Draft,
    worktree: &Worktree,
    status: &str,
    now: i64,
) -> rusqlite::Result<Card> {
    let transaction = connection.unchecked_transaction()?;
    let card = create(&transaction, project, draft, now)?;
    start(&transaction, card.id, worktree, now)?;
    follow_session(&transaction, &worktree.session_id, status, now)?;
    transaction.execute(
        "UPDATE cards SET (cost_usd, model, effort) =
             (SELECT cost_usd, model, effort FROM sessions WHERE id = ?2)
         WHERE id = ?1 AND EXISTS (SELECT 1 FROM sessions WHERE id = ?2)",
        params![card.id, worktree.session_id],
    )?;
    transaction.execute(
        "UPDATE cards SET (pull_repo, pull_number) =
             (SELECT repo, number FROM session_pulls
              WHERE session_id = ?2 AND source <> 'removed' ORDER BY number DESC LIMIT 1)
         WHERE id = ?1",
        params![card.id, worktree.session_id],
    )?;
    let card = get(&transaction, card.id)?;
    transaction.commit()?;
    Ok(card)
}

/// Moves the card working in this session to the bottom of `status`; None when no card is in it
/// or the card is already there.
pub fn follow_session(
    connection: &Connection,
    session_id: &str,
    status: &str,
    now: i64,
) -> rusqlite::Result<Option<Card>> {
    connection
        .query_row(
            &format!(
                "UPDATE cards SET status = ?2, updated_at = ?3, position = {BOTTOM_OF_TARGET}, {}
                 WHERE session_id = ?1 AND status <> ?2 RETURNING {COLUMNS}",
                timed("?3")
            ),
            params![session_id, status, now],
            from_row,
        )
        .optional()
}

pub fn get(connection: &Connection, id: i64) -> rusqlite::Result<Card> {
    connection.query_row(
        &format!("SELECT {COLUMNS} FROM cards WHERE id = ?1"),
        [id],
        from_row,
    )
}

/// Totals only grow: a crashed run can report less than came before.
pub fn record_cost(
    connection: &Connection,
    session_id: &str,
    cost_usd: f64,
    now: i64,
) -> rusqlite::Result<Option<Card>> {
    connection
        .query_row(
            &format!(
                "UPDATE cards SET cost_usd = ?2, updated_at = ?3
                 WHERE session_id = ?1 AND cost_usd < ?2 RETURNING {COLUMNS}"
            ),
            params![session_id, cost_usd, now],
            from_row,
        )
        .optional()
}

pub fn record_files(
    connection: &Connection,
    id: i64,
    files: usize,
    added: u32,
    removed: u32,
) -> rusqlite::Result<Card> {
    connection.query_row(
        &format!(
            "UPDATE cards SET files_changed = ?2, lines_added = ?3, lines_removed = ?4
             WHERE id = ?1 RETURNING {COLUMNS}"
        ),
        params![id, files as i64, added, removed],
        from_row,
    )
}

pub fn keep_plan(
    connection: &Connection,
    session_id: &str,
    plan: &str,
    now: i64,
) -> rusqlite::Result<Option<Card>> {
    connection
        .query_row(
            &format!("UPDATE cards SET plan = ?2, updated_at = ?3 WHERE session_id = ?1 RETURNING {COLUMNS}"),
            params![session_id, plan, now],
            from_row,
        )
        .optional()
}

pub fn for_session(connection: &Connection, session_id: &str) -> rusqlite::Result<Option<Card>> {
    connection
        .query_row(
            &format!("SELECT {COLUMNS} FROM cards WHERE session_id = ?1"),
            [session_id],
            from_row,
        )
        .optional()
}

pub fn record_pull(
    connection: &Connection,
    id: i64,
    repo: &str,
    number: i64,
) -> rusqlite::Result<Card> {
    connection.query_row(
        &format!(
            "UPDATE cards SET pull_repo = ?2, pull_number = ?3 WHERE id = ?1 RETURNING {COLUMNS}"
        ),
        params![id, repo, number],
        from_row,
    )
}

pub fn record_checks(connection: &Connection, id: i64, checks: &str) -> rusqlite::Result<Card> {
    connection.query_row(
        &format!("UPDATE cards SET checks = ?2 WHERE id = ?1 RETURNING {COLUMNS}"),
        params![id, checks],
        from_row,
    )
}

fn record_notes(connection: &Connection, id: i64, notes: &str) -> rusqlite::Result<Card> {
    connection.query_row(
        &format!("UPDATE cards SET notes = ?2 WHERE id = ?1 RETURNING {COLUMNS}"),
        params![id, notes],
        from_row,
    )
}

/// What it waited for no longer holds it back, or it would start by itself a second time.
fn reset(connection: &Connection, id: i64, prompt: &str, now: i64) -> rusqlite::Result<Card> {
    connection.query_row(
        &format!(
            "UPDATE cards SET status = ?2, prompt = ?3, updated_at = ?4, position = {BOTTOM_OF_TARGET},
                 session_id = NULL, branch = NULL, worktree = NULL, base = NULL,
                 cost_usd = 0, run_ms = 0, running_since = NULL,
                 files_changed = NULL, lines_added = NULL, lines_removed = NULL,
                 plan = NULL, checks = NULL, pull_repo = NULL, pull_number = NULL, notes = NULL,
                 waits_for = NULL, auto_start = 0, start_failure = NULL, self_started_at = NULL,
                 queue_position = NULL, start_choice = NULL
             WHERE id = ?1 RETURNING {COLUMNS}"
        ),
        params![id, "backlog", prompt, now],
        from_row,
    )
}

pub fn delete(connection: &Connection, id: i64) -> rusqlite::Result<()> {
    connection
        .execute("DELETE FROM cards WHERE id = ?1", [id])
        .map(drop)
}

/// Puts a deleted card back exactly as it was, for Undo.
pub fn restore(connection: &Connection, project: &str, card: &Card) -> rusqlite::Result<()> {
    connection
        .execute(
            "INSERT INTO cards
             (id, project_key, title, prompt, status, position, created_at, updated_at, session_id, branch,
              worktree, base, cost_usd, run_ms, running_since, files_changed, lines_added, lines_removed,
              plan_first, plan, checks, waits_for, auto_start, pull_repo, pull_number, issue_number,
              start_failure, self_started_at, queue_position, start_choice, model, effort, permission_mode, notes,
              attachments, links)
             VALUES (?1, folder_key(?2), ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18,
              ?19, ?20, ?21, (SELECT id FROM cards WHERE id = ?22), ?23, ?24, ?25, ?26, ?27, ?28,
              ?29, ?30, ?31, ?32, ?33, ?34, ?35, ?36)",
            params![
                card.id,
                project,
                card.title,
                card.prompt,
                card.status,
                card.position,
                card.created_at,
                card.updated_at,
                card.session_id,
                card.branch,
                card.worktree,
                card.base,
                card.cost_usd,
                card.run_ms,
                card.running_since,
                card.files_changed,
                card.lines_added,
                card.lines_removed,
                card.plan_first,
                card.plan,
                card.checks,
                card.waits_for,
                card.auto_start,
                card.pull_repo,
                card.pull_number,
                card.issue_number,
                card.start_failure,
                card.self_started_at,
                card.queue_position,
                card.start_choice,
                card.model,
                card.effort,
                card.permission_mode,
                card.notes,
                card.attachments,
                card.links
            ],
        )
        .map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn draft(title: &str, prompt: &str) -> Draft {
        Draft {
            title: title.into(),
            prompt: prompt.into(),
            plan_first: false,
            waits_for: None,
            auto_start: false,
            model: None,
            effort: None,
            permission_mode: None,
            attachments: None,
            links: None,
            issue: None,
        }
    }

    #[test]
    fn a_session_under_way_becomes_a_card_with_its_cost_and_pull_request() {
        let connection = db::in_memory();
        connection
            .execute_batch(
                "INSERT INTO sessions (id, title, folder, model, created_at, updated_at, cost_usd)
                     VALUES ('s1', 'Toasts', 'C:/app', 'opus', 1, 1, 0.5);
                 INSERT INTO session_pulls VALUES ('s1', 'me/app', 7, 'opened'), ('s1', 'me/app', 9, 'removed');",
            )
            .unwrap();
        let worktree = Worktree {
            session_id: "s1".into(),
            branch: "fix/toasts".into(),
            path: "C:/trees/toasts".into(),
            base: "main".into(),
            by_itself: false,
        };
        assert!(check_free(&connection, &worktree).is_ok());
        let new = draft("Toast order", "Deny first");
        let card = adopt(&connection, "C:/app", new, &worktree, "needs-you", 5).unwrap();
        assert_eq!(
            (card.status.as_str(), card.running_since),
            ("needs-you", None)
        );
        assert_eq!(card.branch.as_deref(), Some("fix/toasts"));
        assert_eq!((card.cost_usd, card.model.as_deref()), (0.5, Some("opus")));
        assert_eq!(
            (card.pull_repo.as_deref(), card.pull_number),
            (Some("me/app"), Some(7))
        );
        assert_eq!(for_session(&connection, "s1").unwrap(), Some(card));

        let handed_off = Worktree {
            session_id: "s2".into(),
            ..worktree
        };
        assert!(check_free(&connection, &handed_off).is_err());
        assert!(sessions::list(&connection).unwrap()[0].on_board);
    }

    #[test]
    fn only_a_session_in_a_worktree_can_move() {
        let connection = db::in_memory();
        connection
            .execute_batch(
                "INSERT INTO sessions (id, folder, created_at, updated_at) VALUES ('s1', 'C:/app', 1, 1)",
            )
            .unwrap();
        let saved = sessions::saved(&connection, "s1").unwrap().unwrap();
        let error = place_of("s1".into(), saved).err().unwrap();
        assert!(error.contains("worktree of its own"), "{error}");
    }

    #[test]
    fn keeps_files_and_links_through_a_new_start_and_undo() {
        let connection = db::in_memory();
        let with = Draft {
            attachments: Some("[1]".into()),
            links: Some("[2]".into()),
            ..draft("Invoice", "")
        };
        let card = create(&connection, "C:/app", with, 1).unwrap();
        let card = reset(&connection, card.id, "Again", 2).unwrap();
        assert_eq!(card.attachments.as_deref(), Some("[1]"));
        delete(&connection, card.id).unwrap();
        restore(&connection, "C:/app", &card).unwrap();
        assert_eq!(get(&connection, card.id).unwrap(), card);
        let emptied = update(&connection, card.id, draft("Invoice", ""), 3).unwrap();
        assert_eq!((emptied.attachments, emptied.links), (None, None));
    }

    #[test]
    fn a_card_waits_for_another_on_its_board_but_never_in_a_circle() {
        let connection = db::in_memory();
        let key: String = connection
            .query_row("SELECT folder_key('C:/app')", [], |row| row.get(0))
            .unwrap();
        let key = key.as_str();
        let first = create(&connection, "C:/app", draft("Auth", ""), 1).unwrap();
        let waiting = Draft {
            waits_for: Some(first.id),
            auto_start: true,
            ..draft("Sign-in errors", "")
        };
        assert!(check_wait(&connection, key, None, waiting.waits_for).is_ok());
        let second = create(&connection, "C:/app", waiting, 2).unwrap();
        assert_eq!(second.waits_for, Some(first.id));
        assert!(second.auto_start);

        let loop_back = Some(second.id);
        assert!(check_wait(&connection, key, Some(first.id), loop_back).is_err());
        assert!(check_wait(&connection, key, Some(first.id), Some(first.id)).is_err());
        let elsewhere = create(&connection, "C:/other", draft("Other", ""), 3).unwrap();
        assert!(check_wait(&connection, key, Some(second.id), Some(elsewhere.id)).is_err());

        let unlinked = update(&connection, second.id, draft("Sign-in errors", ""), 4).unwrap();
        assert_eq!((unlinked.waits_for, unlinked.auto_start), (None, false));
        let relinked = Draft {
            waits_for: Some(first.id),
            ..draft("Sign-in errors", "")
        };
        update(&connection, second.id, relinked, 5).unwrap();
        delete(&connection, first.id).unwrap();
        let card = list(&connection, "C:/app").unwrap().pop().unwrap();
        assert_eq!(card.waits_for, None);
    }

    #[test]
    fn new_cards_join_the_bottom_of_their_projects_backlog() {
        let connection = db::in_memory();
        let first = create(
            &connection,
            r"C:\work\app",
            draft("  Tray icon  ", " Show states "),
            1,
        )
        .unwrap();
        create(&connection, r"C:\work\other", draft("Elsewhere", ""), 2).unwrap();
        let second = create(&connection, r"c:\work\app\", draft("Dark mode", ""), 3).unwrap();

        assert_eq!(
            (first.title.as_str(), first.prompt.as_str()),
            ("Tray icon", "Show states")
        );
        assert_eq!(first.status, "backlog");
        assert!(second.position > first.position);
        let titles: Vec<_> = list(&connection, r"C:\work\app")
            .unwrap()
            .into_iter()
            .map(|card| card.title)
            .collect();
        assert_eq!(titles, ["Tray icon", "Dark mode"]);
    }

    #[test]
    fn a_card_needs_a_title() {
        let connection = db::in_memory();
        assert!(create(&connection, "C:/app", draft("   ", "prompt"), 1).is_err());
        let card = create(&connection, "C:/app", draft("Title", ""), 1).unwrap();
        assert!(update(&connection, card.id, draft("", "x"), 2).is_err());
    }

    #[test]
    fn edits_a_card() {
        let connection = db::in_memory();
        let card = create(&connection, "C:/app", draft("Old", "old"), 1).unwrap();
        let edited = update(&connection, card.id, draft("New", " new "), 5).unwrap();
        assert_eq!(
            (edited.title.as_str(), edited.prompt.as_str()),
            ("New", "new")
        );
        assert_eq!((edited.created_at, edited.updated_at), (1, 5));
        assert_eq!(list(&connection, "C:/app").unwrap(), [edited]);
        assert!(update(&connection, 999, draft("Gone", ""), 6).is_err());
    }

    #[test]
    fn keeps_how_a_card_runs_until_it_follows_the_project_again() {
        let connection = db::in_memory();
        let chosen = Draft {
            model: Some("haiku".into()),
            effort: Some("low".into()),
            permission_mode: Some("acceptEdits".into()),
            ..draft("Rename", "")
        };
        let card = create(&connection, "C:/app", chosen, 1).unwrap();
        assert_eq!(card.model.as_deref(), Some("haiku"));
        assert_eq!(card.effort.as_deref(), Some("low"));
        assert_eq!(card.permission_mode.as_deref(), Some("acceptEdits"));

        delete(&connection, card.id).unwrap();
        restore(&connection, "C:/app", &card).unwrap();
        assert_eq!(get(&connection, card.id).unwrap(), card);

        let card = update(&connection, card.id, draft("Rename", ""), 2).unwrap();
        assert_eq!(
            (card.model, card.effort, card.permission_mode),
            (None, None, None)
        );
    }

    #[test]
    fn starting_over_leaves_only_the_task() {
        let connection = db::in_memory();
        let blocker = create(&connection, "C:/app", draft("Auth", ""), 1).unwrap();
        let task = Draft {
            waits_for: Some(blocker.id),
            auto_start: true,
            model: Some("haiku".into()),
            ..draft("Invoice PDF", "Export it")
        };
        let card = create(&connection, "C:/app", task, 1).unwrap();
        move_to(&connection, blocker.id, "done", 0.0, 2).unwrap();
        start(&connection, card.id, &place("s1", "feat/pdf"), 2).unwrap();
        record_cost(&connection, "s1", 1.5, 3).unwrap();
        record_pull(&connection, card.id, "a/b", 12).unwrap();
        let sent_back = record_notes(&connection, card.id, "[]").unwrap();
        assert_eq!(sent_back.notes.as_deref(), Some("[]"));

        let again = reset(&connection, card.id, "Export it all", 9).unwrap();
        let fresh = create(&connection, "C:/app", draft("Other", ""), 1).unwrap();
        assert_eq!(
            again,
            Card {
                id: card.id,
                title: "Invoice PDF".into(),
                prompt: "Export it all".into(),
                position: again.position,
                updated_at: 9,
                model: Some("haiku".into()),
                ..fresh
            }
        );
        assert!(ready(&connection, None).unwrap().is_empty());
        assert!(for_session(&connection, "s1").unwrap().is_none());
    }

    #[test]
    fn moves_a_card_to_another_column_and_place() {
        let connection = db::in_memory();
        let first = create(&connection, "C:/app", draft("First", ""), 1).unwrap();
        let second = create(&connection, "C:/app", draft("Second", ""), 2).unwrap();
        let moved = move_to(&connection, second.id, "backlog", first.position - 1.0, 3).unwrap();
        let titles: Vec<_> = list(&connection, "C:/app")
            .unwrap()
            .into_iter()
            .map(|c| c.title)
            .collect();
        assert_eq!(titles, ["Second", "First"]);
        assert_eq!(moved.updated_at, 3);

        let done = move_to(&connection, first.id, "done", 0.0, 4).unwrap();
        assert_eq!(done.status, "done");
        assert!(move_to(&connection, first.id, "shelved", 0.0, 5).is_err());
        assert!(move_to(&connection, 999, "done", 0.0, 5).is_err());
    }

    fn place(session_id: &str, branch: &str) -> Worktree {
        Worktree {
            session_id: session_id.into(),
            branch: branch.into(),
            path: format!("C:/app/.worktrees/{branch}"),
            base: "main".into(),
            by_itself: false,
        }
    }

    #[test]
    fn waiting_cards_of_every_project_are_ready_once_their_blocker_is_done() {
        let connection = db::in_memory();
        let waiting = |project: &str, auto_start: bool| {
            let blocker = create(&connection, project, draft("Errors", ""), 1).unwrap();
            let card = Draft {
                waits_for: Some(blocker.id),
                auto_start,
                ..draft("Banner", "")
            };
            (
                blocker.id,
                create(&connection, project, card, 2).unwrap().id,
            )
        };
        let ids = |open| -> Vec<i64> {
            let ready = ready(&connection, open).unwrap();
            ready.iter().map(|ready| ready.card.id).collect()
        };
        let (first, first_waiting) = waiting("C:/one", true);
        let (second, second_waiting) = waiting("C:/two", true);
        let (by_hand, _) = waiting("C:/two", false);
        assert!(ids(None).is_empty());

        for blocker in [first, second, by_hand] {
            move_to(&connection, blocker, "done", 0.0, 3).unwrap();
        }
        assert_eq!(ids(None), [first_waiting, second_waiting]);
        let found = ready(&connection, None).unwrap();
        assert_eq!(found[0].blocker, "Errors");
        assert_eq!(found[0].project, r"c:\one");

        connection
            .execute(
                "INSERT INTO projects (key, path, added_at, removed)
                 VALUES (folder_key('C:/one'), 'C:/one', 0, 1)",
                [],
            )
            .unwrap();
        assert_eq!(ids(None), [second_waiting]);
        assert_eq!(ids(Some("C:/One")), [first_waiting, second_waiting]);

        start(&connection, second_waiting, &place("s1", "feat/banner"), 4).unwrap();
        fail_start(&connection, first_waiting, "the disk is full", 4).unwrap();
        assert!(ids(Some("C:/one")).is_empty());
    }

    #[test]
    fn cards_of_every_project_wait_in_one_line_until_they_start() {
        let connection = db::in_memory();
        let add = |project: &str, title: &str| {
            create(&connection, project, draft(title, ""), 1)
                .unwrap()
                .id
        };
        let line = || -> Vec<i64> {
            let line = queued(&connection, None).unwrap();
            line.iter().map(|next| next.card.id).collect()
        };
        let (tray, sounds, banner) = (
            add("C:/one", "Tray"),
            add("C:/two", "Sounds"),
            add("C:/one", "Banner"),
        );
        let first = enqueue(&connection, tray, Some("{}"), None, 2).unwrap();
        enqueue(&connection, sounds, None, None, 2).unwrap();
        enqueue(&connection, banner, None, None, 2).unwrap();
        assert_eq!(line(), [tray, sounds, banner]);
        assert_eq!(queued(&connection, None).unwrap()[1].project, r"c:\two");

        let ahead = first.queue_position.unwrap() - 1.0;
        enqueue(&connection, banner, None, Some(ahead), 3).unwrap();
        let moved = enqueue(&connection, tray, None, None, 3).unwrap();
        assert_eq!(moved.start_choice.as_deref(), Some("{}"));
        assert_eq!(line(), [banner, sounds, tray]);

        start(&connection, banner, &place("s1", "feat/banner"), 4).unwrap();
        assert!(enqueue(&connection, banner, None, None, 4).is_err());
        fail_start(&connection, sounds, "the disk is full", 4).unwrap();
        assert_eq!(line(), [tray]);
        let out = unqueue(&connection, tray).unwrap();
        assert_eq!((out.queue_position, out.start_choice), (None, None));

        let again = enqueue(&connection, sounds, None, None, 5).unwrap();
        assert_eq!(
            (again.status.as_str(), again.start_failure),
            ("backlog", None)
        );
        let waits = Draft {
            waits_for: Some(tray),
            ..draft("Sounds", "")
        };
        let blocked = enqueue(&connection, tray, None, None, 5).and_then(|_| {
            connection.execute(
                "UPDATE cards SET waits_for = ?1 WHERE id = ?2",
                [banner, tray],
            )
        });
        assert_eq!(blocked, Ok(1));
        assert_eq!(line(), [sounds]);
        let edited = update(&connection, sounds, waits, 6).unwrap();
        assert_eq!(edited.queue_position, None);
    }

    #[test]
    fn waiting_for_a_plan_limit_is_not_running_time() {
        let connection = db::in_memory();
        let card = create(&connection, "C:/app", draft("Tray icon", ""), 0).unwrap();
        start(&connection, card.id, &place("s1", "feat/tray"), 1_000).unwrap();
        let clock = |waiting, now| {
            let card = pause_clock(&connection, "s1", waiting, now)
                .unwrap()
                .unwrap();
            (card.run_ms, card.running_since)
        };
        assert_eq!(clock(true, 3_000), (2_000, None));
        assert_eq!(clock(true, 5_000), (2_000, None));
        assert_eq!(clock(false, 9_000), (2_000, Some(9_000)));
        clock(true, 10_000);
        let stopped = follow_session(&connection, "s1", "needs-you", 20_000)
            .unwrap()
            .unwrap();
        assert_eq!((stopped.run_ms, stopped.running_since), (3_000, None));
        assert!(
            pause_clock(&connection, "s1", false, 21_000)
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn a_card_says_why_it_couldnt_start_until_it_starts_or_moves_away() {
        let connection = db::in_memory();
        let card = create(&connection, "C:/app", draft("Banner", ""), 1).unwrap();
        let failed = fail_start(&connection, card.id, "the disk is full", 2).unwrap();
        assert_eq!(failed.status, "needs-you");
        assert_eq!(failed.start_failure.as_deref(), Some("the disk is full"));
        let back = move_to(&connection, card.id, "backlog", 0.0, 3).unwrap();
        assert_eq!(back.start_failure, None);

        fail_start(&connection, card.id, "again", 4).unwrap();
        let by_itself = Worktree {
            by_itself: true,
            ..place("s1", "feat/banner")
        };
        let started = start(&connection, card.id, &by_itself, 5).unwrap();
        assert_eq!(
            (started.start_failure, started.self_started_at),
            (None, Some(5))
        );
        assert_eq!(seen(&connection, card.id).unwrap().self_started_at, None);
    }

    #[cfg(windows)]
    #[test]
    fn a_project_folder_gets_its_own_spelling_back() {
        let folder = std::env::temp_dir().join(format!("Tenhand-Case-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let folder = std::fs::canonicalize(folder).unwrap();
        let path = folder.to_str().unwrap().strip_prefix(r"\\?\").unwrap();
        assert_eq!(true_path(path.to_lowercase()), path);
        assert_eq!(true_path(r"c:\not\there".into()), r"c:\not\there");
        std::fs::remove_dir_all(&folder).ok();
    }

    #[test]
    fn running_time_only_counts_in_running_and_cost_only_grows() {
        let connection = db::in_memory();
        let card = create(&connection, "C:/app", draft("Tray icon", ""), 0).unwrap();
        let started = start(&connection, card.id, &place("s1", "feat/tray"), 1_000).unwrap();
        assert_eq!((started.run_ms, started.running_since), (0, Some(1_000)));
        assert_eq!(
            started.worktree.as_deref(),
            Some("C:/app/.worktrees/feat/tray")
        );

        let waiting = follow_session(&connection, "s1", "needs-you", 5_000)
            .unwrap()
            .unwrap();
        assert_eq!((waiting.run_ms, waiting.running_since), (4_000, None));
        let again = follow_session(&connection, "s1", "running", 9_000)
            .unwrap()
            .unwrap();
        assert_eq!((again.run_ms, again.running_since), (4_000, Some(9_000)));
        let done = move_to(&connection, card.id, "done", 0.0, 10_000).unwrap();
        assert_eq!((done.run_ms, done.running_since), (5_000, None));

        assert_eq!(
            record_cost(&connection, "s1", 0.5, 11_000)
                .unwrap()
                .unwrap()
                .cost_usd,
            0.5
        );
        assert!(
            record_cost(&connection, "s1", 0.2, 12_000)
                .unwrap()
                .is_none()
        );
        let counted = record_files(&connection, card.id, 4, 120, 30).unwrap();
        assert_eq!(
            (
                counted.files_changed,
                counted.lines_added,
                counted.lines_removed
            ),
            (Some(4), Some(120), Some(30))
        );
    }

    #[test]
    fn starting_links_the_session_and_joins_the_bottom_of_running() {
        let connection = db::in_memory();
        let running = create(&connection, "C:/app", draft("Already running", ""), 1).unwrap();
        start(&connection, running.id, &place("s1", "feat/one"), 2).unwrap();
        let card = create(&connection, "C:/app", draft("Tray icon", ""), 3).unwrap();

        let started = start(&connection, card.id, &place("s2", "feat/tray-icon"), 4).unwrap();
        assert_eq!(started.status, "running");
        assert_eq!(started.session_id.as_deref(), Some("s2"));
        assert_eq!(started.branch.as_deref(), Some("feat/tray-icon"));
        assert!(started.position > list(&connection, "C:/app").unwrap()[0].position);

        assert!(start(&connection, 999, &place("s3", "feat/x"), 6).is_err());
    }

    #[test]
    fn a_card_follows_its_session_to_the_bottom_of_a_column() {
        let connection = db::in_memory();
        let waiting = create(&connection, "C:/app", draft("Waiting", ""), 1).unwrap();
        start(&connection, waiting.id, &place("s1", "feat/waiting"), 2).unwrap();
        follow_session(&connection, "s1", "needs-you", 3).unwrap();
        let card = create(&connection, "C:/app", draft("Tray icon", ""), 4).unwrap();
        start(&connection, card.id, &place("s2", "feat/tray-icon"), 5).unwrap();

        let moved = follow_session(&connection, "s2", "needs-you", 6)
            .unwrap()
            .unwrap();
        assert_eq!(moved.status, "needs-you");
        assert!(moved.position > list(&connection, "C:/app").unwrap()[0].position);
        assert!(
            follow_session(&connection, "s2", "needs-you", 7)
                .unwrap()
                .is_none()
        );
        assert!(
            follow_session(&connection, "nobody", "review", 8)
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn a_plan_first_card_keeps_the_plan_you_approved() {
        let connection = db::in_memory();
        let planned = Draft {
            plan_first: true,
            issue: Some(57),
            ..draft("Tray icon", "")
        };
        let card = create(&connection, "C:/app", planned, 1).unwrap();
        assert!(card.plan_first);
        start(&connection, card.id, &place("s1", "feat/tray"), 2).unwrap();

        let kept = keep_plan(&connection, "s1", "1. Draw the icons", 3)
            .unwrap()
            .unwrap();
        assert_eq!(kept.plan.as_deref(), Some("1. Draw the icons"));
        assert!(keep_plan(&connection, "nobody", "x", 4).unwrap().is_none());
        let edited = update(&connection, card.id, draft("Tray icon", ""), 5).unwrap();
        assert!(!edited.plan_first);
        assert_eq!(edited.issue_number, Some(57));
        assert_eq!(for_session(&connection, "s1").unwrap().unwrap().id, card.id);
        let linked = record_pull(&connection, card.id, "deverikk/tenhand", 118).unwrap();
        assert_eq!(
            (linked.pull_repo.as_deref(), linked.pull_number),
            (Some("deverikk/tenhand"), Some(118))
        );
        let checked = record_checks(&connection, card.id, "[]").unwrap();
        assert_eq!(checked.checks.as_deref(), Some("[]"));
    }

    #[test]
    fn a_deleted_card_comes_back_unchanged() {
        let connection = db::in_memory();
        create(&connection, "C:/app", draft("Keep", ""), 1).unwrap();
        let card = create(&connection, "C:/app", draft("Undo me", "prompt"), 2).unwrap();
        let card = start(&connection, card.id, &place("s1", "feat/undo-me"), 3).unwrap();
        delete(&connection, card.id).unwrap();
        assert_eq!(list(&connection, "C:/app").unwrap().len(), 1);
        restore(&connection, "C:/app", &card).unwrap();
        assert_eq!(list(&connection, "C:/app").unwrap()[1], card);
    }
}
