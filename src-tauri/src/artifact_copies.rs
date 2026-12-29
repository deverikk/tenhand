use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use tauri::AppHandle;
use tauri::ipc::{InvokeBody, Request};

use crate::artifacts::{decode, token};
use crate::file_links::open_default;
use crate::pictures::{file_name, save_as};

/// Long enough to look at a page and come back to its tab.
const KEEP_OPENED: Duration = Duration::from_secs(2 * 24 * 60 * 60);

/// What a name is made of, and the bytes that go with it.
fn sent<'a>(request: &'a Request<'_>) -> Result<(String, String, &'a Vec<u8>), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("There is nothing to save.".to_string());
    };
    // Headers only take plain letters, so the name comes percent-encoded.
    let name = request
        .headers()
        .get("name")
        .and_then(|value| value.to_str().ok())
        .and_then(decode)
        .ok_or("The file has no name.")?;
    let (stem, extension) = name.rsplit_once('.').unwrap_or((&name, "txt"));
    if extension.is_empty() || !extension.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(format!("{name} can't be saved under that name."));
    }
    Ok((stem.to_string(), extension.to_string(), bytes))
}

/// Asks where to put a copy of an artifact. Says where that was, or nothing when the user cancels.
#[tauri::command]
pub async fn save_artifact(
    app: AppHandle,
    request: Request<'_>,
) -> Result<Option<PathBuf>, String> {
    let (stem, extension, bytes) = sent(&request)?;
    let kind = format!("{} file", extension.to_uppercase());
    save_as(app, stem, extension, &kind, bytes.clone()).await
}

/// Opens a copy of a page in the user's browser. Only pages: nothing else here may run a program.
#[tauri::command]
pub async fn open_artifact(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let (stem, extension, bytes) = sent(&request)?;
    if !["html", "htm"].contains(&extension.to_ascii_lowercase().as_str()) {
        return Err("Only pages open in a browser.".to_string());
    }
    let opened = std::env::temp_dir().join("tenhand-pages");
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || {
        clear(&opened, KEEP_OPENED);
        let page = place(&opened, &stem, &bytes)
            .map_err(|error| format!("Couldn't make a copy to open. {error}"))?;
        match open_default(&app, &page.to_string_lossy())? {
            None => Ok(()),
            Some(program) => Err(format!(
                "Windows opens pages with {program}, not a browser."
            )),
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

/// A folder of its own, so pages of the same name don't replace each other in an open tab.
fn place(opened: &Path, stem: &str, bytes: &[u8]) -> std::io::Result<PathBuf> {
    let folder = opened.join(token());
    std::fs::create_dir_all(&folder)?;
    let page = folder.join(format!("{}.html", file_name(stem)));
    std::fs::write(&page, bytes)?;
    Ok(page)
}

fn clear(opened: &Path, keep: Duration) {
    let now = SystemTime::now();
    for entry in std::fs::read_dir(opened).into_iter().flatten().flatten() {
        let old = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .is_ok_and(|at| now.duration_since(at).is_ok_and(|age| age > keep));
        if old {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_opened_pages_apart_and_clears_old_ones() {
        let opened =
            std::env::temp_dir().join(format!("tenhand-pages-test-{}", std::process::id()));
        let one = place(&opened, "a/b report", b"one").unwrap();
        let two = place(&opened, "a/b report", b"two").unwrap();
        assert_ne!(one, two);
        assert_eq!(one.file_name().unwrap(), "a-b report.html");
        assert_eq!(std::fs::read(&one).unwrap(), b"one");

        clear(&opened, KEEP_OPENED);
        assert!(one.exists());
        std::thread::sleep(Duration::from_millis(20));
        clear(&opened, Duration::ZERO);
        assert!(!one.exists() && !two.exists());
        std::fs::remove_dir_all(&opened).unwrap();
    }
}
