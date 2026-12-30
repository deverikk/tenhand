use std::{path::Path, sync::Mutex};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, State};

use crate::{db::Database, sidecar};

#[derive(Debug, Default)]
pub struct Settings<'a> {
    pub model: Option<&'a str>,
    pub effort: Option<&'a str>,
}

#[derive(Debug, Clone, Copy)]
pub enum Setting {
    Model,
    Effort,
}

// Every prompt starts a run, resumed ones included: it brings the settings up to date, clears
// the last outcome, brings an archived session back, and makes an imported one Tenhand's own. The
// folder stays as first saved. The permission mode isn't kept: a resumed session should start in the default
// mode rather than quietly come back in auto.
pub fn started(
    connection: &Connection,
    id: &str,
    folder: Option<&str>,
    prompt: &str,
    settings: &Settings,
    now: i64,
) -> rusqlite::Result<()> {
    connection.execute(
        "INSERT INTO sessions (id, title, folder, model, effort, created_at, updated_at, picked_up_at, account, parent)
         VALUES (?1, coalesce((SELECT title FROM linked_sessions WHERE session_id = ?1), ?2), ?3, ?4, ?5, ?6, ?6, ?6,
                 (SELECT id FROM accounts WHERE in_use),
                 (SELECT starter FROM linked_sessions WHERE session_id = ?1))
         ON CONFLICT (id) DO UPDATE SET
             title = coalesce(sessions.title, excluded.title),
             model = excluded.model,
             effort = excluded.effort,
             outcome = NULL,
             cut_off = NULL,
             imported = 0,
             archived_at = NULL,
             picked_up_at = excluded.picked_up_at,
             updated_at = excluded.updated_at",
        params![
            id,
            title_from(prompt),
            folder,
            settings.model,
            settings.effort,
            now
        ],
    )?;
    Ok(())
}

pub fn set_worktree(
    connection: &Connection,
    id: &str,
    worktree: &str,
    base: Option<&str>,
    branch: Option<&str>,
    port: Option<u16>,
) -> rusqlite::Result<()> {
    connection.execute(
        "UPDATE sessions SET worktree = ?2, worktree_base = ?3, worktree_branch = ?4, port = ?5
         WHERE id = ?1 AND worktree IS NULL",
        params![id, worktree, base, branch, port],
    )?;
    Ok(())
}

pub fn set_start_folder(
    connection: &Connection,
    id: &str,
    start: Option<&str>,
) -> rusqlite::Result<()> {
    connection
        .execute(
            "UPDATE sessions SET start_folder = ?2 WHERE id = ?1",
            (id, start),
        )
        .map(drop)
}

pub fn worktree_ports(connection: &Connection) -> rusqlite::Result<Vec<(u16, String)>> {
    connection
        .prepare(
            "SELECT port, worktree FROM sessions WHERE port IS NOT NULL AND worktree IS NOT NULL",
        )?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect()
}

const TITLE_LENGTH: usize = 60;

pub(crate) fn title_from(prompt: &str) -> Option<String> {
    let line = prompt
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())?;
    let words = line.split_whitespace().collect::<Vec<_>>().join(" ");
    if words.chars().count() <= TITLE_LENGTH {
        return Some(words);
    }
    let cut: String = words.chars().take(TITLE_LENGTH).collect();
    let cut = match cut.rfind(' ') {
        Some(space) if space > TITLE_LENGTH / 2 => &cut[..space],
        _ => &cut,
    };
    Some(format!(
        "{}…",
        cut.trim_end_matches(|c: char| c.is_whitespace() || ",.;:-".contains(c))
    ))
}

pub fn changed(
    connection: &Connection,
    id: &str,
    setting: Setting,
    value: Option<&str>,
) -> rusqlite::Result<()> {
    let sql = match setting {
        Setting::Model => "UPDATE sessions SET model = ?2 WHERE id = ?1",
        Setting::Effort => "UPDATE sessions SET effort = ?2 WHERE id = ?1",
    };
    connection.execute(sql, params![id, value])?;
    Ok(())
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub id: String,
    pub title: Option<String>,
    pub folder: Option<String>,
    pub worktree: Option<String>,
    /// The branch of its worktree.
    pub branch: Option<String>,
    pub parent: Option<String>,
    pub port: Option<u16>,
    pub outcome: Option<String>,
    /// It has cost as much as it may, so it waits for a higher limit.
    pub limit_reached: bool,
    pub pinned: bool,
    pub unread: bool,
    /// The heading it is under in the list.
    pub group: Option<String>,
    pub archived_at: Option<i64>,
    /// When it was last given a prompt or brought back from the archive.
    pub picked_up_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
    pub cost_usd: f64,
    /// A card on the board follows it.
    pub on_board: bool,
}

#[tauri::command(async)]
pub fn list_sessions(database: State<'_, Database>) -> Result<Vec<Summary>, String> {
    list(&database.lock()).map_err(|error| format!("Couldn't load your sessions: {error}"))
}

pub fn list(connection: &Connection) -> rusqlite::Result<Vec<Summary>> {
    connection
        .prepare(
            "SELECT id, title, folder, worktree, parent, port, outcome, pinned, unread,
                    archived_at, picked_up_at, updated_at,
                    coalesce(cost_usd >= spend_limit, 0), worktree_branch, created_at, cost_usd,
                    group_name, EXISTS (SELECT 1 FROM cards WHERE cards.session_id = sessions.id)
             FROM sessions LEFT JOIN session_options ON session_id = id
             WHERE NOT EXISTS (SELECT 1 FROM projects WHERE removed = 1 AND key = folder_key(folder))
             ORDER BY pinned DESC, updated_at DESC, created_at DESC",
        )?
        .query_map([], |row| {
            Ok(Summary {
                id: row.get(0)?,
                title: row.get(1)?,
                folder: row.get(2)?,
                worktree: row.get(3)?,
                parent: row.get(4)?,
                port: row.get(5)?,
                outcome: row.get(6)?,
                pinned: row.get(7)?,
                unread: row.get(8)?,
                archived_at: row.get(9)?,
                picked_up_at: row.get(10)?,
                updated_at: row.get(11)?,
                limit_reached: row.get(12)?,
                branch: row.get(13)?,
                created_at: row.get(14)?,
                cost_usd: row.get(15)?,
                group: row.get(16)?,
                on_board: row.get(17)?,
            })
        })?
        .collect()
}

