//! Websites Claude may use in a project's previews. Kept on this computer only, as a project's own files could add to them.

use std::path::{Path, PathBuf};

use rusqlite::{Connection, params};
use tauri::{State, Url};

use crate::{
    connectors::project_of,
    db::{self, Database},
    run_commands::project_key,
};

/// The scheme, host and port of a web address, or `None` for anything else.
pub fn origin_of(url: &str) -> Option<String> {
    let url = Url::parse(url).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.origin().ascii_serialization())
}

fn sites(connection: &Connection, project: &Path) -> rusqlite::Result<Vec<String>> {
    connection
        .prepare("SELECT origin FROM preview_sites WHERE project = ?1 ORDER BY allowed_at, origin")?
        .query_map([project_key(project)], |row| row.get(0))?
        .collect()
}

fn allow(connection: &Connection, project: &Path, origin: &str) -> Result<(), String> {
    if origin.contains('*') || origin_of(origin).as_deref() != Some(origin) {
        return Err(format!("{origin} isn't a website."));
    }
    connection
        .execute(
            "INSERT OR IGNORE INTO preview_sites (project, origin, allowed_at) VALUES (?1, ?2, ?3)",
            params![project_key(project), origin, db::now()],
        )
        .map(drop)
        .map_err(|error| format!("Couldn't keep your answer: {error}"))
}

fn forget(connection: &Connection, project: &Path, origin: &str) -> rusqlite::Result<()> {
    connection
        .execute(
            "DELETE FROM preview_sites WHERE project = ?1 AND origin = ?2",
            params![project_key(project), origin],
        )
        .map(drop)
}

#[tauri::command(async)]
pub fn preview_sites(
    folder: PathBuf,
    database: State<'_, Database>,
) -> Result<Vec<String>, String> {
    sites(&database.lock(), &project_of(&folder)).map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn allow_preview_site(
    folder: PathBuf,
    origin: String,
    database: State<'_, Database>,
) -> Result<(), String> {
    allow(&database.lock(), &project_of(&folder), &origin)
}

#[tauri::command(async)]
pub fn forget_preview_site(
    folder: PathBuf,
    origin: String,
    database: State<'_, Database>,
) -> Result<(), String> {
    forget(&database.lock(), &project_of(&folder), &origin).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_origin_is_a_web_address_without_the_rest() {
        let origin = |url: &str| origin_of(url);
        assert_eq!(
            origin("https://App.Example.com:443/orders?token=abc#top").as_deref(),
            Some("https://app.example.com")
        );
        assert_eq!(
            origin("http://app.example.com:8080").as_deref(),
            Some("http://app.example.com:8080")
        );
        assert_eq!(
            origin("https://app.example.com@evil.test/").as_deref(),
            Some("https://evil.test")
        );
        for other in [
            "about:blank",
            "file:///C:/a",
            "blob:https://a.test/1",
            "data:text/html,a",
            "",
        ] {
            assert_eq!(origin(other), None, "{other}");
        }
    }

    #[test]
    fn keeps_exact_sites_for_one_project() {
        let connection = db::in_memory();
        let (app, other) = (Path::new("C:\\Code\\App"), Path::new("C:\\Code\\Other"));
        allow(&connection, app, "https://app.example.com").unwrap();
        allow(&connection, app, "https://app.example.com").unwrap();
        allow(&connection, app, "http://login.example.com:8080").unwrap();
        let mut kept = sites(&connection, Path::new("c:/code/app/")).unwrap();
        kept.sort();
        assert_eq!(
            kept,
            ["http://login.example.com:8080", "https://app.example.com"]
        );
        assert!(sites(&connection, other).unwrap().is_empty());

        forget(&connection, app, "https://app.example.com").unwrap();
        assert_eq!(
            sites(&connection, app).unwrap(),
            ["http://login.example.com:8080"]
        );
    }

    #[test]
    fn refuses_what_is_not_one_exact_site() {
        let connection = db::in_memory();
        for wrong in [
            "https://*.example.com",
            "https://app.example.com/",
            "https://app.example.com/a",
            "https://App.example.com",
            "https://app.example.com:443",
            "app.example.com",
            "file:///C:/a",
            "null",
        ] {
            assert!(
                allow(&connection, Path::new("C:\\app"), wrong).is_err(),
                "{wrong}"
            );
        }
    }
}
