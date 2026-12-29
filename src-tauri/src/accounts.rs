//! The Claude accounts Claude Code can work as. Each has a folder of its own, where Claude Code
//! keeps its sign-in; Tenhand only remembers what the account is called.

use std::{
    collections::HashSet,
    env, fs,
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError},
};

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::{
    account_folder::{self, Main},
    db::Database,
    instructions::config_folder,
};

/// The one Claude Code uses by itself, also in a terminal.
pub const MAIN: &str = "main";

/// How the sidecar is told which account to start Claude Code as.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Account {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<PathBuf>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plugins: Option<PathBuf>,
}

impl Account {
    pub fn main() -> Self {
        Self {
            id: MAIN.into(),
            folder: None,
            plugins: None,
        }
    }

    pub fn env(&self) -> Vec<(&'static str, &Path)> {
        let folder = self.folder.as_deref();
        let plugins = self.plugins.as_deref();
        [
            ("CLAUDE_CONFIG_DIR", folder),
            ("CLAUDE_CODE_PLUGIN_CACHE_DIR", plugins),
        ]
        .into_iter()
        .filter_map(|(name, value)| Some((name, value?)))
        .collect()
    }
}

pub fn root(app: &AppHandle) -> Result<PathBuf, String> {
    let data = app.path().app_local_data_dir();
    Ok(data.map_err(|error| error.to_string())?.join("accounts"))
}

pub fn main_folder(app: &AppHandle) -> Result<Main, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let chosen = env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from);
    Ok(Main {
        config: config_folder(&home),
        state: chosen.unwrap_or(home).join(".claude.json"),
    })
}

fn wrong(error: rusqlite::Error) -> String {
    format!("Couldn't read your Claude accounts: {error}")
}

pub fn in_use_id(connection: &Connection) -> rusqlite::Result<String> {
    let found = connection
        .query_row("SELECT id FROM accounts WHERE in_use", [], |row| row.get(0))
        .optional()?;
    Ok(found.unwrap_or_else(|| MAIN.into()))
}

/// One that never ran here has the account in use.
fn id_of_session(connection: &Connection, session: &str) -> rusqlite::Result<String> {
    let found = connection
        .query_row(
            "SELECT coalesce(account, ?2) FROM sessions WHERE id = ?1",
            params![session, MAIN],
            |row| row.get(0),
        )
        .optional()?;
    found.map_or_else(|| in_use_id(connection), Ok)
}

pub fn in_use(app: &AppHandle) -> Result<Account, String> {
    let id = in_use_id(&app.state::<Database>().lock()).map_err(wrong)?;
    ready(app, &id)
}

pub fn of_session(app: &AppHandle, session: &str) -> Result<Account, String> {
    let id = id_of_session(&app.state::<Database>().lock(), session).map_err(wrong)?;
    ready(app, &id)
}

static PREPARING: Mutex<()> = Mutex::new(());

/// The account, with its settings brought up to date for a start of Claude Code.
pub fn ready(app: &AppHandle, id: &str) -> Result<Account, String> {
    if id == MAIN {
        return Ok(Account::main());
    }
    let main = main_folder(app)?;
    let folder = root(app)?.join(id);
    let _one_at_a_time = PREPARING.lock().unwrap_or_else(PoisonError::into_inner);
    account_folder::prepare(&folder, &main)
        .map_err(|error| format!("Couldn't get the account's folder ready: {error}"))?;
    Ok(Account {
        id: id.into(),
        folder: Some(folder),
        plugins: Some(main.config.join("plugins")),
    })
}

/// Picks up what changed in the folder of the account in use.
pub fn share(app: &AppHandle) {
    if let Err(error) = in_use(app) {
        log_error!("[accounts] {error}");
    }
}

/// Deletes the folders left behind when a sign-in or a removal was cut short.
pub fn tidy(app: &AppHandle) {
    let known = known_ids(&app.state::<Database>().lock());
    let (Ok(known), Ok(root)) = (known, root(app)) else {
        return;
    };
    for entry in fs::read_dir(root).into_iter().flatten().flatten() {
        if known.contains(&*entry.file_name().to_string_lossy()) {
            continue;
        }
        if let Err(error) = account_folder::delete(&entry.path()) {
            log_error!("[accounts] could not delete an old folder: {error}");
        }
    }
}

pub fn known_ids(connection: &Connection) -> rusqlite::Result<HashSet<String>> {
    connection
        .prepare("SELECT id FROM accounts")?
        .query_map([], |row| row.get(0))?
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{db, sessions};

    fn start(connection: &Connection, id: &str) {
        let settings = sessions::Settings::default();
        sessions::started(connection, id, None, "hi", &settings, 1).unwrap();
    }

    #[test]
    fn a_session_keeps_the_account_it_started_with() {
        let connection = db::in_memory();
        connection
            .execute_batch(
                "INSERT INTO sessions (id, created_at, updated_at) VALUES ('before', 0, 0);
                 INSERT INTO accounts (id) VALUES ('work');",
            )
            .unwrap();
        start(&connection, "first");
        connection
            .execute_batch("UPDATE accounts SET in_use = id = 'work'")
            .unwrap();
        start(&connection, "first");
        start(&connection, "second");
        let account = |id| id_of_session(&connection, id).unwrap();
        assert_eq!(account("before"), MAIN);
        assert_eq!(account("first"), MAIN);
        assert_eq!(account("second"), "work");
        assert_eq!(account("not started"), "work");
    }

    #[test]
    fn only_an_added_account_changes_the_environment() {
        assert!(Account::main().env().is_empty());
        let work = Account {
            id: "work".into(),
            folder: Some("C:/accounts/work".into()),
            plugins: Some("C:/main/plugins".into()),
        };
        assert_eq!(work.env().len(), 2);
    }
}
