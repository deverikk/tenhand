use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::{
    connectors::{self, is_secret, project_of},
    db::Database,
    projects,
    sidecar::{EffortLevel, SessionMode},
    start_folder,
};

const KEYRING_SERVICE: &str = "Tenhand variable";

/// What new sessions and cards of a project start with. None is Tenhand's own default.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Defaults {
    pub model: Option<String>,
    pub effort: Option<EffortLevel>,
    pub permission_mode: Option<SessionMode>,
    pub place: Option<Place>,
    pub output_style: Option<String>,
    /// Where Claude Code starts, when that isn't the project's own folder.
    pub start_folder: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Place {
    Worktree,
    Checkout,
}

#[derive(Serialize)]
pub struct Shown {
    name: String,
    /// Left out while it's hidden on screen.
    value: Option<String>,
}

#[derive(Deserialize)]
pub struct Variable {
    name: String,
    value: String,
}

fn failed(what: &str) -> impl Fn(rusqlite::Error) -> String {
    move |error| format!("Couldn't {what} this project's settings: {error}")
}

#[tauri::command(async)]
pub fn project_defaults(
    folder: PathBuf,
    database: State<'_, Database>,
) -> Result<Defaults, String> {
    defaults_of(&database.lock(), &folder).map_err(failed("read"))
}

