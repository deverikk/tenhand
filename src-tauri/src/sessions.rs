use rusqlite::{Connection, params};
use serde_json::Value;

#[derive(Debug, Default)]
pub struct Settings<'a> {
    pub model: Option<&'a str>,
    pub effort: Option<&'a str>,
}

#[derive(Debug, Clone, Copy)]
pub enum Setting {
    Model,
    Effort,
}

// Every prompt starts a run, resumed ones included: it brings the settings up to date and
// clears the last outcome. The folder stays as first saved. The permission mode isn't kept:
// a resumed session should start in the default mode rather than quietly come back in auto.
pub fn started(
    connection: &Connection,
    id: &str,
    folder: Option<&str>,
    settings: &Settings,
    now: i64,
) -> rusqlite::Result<()> {
    connection.execute(
        "INSERT INTO sessions (id, folder, model, effort, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)
         ON CONFLICT (id) DO UPDATE SET
             model = excluded.model,
             effort = excluded.effort,
             outcome = NULL,
             updated_at = excluded.updated_at",
        params![id, folder, settings.model, settings.effort, now],
    )?;
    Ok(())
}

pub fn changed(
    connection: &Connection,
    id: &str,
    setting: Setting,
    value: Option<&str>,
) -> rusqlite::Result<()> {
    let sql = match setting {
        Setting::Model => "UPDATE sessions SET model = ?2 WHERE id = ?1",
        Setting::Effort => "UPDATE sessions SET effort = ?2 WHERE id = ?1",
    };
    connection.execute(sql, params![id, value])?;
    Ok(())
}

pub fn record(
    connection: &Connection,
    kind: &str,
    payload: &Value,
    now: i64,
) -> rusqlite::Result<()> {
    let Some(id) = payload["sessionId"].as_str() else {
        return Ok(());
    };
    match kind {
        "session.message" if payload["message"]["type"] == "result" => {
            spent(connection, id, &payload["message"])
        }
        "session.ended" => {
            connection.execute(
                "UPDATE sessions SET outcome = ?2, updated_at = ?3 WHERE id = ?1",
                params![id, payload["reason"].as_str(), now],
            )?;
            Ok(())
        }
        _ => Ok(()),
    }
}

