use std::path::{Component, Path};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::{
    db::Database,
    sidecar::{self, Command, Sidecar},
};

/// What a session may use and spend, besides its model, effort and mode.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    /// Folders Claude may use besides the session's own.
    pub folders: Vec<String>,
    /// Takes over while the session's model is overloaded.
    pub fallback_model: Option<String>,
    pub fast_mode: bool,
    /// In US dollars, for everything the session has cost since its first message.
    pub limit: Option<f64>,
    /// None is what Claude Code's own settings say.
    pub output_style: Option<String>,
}

#[tauri::command(async)]
pub fn save_session_options(
    session_id: String,
    options: Options,
    app: AppHandle,
    sidecar: State<'_, Sidecar>,
    database: State<'_, Database>,
) -> Result<(), String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    check(&options, &home)?;
    save(&database.lock(), &session_id, &options)
        .map_err(|error| format!("Couldn't save this session's settings: {error}"))?;
    sidecar::sessions_changed(&app);
    // A session that isn't running reads them when it starts.
    let _ = sidecar.send(&Command::SessionSetOptions {
        session_id,
        options,
    });
    Ok(())
}

/// The least and the most the folder's last ten sessions cost.
#[tauri::command(async)]
pub fn usual_cost(
    folder: Option<String>,
    session_id: Option<String>,
    database: State<'_, Database>,
) -> Result<Option<(f64, f64)>, String> {
    range(&database.lock(), folder.as_deref(), session_id.as_deref())
        .map_err(|error| format!("Couldn't read what sessions here cost: {error}"))
}

fn check(options: &Options, home: &Path) -> Result<(), String> {
    if let Some(folder) = options
        .folders
        .iter()
        .find(|folder| too_wide(Path::new(folder), home))
    {
        return Err(format!("{folder} is too much to share with a session."));
    }
    match options.limit {
        Some(limit) if !limit.is_finite() || limit <= 0.0 => {
            Err("A spending limit is an amount above zero.".into())
        }
        _ => Ok(()),
    }
}

/// A whole drive, or a folder with the user's own in it.
pub(crate) fn too_wide(folder: &Path, home: &Path) -> bool {
    let named = folder
        .components()
        .any(|part| matches!(part, Component::Normal(_)));
    let lower = |path: &Path| path.to_string_lossy().to_lowercase().replace('/', "\\");
    !folder.is_absolute()
        || !named
        || folder.components().any(|part| part == Component::ParentDir)
        || Path::new(&lower(home)).starts_with(lower(folder))
}

pub fn saved(connection: &Connection, id: &str) -> rusqlite::Result<Options> {
    connection
        .query_row(
            "SELECT folders, fallback_model, fast_mode, spend_limit, output_style
             FROM session_options WHERE session_id = ?1",
            [id],
            |row| {
                let folders: String = row.get(0)?;
                Ok(Options {
                    folders: serde_json::from_str(&folders).unwrap_or_default(),
                    fallback_model: row.get(1)?,
                    fast_mode: row.get(2)?,
                    limit: row.get(3)?,
                    output_style: row.get(4)?,
                })
            },
        )
        .optional()
        .map(Option::unwrap_or_default)
}

// Kept from before a session's first message, when it has no row of its own yet.
fn save(connection: &Connection, id: &str, options: &Options) -> rusqlite::Result<()> {
    connection
        .execute(
            "INSERT INTO session_options (session_id, folders, fallback_model, fast_mode, spend_limit, output_style)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT (session_id) DO UPDATE SET
                 folders = excluded.folders,
                 fallback_model = excluded.fallback_model,
                 fast_mode = excluded.fast_mode,
                 spend_limit = excluded.spend_limit,
                 output_style = excluded.output_style",
            params![
                id,
                serde_json::json!(options.folders).to_string(),
                options.fallback_model,
                options.fast_mode,
                options.limit,
                options.output_style
            ],
        )
        .map(drop)
}

pub fn cost(connection: &Connection, id: &str) -> rusqlite::Result<f64> {
    connection
        .query_row("SELECT cost_usd FROM sessions WHERE id = ?1", [id], |row| {
            row.get(0)
        })
        .optional()
        .map(Option::unwrap_or_default)
}

