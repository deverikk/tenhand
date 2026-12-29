use rusqlite::Connection;
use serde::Serialize;
use tauri::State;

use crate::db::Database;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Spending {
    session_id: String,
    folder: Option<String>,
    day: String,
    cost_usd: f64,
    tokens: i64,
}

#[tauri::command(async)]
pub fn read_spending(days: u32, database: State<'_, Database>) -> Result<Vec<Spending>, String> {
    read(&database.lock(), days)
        .map_err(|error| format!("Couldn't read what your sessions cost: {error}"))
}

/// The last `days` days, today included.
fn read(connection: &Connection, days: u32) -> rusqlite::Result<Vec<Spending>> {
    connection
        .prepare(
            "SELECT session_id, folder, day, cost_usd, tokens FROM spending
             WHERE day > date('now', 'localtime', '-' || ?1 || ' days')
             ORDER BY day, session_id",
        )?
        .query_map([days], |row| {
            Ok(Spending {
                session_id: row.get(0)?,
                folder: row.get(1)?,
                day: row.get(2)?,
                cost_usd: row.get(3)?,
                tokens: row.get(4)?,
            })
        })?
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::{
        db,
        sessions::{self, Settings, Update},
    };

    fn start(connection: &Connection, id: &str) {
        let settings = Settings {
            model: None,
            effort: None,
        };
        sessions::started(connection, id, Some(r"C:\code\site"), "hi", &settings, 1).unwrap();
    }

    fn spend(connection: &Connection, id: &str, usd: f64, input: i64) {
        let result = json!({
            "total_cost_usd": usd,
            "modelUsage": { "m": { "inputTokens": input, "outputTokens": 10 } }
        });
        sessions::apply(
            connection,
            &Update::Spent {
                id,
                result: &result,
            },
            1,
        )
        .unwrap();
    }

    fn totals(connection: &Connection, days: u32) -> Vec<(f64, i64)> {
        read(connection, days)
            .unwrap()
            .into_iter()
            .map(|row| (row.cost_usd, row.tokens))
            .collect()
    }

    fn move_back(connection: &Connection, days: u32) {
        connection
            .execute(
                "UPDATE spending SET day = date('now', 'localtime', '-' || ?1 || ' days')",
                [days],
            )
            .unwrap();
    }

    #[test]
    fn counts_only_what_a_running_total_grew_by() {
        let connection = db::in_memory();
        start(&connection, "a");
        spend(&connection, "a", 1.0, 90);
        move_back(&connection, 1);
        spend(&connection, "a", 1.5, 140);
        spend(&connection, "a", 0.0, 0);
        assert_eq!(totals(&connection, 2), [(1.0, 100), (0.5, 50)]);
    }

    #[test]
    fn adds_the_tokens_of_a_cost_that_was_read_early() {
        let connection = db::in_memory();
        start(&connection, "a");
        let early = Update::Cost { id: "a", usd: 2.0 };
        sessions::apply(&connection, &early, 1).unwrap();
        spend(&connection, "a", 2.0, 90);
        assert_eq!(totals(&connection, 1), [(2.0, 100)]);
    }

    #[test]
    fn leaves_out_days_before_the_range() {
        let connection = db::in_memory();
        start(&connection, "a");
        spend(&connection, "a", 1.0, 0);
        move_back(&connection, 7);
        assert!(totals(&connection, 7).is_empty());
        assert_eq!(totals(&connection, 8).len(), 1);
    }

    #[test]
    fn keeps_what_a_deleted_session_cost() {
        let connection = db::in_memory();
        start(&connection, "a");
        spend(&connection, "a", 1.0, 0);
        connection.execute("DELETE FROM sessions", []).unwrap();
        assert_eq!(totals(&connection, 1), [(1.0, 10)]);
    }
}
