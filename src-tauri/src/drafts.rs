//! What is written in a message box and not sent yet.

use rusqlite::{Connection, params, types::Type};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::{attachments::Attachment, db::Database};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    session_id: String,
    text: String,
    attachments: Vec<Attachment>,
    folder: Option<String>,
    /// Written for a session that hasn't started, so no session has this id yet.
    unsaved: bool,
    updated_at: i64,
}

#[tauri::command(async)]
pub fn list_drafts(database: State<'_, Database>) -> Result<Vec<Draft>, String> {
    list(&database.lock()).map_err(|error| format!("Couldn't load your drafts: {error}"))
}

#[tauri::command(async)]
pub fn save_draft(draft: Draft, database: State<'_, Database>) -> Result<(), String> {
    save(&database.lock(), &draft).map_err(|error| format!("Couldn't save your draft: {error}"))
}

fn list(connection: &Connection) -> rusqlite::Result<Vec<Draft>> {
    connection
        .prepare("SELECT session_id, text, attachments, folder, unsaved, updated_at FROM drafts")?
        .query_map([], |row| {
            Ok(Draft {
                session_id: row.get(0)?,
                text: row.get(1)?,
                attachments: serde_json::from_str(&row.get::<_, String>(2)?).map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(2, Type::Text, Box::new(error))
                })?,
                folder: row.get(3)?,
                unsaved: row.get(4)?,
                updated_at: row.get(5)?,
            })
        })?
        .collect()
}

fn save(connection: &Connection, draft: &Draft) -> rusqlite::Result<()> {
    if draft.text.is_empty() && draft.attachments.is_empty() {
        connection.execute(
            "DELETE FROM drafts WHERE session_id = ?1",
            [&draft.session_id],
        )?;
        return Ok(());
    }
    connection.execute(
        "INSERT OR REPLACE INTO drafts (session_id, text, attachments, folder, unsaved, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            draft.session_id,
            draft.text,
            serde_json::json!(draft.attachments).to_string(),
            draft.folder,
            draft.unsaved,
            draft.updated_at
        ],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{attachments::Kind, db};

    fn draft(id: &str, text: &str) -> Draft {
        Draft {
            session_id: id.into(),
            text: text.into(),
            attachments: Vec::new(),
            folder: Some("C:\\code".into()),
            unsaved: true,
            updated_at: 1,
        }
    }

    #[test]
    fn keeps_the_last_version_until_it_is_empty() {
        let connection = db::in_memory();
        save(&connection, &draft("a", "Fix")).unwrap();
        save(&connection, &draft("a", "Fix it")).unwrap();
        assert_eq!(list(&connection).unwrap(), [draft("a", "Fix it")]);
        save(&connection, &draft("a", "")).unwrap();
        assert!(list(&connection).unwrap().is_empty());
    }

    #[test]
    fn keeps_a_draft_that_is_only_attachments() {
        let connection = db::in_memory();
        let mut only = draft("a", "");
        only.attachments.push(Attachment {
            kind: Kind::File,
            name: "a.txt".into(),
            path: "C:\\a.txt".into(),
            about: None,
        });
        save(&connection, &only).unwrap();
        assert_eq!(list(&connection).unwrap(), [only]);
    }

    #[test]
    fn goes_with_its_session() {
        let connection = db::in_memory();
        connection
            .execute_batch(
                "INSERT INTO sessions (id, title, created_at, updated_at) VALUES ('a', 'Fix', 1, 1);",
            )
            .unwrap();
        save(&connection, &draft("a", "Fix")).unwrap();
        crate::sessions::delete(&connection, "a").unwrap();
        assert!(list(&connection).unwrap().is_empty());
    }
}
