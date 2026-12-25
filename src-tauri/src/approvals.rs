use std::{collections::HashMap, sync::Mutex};

use rusqlite::{Connection, params};
use serde::Serialize;
use serde_json::{Map, Value};
use tauri::{AppHandle, Manager, State};

use crate::db::{self, Database};

const MOST_KEPT: i64 = 2000;
const LONGEST: usize = 2000;
const DAY: i64 = 24 * 60 * 60 * 1000;
const KEPT_FOR: i64 = 90 * DAY;

struct Asked {
    session: String,
    tool: String,
    command: String,
}

/// The commands Claude asks about now, by request.
#[derive(Default)]
pub struct Pending(Mutex<HashMap<String, Asked>>);

impl Pending {
    fn apply(&self, kind: &str, payload: &Value) {
        let text = |key: &str| payload[key].as_str();
        let mut asked = self.0.lock().unwrap();
        match (kind, text("requestId"), text("sessionId")) {
            ("permission.requested", Some(request), Some(session)) => {
                let tool = text("toolName").unwrap_or_default();
                let command = payload["input"]["command"].as_str().unwrap_or_default();
                if matches!(tool, "Bash" | "PowerShell") && !command.trim().is_empty() {
                    asked.insert(
                        request.into(),
                        Asked {
                            session: session.into(),
                            tool: tool.into(),
                            command: command.into(),
                        },
                    );
                }
            }
            ("permission.settled", Some(request), _) => {
                asked.remove(request);
            }
            ("session.ended", _, Some(session)) => asked.retain(|_, one| one.session != session),
            ("sidecar.exited", _, _) => asked.clear(),
            _ => {}
        }
    }
}

pub fn observe(app: &AppHandle, kind: &str, payload: &Value) {
    app.state::<Pending>().apply(kind, payload);
}

/// Remembers a command the user allowed by hand, as they changed it if they did.
pub fn allowed(app: &AppHandle, request_id: &str, input: Option<&Map<String, Value>>) {
    let Some(asked) = app.state::<Pending>().0.lock().unwrap().remove(request_id) else {
        return;
    };
    let command = input
        .and_then(|input| input.get("command")?.as_str())
        .unwrap_or(&asked.command);
    let saved = save(
        &app.state::<Database>().lock(),
        &asked.session,
        &asked.tool,
        command,
        db::now(),
    );
    if let Err(error) = saved {
        log_error!("[approvals] could not remember a command: {error}");
    }
}

fn save(
    connection: &Connection,
    session: &str,
    tool: &str,
    command: &str,
    now: i64,
) -> rusqlite::Result<()> {
    if command.len() > LONGEST {
        return Ok(());
    }
    connection.execute(
        "INSERT INTO approved_commands (folder, tool, command, allowed_at)
         SELECT folder, ?2, ?3, ?4 FROM sessions WHERE id = ?1 AND folder IS NOT NULL",
        params![session, tool, command, now],
    )?;
    connection.execute(
        "DELETE FROM approved_commands WHERE allowed_at < ?1 OR id <= (
             SELECT id FROM approved_commands ORDER BY id DESC LIMIT 1 OFFSET ?2)",
        params![now - KEPT_FOR, MOST_KEPT],
    )?;
    Ok(())
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Approved {
    tool: String,
    command: String,
}

fn list(connection: &Connection, folder: &str) -> rusqlite::Result<Vec<Approved>> {
    connection
        .prepare(
            "SELECT tool, command FROM approved_commands
             WHERE folder_key(folder) = folder_key(?1) ORDER BY id DESC",
        )?
        .query_map([folder], |row| {
            Ok(Approved {
                tool: row.get(0)?,
                command: row.get(1)?,
            })
        })?
        .collect()
}

/// The commands the user allowed by hand in this project, newest first.
#[tauri::command(async)]
pub fn approved_commands(
    folder: String,
    database: State<'_, Database>,
) -> Result<Vec<Approved>, String> {
    list(&database.lock(), &folder).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn project() -> Connection {
        let connection = db::in_memory();
        connection
            .execute(
                "INSERT INTO sessions (id, folder, created_at, updated_at) VALUES ('s1', 'C:\\app', 1, 1)",
                [],
            )
            .unwrap();
        connection
    }

    fn commands(connection: &Connection, folder: &str) -> Vec<String> {
        let found = list(connection, folder).unwrap();
        found.into_iter().map(|one| one.command).collect()
    }

    #[test]
    fn remembers_what_was_allowed_in_a_project() {
        let connection = project();
        save(&connection, "s1", "Bash", "cargo check", 10).unwrap();
        save(&connection, "s1", "Bash", "git diff", 20).unwrap();
        save(&connection, "trial", "Bash", "ls", 30).unwrap();
        save(&connection, "s1", "Bash", &"x".repeat(LONGEST + 1), 40).unwrap();
        assert_eq!(
            commands(&connection, "c:/app/"),
            ["git diff", "cargo check"]
        );
        assert!(commands(&connection, r"C:\other").is_empty());
    }

    #[test]
    fn forgets_what_is_old() {
        let connection = project();
        save(&connection, "s1", "Bash", "old", 10).unwrap();
        save(&connection, "s1", "Bash", "new", 20 + KEPT_FOR).unwrap();
        assert_eq!(commands(&connection, r"C:\app"), ["new"]);
        for at in 0..MOST_KEPT {
            save(&connection, "s1", "Bash", "more", 30 + KEPT_FOR + at).unwrap();
        }
        let kept = commands(&connection, r"C:\app");
        assert_eq!(kept.len() as i64, MOST_KEPT);
        assert!(!kept.contains(&"new".to_string()));
    }

    #[test]
    fn waits_only_for_commands_that_are_still_asked_about() {
        let pending = Pending::default();
        let ask = |request: &str, session: &str, tool: &str| {
            let payload = json!({ "requestId": request, "sessionId": session, "toolName": tool,
                "input": { "command": "npm test" } });
            pending.apply("permission.requested", &payload);
        };
        let waiting = || {
            let mut ids: Vec<String> = pending.0.lock().unwrap().keys().cloned().collect();
            ids.sort();
            ids
        };
        ask("r1", "s1", "Bash");
        ask("r2", "s1", "PowerShell");
        ask("r3", "s2", "Bash");
        ask("r4", "s2", "Edit");
        assert_eq!(waiting(), ["r1", "r2", "r3"]);
        pending.apply(
            "permission.settled",
            &json!({ "requestId": "r1", "sessionId": "s1" }),
        );
        pending.apply("session.ended", &json!({ "sessionId": "s2" }));
        assert_eq!(waiting(), ["r2"]);
    }
}
