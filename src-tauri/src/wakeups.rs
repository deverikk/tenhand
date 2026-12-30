//! When sessions asked to be woken again. Claude Code forgets it once its process ends, so it is kept here.

use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::Database;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Wakeup {
    id: String,
    at: i64,
    prompt: String,
    reason: String,
    /// Set for a job that comes back at fixed times.
    cron: Option<String>,
    /// When such a job ends by itself.
    ends: Option<i64>,
    /// The permission mode the session goes on with.
    mode: Option<String>,
    /// Why the session couldn't be woken.
    problem: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sleeping {
    session_id: String,
    wakeups: Vec<Wakeup>,
}

#[tauri::command(async)]
pub fn list_wakeups(database: State<'_, Database>) -> Result<Vec<Sleeping>, String> {
    list(&database.lock()).map_err(|error| format!("Couldn't read when sessions wake up: {error}"))
}

#[tauri::command(async)]
pub fn save_wakeups(
    session_id: String,
    wakeups: Vec<Wakeup>,
    database: State<'_, Database>,
) -> Result<(), String> {
    save(&mut database.lock(), &session_id, &wakeups)
        .map_err(|error| format!("Couldn't save when the session wakes up: {error}"))
}

fn list(connection: &Connection) -> rusqlite::Result<Vec<Sleeping>> {
    let mut statement = connection.prepare(
        "SELECT session_id, id, at, prompt, reason, cron, ends, mode, problem FROM wakeups
         ORDER BY session_id, at, id",
    )?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            Wakeup {
                id: row.get(1)?,
                at: row.get(2)?,
                prompt: row.get(3)?,
                reason: row.get(4)?,
                cron: row.get(5)?,
                ends: row.get(6)?,
                mode: row.get(7)?,
                problem: row.get(8)?,
            },
        ))
    })?;
    let mut all: Vec<Sleeping> = Vec::new();
    for row in rows {
        let (session_id, wakeup) = row?;
        match all.last_mut() {
            Some(sleeping) if sleeping.session_id == session_id => sleeping.wakeups.push(wakeup),
            _ => all.push(Sleeping {
                session_id,
                wakeups: vec![wakeup],
            }),
        }
    }
    Ok(all)
}

fn save(connection: &mut Connection, session_id: &str, wakeups: &[Wakeup]) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    transaction.execute("DELETE FROM wakeups WHERE session_id = ?1", [session_id])?;
    for wakeup in wakeups {
        transaction.execute(
            "INSERT INTO wakeups (session_id, id, at, prompt, reason, cron, ends, mode, problem)
             SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9 WHERE EXISTS (SELECT 1 FROM sessions WHERE id = ?1)",
            params![
                session_id,
                wakeup.id,
                wakeup.at,
                wakeup.prompt,
                wakeup.reason,
                wakeup.cron,
                wakeup.ends,
                wakeup.mode,
                wakeup.problem
            ],
        )?;
    }
    transaction.commit()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        db,
        sessions::{self, Settings},
    };

    fn wakeup(id: &str, at: i64) -> Wakeup {
        Wakeup {
            id: id.into(),
            at,
            prompt: "/loop check the build".into(),
            reason: "The build runs".into(),
            cron: None,
            ends: None,
            mode: None,
            problem: None,
        }
    }

    fn with_session(id: &str) -> Connection {
        let connection = db::in_memory();
        let settings = Settings {
            model: None,
            effort: None,
        };
        sessions::started(&connection, id, None, "hi", &settings, 1).unwrap();
        connection
    }

    #[test]
    fn keeps_the_soonest_first_and_replaces_what_was_there() {
        let mut connection = with_session("a");
        save(&mut connection, "a", &[wakeup("x", 1)]).unwrap();
        save(&mut connection, "a", &[wakeup("y", 9), wakeup("z", 5)]).unwrap();
        let all = list(&connection).unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].wakeups, [wakeup("z", 5), wakeup("y", 9)]);
        save(&mut connection, "a", &[]).unwrap();
        assert!(list(&connection).unwrap().is_empty());
    }

    #[test]
    fn a_deleted_session_never_wakes() {
        let mut connection = with_session("a");
        save(&mut connection, "a", &[wakeup("x", 1)]).unwrap();
        connection.execute("DELETE FROM sessions", []).unwrap();
        assert!(list(&connection).unwrap().is_empty());
        save(&mut connection, "a", &[wakeup("x", 1)]).unwrap();
        assert!(list(&connection).unwrap().is_empty());
    }
}