#[tauri::command(async)]
pub fn save_project_defaults(
    folder: PathBuf,
    defaults: Defaults,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<(), String> {
    let before = defaults_of(&database.lock(), &folder).map_err(failed("read"))?;
    if let Some(start) = &defaults.start_folder
        && before.start_folder.as_ref() != Some(start)
    {
        let home = app.path().home_dir().map_err(|error| error.to_string())?;
        start_folder::check(start, &folder, &home)?;
    }
    save_defaults_of(&database.lock(), &folder, &defaults).map_err(failed("save"))
}

#[tauri::command(async)]
pub fn project_variables(
    folder: PathBuf,
    database: State<'_, Database>,
) -> Result<Vec<Shown>, String> {
    let project = key_of(&folder);
    let names = names(&database.lock(), &project).map_err(failed("read"))?;
    Ok(names
        .into_iter()
        .map(|name| {
            let value = kept(&project, &name).filter(|value| !is_secret(&name, value));
            Shown { name, value }
        })
        .collect())
}

/// The address git puts on commits made in this project.
#[tauri::command(async)]
pub fn commit_email(path: PathBuf) -> Result<String, String> {
    crate::worktree::git(&path, &["config", "user.email"])
}

/// One value, for the eye button.
#[tauri::command(async)]
pub fn project_variable(folder: PathBuf, name: String) -> Result<String, String> {
    kept(&key_of(&folder), &name)
        .ok_or_else(|| format!("Windows no longer has {name}. Add it again."))
}

#[tauri::command(async)]
pub fn save_project_variables(
    folder: PathBuf,
    variables: Vec<Variable>,
    database: State<'_, Database>,
) -> Result<(), String> {
    let project = key_of(&folder);
    for Variable { name, value } in &variables {
        check(name, value)?;
    }
    for Variable { name, value } in &variables {
        entry(&project, name)?
            .set_password(value)
            .map_err(|error| match error {
                keyring::Error::TooLong(..) => {
                    format!("The value of {name} is too long for Windows to keep.")
                }
                error => format!("Windows couldn't keep {name}: {error}"),
            })?;
        add_name(&database.lock(), &project, name).map_err(failed("save"))?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn remove_project_variable(
    folder: PathBuf,
    name: String,
    database: State<'_, Database>,
) -> Result<(), String> {
    let project = key_of(&folder);
    match entry(&project, &name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => {}
        Err(error) => return Err(format!("Windows couldn't remove {name}: {error}")),
    }
    remove_name(&database.lock(), &project, &name).map_err(failed("save"))
}

/// The variables set for the project a folder or worktree belongs to.
pub fn variables(app: &AppHandle, folder: &Path) -> BTreeMap<String, String> {
    let project = key_of(folder);
    let found = names(&app.state::<Database>().lock(), &project);
    found
        .unwrap_or_else(|error| {
            log_error!("[projects] could not read the variables: {error}");
            Vec::new()
        })
        .into_iter()
        .filter_map(|name| {
            let value = kept(&project, &name)?;
            Some((name, value))
        })
        .collect()
}

/// What a session gets besides Windows' own variables: those of the project it works in, and the
/// keys of the connectors where it starts. A connector's key wins, as its name is Tenhand's.
pub fn for_session(app: &AppHandle, work: &Path, start: &Path) -> BTreeMap<String, String> {
    let mut all = variables(app, work);
    all.extend(connectors::keys(start));
    all
}

fn key_of(folder: &Path) -> String {
    projects::key(&project_of(folder).to_string_lossy())
}

/// Windows doesn't tell names apart by case, so neither does the entry.
fn entry(project: &str, name: &str) -> Result<keyring::Entry, String> {
    let user = format!("{project}|{}", name.to_uppercase());
    keyring::Entry::new(KEYRING_SERVICE, &user).map_err(|error| error.to_string())
}

fn kept(project: &str, name: &str) -> Option<String> {
    entry(project, name).ok()?.get_password().ok()
}

fn check(name: &str, value: &str) -> Result<(), String> {
    let mut letters = name.chars();
    let starts_well = letters
        .next()
        .is_some_and(|first| first.is_ascii_alphabetic() || first == '_');
    if !starts_well || !letters.all(|letter| letter.is_ascii_alphanumeric() || letter == '_') {
        return Err(
            "A name has letters, numbers and _ only, and doesn't start with a number.".into(),
        );
    }
    if name.eq_ignore_ascii_case("PORT") {
        return Err("PORT can't be set here. Tenhand gives each worktree its own.".into());
    }
    if value.contains('\0') {
        return Err(format!(
            "The value of {name} has a character Windows can't keep."
        ));
    }
    Ok(())
}

pub fn defaults_of(connection: &Connection, folder: &Path) -> rusqlite::Result<Defaults> {
    defaults(connection, &key_of(folder))
}

pub fn save_defaults_of(
    connection: &Connection,
    folder: &Path,
    chosen: &Defaults,
) -> rusqlite::Result<()> {
    save_defaults(connection, &key_of(folder), chosen)
}

fn defaults(connection: &Connection, project: &str) -> rusqlite::Result<Defaults> {
    let saved: Option<String> = connection
        .query_row(
            "SELECT defaults FROM project_settings WHERE project = ?1",
            [project],
            |row| row.get(0),
        )
        .optional()?;
    Ok(saved
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default())
}

fn save_defaults(
    connection: &Connection,
    project: &str,
    defaults: &Defaults,
) -> rusqlite::Result<()> {
    let text = serde_json::to_string(defaults).expect("defaults are plain values");
    connection.execute(
        "INSERT INTO project_settings (project, defaults) VALUES (?1, ?2)
         ON CONFLICT (project) DO UPDATE SET defaults = excluded.defaults",
        params![project, text],
    )?;
    Ok(())
}

fn names(connection: &Connection, project: &str) -> rusqlite::Result<Vec<String>> {
    connection
        .prepare("SELECT name FROM project_variables WHERE project = ?1 ORDER BY rowid")?
        .query_map([project], |row| row.get(0))?
        .collect()
}

fn add_name(connection: &Connection, project: &str, name: &str) -> rusqlite::Result<()> {
    connection.execute(
        "INSERT INTO project_variables (project, name) VALUES (?1, ?2)
         ON CONFLICT (project, name) DO UPDATE SET name = excluded.name",
        [project, name],
    )?;
    Ok(())
}

fn remove_name(connection: &Connection, project: &str, name: &str) -> rusqlite::Result<()> {
    connection.execute(
        "DELETE FROM project_variables WHERE project = ?1 AND name = ?2",
        [project, name],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    #[test]
    fn keeps_defaults_per_project() {
        let connection = db::in_memory();
        assert_eq!(defaults(&connection, "a").unwrap(), Defaults::default());
        let chosen = Defaults {
            model: Some("opus".into()),
            permission_mode: Some(SessionMode::AcceptEdits),
            place: Some(Place::Checkout),
            output_style: Some("Concise".into()),
            start_folder: Some(r"C:\studio".into()),
            ..Defaults::default()
        };
        save_defaults(&connection, "a", &chosen).unwrap();
        assert_eq!(defaults(&connection, "a").unwrap(), chosen);
        assert_eq!(defaults(&connection, "b").unwrap(), Defaults::default());
        save_defaults(&connection, "a", &Defaults::default()).unwrap();
        assert_eq!(defaults(&connection, "a").unwrap(), Defaults::default());
    }

    #[test]
    fn a_name_counts_once_however_it_is_written() {
        let connection = db::in_memory();
        for name in ["API_URL", "STRIPE_KEY", "api_url"] {
            add_name(&connection, "a", name).unwrap();
        }
        add_name(&connection, "b", "OTHER").unwrap();
        assert_eq!(names(&connection, "a").unwrap(), ["api_url", "STRIPE_KEY"]);
        remove_name(&connection, "a", "Api_Url").unwrap();
        assert_eq!(names(&connection, "a").unwrap(), ["STRIPE_KEY"]);
        assert_eq!(names(&connection, "b").unwrap(), ["OTHER"]);
    }

    #[test]
    fn the_database_has_no_place_for_a_value() {
        let connection = db::in_memory();
        let columns: Vec<String> = connection
            .prepare("SELECT name FROM pragma_table_info('project_variables')")
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(columns, ["project", "name"]);
    }

    #[test]
    fn refuses_names_that_would_not_work() {
        assert!(check("API_URL", "").is_ok());
        assert!(check("_x1", "a=b\nc").is_ok());
        for name in ["", "API URL", "1ST", "A=B", "ŽODIS", "PORT", "port"] {
            assert!(check(name, "x").is_err(), "{name}");
        }
        let refused = check("TOKEN", "secret\0value").unwrap_err();
        assert!(!refused.contains("secret"));
    }

    #[test]
    #[ignore = "writes to Windows Credential Manager"]
    fn windows_keeps_values_and_empty_ones() {
        let project = format!("tenhand-test-{}", std::process::id());
        for value in ["", "a=b \"c\" ž"] {
            entry(&project, "Name")
                .unwrap()
                .set_password(value)
                .unwrap();
            assert_eq!(kept(&project, "NAME").as_deref(), Some(value));
        }
        entry(&project, "NAME")
            .unwrap()
            .delete_credential()
            .unwrap();
        assert_eq!(kept(&project, "NAME"), None);
    }
}
