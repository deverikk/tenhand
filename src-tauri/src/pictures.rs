use std::fs;

use tauri::AppHandle;
use tauri::ipc::{InvokeBody, Request};
use tauri_plugin_dialog::DialogExt;

fn file_name(suggested: &str) -> String {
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
    let (bytes, name, extension) = (bytes.clone(), header("name"), header("extension"));
    tauri::async_runtime::spawn_blocking(move || {
        let picked = app
            .dialog()
            .file()
            .set_file_name(format!("{}.{extension}", file_name(&name)))
            .add_filter("Picture", &[&extension])
            .blocking_save_file();
        let Some(picked) = picked else {
            return Ok(false);
        };
        let path = picked.into_path().map_err(|error| error.to_string())?;
        fs::write(path, bytes)
            .map(|()| true)
            .map_err(|error| format!("Couldn't save the picture: {error}"))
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
}