const NAME_LENGTH: usize = 120;

pub fn name_from(input: &str) -> Option<String> {
    let name = input.split_whitespace().collect::<Vec<_>>().join(" ");
    (!name.is_empty()).then(|| name.chars().take(NAME_LENGTH).collect())
}

// A rename or pin doesn't touch updated_at, so the session keeps its place in the list.
pub fn rename(connection: &Connection, id: &str, title: &str) -> rusqlite::Result<bool> {
    let updated = connection.execute(
        "UPDATE sessions SET title = ?2 WHERE id = ?1",
        params![id, title],
    )?;
    Ok(updated > 0)
}

pub fn pin(connection: &Connection, id: &str, pinned: bool) -> rusqlite::Result<bool> {
    let updated = connection.execute(
        "UPDATE sessions SET pinned = ?2 WHERE id = ?1",
        params![id, pinned],
    )?;
    Ok(updated > 0)
}

// Returns whether the mark changed, so opening a session that was already read refreshes nothing.
pub fn set_unread(connection: &Connection, id: &str, unread: bool) -> rusqlite::Result<bool> {
    let updated = connection.execute(
        "UPDATE sessions SET unread = ?2 WHERE id = ?1 AND unread <> ?2",
        params![id, unread],
    )?;
    Ok(updated > 0)
}

#[tauri::command(async)]
pub fn mark_session_unread(
    session_id: String,
    unread: bool,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<(), String> {
    let changed = set_unread(&database.lock(), &session_id, unread)
        .map_err(|error| format!("Couldn't mark this session: {error}"))?;
    if changed {
        sidecar::sessions_changed(&app);
    }
    Ok(())
}

// Claude Code's transcript is deleted later and can survive, so the id is kept for the import to skip.
pub fn delete(connection: &Connection, id: &str) -> rusqlite::Result<bool> {
    let transaction = connection.unchecked_transaction()?;
    let deleted = transaction.execute("DELETE FROM sessions WHERE id = ?1", [id])?;
    transaction.execute(
        "INSERT INTO deleted_sessions (id) VALUES (?1) ON CONFLICT (id) DO NOTHING",
        [id],
    )?;
    transaction.commit()?;
    Ok(deleted > 0)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub session_id: String,
    pub summary: String,
    pub custom_title: Option<String>,
    pub cwd: Option<String>,
    pub created_at: Option<i64>,
    pub last_modified: i64,
    #[serde(default)]
    pub spawned: bool,
    pub parent: Option<String>,
}

// Claude Code's sessions join the list. One already saved keeps its place and folder:
// only a name given with /rename, or in Tenhand, follows it. Runs another session started
// (test probes, `claude -p` from a tool call) stay out unless they were continued here.
// One in a git worktree belongs to the worktree's project, not to a project of its own.
pub fn import(
    connection: &mut Connection,
    found: &[Found],
    scratch: &Path,
) -> rusqlite::Result<bool> {
    let transaction = connection.transaction()?;
    let mut changed = false;
    {
        let mut upsert = transaction.prepare(
            "INSERT INTO sessions (id, title, folder, created_at, updated_at, worktree, parent, imported)
             VALUES (?1, ?2, ?3, ?4, ?5, ?7, ?8, 1)
             ON CONFLICT (id) DO UPDATE SET title = excluded.title
             WHERE ?6 AND sessions.title IS NOT excluded.title",
        )?;
        // For sessions imported before Tenhand knew about worktrees and parents.
        let mut place = transaction.prepare(
            "UPDATE sessions SET folder = ?2, worktree = ?3
             WHERE id = ?1 AND imported = 1 AND worktree IS NULL
                 AND folder_key(folder) = folder_key(?3)",
        )?;
        let mut adopt = transaction
            .prepare("UPDATE sessions SET parent = ?2 WHERE id = ?1 AND parent IS NOT ?2")?;
        let mut remove =
            transaction.prepare("DELETE FROM sessions WHERE id = ?1 AND imported = 1")?;
        let mut deleted = transaction.prepare("SELECT 1 FROM deleted_sessions WHERE id = ?1")?;
        for session in found {
            if deleted.exists([&session.session_id])? {
                continue;
            }
            if session.spawned {
                changed |= remove.execute([&session.session_id])? > 0;
                continue;
            }
            let Some(cwd) = &session.cwd else { continue };
            let named = session.custom_title.as_deref().and_then(name_from);
            let title = named.clone().or_else(|| title_from(&session.summary));
            let repo = crate::worktree::main_repo(Path::new(cwd));
            let worktree = repo.as_ref().map(|_| cwd);
            let folder = repo
                .as_ref()
                .or_else(|| (!Path::new(cwd).starts_with(scratch)).then_some(cwd));
            changed |= upsert.execute(params![
                session.session_id,
                title,
                folder,
                session.created_at.unwrap_or(session.last_modified),
                session.last_modified,
                named.is_some(),
                worktree,
                session.parent,
            ])? > 0;
            if repo.is_some() {
                changed |= place.execute(params![session.session_id, repo, worktree])? > 0;
            }
            if session.parent.is_some() {
                changed |= adopt.execute(params![session.session_id, session.parent])? > 0;
            }
        }
    }
    transaction.commit()?;
    Ok(changed)
}

#[derive(Debug, PartialEq)]
pub struct Saved {
    pub folder: Option<String>,
    pub worktree: Option<String>,
    pub worktree_base: Option<String>,
    pub worktree_branch: Option<String>,
    pub port: Option<u16>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub outcome: Option<String>,
    pub imported: bool,
    pub resume_at: Option<String>,
    pub cut_off: Option<String>,
    pub start_folder: Option<String>,
}

pub fn saved(connection: &Connection, id: &str) -> rusqlite::Result<Option<Saved>> {
    connection
        .query_row(
            "SELECT folder, worktree, worktree_base, model, effort, outcome, imported, port,
                    worktree_branch, resume_at, cut_off, start_folder
             FROM sessions WHERE id = ?1",
            [id],
            |row| {
                Ok(Saved {
                    folder: row.get(0)?,
                    worktree: row.get(1)?,
                    worktree_base: row.get(2)?,
                    model: row.get(3)?,
                    effort: row.get(4)?,
                    outcome: row.get(5)?,
                    imported: row.get(6)?,
                    port: row.get(7)?,
                    worktree_branch: row.get(8)?,
                    resume_at: row.get(9)?,
                    cut_off: row.get(10)?,
                    start_folder: row.get(11)?,
                })
            },
        )
        .optional()
}

/// Where the next resume continues the conversation from, after a rewind; None resumes at the end.
pub fn set_resume_at(connection: &Connection, id: &str, at: Option<&str>) -> rusqlite::Result<()> {
    connection
        .execute(
            "UPDATE sessions SET resume_at = ?2, cut_off = NULL WHERE id = ?1",
            (id, at),
        )
        .map(drop)
}

pub fn title(connection: &Connection, id: &str) -> rusqlite::Result<Option<String>> {
    connection
        .query_row("SELECT title FROM sessions WHERE id = ?1", [id], |row| {
            row.get(0)
        })
        .optional()
        .map(Option::flatten)
}

#[derive(Debug, PartialEq)]
pub enum Update<'a> {
    Spent {
        id: &'a str,
        result: &'a Value,
    },
    /// A reading while it works, before the result that comes with its tokens.
    Cost {
        id: &'a str,
        usd: f64,
    },
    Ended {
        id: &'a str,
        outcome: Option<&'a str>,
    },
}

