//! Where Claude Code starts, which decides whose instructions, skills, hooks and connectors it reads. The work stays in the project.

use std::path::Path;

use rusqlite::Connection;
use tauri::{AppHandle, Manager};

use crate::{
    connectors::project_of, db::Database, project_settings, projects, session_options::too_wide,
    sessions,
};

pub fn check(start: &str, project: &Path, home: &Path) -> Result<(), String> {
    let folder = Path::new(start);
    if !folder.is_dir() {
        return Err(format!("The folder {start} doesn't exist."));
    }
    if too_wide(folder, home) {
        return Err(format!(
            "{start} is too much to start in. Pick a folder with less in it."
        ));
    }
    let within = |inner: &str, outer: &str| Path::new(inner).starts_with(outer);
    let project = projects::key(&project_of(project).to_string_lossy());
    let start_key = projects::key(start);
    if start_key != project && within(&start_key, &project) {
        return Err(format!(
            "{start} is inside this project. Pick a folder around it or next to it."
        ));
    }
    Ok(())
}

/// Where new sessions of a project start, when that isn't the project's own folder.
pub fn of_project(connection: &Connection, folder: &Path) -> rusqlite::Result<Option<String>> {
    let start = project_settings::defaults_of(connection, folder)?.start_folder;
    let project = projects::key(&project_of(folder).to_string_lossy());
    Ok(start.filter(|start| projects::key(start) != project))
}

/// A session keeps the one it began with, as Claude Code finds its transcript by it.
pub fn of_session(connection: &Connection, id: &str) -> rusqlite::Result<Option<String>> {
    Ok(sessions::saved(connection, id)?.and_then(|saved| saved.start_folder))
}

pub fn still_there(start: Option<String>) -> Result<Option<String>, String> {
    match start {
        Some(start) if !Path::new(&start).is_dir() => Err(format!(
            "The folder {start} isn't there anymore. Claude starts there for this project."
        )),
        start => Ok(start),
    }
}

/// The folder to ask Claude Code about a session with, given the one its work is in.
pub fn for_session(app: &AppHandle, id: &str, work: String) -> Result<String, String> {
    of_session(&app.state::<Database>().lock(), id)
        .map(|start| start.unwrap_or(work))
        .map_err(|error| format!("Couldn't read where this session started: {error}"))
}

#[cfg(test)]
mod tests {
    use std::{fs, path::PathBuf};

    use super::*;
    use crate::{
        db,
        project_settings::{Defaults, save_defaults_of},
    };

    fn scratch(name: &str) -> (PathBuf, PathBuf) {
        let root =
            std::env::temp_dir().join(format!("tenhand-start-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let project = root.join("studio/web");
        fs::create_dir_all(project.join("src")).unwrap();
        (root, project)
    }

    #[test]
    fn takes_a_folder_around_the_project_but_not_a_whole_drive_or_your_own() {
        let (root, project) = scratch("check");
        let home = root.join("studio");
        let checked =
            |start: &Path, home: &Path| check(&start.display().to_string(), &project, home);
        let elsewhere = root.join("me");
        assert!(checked(&root.join("studio"), &elsewhere).is_ok());
        assert!(checked(&project, &elsewhere).is_ok());
        for (start, home) in [
            (root.join("gone"), &elsewhere),
            (PathBuf::from("C:\\"), &elsewhere),
            (home.clone(), &home),
            (root.clone(), &home),
            (project.join("src"), &elsewhere),
        ] {
            assert!(checked(&start, home).is_err(), "{}", start.display());
        }
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_session_keeps_the_folder_it_began_with() {
        let connection = db::in_memory();
        let project = Path::new(r"C:\studio\web");
        let choose = |start: Option<&str>| {
            let defaults = Defaults {
                start_folder: start.map(str::to_owned),
                ..Defaults::default()
            };
            save_defaults_of(&connection, project, &defaults).unwrap();
            of_project(&connection, project).unwrap()
        };
        assert_eq!(choose(None), None);
        assert_eq!(choose(Some(r"c:\Studio\Web\")), None, "the project itself");
        let start = choose(Some(r"C:\studio"));
        assert_eq!(start.as_deref(), Some(r"C:\studio"));

        let settings = sessions::Settings {
            model: None,
            effort: None,
        };
        sessions::started(&connection, "a", Some(r"C:\studio\web"), "Hi", &settings, 1).unwrap();
        assert_eq!(of_session(&connection, "a").unwrap(), None);
        sessions::set_start_folder(&connection, "a", start.as_deref()).unwrap();
        choose(Some(r"C:\other"));
        assert_eq!(of_session(&connection, "a").unwrap(), start);
        assert_eq!(of_session(&connection, "unknown").unwrap(), None);
    }

    #[test]
    fn says_when_the_folder_is_gone() {
        assert_eq!(still_there(None), Ok(None));
        let here = std::env::temp_dir().display().to_string();
        assert_eq!(still_there(Some(here.clone())), Ok(Some(here)));
        assert_eq!(
            still_there(Some(r"C:\nothere\studio".into())),
            Err(r"The folder C:\nothere\studio isn't there anymore. Claude starts there for this project.".into())
        );
    }
}