fn range(
    connection: &Connection,
    folder: Option<&str>,
    but: Option<&str>,
) -> rusqlite::Result<Option<(f64, f64)>> {
    connection.query_row(
        "SELECT min(cost_usd), max(cost_usd) FROM (
             SELECT cost_usd FROM sessions
             WHERE cost_usd > 0 AND id IS NOT ?2
                 AND ((?1 IS NULL AND folder IS NULL) OR folder_key(folder) = folder_key(?1))
             ORDER BY updated_at DESC LIMIT 10
         )",
        params![folder, but],
        |row| {
            let (least, most): (Option<f64>, Option<f64>) = (row.get(0)?, row.get(1)?);
            Ok(least.zip(most))
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{db, sessions};

    fn options() -> Options {
        Options {
            folders: vec![r"D:\lib".into()],
            fallback_model: Some("sonnet".into()),
            fast_mode: true,
            limit: Some(5.0),
            output_style: Some("Concise".into()),
        }
    }

    fn started(connection: &Connection, id: &str, folder: Option<&str>, cost: f64, now: i64) {
        sessions::started(
            connection,
            id,
            folder,
            "hi",
            &sessions::Settings::default(),
            now,
        )
        .unwrap();
        connection
            .execute(
                "UPDATE sessions SET cost_usd = ?2 WHERE id = ?1",
                params![id, cost],
            )
            .unwrap();
    }

    #[test]
    fn keeps_options_from_before_the_first_message_until_the_session_goes() {
        let connection = db::in_memory();
        assert_eq!(saved(&connection, "s1").unwrap(), Options::default());
        save(&connection, "s1", &options()).unwrap();
        started(&connection, "s1", None, 0.0, 1);
        assert_eq!(saved(&connection, "s1").unwrap(), options());
        save(&connection, "s1", &Options::default()).unwrap();
        assert_eq!(saved(&connection, "s1").unwrap(), Options::default());
        save(&connection, "s1", &options()).unwrap();
        sessions::delete(&connection, "s1").unwrap();
        assert_eq!(saved(&connection, "s1").unwrap(), Options::default());
    }

    #[test]
    fn refuses_a_whole_drive_and_the_users_own_folder() {
        let home = Path::new(r"C:\Users\ann");
        for wide in [
            r"C:\",
            r"D:\",
            r"c:\users",
            "C:/Users/Ann",
            r"C:\Users\ann\",
            r"C:\Users\ann\a\..",
            r"\\server\share\",
            "lib",
        ] {
            assert!(too_wide(Path::new(wide), home), "{wide}");
        }
        for fine in [r"C:\Users\ann\lib", r"D:\lib", r"\\server\share\lib"] {
            assert!(!too_wide(Path::new(fine), home), "{fine}");
        }
    }

    #[test]
    fn refuses_a_limit_that_is_no_amount() {
        let home = Path::new(r"C:\Users\ann");
        for limit in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            let options = Options {
                limit: Some(limit),
                ..Options::default()
            };
            assert!(check(&options, home).is_err());
        }
        assert!(check(&options(), home).is_ok());
    }

    #[test]
    fn knows_what_other_sessions_of_the_folder_cost() {
        let connection = db::in_memory();
        assert_eq!(range(&connection, Some("C:/app"), None).unwrap(), None);
        started(&connection, "old", Some(r"C:\app"), 90.0, 1);
        for index in 0..10 {
            let cost = 0.4 + f64::from(index);
            started(
                &connection,
                &format!("s{index}"),
                Some(r"C:\app"),
                cost,
                i64::from(index) + 2,
            );
        }
        started(&connection, "elsewhere", Some(r"C:\other"), 50.0, 20);
        started(&connection, "free", Some(r"C:\app"), 0.0, 21);
        assert_eq!(
            range(&connection, Some("c:/app/"), None).unwrap(),
            Some((0.4, 9.4))
        );
        assert_eq!(
            range(&connection, None, None).unwrap(),
            None,
            "sessions without a folder are apart"
        );
    }
}
