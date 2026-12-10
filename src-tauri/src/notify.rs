use tauri::AppHandle;

#[tauri::command]
pub fn show_toast(title: String, body: String, app: AppHandle) -> Result<(), String> {
    toast(&app, &title, &body)
}

#[cfg(windows)]
fn toast(app: &AppHandle, title: &str, body: &str) -> Result<(), String> {
    use tauri_winrt_notification::Toast;

    // Windows only shows toasts for an app ID it knows: the installer registers ours,
    // a dev build has none, so it borrows PowerShell's.
    let app_id = if cfg!(debug_assertions) {
        Toast::POWERSHELL_APP_ID
    } else {
        app.config().identifier.as_str()
    };
    Toast::new(app_id)
        .title(title)
        .text1(body)
        .sound(None)
        .show()
        .map_err(|error| format!("Couldn't show the notification: {error}"))
}

#[cfg(not(windows))]
fn toast(_app: &AppHandle, _title: &str, _body: &str) -> Result<(), String> {
    Ok(())
}