pub fn update_for<'a>(kind: &str, payload: &'a Value) -> Option<Update<'a>> {
    let id = payload["sessionId"].as_str()?;
    match kind {
        "session.message" if payload["message"]["type"] == "result" => Some(Update::Spent {
            id,
            result: &payload["message"],
        }),
        "session.spent" => Some(Update::Cost {
            id,
            usd: payload["usd"].as_f64()?,
        }),
        // A session at its limit is known by its cost, so the run itself was only stopped.
        "session.ended" => Some(Update::Ended {
            id,
            outcome: payload["reason"]
                .as_str()
                .map(|reason| if reason == "limit" { "stopped" } else { reason }),
        }),
        _ => None,
    }
}

// Returns whether the update changed something the session list shows.
pub fn apply(connection: &Connection, update: &Update, now: i64) -> rusqlite::Result<bool> {
    match *update {
        Update::Spent { id, result } => {
            spent(connection, id, result)?;
            Ok(false)
        }
        Update::Cost { id, usd } => connection
            .execute(
                "UPDATE sessions SET cost_usd = max(cost_usd, ?2) WHERE id = ?1",
                params![id, usd],
            )
            .map(|_| false),
        Update::Ended { id, outcome } => ended(connection, id, outcome, now),
    }
}

pub fn ended(
    connection: &Connection,
    id: &str,
    outcome: Option<&str>,
    now: i64,
) -> rusqlite::Result<bool> {
    let updated = connection.execute(
        "UPDATE sessions SET outcome = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, outcome, now],
    )?;
    Ok(updated > 0)
}

/// What went away before Claude Code said how a run ended.
#[derive(Debug, Clone, Copy)]
pub enum CutOff {
    Helper,
    Crash,
    Quit,
}

impl CutOff {
    fn name(self) -> &'static str {
        match self {
            Self::Helper => "helper",
            Self::Crash => "crash",
            Self::Quit => "quit",
        }
    }

    fn outcome(self) -> &'static str {
        match self {
            Self::Helper | Self::Crash => "failed",
            Self::Quit => "stopped",
        }
    }
}

// The last activity of these runs is unknown, so they keep their place in the list.
pub fn interrupted(connection: &Connection, by: CutOff) -> rusqlite::Result<Vec<String>> {
    connection
        .prepare(
            "UPDATE sessions SET outcome = ?1, cut_off = ?2
             WHERE outcome IS NULL AND imported = 0 RETURNING id",
        )?
        .query_map([by.outcome(), by.name()], |row| row.get(0))?
        .collect()
}

/// Sessions that were running when Tenhand last closed unexpectedly, until the interface asks.
pub struct Crashed(pub Mutex<Vec<String>>);

#[tauri::command]
pub fn take_crashed_sessions(crashed: State<'_, Crashed>) -> Vec<String> {
    std::mem::take(&mut crashed.0.lock().unwrap())
}

