//! Sessions put out of sight. Nothing goes away: an archived session keeps its chat, its worktree
//! and its files.

use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};
use tauri::{AppHandle, Manager, State};

use crate::{
    db::{self, Database},
    sidecar, worktree,
};

// What keeps a session in the list unless you archive it yourself.
const IDLE: &str = "pinned = 0 AND unread = 0 AND (outcome IS NOT NULL OR imported = 1)
    AND NOT EXISTS (SELECT 1 FROM drafts WHERE session_id = sessions.id)
    AND NOT EXISTS (SELECT 1 FROM queued_messages WHERE session_id = sessions.id)";

/// The ones of these sessions that may be archived without asking.
#[tauri::command]
pub async fn archivable_sessions(
    session_ids: Vec<String>,
    app: AppHandle,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let found = idle(&app.state::<Database>().lock(), &session_ids)
            .map_err(|error| format!("Couldn't look at your sessions: {error}"))?;
        Ok(found
            .into_iter()
            .filter(|(_, worktree)| worktree.as_deref().is_none_or(nothing_to_commit))
            .map(|(id, _)| id)
            .collect())
    })
    .await
    .map_err(|error| error.to_string())?
}

// A worktree git can't read counts as having changes.
fn nothing_to_commit(worktree: &str) -> bool {
    let folder = Path::new(worktree);
    !folder.is_dir() || worktree::changed_count(folder) == Ok(0)
}

fn idle(
    connection: &Connection,
    ids: &[String],
) -> rusqlite::Result<Vec<(String, Option<String>)>> {
    let mut statement = connection.prepare(&format!(
        "SELECT id, worktree FROM sessions WHERE id = ?1 AND archived_at IS NULL AND {IDLE}"
    ))?;
    ids.iter()
        .filter_map(|id| {
            statement
                .query_row([id], |row| Ok((row.get(0)?, row.get(1)?)))
                .optional()
                .transpose()
        })
        .collect()
}

/// Returns the sessions it archived.
#[tauri::command(async)]
pub fn archive_sessions(
    session_ids: Vec<String>,
    by_itself: bool,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<Vec<String>, String> {
    let archived = archive(&database.lock(), &session_ids, by_itself, db::now())
        .map_err(|error| format!("Couldn't archive: {error}"))?;
    if !archived.is_empty() {
        sidecar::sessions_changed(&app);
    }
    Ok(archived)
}

#[tauri::command(async)]
pub fn unarchive_sessions(
    session_ids: Vec<String>,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<(), String> {
    unarchive(&database.lock(), &session_ids, db::now())
        .map_err(|error| format!("Couldn't bring back: {error}"))?;
    sidecar::sessions_changed(&app);
    Ok(())
}

pub fn archive(
    connection: &Connection,
    ids: &[String],
    by_itself: bool,
    now: i64,
) -> rusqlite::Result<Vec<String>> {
    // A message may have been written since the sessions were looked at.
    let only = if by_itself { IDLE } else { "1" };
    let transaction = connection.unchecked_transaction()?;
    let mut archived = Vec::new();
    {
        let mut statement = transaction.prepare(&format!(
            "UPDATE sessions SET archived_at = ?2 WHERE id = ?1 AND archived_at IS NULL AND {only}"
        ))?;
        for id in ids {
            if statement.execute(params![id, now])? > 0 {
                archived.push(id.clone());
            }
        }
    }
    transaction.commit()?;
    Ok(archived)
}

// Counts as picked up now, so it isn't archived again right away.
fn unarchive(connection: &Connection, ids: &[String], now: i64) -> rusqlite::Result<()> {
    let transaction = connection.unchecked_transaction()?;
    for id in ids {
        transaction.execute(
            "UPDATE sessions SET archived_at = NULL, picked_up_at = ?2
             WHERE id = ?1 AND archived_at IS NOT NULL",
            params![id, now],
        )?;
    }
    transaction.commit()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sessions::{self, Settings};

    fn finished(connection: &Connection, id: &str) {
        start(connection, id, 100);
        sessions::ended(connection, id, Some("completed"), 200).unwrap();
    }

    fn start(connection: &Connection, id: &str, now: i64) {
        sessions::started(connection, id, None, "Fix it", &Settings::default(), now).unwrap();
    }

    fn all(ids: &[&str]) -> Vec<String> {
        ids.iter().map(|id| (*id).to_string()).collect()
    }

    fn summary(connection: &Connection, id: &str) -> sessions::Summary {
        let mut found = sessions::list(connection).unwrap();
        found.retain(|session| session.id == id);
        found.remove(0)
    }

    #[test]
    fn archives_and_brings_back() {
        let connection = db::in_memory();
        finished(&connection, "a");
        assert_eq!(
            archive(&connection, &all(&["a", "gone"]), false, 300).unwrap(),
            ["a"]
        );
        assert!(
            archive(&connection, &all(&["a"]), false, 400)
                .unwrap()
                .is_empty()
        );
        assert_eq!(summary(&connection, "a").archived_at, Some(300));

        unarchive(&connection, &all(&["a"]), 500).unwrap();
        let back = summary(&connection, "a");
        assert_eq!((back.archived_at, back.picked_up_at), (None, Some(500)));
        assert_eq!(back.updated_at, 200);
    }

    #[test]
    fn a_message_brings_a_session_back() {
        let connection = db::in_memory();
        finished(&connection, "a");
        archive(&connection, &all(&["a"]), false, 300).unwrap();
        start(&connection, "a", 400);
        let back = summary(&connection, "a");
        assert_eq!((back.archived_at, back.picked_up_at), (None, Some(400)));
    }

    #[test]
    fn leaves_sessions_in_use_alone_when_it_acts_by_itself() {
        let connection = db::in_memory();
        for id in ["idle", "pinned", "unread", "draft", "queued"] {
            finished(&connection, id);
        }
        start(&connection, "running", 100);
        connection
            .execute_batch(
                "UPDATE sessions SET pinned = 1 WHERE id = 'pinned';
                 UPDATE sessions SET unread = 1 WHERE id = 'unread';
                 INSERT INTO drafts VALUES ('draft', 'And', '[]', NULL, 0, 1);
                 INSERT INTO queued_messages (id, session_id, position, text, held)
                     VALUES ('m', 'queued', 0, 'Next', 0);
                 INSERT INTO sessions (id, title, created_at, updated_at, imported)
                     VALUES ('imported', 'Old', 1, 1, 1);",
            )
            .unwrap();
        let every = all(&[
            "idle", "pinned", "unread", "draft", "queued", "running", "imported",
        ]);
        let may: Vec<String> = idle(&connection, &every)
            .unwrap()
            .into_iter()
            .map(|(id, _)| id)
            .collect();
        assert_eq!(may, ["idle", "imported"]);
        assert_eq!(archive(&connection, &every, true, 300).unwrap(), may);
        assert_eq!(archive(&connection, &every, false, 300).unwrap().len(), 5);
    }

    #[test]
    fn a_worktree_git_cannot_read_counts_as_changed() {
        assert!(nothing_to_commit(r"C:\does\not\exist"));
        let plain = std::env::temp_dir().join(format!("tenhand-archive-{}", std::process::id()));
        std::fs::create_dir_all(&plain).unwrap();
        assert!(!nothing_to_commit(plain.to_str().unwrap()));
        std::fs::remove_dir_all(&plain).unwrap();
    }
}
