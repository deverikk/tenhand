//! The settings files Claude Code reads.

use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};

use serde::Serialize;
use serde_json::{Map, Value};

use crate::config_files::leave_out_of_git;

pub const LOCAL: &str = "settings.local.json";

/// In the order Claude Code reads them; a later one wins.
pub fn files(config: &Path, folder: Option<&Path>) -> Vec<PathBuf> {
    let mut files = vec![config.join("settings.json")];
    if let Some(folder) = folder {
        let place = folder.join(".claude");
        files.push(place.join("settings.json"));
        files.push(place.join(LOCAL));
    }
    files
}

pub fn read(path: &Path) -> Option<Map<String, Value>> {
    serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
}

pub fn merged(files: &[PathBuf], key: &str) -> Map<String, Value> {
    let mut all = Map::new();
    for file in files {
        if let Some(Value::Object(set)) = read(file).and_then(|mut found| found.remove(key)) {
            all.extend(set);
        }
    }
    all
}

/// A settings file Claude Code can't read, so nothing in it counts.
#[derive(Debug, PartialEq, Serialize)]
pub struct Broken {
    file: PathBuf,
    pub line: usize,
}

pub fn broken(files: &[PathBuf]) -> Vec<Broken> {
    let mistake = |file: &PathBuf| {
        let text = fs::read_to_string(file).ok()?;
        let error = serde_json::from_str::<Map<String, Value>>(&text).err()?;
        Some(Broken {
            file: file.clone(),
            line: error.line(),
        })
    };
    files.iter().filter_map(mistake).collect()
}

/// Leaves everything the change doesn't touch as it was, and never writes over a file with a mistake in it.
pub fn edit(
    path: &Path,
    change: impl FnOnce(&mut Map<String, Value>) -> Result<(), String>,
) -> Result<(), String> {
    let failed = |error: std::io::Error| format!("Couldn't save {}: {error}", path.display());
    let (mut settings, is_new) = match fs::read_to_string(path) {
        Ok(text) => {
            let read = serde_json::from_str::<Map<String, Value>>(&text);
            let settings = read.map_err(|error| {
                format!(
                    "{} has a mistake in it, so it wasn't changed: {error}",
                    path.display()
                )
            })?;
            (settings, false)
        }
        Err(error) if error.kind() == ErrorKind::NotFound => (Map::new(), true),
        Err(error) => return Err(failed(error)),
    };
    let before = settings.clone();
    change(&mut settings)?;
    if settings == before {
        return Ok(());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(failed)?;
    }
    let text = serde_json::to_string_pretty(&settings).map_err(|error| error.to_string())?;
    fs::write(path, text + "\n").map_err(failed)?;
    if is_new && path.file_name().is_some_and(|name| name == LOCAL) {
        leave_out_of_git(path)?;
    }
    Ok(())
}
