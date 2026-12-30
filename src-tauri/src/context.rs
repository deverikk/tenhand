//! What fills each session's context window, as last read, and the connectors turned off in it.

use std::{
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use crate::{
    db::{self, Database},
    sessions,
    sidecar::{Command, Sidecar},
    start_folder,
};

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Context {
    reading: Option<Value>,
    read_at: Option<i64>,
    off: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadRequest {
    session_id: String,
    cwd: Option<String>,
    resume: bool,
    model: Option<String>,
    reconnect: Option<String>,
}

#[tauri::command(async)]
pub fn session_context(
    session_id: String,
    database: State<'_, Database>,
) -> Result<Context, String> {
    saved(&database.lock(), &session_id)
        .map_err(|error| format!("Couldn't load what fills this session: {error}"))
}

#[derive(Debug, PartialEq, Serialize)]
pub struct InstructionFacts {
    modified: Option<u64>,
    /// How many notes Claude keeps next to its index of them.
    notes: usize,
}

#[tauri::command(async)]
pub fn instruction_facts(paths: Vec<PathBuf>) -> Vec<InstructionFacts> {
    paths.iter().map(|path| facts_of(path)).collect()
}

fn facts_of(path: &Path) -> InstructionFacts {
    let modified = std::fs::metadata(path)
        .and_then(|file| file.modified())
        .ok();
    let is_note = |other: &Path| {
        other.extension().is_some_and(|kind| kind == "md") && other.file_name() != path.file_name()
    };
    InstructionFacts {
        modified: modified
            .and_then(|at| at.duration_since(UNIX_EPOCH).ok())
            .map(|at| at.as_millis() as u64),
        notes: path
            .parent()
            .filter(|_| path.file_name().is_some_and(|name| name == "MEMORY.md"))
            .and_then(|folder| std::fs::read_dir(folder).ok())
            .map_or(0, |files| {
                files.flatten().filter(|file| is_note(&file.path())).count()
            }),
    }
}

/// The answer comes back as a session.context event.
#[tauri::command(async)]
pub fn read_context(
    request: ReadRequest,
    app: AppHandle,
    sidecar: State<'_, Sidecar>,
    database: State<'_, Database>,
) -> Result<(), String> {
    let ReadRequest {
        session_id,
        cwd,
        resume,
        model,
        reconnect,
    } = request;
    let cwd = match cwd {
        Some(cwd) => cwd,
        None => app
            .path()
            .home_dir()
            .map_err(|error| error.to_string())?
            .display()
            .to_string(),
    };
    let (mut without_connectors, resume_at, start) = {
        let connection = database.lock();
        let saved = sessions::saved(&connection, &session_id)
            .map_err(|error| format!("Couldn't read this session: {error}"))?;
        let (resume_at, start) = match saved {
            Some(saved) => (saved.resume_at, saved.start_folder),
            None => (
                None,
                start_folder::of_project(&connection, Path::new(&cwd))
                    .map_err(|error| format!("Couldn't read this project's settings: {error}"))?,
            ),
        };
        (connectors_off(&connection, &session_id), resume_at, start)
    };
    let start = start_folder::still_there(start)?;
    let work = Path::new(&cwd);
    let folder = start.as_deref().map_or(work, Path::new);
    let held_back = crate::connectors::held_back(&app, folder);
    let keys = crate::project_settings::for_session(&app, work, folder);
    without_connectors.extend(held_back);
    let account = crate::accounts::of_session(&app, &session_id)?;
    sidecar.send_as(
        &account,
        &Command::ContextRead {
            session_id,
            cwd: folder.display().to_string(),
            resume,
            resume_at,
            model,
            without_connectors,
            keys,
            reconnect,
        },
    )
}

/// Counts from the session's next message on.
#[tauri::command(async)]
pub fn turn_connector(
    session_id: String,
    name: String,
    on: bool,
    database: State<'_, Database>,
) -> Result<Vec<String>, String> {
    turn(&database.lock(), &session_id, &name, on)
        .map_err(|error| format!("Couldn't change {name} for this session: {error}"))
}

pub fn connectors_off(connection: &Connection, session_id: &str) -> Vec<String> {
    saved(connection, session_id).unwrap_or_default().off
}

pub fn record(app: &AppHandle, payload: &Value) {
    let Some(id) = payload["sessionId"].as_str() else {
        return;
    };
    let stored = store(
        &app.state::<Database>().lock(),
        id,
        &payload["reading"],
        db::now(),
    );
    if let Err(error) = stored {
        log_error!("[context] could not save the reading of {id}: {error}");
    }
}

fn saved(connection: &Connection, id: &str) -> rusqlite::Result<Context> {
    connection
        .query_row(
            "SELECT reading, read_at, off FROM session_context WHERE session_id = ?1",
            [id],
            |row| {
                let reading: Option<String> = row.get(0)?;
                let off: String = row.get(2)?;
                Ok(Context {
                    reading: reading.and_then(|text| serde_json::from_str(&text).ok()),
                    read_at: row.get(1)?,
                    off: serde_json::from_str(&off).unwrap_or_default(),
                })
            },
        )
        .optional()
        .map(Option::unwrap_or_default)
}

// A session that hasn't started has nothing worth keeping, and may never start.
fn store(connection: &Connection, id: &str, reading: &Value, now: i64) -> rusqlite::Result<()> {
    connection
        .execute(
            "INSERT INTO session_context (session_id, reading, read_at)
             SELECT id, ?2, ?3 FROM sessions WHERE id = ?1
             ON CONFLICT (session_id) DO UPDATE SET
                 reading = excluded.reading, read_at = excluded.read_at",
            params![id, reading.to_string(), now],
        )
        .map(drop)
}

fn turn(connection: &Connection, id: &str, name: &str, on: bool) -> rusqlite::Result<Vec<String>> {
    let mut off = saved(connection, id)?.off;
    off.retain(|other| other != name);
    if !on {
        off.push(name.into());
    }
    connection.execute(
        "INSERT INTO session_context (session_id, off) VALUES (?1, ?2)
         ON CONFLICT (session_id) DO UPDATE SET off = excluded.off",
        params![id, serde_json::json!(off).to_string()],
    )?;
    Ok(off)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn with_session() -> Connection {
        let connection = db::in_memory();
        sessions::started(
            &connection,
            "s1",
            None,
            "Hi",
            &sessions::Settings::default(),
            1,
        )
        .unwrap();
        connection
    }

    #[test]
    fn counts_the_notes_next_to_their_index() {
        let folder = std::env::temp_dir().join(format!("tenhand-notes-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        for name in ["MEMORY.md", "one.md", "two.md", "other.txt"] {
            std::fs::write(folder.join(name), "x").unwrap();
        }
        let index = facts_of(&folder.join("MEMORY.md"));
        let note = facts_of(&folder.join("one.md"));
        let missing = facts_of(&folder.join("gone.md"));
        std::fs::remove_dir_all(&folder).unwrap();
        assert_eq!(index.notes, 2);
        assert!(index.modified.is_some());
        assert_eq!(note.notes, 0);
        assert_eq!(missing.modified, None);
    }

    #[test]
    fn keeps_the_latest_reading_next_to_the_connectors_turned_off() {
        let connection = with_session();
        assert_eq!(
            turn(&connection, "s1", "Linear", false).unwrap(),
            ["Linear"]
        );
        store(&connection, "s1", &json!({ "used": 1 }), 10).unwrap();
        store(&connection, "s1", &json!({ "used": 2 }), 20).unwrap();
        assert_eq!(
            saved(&connection, "s1").unwrap(),
            Context {
                reading: Some(json!({ "used": 2 })),
                read_at: Some(20),
                off: vec!["Linear".into()],
            }
        );
        assert!(turn(&connection, "s1", "Linear", true).unwrap().is_empty());
    }

    #[test]
    fn keeps_no_reading_of_a_session_that_never_started() {
        let connection = with_session();
        store(&connection, "s2", &json!({}), 10).unwrap();
        assert_eq!(saved(&connection, "s2").unwrap(), Context::default());
    }

    #[test]
    fn forgets_a_deleted_session() {
        let connection = with_session();
        turn(&connection, "s1", "Linear", false).unwrap();
        sessions::delete(&connection, "s1").unwrap();
        assert!(connectors_off(&connection, "s1").is_empty());
    }
}
