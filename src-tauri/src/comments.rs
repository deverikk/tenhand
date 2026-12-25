use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::{self, Database};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Side {
    Old,
    New,
}

impl Side {
    pub fn as_str(self) -> &'static str {
        match self {
            Side::Old => "old",
            Side::New => "new",
        }
    }

    pub fn parse(value: &str) -> Side {
        if value == "old" { Side::Old } else { Side::New }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct New {
    pub session_id: String,
    pub file: String,
    pub side: Side,
    pub line: u32,
    pub end_line: u32,
    pub snippet: String,
    pub body: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comment {
    id: i64,
    session_id: String,
    file: String,
    side: Side,
    line: u32,
    end_line: u32,
    snippet: String,
    body: String,
    status: String,
    reply: Option<String>,
    created_at: i64,
}

impl Comment {
    pub fn id(&self) -> i64 {
        self.id
    }
}

#[derive(Debug, Deserialize)]
pub struct Reply {
    id: i64,
    text: String,
}

#[tauri::command(async)]
pub fn list_review_comments(
    session_id: String,
    database: State<'_, Database>,
) -> Result<Vec<Comment>, String> {
    list(&database.lock(), &session_id).map_err(|error| format!("Couldn't load comments: {error}"))
}

#[tauri::command(async)]
pub fn add_review_comment(comment: New, database: State<'_, Database>) -> Result<Comment, String> {
    add(&database.lock(), comment, db::now())
        .map_err(|error| format!("Couldn't save the comment: {error}"))
}

#[tauri::command(async)]
pub fn edit_review_comment(
    id: i64,
    body: String,
    database: State<'_, Database>,
) -> Result<(), String> {
    edit(&database.lock(), id, &body, db::now())
        .map_err(|error| format!("Couldn't save the comment: {error}"))
}

#[tauri::command(async)]
pub fn delete_review_comment(id: i64, database: State<'_, Database>) -> Result<(), String> {
    delete(&database.lock(), id).map_err(|error| format!("Couldn't delete the comment: {error}"))
}

#[tauri::command(async)]
pub fn send_review_comments(ids: Vec<i64>, database: State<'_, Database>) -> Result<(), String> {
    mark_sent(&database.lock(), &ids, db::now())
        .map_err(|error| format!("Couldn't send the comments: {error}"))
}

#[tauri::command(async)]
pub fn settle_review_comments(
    session_id: String,
    addressed: bool,
    replies: Vec<Reply>,
    database: State<'_, Database>,
) -> Result<(), String> {
    settle(
        &database.lock(),
        &session_id,
        addressed,
        &replies,
        db::now(),
    )
    .map_err(|error| format!("Couldn't update the comments: {error}"))
}

pub fn list(connection: &Connection, session_id: &str) -> rusqlite::Result<Vec<Comment>> {
    let mut statement = connection.prepare(
        "SELECT id, session_id, file, side, line, end_line, snippet, body, status, reply, created_at
         FROM review_comments WHERE session_id = ?1 ORDER BY file, line, id",
    )?;
    statement
        .query_map([session_id], |row| {
            Ok(Comment {
                id: row.get(0)?,
                session_id: row.get(1)?,
                file: row.get(2)?,
                side: Side::parse(&row.get::<_, String>(3)?),
                line: row.get(4)?,
                end_line: row.get(5)?,
                snippet: row.get(6)?,
                body: row.get(7)?,
                status: row.get(8)?,
                reply: row.get(9)?,
                created_at: row.get(10)?,
            })
        })?
        .collect()
}

pub fn add(connection: &Connection, new: New, now: i64) -> rusqlite::Result<Comment> {
    let end_line = new.end_line.max(new.line);
    connection.execute(
        "INSERT INTO review_comments
         (session_id, file, side, line, end_line, snippet, body, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)",
        params![
            new.session_id,
            new.file,
            new.side.as_str(),
            new.line,
            end_line,
            new.snippet,
            new.body.trim(),
            now
        ],
    )?;
    Ok(Comment {
        id: connection.last_insert_rowid(),
        session_id: new.session_id,
        file: new.file,
        side: new.side,
        line: new.line,
        end_line,
        snippet: new.snippet,
        body: new.body.trim().to_string(),
        status: "pending".into(),
        reply: None,
        created_at: now,
    })
}

/// Only comments still waiting to be sent can change.
pub fn edit(connection: &Connection, id: i64, body: &str, now: i64) -> rusqlite::Result<()> {
    connection
        .execute(
            "UPDATE review_comments SET body = ?2, updated_at = ?3 WHERE id = ?1 AND status = 'pending'",
            params![id, body.trim(), now],
        )
        .map(drop)
}

pub fn delete(connection: &Connection, id: i64) -> rusqlite::Result<()> {
    connection
        .execute("DELETE FROM review_comments WHERE id = ?1", [id])
        .map(drop)
}

pub fn mark_sent(connection: &Connection, ids: &[i64], now: i64) -> rusqlite::Result<()> {
    let mut statement = connection.prepare(
        "UPDATE review_comments SET status = 'sent', updated_at = ?2 WHERE id = ?1 AND status = 'pending'",
    )?;
    for id in ids {
        statement.execute(params![id, now])?;
    }
    Ok(())
}

/// Ends the agent's turn on the comments it was sent: addressed with its replies, or back to unsent if it stopped.
pub fn settle(
    connection: &Connection,
    session_id: &str,
    addressed: bool,
    replies: &[Reply],
    now: i64,
) -> rusqlite::Result<()> {
    if !addressed {
        return connection
            .execute(
                "UPDATE review_comments SET status = 'pending', updated_at = ?2
                 WHERE session_id = ?1 AND status = 'sent'",
                params![session_id, now],
            )
            .map(drop);
    }
    let mut reply = connection.prepare(
        "UPDATE review_comments SET reply = ?3 WHERE id = ?1 AND session_id = ?2 AND status = 'sent'",
    )?;
    for Reply { id, text } in replies {
        reply.execute(params![id, session_id, text.trim()])?;
    }
    connection
        .execute(
            "UPDATE review_comments SET status = 'addressed', updated_at = ?2
             WHERE session_id = ?1 AND status = 'sent'",
            params![session_id, now],
        )
        .map(drop)
}

/// No reply outlives the app, so comments still out with the agent go back to unsent.
pub fn unsend_all(connection: &Connection) -> rusqlite::Result<()> {
    connection
        .execute(
            "UPDATE review_comments SET status = 'pending' WHERE status = 'sent'",
            [],
        )
        .map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn new(file: &str, line: u32, body: &str) -> New {
        New {
            session_id: "a".into(),
            file: file.into(),
            side: Side::New,
            line,
            end_line: line,
            snippet: "return db.byTitle(q, 50);".into(),
            body: body.into(),
        }
    }

    #[test]
    fn keeps_comments_per_session_in_file_and_line_order() {
        let connection = db::in_memory();
        add(&connection, new("src/b.ts", 3, "later file"), 1).unwrap();
        add(&connection, new("src/a.ts", 40, "low"), 2).unwrap();
        let first = add(&connection, new("src/a.ts", 9, "  Cap this at 20  "), 3).unwrap();
        let mut other = new("src/a.ts", 1, "other session");
        other.session_id = "b".into();
        add(&connection, other, 4).unwrap();

        let listed = list(&connection, "a").unwrap();
        let bodies: Vec<_> = listed.iter().map(|c| c.body.as_str()).collect();
        assert_eq!(bodies, ["Cap this at 20", "low", "later file"]);
        assert_eq!(listed[0], first);
        assert_eq!(listed[0].status, "pending");
    }

    #[test]
    fn edits_and_deletes_a_comment() {
        let connection = db::in_memory();
        let comment = add(&connection, new("a.ts", 1, "first"), 1).unwrap();
        edit(&connection, comment.id, "second", 2).unwrap();
        assert_eq!(list(&connection, "a").unwrap()[0].body, "second");
        connection
            .execute("UPDATE review_comments SET status = 'sent'", [])
            .unwrap();
        edit(&connection, comment.id, "third", 3).unwrap();
        assert_eq!(list(&connection, "a").unwrap()[0].body, "second");
        delete(&connection, comment.id).unwrap();
        assert!(list(&connection, "a").unwrap().is_empty());
    }

    #[test]
    fn a_range_never_ends_before_it_starts() {
        let connection = db::in_memory();
        let mut backwards = new("a.ts", 9, "range");
        backwards.end_line = 4;
        assert_eq!(add(&connection, backwards, 1).unwrap().end_line, 9);
    }

    #[test]
    fn a_deleted_session_takes_its_comments_with_it() {
        let connection = db::in_memory();
        connection
            .execute(
                "INSERT INTO sessions (id, created_at, updated_at) VALUES ('a', 0, 0)",
                [],
            )
            .unwrap();
        add(&connection, new("a.ts", 1, "gone soon"), 1).unwrap();
        connection
            .execute("DELETE FROM sessions WHERE id = 'a'", [])
            .unwrap();
        assert!(list(&connection, "a").unwrap().is_empty());
    }

    fn statuses(connection: &Connection) -> Vec<(String, Option<String>)> {
        list(connection, "a")
            .unwrap()
            .into_iter()
            .map(|c| (c.status, c.reply))
            .collect()
    }

    #[test]
    fn sent_comments_are_addressed_with_the_agents_replies() {
        let connection = db::in_memory();
        let first = add(&connection, new("a.ts", 1, "one"), 1).unwrap();
        let second = add(&connection, new("a.ts", 2, "two"), 1).unwrap();
        add(&connection, new("a.ts", 3, "written later"), 1).unwrap();
        mark_sent(&connection, &[first.id, second.id], 2).unwrap();
        let replies = [Reply {
            id: first.id,
            text: " Capped at 20. ".into(),
        }];
        settle(&connection, "a", true, &replies, 3).unwrap();
        assert_eq!(
            statuses(&connection),
            [
                ("addressed".into(), Some("Capped at 20.".into())),
                ("addressed".into(), None),
                ("pending".into(), None),
            ]
        );
    }

    #[test]
    fn a_stopped_reply_leaves_the_comments_to_send_again() {
        let connection = db::in_memory();
        let comment = add(&connection, new("a.ts", 1, "one"), 1).unwrap();
        mark_sent(&connection, &[comment.id], 2).unwrap();
        settle(&connection, "a", false, &[], 3).unwrap();
        assert_eq!(statuses(&connection), [("pending".into(), None)]);
        mark_sent(&connection, &[comment.id], 4).unwrap();
        unsend_all(&connection).unwrap();
        assert_eq!(statuses(&connection), [("pending".into(), None)]);
    }
}
