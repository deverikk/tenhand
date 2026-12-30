use rusqlite::{Connection, functions::FunctionFlags, params};
use tauri::{AppHandle, State};

use crate::db::{self, Database};

fn tidy(path: &str) -> String {
    path.trim()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_string()
}

// Matches the frontend's comparablePath: Windows paths ignore case and either slash works.
pub fn key(path: &str) -> String {
    tidy(path).to_lowercase()
}

pub fn add_functions(connection: &Connection) -> rusqlite::Result<()> {
    connection.create_scalar_function(
        "folder_key",
        1,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        |context| Ok(context.get::<Option<String>>(0)?.map(|path| key(&path))),
    )
}

#[tauri::command(async)]
pub fn remove_project(
    app: AppHandle,
    database: State<'_, Database>,
    path: String,
) -> Result<(), String> {
    remove(&database.lock(), &path, db::now())
        .map_err(|error| format!("Couldn't remove the project: {error}"))?;
    crate::sidecar::sessions_changed(&app);
    Ok(())
}

fn remove(connection: &Connection, path: &str, now: i64) -> rusqlite::Result<()> {
    connection.execute(
        "INSERT INTO projects (key, path, added_at, removed) VALUES (?1, ?2, ?3, 1)
         ON CONFLICT (key) DO UPDATE SET removed = 1",
        params![key(path), tidy(path), now],
    )?;
    Ok(())
}

pub fn restore(connection: &Connection, path: &str) -> rusqlite::Result<()> {
    connection.execute(
        "UPDATE projects SET removed = 0 WHERE key = ?1",
        [key(path)],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        search,
        sessions::{self, Settings},
    };

    fn session_ids(connection: &Connection) -> Vec<String> {
        sessions::list(connection)
            .unwrap()
            .into_iter()
            .map(|session| session.id)
            .collect()
    }

    fn start(connection: &Connection, id: &str, folder: &str, prompt: &str) {
        let settings = Settings {
            model: None,
            effort: None,
        };
        sessions::started(connection, id, Some(folder), prompt, &settings, 1).unwrap();
        search::store(connection, id, prompt, 1).unwrap();
    }

    #[test]
    fn removing_hides_the_project_sessions_from_the_list_and_search() {
        let connection = db::in_memory();
        start(&connection, "kept", r"C:\code\site", "hello there");
        start(&connection, "hidden", r"c:/code/tenhand/", "hello again");
        remove(&connection, r"C:\Code\Tenhand", 2).unwrap();
        assert_eq!(session_ids(&connection), ["kept"]);
        let hits: Vec<String> = search::search(&connection, "hello", None)
            .unwrap()
            .into_iter()
            .map(|hit| hit.id)
            .collect();
        assert_eq!(hits, ["kept"]);
    }

    #[test]
    fn treats_non_ascii_case_alike() {
        let connection = db::in_memory();
        start(&connection, "a", r"C:\Projektai\Šaltinis", "hi");
        remove(&connection, r"c:\projektai\šaltinis", 2).unwrap();
        assert!(session_ids(&connection).is_empty());
    }

    #[test]
    fn restoring_brings_the_sessions_back() {
        let connection = db::in_memory();
        start(&connection, "a", r"C:\code\Tenhand", "hi");
        remove(&connection, r"C:\code\Tenhand", 2).unwrap();
        remove(&connection, r"C:\code\Tenhand\", 3).unwrap();
        restore(&connection, "c:/code/tenhand").unwrap();
        assert_eq!(session_ids(&connection), ["a"]);
    }
}
