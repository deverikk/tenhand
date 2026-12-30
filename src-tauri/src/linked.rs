//! Sessions that another session started, and whether that one still waits to hear how they went.

use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::{db::Database, sidecar::SessionMode};

const MOST: usize = 8;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewLink {
    session_id: String,
    title: String,
    prompt: String,
    branch: Option<String>,
    /// The permission mode it starts in.
    mode: SessionMode,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    starter: String,
    #[serde(flatten)]
    session: NewLink,
    /// It waits for others to end before it starts.
    waiting: bool,
    /// The starter gets a note when it is done with what was asked.
    owed: bool,
}

#[tauri::command(async)]
pub fn linked_sessions(database: State<'_, Database>) -> Result<Vec<Link>, String> {
    list(&database.lock()).map_err(|error| format!("Couldn't read the started sessions: {error}"))
}

#[tauri::command(async)]
pub fn link_sessions(
    starter: String,
    sessions: Vec<NewLink>,
    database: State<'_, Database>,
) -> Result<(), String> {
    link(&mut database.lock(), &starter, &sessions, crate::db::now())
}

/// Leaves out what isn't given.
#[tauri::command(async)]
pub fn update_link(
    session_id: String,
    waiting: Option<bool>,
    owed: Option<bool>,
    database: State<'_, Database>,
) -> Result<(), String> {
    update(&database.lock(), &session_id, waiting, owed)
        .map_err(|error| format!("Couldn't save the started session: {error}"))
}

/// Forgets the ones that never got to be a session.
#[tauri::command(async)]
pub fn unlink_sessions(
    session_ids: Vec<String>,
    database: State<'_, Database>,
) -> Result<(), String> {
    unlink(&mut database.lock(), &session_ids)
        .map_err(|error| format!("Couldn't forget the waiting sessions: {error}"))
}

/// Only sessions the user started may start others.
pub fn may_start(connection: &Connection, session_id: &str) -> bool {
    connection
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM linked_sessions WHERE session_id = ?1)
                 OR EXISTS (SELECT 1 FROM loop_sessions WHERE session_id = ?1)",
            [session_id],
            |row| row.get::<_, bool>(0),
        )
        .is_ok_and(|started| !started)
}

fn list(connection: &Connection) -> rusqlite::Result<Vec<Link>> {
    connection
        .prepare(
            "SELECT starter, session_id, title, prompt, branch, mode, waiting, owed
             FROM linked_sessions ORDER BY created_at, rowid",
        )?
        .query_map([], |row| {
            Ok(Link {
                starter: row.get(0)?,
                session: NewLink {
                    session_id: row.get(1)?,
                    title: row.get(2)?,
                    prompt: row.get(3)?,
                    branch: row.get(4)?,
                    mode: mode_from(&row.get::<_, String>(5)?),
                },
                waiting: row.get(6)?,
                owed: row.get(7)?,
            })
        })?
        .collect()
}

fn mode_from(name: &str) -> SessionMode {
    serde_json::from_value(name.into()).unwrap_or(SessionMode::Default)
}

fn link(
    connection: &mut Connection,
    starter: &str,
    sessions: &[NewLink],
    now: i64,
) -> Result<(), String> {
    if !may_start(connection, starter) {
        return Err(
            "This session was started by another session or a loop, so it can't start others."
                .into(),
        );
    }
    if sessions.is_empty() || sessions.len() > MOST {
        return Err(format!("Start 1 to {MOST} sessions at a time."));
    }
    save(connection, starter, sessions, now)
        .map_err(|error| format!("Couldn't save the sessions to start: {error}"))
}

fn save(
    connection: &mut Connection,
    starter: &str,
    sessions: &[NewLink],
    now: i64,
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    for session in sessions {
        transaction.execute(
            "INSERT INTO linked_sessions (session_id, starter, title, prompt, branch, mode, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                session.session_id,
                starter,
                session.title,
                session.prompt,
                session.branch,
                crate::sidecar::wire_name(session.mode),
                now
            ],
        )?;
    }
    transaction.commit()
}

fn update(
    connection: &Connection,
    session_id: &str,
    waiting: Option<bool>,
    owed: Option<bool>,
) -> rusqlite::Result<()> {
    connection
        .execute(
            "UPDATE linked_sessions SET waiting = coalesce(?2, waiting), owed = coalesce(?3, owed)
             WHERE session_id = ?1",
            params![session_id, waiting, owed],
        )
        .map(drop)
}

