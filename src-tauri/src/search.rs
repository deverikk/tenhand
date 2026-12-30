use std::collections::HashMap;

use rusqlite::{Connection, params};
use serde::Serialize;
use tauri::State;

use crate::{db::Database, sessions::Found};

// Marks where a snippet matched; they can't appear in a transcript's text.
pub const MATCH_START: char = '\u{2}';
pub const MATCH_END: char = '\u{3}';

const RESULTS: i64 = 50;

pub fn store(connection: &Connection, id: &str, body: &str, now: i64) -> rusqlite::Result<()> {
    let transaction = connection.unchecked_transaction()?;
    transaction.execute("DELETE FROM session_text WHERE session_id = ?1", [id])?;
    let saved = transaction.execute(
        "INSERT INTO session_text (session_id, title, body)
         SELECT id, title, ?2 FROM sessions WHERE id = ?1",
        params![id, body],
    )?;
    if saved > 0 {
        transaction.execute(
            "UPDATE sessions SET indexed_at = ?2 WHERE id = ?1",
            params![id, now],
        )?;
    }
    transaction.commit()
}

pub struct Stale {
    pub id: String,
    pub folder: Option<String>,
}

// A session needs reading when it never was, or Claude Code wrote to it since.
pub fn stale(connection: &Connection, found: &[Found]) -> rusqlite::Result<Vec<Stale>> {
    let modified: HashMap<&str, i64> = found
        .iter()
        .map(|session| (session.session_id.as_str(), session.last_modified))
        .collect();
    let mut statement = connection.prepare(
        "SELECT id, coalesce(start_folder, worktree, folder), indexed_at FROM sessions ORDER BY updated_at DESC",
    )?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Option<String>>(1)?,
            row.get::<_, Option<i64>>(2)?,
        ))
    })?;
    let mut stale = Vec::new();
    for row in rows {
        let (id, folder, indexed_at) = row?;
        let changed = match (indexed_at, modified.get(id.as_str())) {
            (None, _) => true,
            (Some(indexed), Some(&modified)) => modified > indexed,
            (Some(_), None) => false,
        };
        if changed {
            stale.push(Stale { id, folder });
        }
    }
    Ok(stale)
}

// Every word must appear, each as a word or the start of one.
pub fn match_query(input: &str) -> Option<String> {
    let words: Vec<String> = input
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(|word| format!("\"{word}\"*"))
        .collect();
    (!words.is_empty()).then(|| words.join(" "))
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub id: String,
    pub title: String,
    pub snippet: String,
    pub folder: Option<String>,
    pub archived: bool,
    pub updated_at: i64,
}

/// Looks in every project, or only in the one with this `folder`.
pub fn search(
    connection: &Connection,
    input: &str,
    folder: Option<&str>,
) -> rusqlite::Result<Vec<Hit>> {
    let Some(query) = match_query(input) else {
        return Ok(Vec::new());
    };
    let marks = params![
        query,
        MATCH_START.to_string(),
        MATCH_END.to_string(),
        RESULTS,
        folder
    ];
    connection
        .prepare(
            "SELECT sessions.id,
                    highlight(session_text, 1, ?2, ?3),
                    snippet(session_text, 2, ?2, ?3, '…', 12),
                    sessions.folder,
                    sessions.archived_at IS NOT NULL,
                    sessions.updated_at
             FROM session_text JOIN sessions ON sessions.id = session_text.session_id
             WHERE session_text MATCH ?1
               AND NOT EXISTS (SELECT 1 FROM projects WHERE removed = 1 AND key = folder_key(sessions.folder))
               AND (?5 IS NULL OR folder_key(sessions.folder) = folder_key(?5))
             ORDER BY sessions.archived_at IS NOT NULL, bm25(session_text, 0, 5, 1)
             LIMIT ?4",
        )?
        .query_map(marks, |row| {
            Ok(Hit {
                id: row.get(0)?,
                title: row.get::<_, Option<String>>(1)?.unwrap_or_default(),
                snippet: row.get(2)?,
                folder: row.get(3)?,
                archived: row.get(4)?,
                updated_at: row.get(5)?,
            })
        })?
        .collect()
}

