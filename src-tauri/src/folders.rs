use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};

use tauri::{AppHandle, Manager};

#[tauri::command(async)]
pub fn folders_exist(paths: Vec<String>) -> Vec<bool> {
    paths.iter().map(|path| Path::new(path).is_dir()).collect()
}

// The id becomes a folder name, so it must not be able to climb out of the folder it goes in.
pub(crate) fn is_valid_session_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

pub fn scratch_root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("scratch"))
}

pub fn scratch_path(app: &AppHandle, session_id: &str) -> Result<PathBuf, String> {
    if !is_valid_session_id(session_id) {
        return Err(format!("Invalid session id: {session_id}"));
    }
    Ok(scratch_root(app)?.join(session_id))
}

pub fn scratch_folder(app: &AppHandle, session_id: &str) -> Result<String, String> {
    let dir = scratch_path(app, session_id)?;
    fs::create_dir_all(&dir).map_err(|e| format!("Couldn't create a scratch folder: {e}"))?;
    Ok(dir.display().to_string())
}

pub fn remove_scratch_folder(app: &AppHandle, session_id: &str) -> Result<(), String> {
    match fs::remove_dir_all(scratch_path(app, session_id)?) {
        Err(error) if error.kind() != ErrorKind::NotFound => {
            Err(format!("Couldn't delete its scratch folder: {error}"))
        }
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_uuid_session_ids() {
        assert!(is_valid_session_id("0b6f8f8e-5c1a-4b7e-9a51-3f1f6d2c9e10"));
    }

    #[test]
    fn rejects_session_ids_that_could_escape_the_scratch_folder() {
        for id in ["", "..", "../x", "a/b", r"a\b", "C:", "a b", "é"] {
            assert!(!is_valid_session_id(id), "{id:?} should be rejected");
        }
    }

    #[test]
    fn reports_which_folders_exist() {
        let here = std::env::temp_dir().display().to_string();
        let missing = std::env::temp_dir()
            .join("tenhand-does-not-exist")
            .display()
            .to_string();
        assert_eq!(folders_exist(vec![here, missing]), vec![true, false]);
    }
}