fn unlink(connection: &mut Connection, session_ids: &[String]) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    for id in session_ids {
        transaction.execute(
            "DELETE FROM linked_sessions
             WHERE session_id = ?1 AND NOT EXISTS (SELECT 1 FROM sessions WHERE id = ?1)",
            [id],
        )?;
    }
    transaction.commit()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        archive, db,
        sessions::{self, Settings},
    };

    fn new(id: &str) -> NewLink {
        NewLink {
            session_id: id.into(),
            title: format!("Work {id}"),
            prompt: "Move the pages".into(),
            branch: None,
            mode: SessionMode::AcceptEdits,
        }
    }

    fn start(connection: &Connection, id: &str) {
        let settings = Settings {
            model: None,
            effort: None,
        };
        sessions::started(connection, id, None, "Move the pages", &settings, 1).unwrap();
    }

    fn with_starter() -> Connection {
        let mut connection = db::in_memory();
        start(&connection, "starter");
        link(&mut connection, "starter", &[new("a"), new("b")], 5).unwrap();
        connection
    }

    fn kept(connection: &Connection) -> Vec<(String, bool, bool)> {
        list(connection)
            .unwrap()
            .into_iter()
            .map(|link| (link.session.session_id, link.waiting, link.owed))
            .collect()
    }

    #[test]
    fn keeps_who_started_them_and_what_is_still_to_do() {
        let connection = with_starter();
        let all = list(&connection).unwrap();
        assert_eq!(all[0].starter, "starter");
        assert_eq!(all[0].session, new("a"));
        update(&connection, "a", Some(false), None).unwrap();
        update(&connection, "b", None, Some(false)).unwrap();
        assert_eq!(
            kept(&connection),
            [("a".into(), false, true), ("b".into(), true, false)]
        );
    }

    #[test]
    fn a_started_session_is_listed_under_its_starter_with_its_own_title() {
        let connection = with_starter();
        start(&connection, "a");
        let saved: (String, String) = connection
            .query_row(
                "SELECT title, parent FROM sessions WHERE id = 'a'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(saved, ("Work a".into(), "starter".into()));
    }

    #[test]
    fn only_sessions_the_user_started_may_start_others() {
        let mut connection = with_starter();
        start(&connection, "a");
        update(&connection, "a", Some(false), None).unwrap();
        sessions::delete(&connection, "starter").unwrap();
        assert!(!may_start(&connection, "a"));
        assert!(link(&mut connection, "a", &[new("c")], 6).is_err());
        assert!(may_start(&connection, "other"));
    }

    #[test]
    fn what_a_loop_started_never_starts_others_even_when_the_loop_is_gone() {
        let connection = db::in_memory();
        connection
            .execute_batch(
                "INSERT INTO loops (id, project, path, key, name) VALUES (1, 'app', 'app', 'tidy', 'Tidy');
                 INSERT INTO loop_passes (loop_id, kind, session_id, at) VALUES (1, 'work', 'l', 1);
                 DELETE FROM loops;",
            )
            .unwrap();
        assert!(!may_start(&connection, "l"));
    }

    #[test]
    fn starts_one_to_eight_at_a_time() {
        let mut connection = db::in_memory();
        assert!(link(&mut connection, "starter", &[], 1).is_err());
        let nine: Vec<_> = (0..9).map(|n| new(&n.to_string())).collect();
        assert!(link(&mut connection, "starter", &nine, 1).is_err());
        assert!(kept(&connection).is_empty());
    }

    #[test]
    fn nothing_starts_for_a_starter_that_is_gone_and_it_hears_nothing() {
        for archived in [true, false] {
            let connection = with_starter();
            start(&connection, "a");
            update(&connection, "a", Some(false), None).unwrap();
            if archived {
                archive::archive(&connection, &["starter".into()], false, 9).unwrap();
            } else {
                sessions::delete(&connection, "starter").unwrap();
            }
            assert_eq!(kept(&connection), [("a".into(), false, false)]);
        }
    }

    #[test]
    fn forgets_only_what_never_became_a_session() {
        let mut connection = with_starter();
        start(&connection, "a");
        unlink(&mut connection, &["a".into(), "b".into()]).unwrap();
        assert_eq!(kept(&connection).len(), 1);
        sessions::delete(&connection, "a").unwrap();
        assert!(kept(&connection).is_empty());
    }
}