#[tauri::command(async)]
pub fn search_sessions(
    query: String,
    folder: Option<String>,
    database: State<'_, Database>,
) -> Result<Vec<Hit>, String> {
    search(&database.lock(), &query, folder.as_deref())
        .map_err(|error| format!("Couldn't search your sessions: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        db,
        sessions::{self, Settings},
    };

    fn session(connection: &Connection, id: &str, prompt: &str, at: i64) {
        sessions::started(connection, id, None, prompt, &Settings::default(), at).unwrap();
    }

    fn found(id: &str, last_modified: i64) -> Found {
        Found {
            session_id: id.into(),
            summary: String::new(),
            custom_title: None,
            cwd: Some(r"C:\work".into()),
            created_at: None,
            last_modified,
            spawned: false,
            parent: None,
        }
    }

    fn ids(hits: &[Hit]) -> Vec<&str> {
        hits.iter().map(|hit| hit.id.as_str()).collect()
    }

    #[test]
    fn turns_typed_words_into_a_prefix_query() {
        assert_eq!(
            match_query(r#"login "bug" AND C:\work"#).as_deref(),
            Some(r#""login"* "bug"* "AND"* "C"* "work"*"#)
        );
        assert_eq!(match_query(" -* \" "), None);
    }

    #[test]
    fn finds_sessions_by_title_and_transcript() {
        let connection = db::in_memory();
        session(&connection, "a", "Fix the login bug", 100);
        session(&connection, "b", "Write the docs", 200);
        store(&connection, "a", "The cookie expired too early.", 300).unwrap();
        store(
            &connection,
            "b",
            "Explain how login works in the README.",
            300,
        )
        .unwrap();

        assert_eq!(
            ids(&search(&connection, "login", None).unwrap()),
            ["a", "b"]
        );
        let hits = search(&connection, "cook", None).unwrap();
        assert_eq!(ids(&hits), ["a"]);
        assert_eq!(hits[0].snippet, "The \u{2}cookie\u{3} expired too early.");
        assert_eq!(hits[0].title, "Fix the login bug");
        assert!(search(&connection, "  ", None).unwrap().is_empty());
    }

    #[test]
    fn lists_archived_sessions_last() {
        let connection = db::in_memory();
        session(&connection, "a", "Login", 100);
        session(&connection, "b", "Notes about the old login page", 200);
        for id in ["a", "b"] {
            store(&connection, id, "", 300).unwrap();
        }
        assert_eq!(
            ids(&search(&connection, "login", None).unwrap()),
            ["a", "b"]
        );
        crate::archive::archive(&connection, &["a".into()], false, 400).unwrap();
        let hits = search(&connection, "login", None).unwrap();
        assert_eq!(ids(&hits), ["b", "a"]);
        assert!(!hits[0].archived && hits[1].archived);
    }

    #[test]
    fn stays_in_one_project_when_asked() {
        let connection = db::in_memory();
        for (id, folder) in [
            ("a", Some(r"C:\work\app")),
            ("b", Some(r"C:\work\app2")),
            ("c", None),
        ] {
            sessions::started(
                &connection,
                id,
                folder,
                "Fix the login",
                &Settings::default(),
                1,
            )
            .unwrap();
            store(&connection, id, "", 300).unwrap();
        }
        let hits = search(&connection, "login", Some("c:/Work/app")).unwrap();
        assert_eq!(ids(&hits), ["a"]);
    }

    #[test]
    fn matches_without_accents_or_case() {
        let connection = db::in_memory();
        session(&connection, "a", "Café menu", 100);
        store(&connection, "a", "", 300).unwrap();
        assert_eq!(ids(&search(&connection, "CAFE", None).unwrap()), ["a"]);
    }

    #[test]
    fn follows_renames_and_deletes() {
        let connection = db::in_memory();
        session(&connection, "a", "Fix the login bug", 100);
        store(&connection, "a", "", 300).unwrap();
        sessions::rename(&connection, "a", "Session cookies").unwrap();
        assert_eq!(ids(&search(&connection, "cookies", None).unwrap()), ["a"]);
        assert!(search(&connection, "login", None).unwrap().is_empty());
        sessions::delete(&connection, "a").unwrap();
        assert!(search(&connection, "cookies", None).unwrap().is_empty());
    }

    #[test]
    fn storing_again_replaces_the_text() {
        let connection = db::in_memory();
        session(&connection, "a", "Fix it", 100);
        store(&connection, "a", "first draft", 300).unwrap();
        store(&connection, "a", "second draft", 400).unwrap();
        assert!(search(&connection, "first", None).unwrap().is_empty());
        assert_eq!(ids(&search(&connection, "second", None).unwrap()), ["a"]);
    }

    #[test]
    fn picks_sessions_never_read_or_written_to_since() {
        let connection = db::in_memory();
        session(&connection, "new", "Fix it", 100);
        session(&connection, "read", "Fix it", 200);
        session(&connection, "changed", "Fix it", 300);
        store(&connection, "read", "", 500).unwrap();
        store(&connection, "changed", "", 500).unwrap();
        let found = [found("read", 400), found("changed", 600)];
        let stale: Vec<String> = stale(&connection, &found)
            .unwrap()
            .into_iter()
            .map(|session| session.id)
            .collect();
        assert_eq!(stale, ["changed", "new"]);
    }

    #[test]
    fn looks_for_a_transcript_where_the_session_started() {
        let connection = db::in_memory();
        session(&connection, "a", "Fix it", 100);
        sessions::set_worktree(&connection, "a", r"C:\studio\web-wt\fix", None, None, None)
            .unwrap();
        let folder = || stale(&connection, &[]).unwrap().remove(0).folder;
        assert_eq!(folder().as_deref(), Some(r"C:\studio\web-wt\fix"));
        sessions::set_start_folder(&connection, "a", Some(r"C:\studio")).unwrap();
        assert_eq!(folder().as_deref(), Some(r"C:\studio"));
    }
}
