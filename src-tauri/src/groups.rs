use rusqlite::{Connection, params};
use tauri::{AppHandle, State};

use crate::{db::Database, sessions, sidecar};

/// Puts sessions under a heading in the list, or takes them out of theirs.
#[tauri::command(async)]
pub fn set_session_group(
    session_ids: Vec<String>,
    group: Option<String>,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<(), String> {
    set(&database.lock(), &session_ids, group.as_deref())
        .map_err(|error| format!("Couldn't move to the group: {error}"))?;
    sidecar::sessions_changed(&app);
    Ok(())
}

fn set(connection: &Connection, ids: &[String], group: Option<&str>) -> rusqlite::Result<()> {
    let group = group.and_then(sessions::name_from);
    let transaction = connection.unchecked_transaction()?;
    {
        let mut statement =
            transaction.prepare("UPDATE sessions SET group_name = ?2 WHERE id = ?1")?;
        for id in ids {
            statement.execute(params![id, group])?;
        }
    }
    transaction.commit()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    fn groups(connection: &Connection) -> Vec<(String, Option<String>)> {
        sessions::list(connection)
            .unwrap()
            .into_iter()
            .map(|session| (session.id, session.group))
            .collect()
    }

    #[test]
    fn a_group_stays_through_later_prompts_until_it_is_taken_away() {
        let connection = db::in_memory();
        let start = |id: &str, at| {
            let settings = sessions::Settings {
                model: None,
                effort: None,
            };
            sessions::started(&connection, id, None, "Fix it", &settings, at).unwrap();
        };
        start("a", 1);
        start("b", 2);
        let both = ["a".to_string(), "b".to_string()];
        set(&connection, &both, Some("  Release \n 0.5 ")).unwrap();
        start("a", 3);
        let named = Some("Release 0.5".to_string());
        assert_eq!(
            groups(&connection),
            [("a".into(), named.clone()), ("b".into(), named.clone())]
        );
        set(&connection, &both[..1], None).unwrap();
        set(&connection, &["gone".into()], Some("Billing")).unwrap();
        assert_eq!(
            groups(&connection),
            [("a".into(), None), ("b".into(), named)]
        );
        set(&connection, &both[1..], Some("  ")).unwrap();
        assert_eq!(groups(&connection)[1].1, None);
    }
}
