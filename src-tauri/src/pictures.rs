use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};

use tauri::AppHandle;
use tauri::ipc::{InvokeBody, Request};
use tauri_plugin_dialog::DialogExt;

pub(crate) fn file_name(suggested: &str) -> String {
    let name: String = suggested
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '-',
            c if c.is_control() => '-',
            c => c,
        })
        .collect();
    let name = name.trim().trim_matches('.');
    if name.is_empty() { "picture" } else { name }.to_string()
}

/// Asks where to put a picture a tool returned and writes it there. False when the user cancels.
///
/// The dialog opens here rather than in the webview, so the webview never names a path to write to.
#[tauri::command]
pub async fn save_picture(app: AppHandle, request: Request<'_>) -> Result<bool, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("There is no picture to save.".to_string());
    };
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default()
            .to_string()
    };
    save_as(
        app,
        header("name"),
        header("extension"),
        "Picture",
        bytes.clone(),
    )
    .await
    .map(|saved| saved.is_some())
}

/// Asks where to put text from a reply and writes it there. False when the user cancels.
#[tauri::command]
pub async fn save_text(
    app: AppHandle,
    name: String,
    extension: String,
    text: String,
) -> Result<bool, String> {
    let kind = format!("{} file", extension.to_uppercase());
    save_as(app, name, extension, &kind, text.into_bytes())
        .await
        .map(|saved| saved.is_some())
}

/// Asks where to put a whole session and writes it there. Says where that was, or nothing when the
/// user cancels.
#[tauri::command]
pub async fn export_session(
    app: AppHandle,
    name: String,
    extension: String,
    text: String,
) -> Result<Option<PathBuf>, String> {
    let kind = if extension == "html" {
        "Web page"
    } else {
        "Markdown"
    };
    save_as(app, name, extension, kind, text.into_bytes()).await
}

/// Never leaves half a file behind, nor harms one that was there before.
fn write_whole(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut unfinished = path.as_os_str().to_owned();
    unfinished.push(format!(".{}.part", std::process::id()));
    let unfinished = PathBuf::from(unfinished);
    fs::write(&unfinished, bytes)
        .and_then(|()| fs::rename(&unfinished, path))
        .map_err(|error| {
            let _ = fs::remove_file(&unfinished);
            let folder = path.parent().unwrap_or(path).display();
            format!("Couldn't save to {folder}. {}", why(&error))
        })
}

fn why(error: &io::Error) -> String {
    match error.kind() {
        ErrorKind::StorageFull => "The disk is full.".to_string(),
        ErrorKind::PermissionDenied => "Windows doesn't allow it.".to_string(),
        ErrorKind::NotFound => "The folder is gone.".to_string(),
        _ => error.to_string(),
    }
}

pub(crate) async fn save_as(
    app: AppHandle,
    name: String,
    extension: String,
    kind: &str,
    bytes: Vec<u8>,
) -> Result<Option<PathBuf>, String> {
    let kind = kind.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let picked = app
            .dialog()
            .file()
            .set_file_name(format!("{}.{extension}", file_name(&name)))
            .add_filter(kind, &[&extension])
            .add_filter("All files", &["*"])
            .blocking_save_file();
        let Some(picked) = picked else {
            return Ok(None);
        };
        let path = picked.into_path().map_err(|error| error.to_string())?;
        write_whole(&path, &bytes).map(|()| Some(path))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn suggests_a_name_windows_accepts() {
        assert_eq!(file_name("Preview screenshot"), "Preview screenshot");
        assert_eq!(file_name("..\\a/b:c?"), "-a-b-c-");
        assert_eq!(file_name(" .. "), "picture");
    }

    #[test]
    fn replaces_a_file_whole_or_leaves_it_alone() {
        let folder =
            std::env::temp_dir().join(format!("tenhand-write-whole-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let file = folder.join("session.html");
        write_whole(&file, b"old").unwrap();
        write_whole(&file, b"new").unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"new");

        // A folder in its place can't be replaced by a file.
        let taken = folder.join("taken");
        fs::create_dir(&taken).unwrap();
        assert!(write_whole(&taken, b"new").is_err());
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 2);

        let gone = write_whole(&folder.join("gone").join("a.md"), b"new").unwrap_err();
        assert!(gone.ends_with("The folder is gone."), "{gone}");
        fs::remove_dir_all(&folder).unwrap();
    }
}
