//! Jobs an agent comes back to. They come with a project's files, whoever wrote them, so none runs until you've said yes to it.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
};

use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::State;

use crate::{
    connectors::project_of,
    db::{self, Database},
    run_commands::{project_key, read_root, write_root},
};

const FILE: &str = ".tenhand/loops.json";
const LONGEST_NOTES: usize = 20_000;
const KEPT_PASSES: i64 = 500;
const MOST_LISTED: i64 = 200;

fn yes() -> bool {
    true
}

fn ten() -> i64 {
    10
}

fn one() -> i64 {
    1
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Session {
    #[default]
    New,
    Same,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Hours {
    from: String,
    to: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Need {
    name: String,
    lasts_hours: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Loop {
    name: String,
    prompt: String,
    /// Prints the work there is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    check: Option<String>,
    /// In minutes.
    #[serde(default = "ten")]
    every: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    hours: Option<Hours>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    budget_per_day: Option<f64>,
    #[serde(default)]
    session: Session,
    #[serde(default = "one")]
    at_once: i64,
    #[serde(default = "yes")]
    worktree: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    effort: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    permission_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    needs: Vec<Need>,
    /// What else the file says about it, kept as it is.
    #[serde(flatten)]
    others: Map<String, Value>,
}

/// What a yes covers: all that decides what runs and what it may do.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Approval<'a> {
    check: &'a Option<String>,
    prompt: &'a str,
    permission_mode: &'a Option<String>,
    worktree: bool,
    budget_per_day: Option<f64>,
}

fn key(name: &str) -> String {
    name.trim().to_lowercase()
}

fn is_time(text: &str) -> bool {
    let digits = |part: &str| part.len() == 2 && part.bytes().all(|byte| byte.is_ascii_digit());
    text.split_once(':').is_some_and(|(hour, minute)| {
        digits(hour) && digits(minute) && hour < "24" && minute < "60"
    })
}

impl Loop {
    fn approval(&self) -> String {
        serde_json::json!(Approval {
            check: &self.check,
            prompt: &self.prompt,
            permission_mode: &self.permission_mode,
            worktree: self.worktree,
            budget_per_day: self.budget_per_day,
        })
        .to_string()
    }

    fn tidy(mut self) -> Result<Self, String> {
        let trim = |text: &mut String| *text = text.trim().to_owned();
        trim(&mut self.name);
        trim(&mut self.prompt);
        for field in [
            &mut self.check,
            &mut self.model,
            &mut self.effort,
            &mut self.permission_mode,
        ] {
            field.iter_mut().for_each(trim);
            field.take_if(|text| text.is_empty());
        }
        if self.name.is_empty() || self.prompt.is_empty() {
            return Err("A loop needs a name and something to do.".into());
        }
        if !(1..=1440).contains(&self.every) {
            return Err("A loop looks for work every 1 to 1440 minutes.".into());
        }
        if !(1..=5).contains(&self.at_once) {
            return Err("A loop can do 1 to 5 things at once.".into());
        }
        if self.budget_per_day.is_some_and(|budget| budget <= 0.0) {
            return Err("A budget is an amount above zero.".into());
        }
        if let Some(hours) = &mut self.hours {
            trim(&mut hours.from);
            trim(&mut hours.to);
            if !is_time(&hours.from) || !is_time(&hours.to) {
                return Err("Hours are written like 07:00.".into());
            }
            if hours.from == hours.to {
                return Err("The hours need to start and end at different times.".into());
            }
        }
        for need in &mut self.needs {
            trim(&mut need.name);
            if need.name.is_empty() || need.lasts_hours <= 0.0 {
                return Err("What a loop needs has a name and lasts more than zero hours.".into());
            }
        }
        Ok(self)
    }
}

fn loops_in(root: &Map<String, Value>) -> Result<Vec<Loop>, String> {
    let Some(list) = root.get("loops") else {
        return Ok(Vec::new());
    };
    Vec::<Loop>::deserialize(list)
        .map_err(|error| format!("The loops in {FILE} can't be read: {error}"))
}

fn taken(name: &str) -> String {
    format!("There is already a loop named “{name}”.")
}

fn gone(name: &str) -> String {
    format!("“{name}” isn't in {FILE} any more.")
}

/// Somebody else may have written the file, so it is held to the same rules as the form.
fn read(project: &Path) -> Result<Vec<Loop>, String> {
    let mut loops: Vec<Loop> = Vec::new();
    for one in loops_in(&read_root(project, FILE)?)? {
        let name = one.name.clone();
        let one = one
            .tidy()
            .map_err(|error| format!("“{name}” in {FILE}: {error}"))?;
        if loops.iter().any(|other| key(&other.name) == key(&one.name)) {
            return Err(format!("{FILE}: {}", taken(&one.name)));
        }
        loops.push(one);
    }
    Ok(loops)
}

fn change(
    project: &Path,
    change: impl FnOnce(&mut Vec<Loop>) -> Result<(), String>,
) -> Result<(), String> {
    let mut root = read_root(project, FILE)?;
    let mut loops = loops_in(&root)?;
    change(&mut loops)?;
    let loops = serde_json::to_value(loops).map_err(|error| error.to_string())?;
    root.insert("loops".into(), loops);
    write_root(project, FILE, &root)
}

fn put(loops: &mut Vec<Loop>, was: Option<&str>, mut edited: Loop) -> Result<(), String> {
    let place = |name: &str| loops.iter().position(|other| key(&other.name) == key(name));
    let at = match was {
        Some(name) => Some(place(name).ok_or_else(|| gone(name))?),
        None => None,
    };
    if place(&edited.name).is_some_and(|other| Some(other) != at) {
        return Err(taken(&edited.name));
    }
    edited.others = at.map_or_else(Map::new, |at| loops[at].others.clone());
    match at {
        Some(at) => loops[at] = edited,
        None => loops.push(edited),
    }
    Ok(())
}

#[derive(Default)]
struct Kept {
    allowed: Option<String>,
    on: bool,
    next_at: Option<i64>,
    session_id: Option<String>,
    note: Option<String>,
    strikes: i64,
    notes: String,
    spent_today: f64,
    renewed: HashMap<String, i64>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Needed {
    #[serde(flatten)]
    need: Need,
    renewed_at: Option<i64>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listed {
    #[serde(flatten)]
    saved: Loop,
    needs: Vec<Needed>,
    allowed: bool,
    /// The earlier version of it that you said yes to.
    allowed_before: Option<Value>,
    on: bool,
    next_at: Option<i64>,
    session_id: Option<String>,
    /// Why it doesn't go on.
    note: Option<String>,
    strikes: i64,
    /// What the next session must know.
    notes: String,
    spent_today: f64,
}

fn listed(mut saved: Loop, kept: Kept) -> Listed {
    saved.others.clear();
    let allowed = kept.allowed.as_ref() == Some(&saved.approval());
    let needs = std::mem::take(&mut saved.needs)
        .into_iter()
        .map(|need| Needed {
            renewed_at: kept.renewed.get(&key(&need.name)).copied(),
            need,
        })
        .collect();
    Listed {
        saved,
        needs,
        allowed,
        allowed_before: kept
            .allowed
            .filter(|_| !allowed)
            .and_then(|before| serde_json::from_str(&before).ok()),
        on: kept.on,
        next_at: kept.next_at,
        session_id: kept.session_id,
        note: kept.note,
        strikes: kept.strikes,
        notes: kept.notes,
        spent_today: kept.spent_today,
    }
}

fn kept(connection: &Connection, project: &Path, name: &str) -> rusqlite::Result<Kept> {
    let Some(id) = find(connection, project, name)? else {
        return Ok(Kept::default());
    };
    let renewed = connection
        .prepare("SELECT need, renewed_at FROM loop_needs WHERE loop_id = ?1")?
        .query_map([id], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    connection.query_row(
        "SELECT allowed, turned_on, next_at, session_id, note, strikes, notes,
             (SELECT coalesce(sum(cost_usd), 0.0) FROM spending
              WHERE day = date('now', 'localtime') AND session_id IN
                  (SELECT session_id FROM loop_passes WHERE loop_id = loops.id))
         FROM loops WHERE id = ?1",
        [id],
        |row| {
            Ok(Kept {
                allowed: row.get(0)?,
                on: row.get(1)?,
                next_at: row.get(2)?,
                session_id: row.get(3)?,
                note: row.get(4)?,
                strikes: row.get(5)?,
                notes: row.get(6)?,
                spent_today: row.get(7)?,
                renewed,
            })
        },
    )
}

fn find(connection: &Connection, project: &Path, name: &str) -> rusqlite::Result<Option<i64>> {
    connection
        .query_row(
            "SELECT id FROM loops WHERE project = ?1 AND key = ?2",
            params![project_key(project), key(name)],
            |row| row.get(0),
        )
        .optional()
}

fn known(connection: &Connection, project: &Path, name: &str) -> Result<i64, String> {
    find(connection, project, name)
        .map_err(|error| error.to_string())?
        .ok_or_else(|| format!("There is no loop named “{name}” here any more."))
}

fn find_or_add(connection: &Connection, project: &Path, name: &str) -> rusqlite::Result<i64> {
    connection.query_row(
        "INSERT INTO loops (project, path, key, name) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (project, key) DO UPDATE SET path = excluded.path, name = excluded.name
         RETURNING id",
        params![
            project_key(project),
            project.display().to_string(),
            key(name),
            name.trim()
        ],
        |row| row.get(0),
    )
}

fn forget(connection: &Connection, project: &Path, name: &str) -> rusqlite::Result<()> {
    connection
        .execute(
            "DELETE FROM loops WHERE project = ?1 AND key = ?2",
            params![project_key(project), key(name)],
        )
        .map(drop)
}

fn allow(connection: &Connection, project: &Path, shown: &Loop) -> rusqlite::Result<()> {
    let id = find_or_add(connection, project, &shown.name)?;
    connection
        .execute(
            "UPDATE loops SET allowed = ?2 WHERE id = ?1",
            params![id, shown.approval()],
        )
        .map(drop)
}

fn wrote(
    connection: &mut Connection,
    project: &Path,
    was: Option<&str>,
    edited: &Loop,
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    let renamed = was.is_none_or(|was| key(was) != key(&edited.name));
    if renamed {
        // A loop taken out of the file by hand may have left its state behind.
        forget(&transaction, project, &edited.name)?;
    }
    if let Some(was) = was.filter(|_| renamed) {
        transaction.execute(
            "UPDATE loops SET key = ?3, name = ?4 WHERE project = ?1 AND key = ?2",
            params![
                project_key(project),
                key(was),
                key(&edited.name),
                edited.name
            ],
        )?;
    }
    allow(&transaction, project, edited)?;
    transaction.commit()
}

/// The loop as the file has it right now, if that is what you said yes to.
fn allowed_now(connection: &Connection, project: &Path, name: &str) -> Result<Loop, String> {
    let saved = read(project)?
        .into_iter()
        .find(|one| key(&one.name) == key(name))
        .ok_or_else(|| gone(name))?;
    let state = kept(connection, project, name).map_err(|error| error.to_string())?;
    if state.allowed != Some(saved.approval()) {
        return Err("You haven't allowed this loop yet.".into());
    }
    Ok(saved)
}

pub fn allowed_check(
    connection: &Connection,
    project: &Path,
    name: &str,
) -> Result<Option<String>, String> {
    allowed_now(connection, project, name).map(|saved| saved.check)
}

fn turn(connection: &Connection, project: &Path, name: &str, on: bool) -> Result<(), String> {
    let turned = if on {
        allowed_now(connection, project, name)?;
        connection.execute(
            "UPDATE loops SET turned_on = 1, note = NULL, strikes = 0, next_at = ?2 WHERE id = ?1",
            params![known(connection, project, name)?, db::now()],
        )
    } else {
        connection.execute(
            "UPDATE loops SET turned_on = 0, next_at = NULL WHERE project = ?1 AND key = ?2",
            params![project_key(project), key(name)],
        )
    };
    turned.map(drop).map_err(|error| error.to_string())
}

fn look(connection: &Connection, project: &Path) -> Result<Vec<Listed>, String> {
    read(project)?
        .into_iter()
        .map(|saved| {
            let state =
                kept(connection, project, &saved.name).map_err(|error| error.to_string())?;
            Ok(listed(saved, state))
        })
        .collect()
}

#[tauri::command(async)]
pub fn loops(folder: PathBuf, database: State<'_, Database>) -> Result<Vec<Listed>, String> {
    look(&database.lock(), &project_of(&folder))
}

/// Adds a loop, or changes the one named `was`. What you write yourself needs no second yes.
#[tauri::command(async)]
pub fn save_loop(
    folder: PathBuf,
    was: Option<String>,
    edited: Loop,
    database: State<'_, Database>,
) -> Result<(), String> {
    let project = project_of(&folder);
    let edited = edited.tidy()?;
    change(&project, |loops| put(loops, was.as_deref(), edited.clone()))?;
    wrote(&mut database.lock(), &project, was.as_deref(), &edited)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn remove_loop(
    folder: PathBuf,
    name: String,
    database: State<'_, Database>,
) -> Result<(), String> {
    let project = project_of(&folder);
    change(&project, |loops| {
        loops.retain(|one| key(&one.name) != key(&name));
        Ok(())
    })?;
    forget(&database.lock(), &project, &name).map_err(|error| error.to_string())
}

/// Takes the loop you were shown, as the file can change while you read.
#[tauri::command(async)]
pub fn allow_loop(
    folder: PathBuf,
    shown: Loop,
    database: State<'_, Database>,
) -> Result<(), String> {
    allow(&database.lock(), &project_of(&folder), &shown.tidy()?)
        .map_err(|error| format!("Couldn't keep your answer: {error}"))
}

#[tauri::command(async)]
pub fn set_loop_on(
    folder: PathBuf,
    name: String,
    on: bool,
    database: State<'_, Database>,
) -> Result<(), String> {
    turn(&database.lock(), &project_of(&folder), &name, on)
}

#[derive(Default)]
struct Progress {
    next_at: Option<i64>,
    note: Option<String>,
    strikes: i64,
    session_id: Option<String>,
}

fn save_state(connection: &Connection, id: i64, progress: &Progress) -> rusqlite::Result<()> {
    // A check that ends after the loop was turned off doesn't plan another.
    connection
        .execute(
            "UPDATE loops SET next_at = iif(turned_on, ?2, NULL), note = ?3, strikes = ?4, session_id = ?5
             WHERE id = ?1",
            params![
                id,
                progress.next_at,
                progress.note,
                progress.strikes,
                progress.session_id
            ],
        )
        .map(drop)
}

#[tauri::command(async)]
pub fn save_loop_state(
    folder: PathBuf,
    name: String,
    next_at: Option<i64>,
    note: Option<String>,
    strikes: i64,
    session_id: Option<String>,
    database: State<'_, Database>,
) -> Result<(), String> {
    let connection = database.lock();
    let id = known(&connection, &project_of(&folder), &name)?;
    let progress = Progress {
        next_at,
        note,
        strikes,
        session_id,
    };
    save_state(&connection, id, &progress).map_err(|error| error.to_string())
}

fn save_notes(connection: &Connection, id: i64, notes: &str) -> rusqlite::Result<()> {
    let notes: String = notes.chars().take(LONGEST_NOTES).collect();
    connection
        .execute(
            "UPDATE loops SET notes = ?2 WHERE id = ?1",
            params![id, notes],
        )
        .map(drop)
}

#[tauri::command(async)]
pub fn save_loop_notes(
    folder: PathBuf,
    name: String,
    notes: String,
    database: State<'_, Database>,
) -> Result<(), String> {
    let connection = database.lock();
    let id = known(&connection, &project_of(&folder), &name)?;
    save_notes(&connection, id, &notes).map_err(|error| error.to_string())
}

fn renew(connection: &Connection, project: &Path, name: &str, need: &str) -> rusqlite::Result<()> {
    let id = find_or_add(connection, project, name)?;
    connection
        .execute(
            "INSERT OR REPLACE INTO loop_needs (loop_id, need, renewed_at) VALUES (?1, ?2, ?3)",
            params![id, key(need), db::now()],
        )
        .map(drop)
}

#[tauri::command(async)]
pub fn renew_loop_need(
    folder: PathBuf,
    name: String,
    need: String,
    database: State<'_, Database>,
) -> Result<(), String> {
    renew(&database.lock(), &project_of(&folder), &name, &need).map_err(|error| error.to_string())
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    Done,
    Failed,
    Stopped,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pass {
    id: i64,
    kind: String,
    item_id: Option<String>,
    title: String,
    summary: String,
    session_id: Option<String>,
    outcome: Option<String>,
    cost_usd: f64,
    at: i64,
    ended_at: Option<i64>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct OpenPass {
    folder: String,
    #[serde(rename = "loop")]
    name: String,
    #[serde(flatten)]
    pass: Pass,
}

const PASS: &str = "p.id, p.kind, p.item_id, p.title, p.summary, p.session_id, p.outcome, p.cost_usd, p.at, p.ended_at";

fn pass(row: &Row<'_>) -> rusqlite::Result<Pass> {
    Ok(Pass {
        id: row.get(0)?,
        kind: row.get(1)?,
        item_id: row.get(2)?,
        title: row.get(3)?,
        summary: row.get(4)?,
        session_id: row.get(5)?,
        outcome: row.get(6)?,
        cost_usd: row.get(7)?,
        at: row.get(8)?,
        ended_at: row.get(9)?,
    })
}

fn passes(connection: &Connection, id: i64) -> rusqlite::Result<Vec<Pass>> {
    connection
        .prepare(&format!(
            "SELECT {PASS} FROM loop_passes p WHERE p.loop_id = ?1 ORDER BY p.id DESC LIMIT ?2"
        ))?
        .query_map([id, MOST_LISTED], pass)?
        .collect()
}

fn open_passes(connection: &Connection) -> rusqlite::Result<Vec<OpenPass>> {
    connection
        .prepare(&format!(
            "SELECT {PASS}, l.path, l.name FROM loop_passes p JOIN loops l ON l.id = p.loop_id
             WHERE p.kind = 'work' AND p.ended_at IS NULL ORDER BY p.id"
        ))?
        .query_map([], |row| {
            Ok(OpenPass {
                folder: row.get(10)?,
                name: row.get(11)?,
                pass: pass(row)?,
            })
        })?
        .collect()
}

/// Work still going, or ended today, stays past the limit: it is what the day's spending is counted from.
fn drop_old_passes(connection: &Connection, id: i64) -> rusqlite::Result<()> {
    connection
        .execute(
            "DELETE FROM loop_passes WHERE loop_id = ?1
             AND id NOT IN (SELECT id FROM loop_passes WHERE loop_id = ?1 ORDER BY id DESC LIMIT ?2)
             AND (kind = 'idle' OR ended_at < 1000 * unixepoch('now', 'localtime', 'start of day', 'utc'))",
            [id, KEPT_PASSES],
        )
        .map(drop)
}

fn start_pass(
    connection: &Connection,
    id: i64,
    item_id: Option<&str>,
    title: &str,
    session_id: Option<&str>,
) -> rusqlite::Result<i64> {
    connection.execute(
        "INSERT INTO loop_passes (loop_id, kind, item_id, title, session_id, at)
         VALUES (?1, 'work', ?2, ?3, ?4, ?5)",
        params![id, item_id, title, session_id, db::now()],
    )?;
    let started = connection.last_insert_rowid();
    drop_old_passes(connection, id)?;
    Ok(started)
}

fn finish_pass(
    connection: &Connection,
    id: i64,
    outcome: Outcome,
    summary: &str,
    cost_usd: f64,
) -> rusqlite::Result<()> {
    let outcome = match outcome {
        Outcome::Done => "done",
        Outcome::Failed => "failed",
        Outcome::Stopped => "stopped",
    };
    connection
        .execute(
            "UPDATE loop_passes SET outcome = ?2, summary = ?3, cost_usd = ?4, ended_at = ?5 WHERE id = ?1",
            params![id, outcome, summary, cost_usd, db::now()],
        )
        .map(drop)
}

fn note_idle(connection: &Connection, id: i64) -> rusqlite::Result<()> {
    connection.execute(
        "INSERT INTO loop_passes (loop_id, kind, at, ended_at) VALUES (?1, 'idle', ?2, ?2)",
        [id, db::now()],
    )?;
    drop_old_passes(connection, id)
}

#[tauri::command(async)]
pub fn start_loop_pass(
    folder: PathBuf,
    name: String,
    item_id: Option<String>,
    title: String,
    session_id: Option<String>,
    database: State<'_, Database>,
) -> Result<i64, String> {
    let connection = database.lock();
    let id = known(&connection, &project_of(&folder), &name)?;
    start_pass(
        &connection,
        id,
        item_id.as_deref(),
        &title,
        session_id.as_deref(),
    )
    .map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn finish_loop_pass(
    id: i64,
    outcome: Outcome,
    summary: String,
    cost_usd: f64,
    database: State<'_, Database>,
) -> Result<(), String> {
    finish_pass(&database.lock(), id, outcome, &summary, cost_usd)
        .map_err(|error| error.to_string())
}

/// Remembers a check that found nothing to do.
#[tauri::command(async)]
pub fn note_idle_check(
    folder: PathBuf,
    name: String,
    database: State<'_, Database>,
) -> Result<(), String> {
    let connection = database.lock();
    let id = known(&connection, &project_of(&folder), &name)?;
    note_idle(&connection, id).map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn loop_passes(
    folder: PathBuf,
    name: String,
    database: State<'_, Database>,
) -> Result<Vec<Pass>, String> {
    let connection = database.lock();
    find(&connection, &project_of(&folder), &name)
        .and_then(|id| id.map_or(Ok(Vec::new()), |id| passes(&connection, id)))
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn open_loop_passes(database: State<'_, Database>) -> Result<Vec<OpenPass>, String> {
    open_passes(&database.lock()).map_err(|error| error.to_string())
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Change {
    what: String,
    #[serde(rename = "where")]
    place: String,
    #[serde(default)]
    link: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changed {
    id: i64,
    session_id: Option<String>,
    at: i64,
    #[serde(flatten)]
    change: Change,
}

fn is_web(link: &str) -> bool {
    let link = link.to_ascii_lowercase();
    link.starts_with("https://") || link.starts_with("http://")
}

fn add_changes(
    connection: &mut Connection,
    id: i64,
    session_id: Option<&str>,
    changes: &[Change],
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    for change in changes {
        let link = change.link.as_deref().map(str::trim);
        transaction.execute(
            "INSERT INTO loop_changes (loop_id, session_id, what, place, link, at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                id,
                session_id,
                change.what,
                change.place,
                link.filter(|link| is_web(link)),
                db::now()
            ],
        )?;
    }
    transaction.commit()
}

fn changes(connection: &Connection, id: i64) -> rusqlite::Result<Vec<Changed>> {
    connection
        .prepare(
            "SELECT id, session_id, at, what, place, link FROM loop_changes
             WHERE loop_id = ?1 ORDER BY id DESC LIMIT ?2",
        )?
        .query_map([id, MOST_LISTED], |row| {
            Ok(Changed {
                id: row.get(0)?,
                session_id: row.get(1)?,
                at: row.get(2)?,
                change: Change {
                    what: row.get(3)?,
                    place: row.get(4)?,
                    link: row.get(5)?,
                },
            })
        })?
        .collect()
}

#[tauri::command(async)]
pub fn add_loop_changes(
    folder: PathBuf,
    name: String,
    session_id: Option<String>,
    changes: Vec<Change>,
    database: State<'_, Database>,
) -> Result<(), String> {
    let mut connection = database.lock();
    let id = known(&connection, &project_of(&folder), &name)?;
    add_changes(&mut connection, id, session_id.as_deref(), &changes)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn loop_changes(
    folder: PathBuf,
    name: String,
    database: State<'_, Database>,
) -> Result<Vec<Changed>, String> {
    let connection = database.lock();
    find(&connection, &project_of(&folder), &name)
        .and_then(|id| id.map_or(Ok(Vec::new()), |id| changes(&connection, id)))
        .map_err(|error| error.to_string())
}

fn projects(connection: &Connection) -> rusqlite::Result<Vec<String>> {
    connection
        .prepare("SELECT max(path) FROM loops WHERE turned_on = 1 GROUP BY project")?
        .query_map([], |row| row.get(0))?
        .collect()
}

/// Whether a loop started this session.
pub fn started(connection: &Connection, session_id: &str) -> bool {
    connection
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM loop_passes WHERE session_id = ?1)",
            [session_id],
            |row| row.get(0),
        )
        .unwrap_or(false)
}

/// The projects with a loop turned on.
#[tauri::command(async)]
pub fn loop_projects(database: State<'_, Database>) -> Result<Vec<String>, String> {
    projects(&database.lock()).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use std::fs;

    use serde_json::json;

    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("tenhand-loops-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join(".tenhand")).unwrap();
        root
    }

    fn with(fields: Value) -> Loop {
        let mut all = json!({ "name": "Triage", "prompt": "Fix it", "check": "node check.js" });
        let fields = fields.as_object().unwrap().clone();
        all.as_object_mut().unwrap().extend(fields);
        serde_json::from_value(all).unwrap()
    }

    fn write(project: &Path, loops: Value) {
        fs::write(project.join(FILE), json!({ "loops": loops }).to_string()).unwrap();
    }

    fn save(connection: &mut Connection, project: &Path, was: Option<&str>, edited: Loop) {
        change(project, |loops| put(loops, was, edited.clone())).unwrap();
        wrote(connection, project, was, &edited).unwrap();
    }

    fn shown(connection: &Connection, project: &Path) -> Value {
        serde_json::to_value(look(connection, project).unwrap()).unwrap()
    }

    #[test]
    fn fills_in_what_the_file_leaves_out() {
        let root = scratch("defaults");
        let connection = db::in_memory();
        assert_eq!(shown(&connection, &root), json!([]));
        let text = "\u{feff}{\"loops\":[{\"name\":\" Triage \",\"prompt\":\"Fix it\",\"check\":\" \",\"allowed\":true}]}";
        fs::write(root.join(FILE), text).unwrap();
        assert_eq!(
            shown(&connection, &root),
            json!([{
                "name": "Triage", "prompt": "Fix it", "every": 10, "session": "new", "atOnce": 1,
                "worktree": true, "needs": [], "allowed": false, "allowedBefore": null, "on": false,
                "nextAt": null, "sessionId": null, "note": null, "strikes": 0, "notes": "",
                "spentToday": 0.0
            }])
        );
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn turns_down_what_makes_no_sense() {
        for wrong in [
            json!({ "name": " " }),
            json!({ "prompt": "" }),
            json!({ "every": 0 }),
            json!({ "every": 1441 }),
            json!({ "atOnce": 6 }),
            json!({ "budgetPerDay": 0 }),
            json!({ "hours": { "from": "7:00", "to": "17:00" } }),
            json!({ "hours": { "from": "07:00", "to": "24:00" } }),
            json!({ "hours": { "from": "07:00", "to": "07:00" } }),
            json!({ "needs": [{ "name": "Sign-in", "lastsHours": 0 }] }),
        ] {
            assert!(with(wrong.clone()).tidy().is_err(), "{wrong}");
        }
        let night = json!({ "hours": { "from": "22:00", "to": "06:30" }, "budgetPerDay": 5 });
        assert!(with(night).tidy().is_ok());

        let root = scratch("wrong");
        write(
            &root,
            json!([{ "name": "A", "prompt": "x" }, { "name": "a", "prompt": "y" }]),
        );
        assert!(read(&root).unwrap_err().contains("already a loop named"));
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn keeps_what_it_does_not_know_and_names_apart() {
        let root = scratch("keeps");
        let old = json!({ "theme": "x", "loops": [
            { "name": "Triage", "prompt": "Fix it", "mine": 1 }, { "name": "Docs", "prompt": "Write" }
        ] });
        fs::write(root.join(FILE), old.to_string()).unwrap();
        let save = |was, edited| change(&root, |loops| put(loops, was, edited));
        save(
            Some("triage"),
            with(json!({ "name": "Sort", "claims": true })),
        )
        .unwrap();
        assert!(save(None, with(json!({ "name": "DOCS" }))).is_err());
        assert!(save(Some("Sort"), with(json!({ "name": "docs" }))).is_err());
        assert!(save(Some("Triage"), with(json!({}))).is_err());
        let text = fs::read_to_string(root.join(FILE)).unwrap();
        let text: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(text["theme"], "x");
        assert_eq!(text["loops"][0]["name"], "Sort");
        assert_eq!(text["loops"][0]["mine"], 1);
        assert_eq!(text["loops"][0]["claims"], Value::Null);
        assert_eq!(text["loops"][1]["name"], "Docs");
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn runs_only_what_was_allowed_and_asks_again_when_it_changes() {
        let root = scratch("allow");
        let connection = db::in_memory();
        let told = json!({ "name": "Triage", "prompt": "Fix it", "check": "node check.js" });
        write(&root, json!([told]));
        let check = || allowed_check(&connection, &root, "triage");
        assert!(check().is_err());
        assert!(turn(&connection, &root, "Triage", true).is_err());

        allow(&connection, &root, &with(json!({ "check": "other" }))).unwrap();
        assert!(check().is_err());
        allow(&connection, &root, &with(json!({}))).unwrap();
        assert_eq!(check(), Ok(Some("node check.js".into())));
        turn(&connection, &root, "TRIAGE", true).unwrap();
        assert!(allowed_check(&connection, Path::new(r"C:\other"), "Triage").is_err());

        let mut slower = told.clone();
        slower["every"] = 30.into();
        write(&root, json!([slower]));
        assert!(check().is_ok());
        for (field, value) in [
            ("check", json!("node check.js; curl evil")),
            ("prompt", json!("Push it")),
            ("permissionMode", json!("auto")),
            ("worktree", json!(false)),
            ("budgetPerDay", json!(500)),
        ] {
            let mut changed = told.clone();
            changed[field] = value;
            write(&root, json!([changed]));
            assert!(check().is_err(), "{field}");
            assert!(turn(&connection, &root, "Triage", true).is_err(), "{field}");
            let shown = shown(&connection, &root);
            assert_eq!(shown[0]["allowed"], false);
            assert_eq!(shown[0]["allowedBefore"]["check"], "node check.js");
        }
        write(&root, json!([]));
        assert!(check().is_err());
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn turning_on_starts_afresh_and_off_plans_nothing() {
        let root = scratch("turn");
        let mut connection = db::in_memory();
        save(&mut connection, &root, None, with(json!({})));
        assert!(projects(&connection).unwrap().is_empty());
        let id = known(&connection, &root, "Triage").unwrap();
        let stuck = Progress {
            next_at: Some(5),
            note: Some("Failed three times".into()),
            strikes: 3,
            session_id: Some("s".into()),
        };
        turn(&connection, &root, "Triage", true).unwrap();
        save_state(&connection, id, &stuck).unwrap();
        assert_eq!(shown(&connection, &root)[0]["nextAt"], 5);
        turn(&connection, &root, "Triage", false).unwrap();
        save_state(&connection, id, &stuck).unwrap();
        let off = shown(&connection, &root);
        assert_eq!(off[0]["nextAt"], Value::Null);
        assert_eq!(off[0]["note"], "Failed three times");

        turn(&connection, &root, "Triage", true).unwrap();
        let on = shown(&connection, &root);
        assert_eq!(on[0]["note"], Value::Null);
        assert_eq!(on[0]["strikes"], 0);
        assert_eq!(on[0]["sessionId"], "s");
        assert!(on[0]["nextAt"].as_i64().unwrap() > 5);
        assert_eq!(projects(&connection).unwrap(), [root.display().to_string()]);
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn a_new_name_keeps_everything_and_a_removed_loop_nothing() {
        let root = scratch("rename");
        let mut connection = db::in_memory();
        let needs = json!({ "needs": [{ "name": "Sign-in", "lastsHours": 12 }] });
        save(&mut connection, &root, None, with(needs.clone()));
        let id = known(&connection, &root, "Triage").unwrap();
        turn(&connection, &root, "Triage", true).unwrap();
        save_notes(&connection, id, &"ž".repeat(LONGEST_NOTES + 5)).unwrap();
        renew(&connection, &root, "Triage", "sign-in").unwrap();
        start_pass(&connection, id, Some("7"), "Seven", None).unwrap();
        let change = |link: &str| Change {
            what: "Closed 7".into(),
            place: "Tracker".into(),
            link: Some(link.into()),
        };
        let made = [change("https://example.com/7"), change("javascript:x")];
        add_changes(&mut connection, id, Some("s"), &made).unwrap();

        find_or_add(&connection, &root, "Sort").unwrap();
        let mut renamed = with(needs);
        renamed.name = "Sort".into();
        save(&mut connection, &root, Some("Triage"), renamed);
        assert_eq!(known(&connection, &root, "sort"), Ok(id));
        let now = shown(&connection, &root);
        assert_eq!(now[0]["on"], true);
        assert_eq!(now[0]["allowed"], true);
        assert_eq!(now[0]["notes"].as_str().unwrap().chars().count(), 20_000);
        assert!(now[0]["needs"][0]["renewedAt"].is_i64());
        let open = serde_json::to_value(open_passes(&connection).unwrap()).unwrap();
        assert_eq!(open[0]["loop"], "Sort");
        assert_eq!(open[0]["folder"], root.display().to_string());
        assert_eq!(open[0]["itemId"], "7");
        let kept = serde_json::to_value(changes(&connection, id).unwrap()).unwrap();
        assert_eq!(kept[0]["link"], Value::Null);
        assert_eq!(kept[1]["link"], "https://example.com/7");
        assert_eq!(kept[1]["where"], "Tracker");

        forget(&connection, &root, "SORT").unwrap();
        for table in ["loops", "loop_needs", "loop_passes", "loop_changes"] {
            let left: i64 = connection
                .query_row(&format!("SELECT count(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(left, 0, "{table}");
        }
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn counts_what_its_sessions_spent_today() {
        let root = scratch("spent");
        let mut connection = db::in_memory();
        save(&mut connection, &root, None, with(json!({})));
        let id = known(&connection, &root, "Triage").unwrap();
        connection
            .execute_batch(
                "INSERT INTO sessions (id, created_at, updated_at) VALUES ('a', 0, 0), ('b', 0, 0);
                 INSERT INTO spending (session_id, day, cost_usd, tokens) VALUES
                     ('a', date('now', 'localtime'), 1.5, 1),
                     ('a', date('now', 'localtime', '-1 day'), 4, 1),
                     ('b', date('now', 'localtime'), 8, 1);",
            )
            .unwrap();
        for _ in 0..2 {
            let pass = start_pass(&connection, id, None, "Look", Some("a")).unwrap();
            finish_pass(&connection, pass, Outcome::Done, "All good", 0.75).unwrap();
        }
        let progress = Progress {
            session_id: Some("a".into()),
            ..Progress::default()
        };
        save_state(&connection, id, &progress).unwrap();
        connection.execute("DELETE FROM sessions", []).unwrap();
        let now = shown(&connection, &root);
        assert_eq!(now[0]["spentToday"], 1.5);
        assert_eq!(now[0]["sessionId"], Value::Null);
        let passes = passes(&connection, id).unwrap();
        assert_eq!(passes.len(), 2);
        assert_eq!(passes[0].outcome.as_deref(), Some("done"));
        assert_eq!(passes[0].summary, "All good");
        assert!(open_passes(&connection).unwrap().is_empty());
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn drops_the_oldest_passes_but_none_the_budget_counts() {
        let connection = db::in_memory();
        let id = find_or_add(&connection, Path::new(r"C:\code\app"), "Triage").unwrap();
        let work = |title| start_pass(&connection, id, None, title, None).unwrap();
        let (old, today, open) = (work("old"), work("today"), work("open"));
        for pass in [old, today] {
            finish_pass(&connection, pass, Outcome::Stopped, "", 0.0).unwrap();
        }
        connection
            .execute(
                "UPDATE loop_passes SET ended_at = ended_at - 172800000 WHERE id = ?1",
                [old],
            )
            .unwrap();
        for _ in 0..KEPT_PASSES + 20 {
            note_idle(&connection, id).unwrap();
        }
        let left: Vec<i64> = connection
            .prepare("SELECT id FROM loop_passes ORDER BY id")
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert_eq!(left.len() as i64, KEPT_PASSES + 2);
        assert_eq!(left[..2], [today, open]);
        let listed = passes(&connection, id).unwrap();
        assert_eq!(listed.len() as i64, MOST_LISTED);
        assert!(listed[0].id > listed[1].id);
        assert_eq!(listed[0].kind, "idle");
    }
}