// Each result carries the session's running totals, including turns before a resume.
// A crashed run can report zeros, so a smaller total never replaces a larger one.
fn spent(connection: &Connection, id: &str, result: &Value) -> rusqlite::Result<()> {
    let tokens = |key: &str| -> i64 {
        result["modelUsage"].as_object().map_or(0, |models| {
            models
                .values()
                .filter_map(|model| model[key].as_i64())
                .sum()
        })
    };
    connection.execute(
        "UPDATE sessions SET
             cost_usd = ?2,
             input_tokens = ?3,
             output_tokens = ?4,
             cache_read_tokens = ?5,
             cache_write_tokens = ?6
         WHERE id = ?1 AND ?2 >= cost_usd",
        params![
            id,
            result["total_cost_usd"].as_f64().unwrap_or(0.0),
            tokens("inputTokens"),
            tokens("outputTokens"),
            tokens("cacheReadInputTokens"),
            tokens("cacheCreationInputTokens"),
        ],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::db;

    fn record(
        connection: &Connection,
        kind: &str,
        payload: &Value,
        now: i64,
    ) -> rusqlite::Result<bool> {
        update_for(kind, payload).map_or(Ok(false), |update| apply(connection, &update, now))
    }

    #[derive(Debug, PartialEq)]
    struct Row {
        title: Option<String>,
        folder: Option<String>,
        model: Option<String>,
        effort: Option<String>,
        outcome: Option<String>,
        created_at: i64,
        updated_at: i64,
    }

    fn row(connection: &Connection, id: &str) -> Row {
        connection
            .query_row(
                "SELECT title, folder, model, effort, outcome, created_at, updated_at
                 FROM sessions WHERE id = ?1",
                [id],
                |row| {
                    Ok(Row {
                        title: row.get(0)?,
                        folder: row.get(1)?,
                        model: row.get(2)?,
                        effort: row.get(3)?,
                        outcome: row.get(4)?,
                        created_at: row.get(5)?,
                        updated_at: row.get(6)?,
                    })
                },
            )
            .unwrap()
    }

    fn usage(connection: &Connection, id: &str) -> (f64, [i64; 4]) {
        connection
            .query_row(
                "SELECT cost_usd, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens
                 FROM sessions WHERE id = ?1",
                [id],
                |row| Ok((row.get(0)?, [row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?])),
            )
            .unwrap()
    }

    #[test]
    fn lists_a_session_at_its_limit_until_the_limit_is_raised() {
        let connection = db::in_memory();
        started(&connection, "s1", None, "hi", &Settings::default(), 1).unwrap();
        let limit = |usd: f64| {
            connection
                .execute(
                    "INSERT INTO session_options (session_id, spend_limit) VALUES ('s1', ?1)
                     ON CONFLICT (session_id) DO UPDATE SET spend_limit = excluded.spend_limit",
                    [usd],
                )
                .unwrap();
        };
        limit(5.0);
        let at_limit = || list(&connection).unwrap()[0].limit_reached;
        let spend = |usd: f64| {
            let payload = json!({ "sessionId": "s1", "usd": usd });
            record(&connection, "session.spent", &payload, 2).unwrap();
        };
        spend(4.0);
        assert!(!at_limit());
        spend(5.02);
        let ended = json!({ "sessionId": "s1", "reason": "limit" });
        record(&connection, "session.ended", &ended, 3).unwrap();
        assert!(at_limit());
        assert_eq!(row(&connection, "s1").outcome.as_deref(), Some("stopped"));
        limit(10.0);
        assert!(!at_limit());
    }

    fn result(cost: f64, input: i64) -> Value {
        json!({
            "sessionId": "s1",
            "message": {
                "type": "result",
                "total_cost_usd": cost,
                "modelUsage": {
                    "claude-opus-5-5": {
                        "inputTokens": input, "outputTokens": 30,
                        "cacheReadInputTokens": 400, "cacheCreationInputTokens": 50
                    },
                    "claude-haiku-5-5": {
                        "inputTokens": 5, "outputTokens": 1,
                        "cacheReadInputTokens": 0, "cacheCreationInputTokens": 9
                    }
                }
            }
        })
    }

    const OPUS: Settings = Settings {
        model: Some("opus"),
        effort: Some("high"),
    };

    #[test]
    fn keeps_the_first_worktree_a_session_ran_in() {
        let connection = db::in_memory();
        started(&connection, "s1", Some(r"C:\work"), "Fix it", &OPUS, 100).unwrap();
        set_worktree(
            &connection,
            "s1",
            r"C:\work-wt\fix-it",
            Some("main"),
            Some("fix/it"),
            Some(5174),
        )
        .unwrap();
        set_worktree(&connection, "s1", r"C:\elsewhere", None, None, Some(5175)).unwrap();
        let saved = saved(&connection, "s1").unwrap().unwrap();
        assert_eq!(saved.folder.as_deref(), Some(r"C:\work"));
        assert_eq!(saved.worktree.as_deref(), Some(r"C:\work-wt\fix-it"));
        assert_eq!(saved.worktree_base.as_deref(), Some("main"));
        assert_eq!(saved.port, Some(5174));
        assert_eq!(saved.worktree_branch.as_deref(), Some("fix/it"));
        assert_eq!(
            worktree_ports(&connection).unwrap(),
            [(5174, r"C:\work-wt\fix-it".to_string())]
        );
    }

    #[test]
    fn saves_a_new_session_with_its_settings() {
        let connection = db::in_memory();
        started(
            &connection,
            "s1",
            Some(r"C:\work"),
            "Fix the login bug",
            &OPUS,
            100,
        )
        .unwrap();
        assert_eq!(
            row(&connection, "s1"),
            Row {
                title: Some("Fix the login bug".into()),
                folder: Some(r"C:\work".into()),
                model: Some("opus".into()),
                effort: Some("high".into()),
                outcome: None,
                created_at: 100,
                updated_at: 100,
            }
        );
        assert_eq!(usage(&connection, "s1"), (0.0, [0, 0, 0, 0]));
    }

    #[test]
    fn a_later_prompt_keeps_the_title_and_folder_and_takes_the_new_settings() {
        let connection = db::in_memory();
        started(
            &connection,
            "s1",
            Some(r"C:\work"),
            "Fix the login bug",
            &OPUS,
            100,
        )
        .unwrap();
        record(
            &connection,
            "session.ended",
            &json!({ "sessionId": "s1", "reason": "failed" }),
            150,
        )
        .unwrap();
        started(
            &connection,
            "s1",
            Some(r"C:\other"),
            "Now add a test",
            &Settings::default(),
            250,
        )
        .unwrap();
        assert_eq!(
            row(&connection, "s1"),
            Row {
                title: Some("Fix the login bug".into()),
                folder: Some(r"C:\work".into()),
                model: None,
                effort: None,
                outcome: None,
                created_at: 100,
                updated_at: 250,
            }
        );
    }

    #[test]
    fn follows_settings_switched_mid_run() {
        let connection = db::in_memory();
        started(&connection, "s1", None, "Fix the login bug", &OPUS, 100).unwrap();
        changed(&connection, "s1", Setting::Model, Some("haiku")).unwrap();
        changed(&connection, "s1", Setting::Effort, None).unwrap();
        let saved = row(&connection, "s1");
        assert_eq!(saved.model.as_deref(), Some("haiku"));
        assert_eq!(saved.effort, None);
    }

    #[test]
    fn records_how_a_run_ended() {
        let connection = db::in_memory();
        started(&connection, "s1", None, "Fix the login bug", &OPUS, 100).unwrap();
        record(
            &connection,
            "session.ended",
            &json!({ "sessionId": "s1", "reason": "stopped" }),
            180,
        )
        .unwrap();
        let saved = row(&connection, "s1");
        assert_eq!(saved.outcome.as_deref(), Some("stopped"));
        assert_eq!(saved.updated_at, 180);
    }

    #[test]
    fn rejects_an_unknown_outcome() {
        let connection = db::in_memory();
        started(&connection, "s1", None, "Fix the login bug", &OPUS, 100).unwrap();
        let ended = json!({ "sessionId": "s1", "reason": "exploded" });
        assert!(record(&connection, "session.ended", &ended, 180).is_err());
    }

    #[test]
    fn adds_up_the_tokens_of_every_model() {
        let connection = db::in_memory();
        started(&connection, "s1", None, "Fix the login bug", &OPUS, 100).unwrap();
        record(&connection, "session.message", &result(0.42, 20), 120).unwrap();
        assert_eq!(usage(&connection, "s1"), (0.42, [25, 31, 400, 59]));
    }

    #[test]
    fn keeps_the_larger_total_when_a_crashed_run_reports_less() {
        let connection = db::in_memory();
        started(&connection, "s1", None, "Fix the login bug", &OPUS, 100).unwrap();
        record(&connection, "session.message", &result(0.42, 20), 120).unwrap();
        record(&connection, "session.message", &result(0.0, 0), 130).unwrap();
        assert_eq!(usage(&connection, "s1").0, 0.42);
        record(&connection, "session.message", &result(0.5, 90), 140).unwrap();
        assert_eq!(usage(&connection, "s1"), (0.5, [95, 31, 400, 59]));
    }

    #[test]
    fn ignores_other_events() {
        let connection = db::in_memory();
        started(&connection, "s1", None, "Fix the login bug", &OPUS, 100).unwrap();
        let text = json!({ "sessionId": "s1", "message": { "type": "assistant" } });
        assert!(!record(&connection, "session.message", &text, 120).unwrap());
        assert!(!record(&connection, "sidecar.ready", &json!({ "pid": 1 }), 120).unwrap());
        assert_eq!(row(&connection, "s1").updated_at, 100);
        assert_eq!(usage(&connection, "s1").0, 0.0);
    }

    #[test]
    fn reads_back_what_a_session_was_saved_with() {
        let connection = db::in_memory();
        started(
            &connection,
            "s1",
            Some(r"C:\work"),
            "Fix the login bug",
            &OPUS,
            100,
        )
        .unwrap();
        let ended_run = json!({ "sessionId": "s1", "reason": "stopped" });
        record(&connection, "session.ended", &ended_run, 150).unwrap();
        assert_eq!(
            saved(&connection, "s1").unwrap(),
            Some(Saved {
                folder: Some(r"C:\work".into()),
                worktree: None,
                worktree_base: None,
                worktree_branch: None,
                port: None,
                model: Some("opus".into()),
                effort: Some("high".into()),
                outcome: Some("stopped".into()),
                imported: false,
                resume_at: None,
                cut_off: None,
                start_folder: None,
            })
        );
        assert_eq!(saved(&connection, "unknown").unwrap(), None);
    }

    #[test]
    fn picks_out_only_the_events_it_saves() {
        let text = json!({ "sessionId": "s1", "message": { "type": "assistant" } });
        assert_eq!(update_for("session.message", &text), None);
        assert_eq!(update_for("sidecar.ready", &json!({ "pid": 1 })), None);
        assert_eq!(
            update_for("session.ended", &json!({ "reason": "failed" })),
            None
        );

        let spent = result(0.42, 20);
        assert_eq!(
            update_for("session.message", &spent),
            Some(Update::Spent {
                id: "s1",
                result: &spent["message"]
            })
        );
        let stopped = json!({ "sessionId": "s1", "reason": "stopped" });
        assert_eq!(
            update_for("session.ended", &stopped),
            Some(Update::Ended {
                id: "s1",
                outcome: Some("stopped")
            })
        );
    }

    #[test]
    fn a_resumed_run_that_never_started_is_marked_failed() {
        let connection = db::in_memory();
        started(&connection, "s1", None, "Fix the login bug", &OPUS, 100).unwrap();
        let ended_run = json!({ "sessionId": "s1", "reason": "completed" });
        record(&connection, "session.ended", &ended_run, 150).unwrap();
        started(&connection, "s1", None, "Now add a test", &OPUS, 200).unwrap();
        assert!(ended(&connection, "s1", Some("failed"), 210).unwrap());
        let saved = row(&connection, "s1");
        assert_eq!(saved.outcome.as_deref(), Some("failed"));
        assert_eq!(saved.updated_at, 210);
    }

    #[test]
    fn only_an_ended_run_changes_the_list() {
        let connection = db::in_memory();
        started(&connection, "s1", None, "Fix the login bug", &OPUS, 100).unwrap();
        assert!(!record(&connection, "session.message", &result(0.42, 20), 120).unwrap());
        let ended = |id: &str| json!({ "sessionId": id, "reason": "completed" });
        assert!(record(&connection, "session.ended", &ended("s1"), 130).unwrap());
        assert!(!record(&connection, "session.ended", &ended("unknown"), 130).unwrap());
    }

    #[test]
    fn lists_the_latest_session_first() {
        let connection = db::in_memory();
        started(
            &connection,
            "old",
            Some(r"C:\work"),
            "Fix the login bug",
            &OPUS,
            100,
        )
        .unwrap();
        started(&connection, "new", None, "Fix the login bug", &OPUS, 200).unwrap();
        let ended = json!({ "sessionId": "old", "reason": "failed" });
        record(&connection, "session.ended", &ended, 300).unwrap();
        started(&connection, "newest", None, "Fix the login bug", &OPUS, 250).unwrap();

        assert_eq!(
            list(&connection).unwrap(),
            [
                Summary {
                    id: "old".into(),
                    title: Some("Fix the login bug".into()),
                    folder: Some(r"C:\work".into()),
                    worktree: None,
                    branch: None,
                    parent: None,
                    port: None,
                    outcome: Some("failed".into()),
                    limit_reached: false,
                    pinned: false,
                    unread: false,
                    group: None,
                    archived_at: None,
                    picked_up_at: Some(100),
                    created_at: 100,
                    updated_at: 300,
                    cost_usd: 0.0,
                    on_board: false,
                },
                Summary {
                    id: "newest".into(),
                    title: Some("Fix the login bug".into()),
                    folder: None,
                    worktree: None,
                    branch: None,
                    parent: None,
                    port: None,
                    outcome: None,
                    limit_reached: false,
                    pinned: false,
                    unread: false,
                    group: None,
                    archived_at: None,
                    picked_up_at: Some(250),
                    created_at: 250,
                    updated_at: 250,
                    cost_usd: 0.0,
                    on_board: false,
                },
                Summary {
                    id: "new".into(),
                    title: Some("Fix the login bug".into()),
                    folder: None,
                    worktree: None,
                    branch: None,
                    parent: None,
                    port: None,
                    outcome: None,
                    limit_reached: false,
                    pinned: false,
                    unread: false,
                    group: None,
                    archived_at: None,
                    picked_up_at: Some(200),
                    created_at: 200,
                    updated_at: 200,
                    cost_usd: 0.0,
                    on_board: false,
                },
            ]
        );
    }
}

#[cfg(test)]
mod manage_tests {
    use super::*;
    use crate::db;

    fn ids(connection: &Connection) -> Vec<String> {
        list(connection)
            .unwrap()
            .into_iter()
            .map(|summary| summary.id)
            .collect()
    }

    #[test]
    fn a_new_name_stays_through_later_prompts_and_keeps_the_place_in_the_list() {
        let connection = db::in_memory();
        started(&connection, "s1", None, "Fix it", &Settings::default(), 100).unwrap();
        started(&connection, "s2", None, "Add it", &Settings::default(), 200).unwrap();
        assert!(rename(&connection, "s1", "Login bug").unwrap());
        assert_eq!(ids(&connection), ["s2", "s1"]);
        started(
            &connection,
            "s1",
            None,
            "And more",
            &Settings::default(),
            300,
        )
        .unwrap();
        assert_eq!(
            list(&connection).unwrap()[0].title.as_deref(),
            Some("Login bug")
        );
        assert!(!rename(&connection, "unknown", "Login bug").unwrap());
    }

    #[test]
    fn an_unread_mark_stays_until_it_is_taken_away() {
        let connection = db::in_memory();
        started(&connection, "s1", None, "Fix it", &Settings::default(), 100).unwrap();
        let unread = || list(&connection).unwrap()[0].unread;
        assert!(!unread());
        assert!(set_unread(&connection, "s1", true).unwrap());
        assert!(!set_unread(&connection, "s1", true).unwrap());
        started(&connection, "s1", None, "Go on", &Settings::default(), 200).unwrap();
        assert!(unread());
        assert!(set_unread(&connection, "s1", false).unwrap());
        assert!(!unread());
        assert!(!set_unread(&connection, "gone", true).unwrap());
        assert_eq!(list(&connection).unwrap()[0].updated_at, 200);
    }

    #[test]
    fn pinned_sessions_come_first() {
        let connection = db::in_memory();
        for (id, at) in [("a", 100), ("b", 200), ("c", 300)] {
            started(&connection, id, None, "Fix it", &Settings::default(), at).unwrap();
        }
        assert!(pin(&connection, "a", true).unwrap());
        assert_eq!(ids(&connection), ["a", "c", "b"]);
        assert!(list(&connection).unwrap()[0].pinned);
        pin(&connection, "a", false).unwrap();
        assert_eq!(ids(&connection), ["c", "b", "a"]);
        assert!(!pin(&connection, "unknown", true).unwrap());
    }

    #[test]
    fn deletes_a_session() {
        let connection = db::in_memory();
        started(&connection, "a", None, "Fix it", &Settings::default(), 100).unwrap();
        started(&connection, "b", None, "Fix it", &Settings::default(), 200).unwrap();
        assert!(delete(&connection, "a").unwrap());
        assert!(!delete(&connection, "a").unwrap());
        assert_eq!(ids(&connection), ["b"]);
    }

    #[test]
    fn marks_only_unfinished_runs_as_interrupted() {
        let mut connection = db::in_memory();
        started(
            &connection,
            "cut",
            None,
            "Fix it",
            &Settings::default(),
            100,
        )
        .unwrap();
        started(
            &connection,
            "done",
            None,
            "Fix it",
            &Settings::default(),
            100,
        )
        .unwrap();
        ended(&connection, "done", Some("completed"), 150).unwrap();
        import(
            &mut connection,
            &[Found {
                session_id: "found".into(),
                summary: "From a terminal".into(),
                custom_title: None,
                cwd: Some(r"C:\work".into()),
                created_at: None,
                last_modified: 120,
                spawned: false,
                parent: None,
            }],
            Path::new(r"C:\scratch"),
        )
        .unwrap();

        let outcome = |id: &str| saved(&connection, id).unwrap().unwrap().outcome;
        assert_eq!(interrupted(&connection, CutOff::Crash).unwrap(), ["cut"]);
        assert_eq!(outcome("cut").as_deref(), Some("failed"));
        assert_eq!(outcome("done").as_deref(), Some("completed"));
        assert_eq!(outcome("found"), None);
        let cut = list(&connection)
            .unwrap()
            .into_iter()
            .find(|s| s.id == "cut");
        assert_eq!(cut.unwrap().updated_at, 100);
        assert!(interrupted(&connection, CutOff::Crash).unwrap().is_empty());
    }

    #[test]
    fn remembers_what_cut_a_run_off_until_it_goes_on() {
        let connection = db::in_memory();
        let start =
            || started(&connection, "s1", None, "Fix it", &Settings::default(), 100).unwrap();
        let state = || {
            let saved = saved(&connection, "s1").unwrap().unwrap();
            (saved.outcome, saved.cut_off)
        };
        for (by, outcome, cut_off) in [
            (CutOff::Helper, "failed", "helper"),
            (CutOff::Crash, "failed", "crash"),
            (CutOff::Quit, "stopped", "quit"),
        ] {
            start();
            interrupted(&connection, by).unwrap();
            assert_eq!(state(), (Some(outcome.into()), Some(cut_off.into())));
        }
        start();
        assert_eq!(state(), (None, None));
        ended(&connection, "s1", Some("completed"), 150).unwrap();
        assert_eq!(state(), (Some("completed".into()), None));
    }

    #[test]
    fn a_rewind_leaves_nothing_to_go_on_with() {
        let connection = db::in_memory();
        started(&connection, "s1", None, "Fix it", &Settings::default(), 100).unwrap();
        interrupted(&connection, CutOff::Crash).unwrap();
        set_resume_at(&connection, "s1", Some("entry")).unwrap();
        assert_eq!(saved(&connection, "s1").unwrap().unwrap().cut_off, None);
    }

    #[test]
    fn tidies_a_typed_name() {
        assert_eq!(name_from("  Login \n bug "), Some("Login bug".into()));
        assert_eq!(name_from(" \t"), None);
        assert_eq!(
            name_from(&"x".repeat(200)).unwrap().chars().count(),
            NAME_LENGTH
        );
    }
}

#[cfg(test)]
mod import_tests {
    use super::*;
    use crate::db;

    const SCRATCH: &str = r"C:\Users\me\AppData\Local\dev.tenhand.app\scratch";

    fn found(id: &str, custom_title: Option<&str>, cwd: Option<&str>) -> Found {
        Found {
            session_id: id.into(),
            summary: "Fix the login bug\nIt fails on Safari.".into(),
            custom_title: custom_title.map(Into::into),
            cwd: cwd.map(Into::into),
            created_at: Some(100),
            last_modified: 500,
            spawned: false,
            parent: None,
        }
    }

    fn spawned(id: &str) -> Found {
        Found {
            spawned: true,
            ..found(id, None, Some(r"C:\work"))
        }
    }

    fn import_all(connection: &mut Connection, sessions: &[Found]) -> bool {
        import(connection, sessions, Path::new(SCRATCH)).unwrap()
    }

    #[test]
    fn adds_claude_code_sessions_with_their_folder_and_times() {
        let mut connection = db::in_memory();
        assert!(import_all(
            &mut connection,
            &[found("a", None, Some(r"C:\work"))]
        ));
        let summary = list(&connection).unwrap().remove(0);
        assert_eq!(summary.title.as_deref(), Some("Fix the login bug"));
        assert_eq!(summary.folder.as_deref(), Some(r"C:\work"));
        assert_eq!(summary.updated_at, 500);
        assert_eq!(saved(&connection, "a").unwrap().unwrap().model, None);
    }

    #[test]
    fn prefers_a_name_given_with_rename() {
        let mut connection = db::in_memory();
        import_all(
            &mut connection,
            &[found("a", Some("Login"), Some(r"C:\work"))],
        );
        assert_eq!(
            list(&connection).unwrap()[0].title.as_deref(),
            Some("Login")
        );
    }

    #[test]
    fn a_scratch_folder_is_saved_as_no_folder() {
        let mut connection = db::in_memory();
        let cwd = format!(r"{SCRATCH}\a");
        import_all(&mut connection, &[found("a", None, Some(&cwd))]);
        assert_eq!(list(&connection).unwrap()[0].folder, None);
    }

    #[test]
    fn leaves_out_runs_another_session_started() {
        let mut connection = db::in_memory();
        assert!(!import_all(&mut connection, &[spawned("probe")]));
        assert!(list(&connection).unwrap().is_empty());
    }

    #[test]
    fn a_deleted_session_stays_deleted_while_its_transcript_remains() {
        let mut connection = db::in_memory();
        import_all(&mut connection, &[found("a", None, Some(r"C:\work"))]);
        assert!(delete(&connection, "a").unwrap());
        assert!(!import_all(
            &mut connection,
            &[found("a", None, Some(r"C:\work"))]
        ));
        assert!(list(&connection).unwrap().is_empty());
    }

    #[test]
    fn removes_an_imported_run_another_session_started() {
        let mut connection = db::in_memory();
        import_all(&mut connection, &[found("probe", None, Some(r"C:\work"))]);
        assert!(import_all(&mut connection, &[spawned("probe")]));
        assert!(list(&connection).unwrap().is_empty());
    }

    #[test]
    fn keeps_a_started_run_once_it_was_continued_here() {
        let mut connection = db::in_memory();
        import_all(&mut connection, &[found("probe", None, Some(r"C:\work"))]);
        started(
            &connection,
            "probe",
            None,
            "Go on",
            &Settings::default(),
            600,
        )
        .unwrap();
        assert!(!import_all(&mut connection, &[spawned("probe")]));
        assert_eq!(list(&connection).unwrap().len(), 1);
    }

    #[test]
    fn skips_a_session_without_a_folder() {
        let mut connection = db::in_memory();
        assert!(!import_all(&mut connection, &[found("a", None, None)]));
        assert!(list(&connection).unwrap().is_empty());
    }

    #[test]
    fn a_saved_session_keeps_its_place_and_follows_only_a_new_name() {
        let mut connection = db::in_memory();
        started(
            &connection,
            "a",
            Some(r"C:\work"),
            "Hi",
            &Settings::default(),
            200,
        )
        .unwrap();
        assert!(!import_all(
            &mut connection,
            &[found("a", None, Some(r"C:\other"))]
        ));
        assert!(import_all(
            &mut connection,
            &[found("a", Some("Login"), Some(r"C:\other"))]
        ));
        assert!(!import_all(
            &mut connection,
            &[found("a", Some("Login"), Some(r"C:\other"))]
        ));
        let summary = list(&connection).unwrap().remove(0);
        assert_eq!(summary.title.as_deref(), Some("Login"));
        assert_eq!(summary.folder.as_deref(), Some(r"C:\work"));
        assert_eq!(summary.updated_at, 200);
    }

    #[test]
    fn an_imported_session_is_marked_until_it_runs_in_tenhand() {
        let mut connection = db::in_memory();
        started(&connection, "own", None, "Hi", &Settings::default(), 100).unwrap();
        import_all(
            &mut connection,
            &[
                found("a", None, Some(r"C:\work")),
                found("own", None, Some(r"C:\work")),
            ],
        );
        let imported =
            |connection: &Connection, id: &str| saved(connection, id).unwrap().unwrap().imported;
        assert!(imported(&connection, "a"));
        assert!(!imported(&connection, "own"));
        started(&connection, "a", None, "Go on", &Settings::default(), 600).unwrap();
        assert!(!imported(&connection, "a"));
    }

    const GONE: &str = r"C:\work\app\.claude\worktrees\gone-fox-1";

    #[test]
    fn a_session_in_a_worktree_joins_its_project_and_keeps_its_parent() {
        let mut connection = db::in_memory();
        let child = || Found {
            parent: Some("lead".into()),
            ..found("a", None, Some(GONE))
        };
        assert!(import_all(&mut connection, &[child()]));
        assert!(!import_all(&mut connection, &[child()]));
        let summary = list(&connection).unwrap().remove(0);
        assert_eq!(summary.folder.as_deref(), Some(r"C:\work\app"));
        assert_eq!(summary.worktree.as_deref(), Some(GONE));
        assert_eq!(summary.parent.as_deref(), Some("lead"));
    }

    #[test]
    fn moves_a_session_imported_before_worktrees_were_known() {
        let mut connection = db::in_memory();
        let insert = |id: &str, imported: bool| {
            connection
                .execute(
                    "INSERT INTO sessions (id, title, folder, created_at, updated_at, imported)
                     VALUES (?1, 'Kept', ?2, 1, 300, ?3)",
                    params![id, GONE, imported],
                )
                .unwrap();
        };
        insert("old", true);
        insert("own", false);
        let again = [
            found("old", None, Some(GONE)),
            found("own", None, Some(GONE)),
        ];
        assert!(import_all(&mut connection, &again));
        assert!(!import_all(&mut connection, &again));
        let old = saved(&connection, "old").unwrap().unwrap();
        assert_eq!(old.folder.as_deref(), Some(r"C:\work\app"));
        assert_eq!(old.worktree.as_deref(), Some(GONE));
        let own = saved(&connection, "own").unwrap().unwrap();
        assert_eq!(own.folder.as_deref(), Some(GONE));
        assert!(
            list(&connection)
                .unwrap()
                .iter()
                .all(|s| s.updated_at == 300)
        );
    }

    #[test]
    fn reads_what_the_sidecar_sends() {
        let found: Vec<Found> = serde_json::from_value(serde_json::json!([{
            "sessionId": "a", "summary": "Fix it", "cwd": r"C:\work", "lastModified": 500
        }]))
        .unwrap();
        assert_eq!(found[0].created_at, None);
        assert_eq!(found[0].custom_title, None);
        assert!(!found[0].spawned);
    }
}

#[cfg(test)]
mod title_tests {
    use super::*;
    use crate::db;

    #[test]
    fn uses_the_first_line_of_the_prompt() {
        assert_eq!(
            title_from("\n  Fix the  login\tbug  \nIt fails on Safari."),
            Some("Fix the login bug".into())
        );
    }

    #[test]
    fn cuts_a_long_line_at_a_word() {
        let title = title_from(
            "Refactor the permission prompt so that editing a tool's input keeps the original, too",
        )
        .unwrap();
        assert_eq!(
            title,
            "Refactor the permission prompt so that editing a tool's…"
        );
        assert!(title.chars().count() <= TITLE_LENGTH + 1);
    }

    #[test]
    fn cuts_one_long_word_where_it_has_to() {
        let title = title_from(&"x".repeat(100)).unwrap();
        assert_eq!(title, format!("{}…", "x".repeat(TITLE_LENGTH)));
    }

    #[test]
    fn has_no_title_for_a_blank_prompt() {
        assert_eq!(title_from(" \n\t"), None);
    }

    #[test]
    fn a_session_saved_without_a_title_gets_one_from_its_next_prompt() {
        let connection = db::in_memory();
        started(&connection, "s1", None, "  ", &Settings::default(), 100).unwrap();
        started(&connection, "s1", None, "Fix it", &Settings::default(), 200).unwrap();
        let summary = list(&connection).unwrap().remove(0);
        assert_eq!(summary.title.as_deref(), Some("Fix it"));
    }
}
