//! The project files an extension may read: those git knows, which leaves out ignored ones such as `.env`.

use std::path::PathBuf;

use tauri::AppHandle;

use crate::{
    extensions::may,
    file_links::stays_inside,
    files::{OUTSIDE, listed_files},
    review::is_binary,
};

const PERMISSION: &str = "files.read";
const MAX_FILE: u64 = 2 * 1024 * 1024;

#[tauri::command(async)]
pub fn list_extension_files(
    id: String,
    cwd: PathBuf,
    app: AppHandle,
) -> Result<Vec<String>, String> {
    may(&app, &id, PERMISSION)?;
    Ok(listed_files(&cwd))
}

#[tauri::command(async)]
pub fn read_extension_file(
    id: String,
    cwd: PathBuf,
    path: String,
    app: AppHandle,
) -> Result<String, String> {
    may(&app, &id, PERMISSION)?;
    let path = path.replace('\\', "/");
    if !listed_files(&cwd).contains(&path) {
        return Err(format!("{path} isn't one of the project's files."));
    }
    let file = cwd.join(&path);
    if !stays_inside(&cwd, &file) {
        return Err(OUTSIDE.into());
    }
    let unread = |error: std::io::Error| format!("Couldn't read {path}: {error}");
    if std::fs::metadata(&file).map_err(unread)?.len() > MAX_FILE {
        return Err(format!("{path} is larger than 2 MB."));
    }
    let bytes = std::fs::read(&file).map_err(unread)?;
    if is_binary(&bytes) {
        return Err(format!("{path} isn't text."));
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}
