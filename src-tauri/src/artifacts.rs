use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::ipc::Response;

const FOLDER: &str = ".artifacts";
const MAX_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactFile {
    name: String,
    size: u64,
    modified: u64,
}

fn folder(cwd: &str) -> PathBuf {
    Path::new(cwd).join(FOLDER)
}

/// The file `name` in the artifacts folder, refusing anything that would reach outside it.
fn resolve(cwd: &str, name: &str) -> Result<PathBuf, String> {
    let plain = !name.is_empty()
        && !name.starts_with('.')
        && !name.contains(['/', '\\', ':'])
        && name != "..";
    if !plain {
        return Err(format!("{name} is not a file in {FOLDER}"));
    }
    let dir = folder(cwd).canonicalize().map_err(|e| e.to_string())?;
    let path = dir.join(name).canonicalize().map_err(|e| e.to_string())?;
    // A link inside the folder could still point elsewhere.
    if !path.starts_with(&dir) {
        return Err(format!("{name} points outside {FOLDER}"));
    }
    Ok(path)
}

/// The files in the session's `.artifacts` folder, newest first. No folder means no artifacts.
#[tauri::command]
pub fn list_artifacts(cwd: String) -> Result<Vec<ArtifactFile>, String> {
    let entries = match std::fs::read_dir(folder(&cwd)) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
    };
    let mut files: Vec<ArtifactFile> = entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let meta = entry.metadata().ok()?;
            if name.starts_with('.') || !meta.is_file() {
                return None;
            }
            let modified = meta
                .modified()
                .ok()?
                .duration_since(UNIX_EPOCH)
                .ok()?
                .as_millis() as u64;
            Some(ArtifactFile {
                name,
                size: meta.len(),
                modified,
            })
        })
        .collect();
    files.sort_by(|a, b| {
        b.modified
            .cmp(&a.modified)
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(files)
}

#[tauri::command]
pub fn read_artifact(cwd: String, name: String) -> Result<Response, String> {
    let path = resolve(&cwd, &name)?;
    let size = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
    if size > MAX_BYTES {
        return Err(format!(
            "{name} is larger than {} MB",
            MAX_BYTES / 1024 / 1024
        ));
    }
    std::fs::read(&path)
        .map(Response::new)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tenhand-artifacts-{}", std::process::id()));
        std::fs::create_dir_all(dir.join(FOLDER)).unwrap();
        std::fs::write(dir.join(FOLDER).join("notes.md"), "# hi").unwrap();
        std::fs::write(dir.join("secret.txt"), "no").unwrap();
        dir
    }

    #[test]
    fn reads_only_files_inside_the_folder() {
        let dir = scratch();
        let cwd = dir.to_string_lossy().to_string();
        assert!(resolve(&cwd, "notes.md").is_ok());
        for name in [
            "../secret.txt",
            "..",
            "",
            ".hidden",
            "sub/notes.md",
            "C:\\Windows\\win.ini",
        ] {
            assert!(resolve(&cwd, name).is_err(), "{name} should be refused");
        }
        let listed = list_artifacts(cwd).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].name, "notes.md");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn no_folder_is_no_artifacts() {
        let missing = std::env::temp_dir().join("tenhand-artifacts-missing-folder");
        assert!(
            list_artifacts(missing.to_string_lossy().to_string())
                .unwrap()
                .is_empty()
        );
    }
}