// Each result carries the session's running totals, including turns before a resume.
// A crashed run can report zeros, so a smaller total never replaces a larger one.
fn spent(connection: &Connection, id: &str, result: &Value) -> rusqlite::Result<()> {
    let tokens = |key: &str| -> i64 {
        result["modelUsage"].as_object().map_or(0, |models| {
            models
                .values()
                .filter_map(|model| model[key].as_i64())
                .sum()
        })
    };
    connection.execute(
        "UPDATE sessions SET
             cost_usd = ?2,
             input_tokens = ?3,
             output_tokens = ?4,
             cache_read_tokens = ?5,
             cache_write_tokens = ?6
         WHERE id = ?1 AND ?2 >= cost_usd",
        params![
            id,
            result["total_cost_usd"].as_f64().unwrap_or(0.0),
            tokens("inputTokens"),
            tokens("outputTokens"),
            tokens("cacheReadInputTokens"),
            tokens("cacheCreationInputTokens"),
        ],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::db;

    #[derive(Debug, PartialEq)]
    struct Row {
        folder: Option<String>,
        model: Option<String>,
        effort: Option<String>,
        outcome: Option<String>,
        created_at: i64,
        updated_at: i64,
    }

    fn row(connection: &Connection, id: &str) -> Row {
        connection
            .query_row(
                "SELECT folder, model, effort, outcome, created_at, updated_at
                 FROM sessions WHERE id = ?1",
                [id],
                |row| {
                    Ok(Row {
                        folder: row.get(0)?,
                        model: row.get(1)?,
                        effort: row.get(2)?,
                        outcome: row.get(3)?,
                        created_at: row.get(4)?,
                        updated_at: row.get(5)?,
                    })
                },
            )
            .unwrap()
    }

    fn usage(connection: &Connection, id: &str) -> (f64, [i64; 4]) {
        connection
            .query_row(
                "SELECT cost_usd, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens
                 FROM sessions WHERE id = ?1",
                [id],
                |row| Ok((row.get(0)?, [row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?])),
            )
            .unwrap()
    }

    fn result(cost: f64, input: i64) -> Value {
        json!({
            "sessionId": "s1",
            "message": {
                "type": "result",
                "total_cost_usd": cost,
                "modelUsage": {
                    "claude-opus-5-5": {
                        "inputTokens": input, "outputTokens": 30,
                        "cacheReadInputTokens": 400, "cacheCreationInputTokens": 50
                    },
                    "claude-haiku-5-5": {
                        "inputTokens": 5, "outputTokens": 1,
                        "cacheReadInputTokens": 0, "cacheCreationInputTokens": 9
                    }
                }
            }
        })
    }

    const OPUS: Settings = Settings {
        model: Some("opus"),
        effort: Some("high"),
    };

    #[test]
    fn saves_a_new_session_with_its_settings() {
        let connection = db::in_memory();
        started(&connection, "s1", Some(r"C:\work"), &OPUS, 100).unwrap();
        assert_eq!(
            row(&connection, "s1"),
            Row {
                folder: Some(r"C:\work".into()),
                model: Some("opus".into()),
                effort: Some("high".into()),
                outcome: None,
                created_at: 100,
                updated_at: 100,
            }
        );
        assert_eq!(usage(&connection, "s1"), (0.0, [0, 0, 0, 0]));
    }

    #[test]
    fn a_later_prompt_keeps_the_folder_and_takes_the_new_settings() {
        let connection = db::in_memory();
        started(&connection, "s1", Some(r"C:\work"), &OPUS, 100).unwrap();
        record(
            &connection,
            "session.ended",
            &json!({ "sessionId": "s1", "reason": "failed" }),
            150,
        )
        .unwrap();
        started(
            &connection,
            "s1",
            Some(r"C:\other"),
            &Settings::default(),
            250,
        )
        .unwrap();
        assert_eq!(
            row(&connection, "s1"),
            Row {
                folder: Some(r"C:\work".into()),
                model: None,
                effort: None,
                outcome: None,
                created_at: 100,
                updated_at: 250,
            }
        );
    }

    #[test]
    fn follows_settings_switched_mid_run() {
        let connection = db::in_memory();
        started(&connection, "s1", None, &OPUS, 100).unwrap();
        changed(&connection, "s1", Setting::Model, Some("haiku")).unwrap();
        changed(&connection, "s1", Setting::Effort, None).unwrap();
        let saved = row(&connection, "s1");
        assert_eq!(saved.model.as_deref(), Some("haiku"));
        assert_eq!(saved.effort, None);
    }

    #[test]
    fn records_how_a_run_ended() {
        let connection = db::in_memory();
        started(&connection, "s1", None, &OPUS, 100).unwrap();
        record(
            &connection,
            "session.ended",
            &json!({ "sessionId": "s1", "reason": "stopped" }),
            180,
        )
        .unwrap();
        let saved = row(&connection, "s1");
        assert_eq!(saved.outcome.as_deref(), Some("stopped"));
        assert_eq!(saved.updated_at, 180);
    }

    #[test]
    fn rejects_an_unknown_outcome() {
        let connection = db::in_memory();
        started(&connection, "s1", None, &OPUS, 100).unwrap();
        let ended = json!({ "sessionId": "s1", "reason": "exploded" });
        assert!(record(&connection, "session.ended", &ended, 180).is_err());
    }

    #[test]
    fn adds_up_the_tokens_of_every_model() {
        let connection = db::in_memory();
        started(&connection, "s1", None, &OPUS, 100).unwrap();
        record(&connection, "session.message", &result(0.42, 20), 120).unwrap();
        assert_eq!(usage(&connection, "s1"), (0.42, [25, 31, 400, 59]));
    }

    #[test]
    fn keeps_the_larger_total_when_a_crashed_run_reports_less() {
        let connection = db::in_memory();
        started(&connection, "s1", None, &OPUS, 100).unwrap();
        record(&connection, "session.message", &result(0.42, 20), 120).unwrap();
        record(&connection, "session.message", &result(0.0, 0), 130).unwrap();
        assert_eq!(usage(&connection, "s1").0, 0.42);
        record(&connection, "session.message", &result(0.5, 90), 140).unwrap();
        assert_eq!(usage(&connection, "s1"), (0.5, [95, 31, 400, 59]));
    }

    #[test]
    fn ignores_other_events() {
        let connection = db::in_memory();
        started(&connection, "s1", None, &OPUS, 100).unwrap();
        let text = json!({ "sessionId": "s1", "message": { "type": "assistant" } });
        record(&connection, "session.message", &text, 120).unwrap();
        record(&connection, "sidecar.ready", &json!({ "pid": 1 }), 120).unwrap();
        assert_eq!(row(&connection, "s1").updated_at, 100);
        assert_eq!(usage(&connection, "s1").0, 0.0);
    }
}
