use std::path::Path;

#[tauri::command]
pub fn folders_exist(paths: Vec<String>) -> Vec<bool> {
    paths.iter().map(|path| Path::new(path).is_dir()).collect()
}
