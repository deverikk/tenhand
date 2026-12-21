use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::{self, Database};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    title: String,
    prompt: String,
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
}

const COLUMNS: &str =
    "id, title, prompt, status, position, created_at, updated_at, session_id, branch";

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
    create(&database.lock(), &project, draft, db::now())
        .map_err(|error| format!("Couldn't add the task: {error}"))
}

#[tauri::command(async)]
pub fn update_card(id: i64, draft: Draft, database: State<'_, Database>) -> Result<Card, String> {
    check(&draft)?;
    update(&database.lock(), id, draft, db::now())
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
    session_id: String,
    branch: String,
    database: State<'_, Database>,
) -> Result<Card, String> {
    start(&database.lock(), id, &session_id, &branch, db::now())
        .map_err(|error| format!("Couldn't start the task: {error}"))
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

#[tauri::command(async)]
pub fn delete_card(id: i64, database: State<'_, Database>) -> Result<(), String> {
    delete(&database.lock(), id).map_err(|error| format!("Couldn't delete the task: {error}"))
}

#[tauri::command(async)]
pub fn restore_card(
    project: String,
    card: Card,
    database: State<'_, Database>,
) -> Result<(), String> {
    restore(&database.lock(), &project, &card)
        .map_err(|error| format!("Couldn't bring the task back: {error}"))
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
    connection.execute(
        "INSERT INTO cards (project_key, title, prompt, position, created_at, updated_at)
         VALUES (folder_key(?1), ?2, ?3, ?4, ?5, ?5)",
        params![project, title, prompt, position, now],
    )?;
    Ok(Card {
        id: connection.last_insert_rowid(),
        title,
        prompt,
        status: "backlog".into(),
        position,
        created_at: now,
        updated_at: now,
        session_id: None,
        branch: None,
    })
}

pub fn update(connection: &Connection, id: i64, draft: Draft, now: i64) -> rusqlite::Result<Card> {
    let (title, prompt) = clean(&draft);
    connection
        .query_row(
            &format!(
                "UPDATE cards SET title = ?2, prompt = ?3, updated_at = ?4 WHERE id = ?1 RETURNING {COLUMNS}"
            ),
            params![id, title, prompt, now],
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
                "UPDATE cards SET status = ?2, position = ?3, updated_at = ?4 WHERE id = ?1 RETURNING {COLUMNS}"
            ),
            params![id, status, position, now],
            from_row,
        )
        .optional()?
        .ok_or(rusqlite::Error::QueryReturnedNoRows)
}

/// Links the card to its session and moves it to the bottom of Running.
// The bottom of the column the row is moving to, given as ?2.
const BOTTOM_OF_TARGET: &str = "coalesce((SELECT max(position) + 1 FROM cards AS other
    WHERE other.project_key = cards.project_key AND other.status = ?2), 0)";

pub fn start(
    connection: &Connection,
    id: i64,
    session_id: &str,
    branch: &str,
    now: i64,
) -> rusqlite::Result<Card> {
    connection
        .query_row(
            &format!(
                "UPDATE cards SET status = ?2, session_id = ?3, branch = ?4, updated_at = ?5,
                     position = {BOTTOM_OF_TARGET}
                 WHERE id = ?1 RETURNING {COLUMNS}"
            ),
            params![id, "running", session_id, branch, now],
            from_row,
        )
        .optional()?
        .ok_or(rusqlite::Error::QueryReturnedNoRows)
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
                "UPDATE cards SET status = ?2, updated_at = ?3, position = {BOTTOM_OF_TARGET}
                 WHERE session_id = ?1 AND status <> ?2 RETURNING {COLUMNS}"
            ),
            params![session_id, status, now],
            from_row,
        )
        .optional()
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
             (id, project_key, title, prompt, status, position, created_at, updated_at, session_id, branch)
             VALUES (?1, folder_key(?2), ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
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
                card.branch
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
        }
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

    #[test]
    fn starting_links_the_session_and_joins_the_bottom_of_running() {
        let connection = db::in_memory();
        let running = create(&connection, "C:/app", draft("Already running", ""), 1).unwrap();
        start(&connection, running.id, "s1", "feat/one", 2).unwrap();
        let card = create(&connection, "C:/app", draft("Tray icon", ""), 3).unwrap();

        let started = start(&connection, card.id, "s2", "feat/tray-icon", 4).unwrap();
        assert_eq!(started.status, "running");
        assert_eq!(started.session_id.as_deref(), Some("s2"));
        assert_eq!(started.branch.as_deref(), Some("feat/tray-icon"));
        assert!(started.position > list(&connection, "C:/app").unwrap()[0].position);

        assert!(start(&connection, 999, "s3", "feat/x", 6).is_err());
    }

    #[test]
    fn a_card_follows_its_session_to_the_bottom_of_a_column() {
        let connection = db::in_memory();
        let waiting = create(&connection, "C:/app", draft("Waiting", ""), 1).unwrap();
        start(&connection, waiting.id, "s1", "feat/waiting", 2).unwrap();
        follow_session(&connection, "s1", "needs-you", 3).unwrap();
        let card = create(&connection, "C:/app", draft("Tray icon", ""), 4).unwrap();
        start(&connection, card.id, "s2", "feat/tray-icon", 5).unwrap();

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
    fn a_deleted_card_comes_back_unchanged() {
        let connection = db::in_memory();
        create(&connection, "C:/app", draft("Keep", ""), 1).unwrap();
        let card = create(&connection, "C:/app", draft("Undo me", "prompt"), 2).unwrap();
        let card = start(&connection, card.id, "s1", "feat/undo-me", 3).unwrap();
        delete(&connection, card.id).unwrap();
        assert_eq!(list(&connection, "C:/app").unwrap().len(), 1);
        restore(&connection, "C:/app", &card).unwrap();
        assert_eq!(list(&connection, "C:/app").unwrap()[1], card);
    }
}
