use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::{self, Database};

const KEPT_FOR_MS: i64 = 30 * 24 * 60 * 60 * 1000;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Finished,
    Failed,
    LimitReached,
    LimitReset,
    Github,
}

impl Kind {
    fn as_str(self) -> &'static str {
        match self {
            Kind::Finished => "finished",
            Kind::Failed => "failed",
            Kind::LimitReached => "limitReached",
            Kind::LimitReset => "limitReset",
            Kind::Github => "github",
        }
    }

    fn parse(value: &str) -> Kind {
        match value {
            "failed" => Kind::Failed,
            "limitReached" => Kind::LimitReached,
            "limitReset" => Kind::LimitReset,
            "github" => Kind::Github,
            _ => Kind::Finished,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct New {
    session_id: Option<String>,
    kind: Kind,
    title: String,
    body: String,
    read: bool,
    /// Where opening it goes when it isn't a session, such as a pull request.
    #[serde(default)]
    target: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Notification {
    id: i64,
    session_id: Option<String>,
    kind: Kind,
    title: String,
    body: String,
    created_at: i64,
    read: bool,
    target: Option<String>,
}

#[tauri::command(async)]
pub fn list_notifications(database: State<'_, Database>) -> Result<Vec<Notification>, String> {
    list(&database.lock(), db::now())
        .map_err(|error| format!("Couldn't load notifications: {error}"))
}

#[tauri::command(async)]
pub fn add_notification(
    notification: New,
    database: State<'_, Database>,
) -> Result<Notification, String> {
    add(&database.lock(), notification, db::now())
        .map_err(|error| format!("Couldn't save the notification: {error}"))
}

#[tauri::command(async)]
pub fn read_notifications(ids: Vec<i64>, database: State<'_, Database>) -> Result<(), String> {
    mark_read(&database.lock(), &ids)
        .map_err(|error| format!("Couldn't mark notifications read: {error}"))
}

pub fn list(connection: &Connection, now: i64) -> rusqlite::Result<Vec<Notification>> {
    connection.execute(
        "DELETE FROM notifications WHERE created_at < ?1",
        [now - KEPT_FOR_MS],
    )?;
    let mut statement = connection.prepare(
        "SELECT id, session_id, kind, title, body, created_at, read, target FROM notifications
         ORDER BY created_at DESC, id DESC",
    )?;
    statement
        .query_map([], |row| {
            Ok(Notification {
                id: row.get(0)?,
                session_id: row.get(1)?,
                kind: Kind::parse(&row.get::<_, String>(2)?),
                title: row.get(3)?,
                body: row.get(4)?,
                created_at: row.get(5)?,
                read: row.get(6)?,
                target: row.get(7)?,
            })
        })?
        .collect()
}

pub fn add(connection: &Connection, new: New, now: i64) -> rusqlite::Result<Notification> {
    connection.execute(
        "INSERT INTO notifications (session_id, kind, title, body, created_at, read, target)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            new.session_id,
            new.kind.as_str(),
            new.title,
            new.body,
            now,
            new.read,
            new.target
        ],
    )?;
    Ok(Notification {
        id: connection.last_insert_rowid(),
        session_id: new.session_id,
        kind: new.kind,
        title: new.title,
        body: new.body,
        created_at: now,
        read: new.read,
        target: new.target,
    })
}

pub fn mark_read(connection: &Connection, ids: &[i64]) -> rusqlite::Result<()> {
    let mut statement = connection.prepare("UPDATE notifications SET read = 1 WHERE id = ?1")?;
    for id in ids {
        statement.execute([id])?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sessions;

    const DAY: i64 = 24 * 60 * 60 * 1000;

    fn new(session_id: &str, kind: Kind, title: &str) -> New {
        New {
            session_id: Some(session_id.into()),
            kind,
            title: title.into(),
            body: String::new(),
            read: false,
            target: None,
        }
    }

    fn titles(connection: &Connection, now: i64) -> Vec<String> {
        list(connection, now)
            .unwrap()
            .into_iter()
            .map(|n| n.title)
            .collect()
    }

    #[test]
    fn lists_the_newest_first() {
        let connection = db::in_memory();
        add(&connection, new("a", Kind::Finished, "a finished"), 1_000).unwrap();
        let failed = add(&connection, new("b", Kind::Failed, "b failed"), 2_000).unwrap();
        assert_eq!(titles(&connection, 3_000), ["b failed", "a finished"]);
        assert_eq!(list(&connection, 3_000).unwrap()[0], failed);
    }

    #[test]
    fn marks_only_the_given_ones_read() {
        let connection = db::in_memory();
        let first = add(&connection, new("a", Kind::Finished, "first"), 1_000).unwrap();
        add(&connection, new("a", Kind::Finished, "second"), 2_000).unwrap();
        mark_read(&connection, &[first.id]).unwrap();
        let read: Vec<bool> = list(&connection, 3_000)
            .unwrap()
            .iter()
            .map(|n| n.read)
            .collect();
        assert_eq!(read, [false, true]);
    }

    #[test]
    fn keeps_them_for_thirty_days() {
        let connection = db::in_memory();
        add(&connection, new("a", Kind::Finished, "old"), 0).unwrap();
        add(&connection, new("a", Kind::Finished, "recent"), 2 * DAY).unwrap();
        assert_eq!(titles(&connection, 31 * DAY), ["recent"]);
    }

    #[test]
    fn a_deleted_session_takes_its_notifications_with_it() {
        let connection = db::in_memory();
        connection
            .execute(
                "INSERT INTO sessions (id, created_at, updated_at) VALUES ('a', 0, 0), ('b', 0, 0)",
                [],
            )
            .unwrap();
        add(&connection, new("a", Kind::Finished, "a finished"), 1_000).unwrap();
        add(&connection, new("b", Kind::Failed, "b failed"), 2_000).unwrap();
        sessions::delete(&connection, "a").unwrap();
        assert_eq!(titles(&connection, 3_000), ["b failed"]);
    }

    #[test]
    fn keeps_plan_limit_entries_that_belong_to_no_session() {
        let connection = db::in_memory();
        let reached = New {
            session_id: None,
            ..new("", Kind::LimitReached, "5-hour limit reached")
        };
        let saved = add(&connection, reached, 1_000).unwrap();
        assert_eq!(list(&connection, 2_000).unwrap(), [saved]);
        assert_eq!(
            list(&connection, 2_000).unwrap()[0].kind,
            Kind::LimitReached
        );
    }

    #[test]
    fn reads_what_the_frontend_sends() {
        let new: New = serde_json::from_value(serde_json::json!({
            "sessionId": "a", "kind": "failed", "title": "t", "body": "b", "read": true
        }))
        .unwrap();
        assert_eq!(new.kind, Kind::Failed);
        assert!(new.read);

        let reset: New = serde_json::from_value(serde_json::json!({
            "sessionId": null, "kind": "limitReset", "title": "t", "body": "b", "read": false
        }))
        .unwrap();
        assert_eq!((reset.session_id, reset.kind), (None, Kind::LimitReset));
    }

    #[test]
    fn keeps_where_a_github_entry_opens() {
        let connection = db::in_memory();
        let new: New = serde_json::from_value(serde_json::json!({
            "sessionId": null, "kind": "github", "title": "Checks failed on #112", "body": "b",
            "read": false, "target": "{\"repo\":\"a/b\",\"number\":112,\"tab\":\"checks\"}"
        }))
        .unwrap();
        add(&connection, new, 1_000).unwrap();
        let [saved] = &list(&connection, 2_000).unwrap()[..] else {
            panic!("expected one notification");
        };
        assert_eq!(saved.kind, Kind::Github);
        assert_eq!(
            saved.target.as_deref(),
            Some(r#"{"repo":"a/b","number":112,"tab":"checks"}"#)
        );
    }
}
