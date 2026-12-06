use std::{fs, path::Path};

use tauri::{AppHandle, Manager};

#[tauri::command]
pub fn folders_exist(paths: Vec<String>) -> Vec<bool> {
    paths.iter().map(|path| Path::new(path).is_dir()).collect()
}

pub fn scratch_folder(app: &AppHandle, session_id: &str) -> Result<String, String> {
    if session_id.is_empty()
        || !session_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
    {
        return Err(format!("Invalid session id: {session_id}"));
    }
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("scratch")
        .join(session_id);
    fs::create_dir_all(&dir).map_err(|e| format!("Couldn't create a scratch folder: {e}"))?;
    Ok(dir.display().to_string())
}
