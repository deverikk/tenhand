//! Messages the user wrote while Claude was working and Claude hasn't read yet. They are kept here
//! so that a crash or closing the app never loses one.

use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::{
    db::Database,
    sidecar::{Command, Sidecar},
};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Queued {
    id: String,
    text: String,
    held: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionQueue {
    session_id: String,
    messages: Vec<Queued>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Waiting {
    pub id: String,
    pub text: String,
}

#[tauri::command(async)]
pub fn list_queues(database: State<'_, Database>) -> Result<Vec<SessionQueue>, String> {
    list(&database.lock()).map_err(|error| format!("Couldn't load waiting messages: {error}"))
}

#[tauri::command(async)]
pub fn save_queue(
    session_id: String,
    messages: Vec<Queued>,
    database: State<'_, Database>,
) -> Result<(), String> {
    save(&mut database.lock(), &session_id, &messages)
        .map_err(|error| format!("Couldn't save the waiting messages: {error}"))
}

#[tauri::command(async)]
pub fn queue_messages(
    session_id: String,
    messages: Vec<Waiting>,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    sidecar.send(&Command::SessionQueue {
        session_id,
        messages,
    })
}

fn list(connection: &Connection) -> rusqlite::Result<Vec<SessionQueue>> {
    let mut statement = connection.prepare(
        "SELECT session_id, id, text, held FROM queued_messages ORDER BY session_id, position",
    )?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            Queued {
                id: row.get(1)?,
                text: row.get(2)?,
                held: row.get(3)?,
            },
        ))
    })?;
    let mut queues: Vec<SessionQueue> = Vec::new();
    for row in rows {
        let (session_id, message) = row?;
        match queues.last_mut() {
            Some(queue) if queue.session_id == session_id => queue.messages.push(message),
            _ => queues.push(SessionQueue {
                session_id,
                messages: vec![message],
            }),
        }
    }
    Ok(queues)
}

fn save(
    connection: &mut Connection,
    session_id: &str,
    messages: &[Queued],
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    transaction.execute(
        "DELETE FROM queued_messages WHERE session_id = ?1",
        [session_id],
    )?;
    for (position, message) in messages.iter().enumerate() {
        transaction.execute(
            "INSERT INTO queued_messages (id, session_id, position, text, held)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                message.id,
                session_id,
                position as i64,
                message.text,
                message.held
            ],
        )?;
    }
    transaction.commit()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    fn message(id: &str, held: bool) -> Queued {
        Queued {
            id: id.into(),
            text: format!("text of {id}"),
            held,
        }
    }

    #[test]
    fn keeps_each_sessions_messages_in_order() {
        let mut connection = db::in_memory();
        save(
            &mut connection,
            "a",
            &[message("2", false), message("1", true)],
        )
        .unwrap();
        save(&mut connection, "b", &[message("3", false)]).unwrap();
        save(
            &mut connection,
            "a",
            &[message("1", true), message("4", false)],
        )
        .unwrap();
        assert_eq!(
            list(&connection).unwrap(),
            [
                SessionQueue {
                    session_id: "a".into(),
                    messages: vec![message("1", true), message("4", false)],
                },
                SessionQueue {
                    session_id: "b".into(),
                    messages: vec![message("3", false)],
                },
            ]
        );
        save(&mut connection, "a", &[]).unwrap();
        assert_eq!(list(&connection).unwrap().len(), 1);
    }

    #[test]
    fn a_deleted_session_takes_its_messages_with_it() {
        let mut connection = db::in_memory();
        connection
            .execute(
                "INSERT INTO sessions (id, created_at, updated_at) VALUES ('a', 0, 0)",
                [],
            )
            .unwrap();
        save(&mut connection, "a", &[message("1", false)]).unwrap();
        connection
            .execute("DELETE FROM sessions WHERE id = 'a'", [])
            .unwrap();
        assert!(list(&connection).unwrap().is_empty());
    }
}
