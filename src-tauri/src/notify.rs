use serde::Deserialize;
use tauri::AppHandle;

#[derive(Deserialize)]
pub struct ToastText {
    title: String,
    body: String,
    // Waits on the user: plays a sound and stays up longer.
    urgent: bool,
}

#[tauri::command]
pub fn show_toast(toast: ToastText, app: AppHandle) -> Result<(), String> {
    show(&app, &toast)
}

#[cfg(windows)]
fn show(app: &AppHandle, text: &ToastText) -> Result<(), String> {
    use tauri_winrt_notification::{Duration, Sound, Toast};

    // Windows only shows toasts for an app ID it knows: the installer registers ours,
    // a dev build has none, so it borrows PowerShell's.
    let app_id = if cfg!(debug_assertions) {
        Toast::POWERSHELL_APP_ID
    } else {
        app.config().identifier.as_str()
    };
    let (sound, duration) = if text.urgent {
        (Some(Sound::Default), Duration::Long)
    } else {
        (None, Duration::Short)
    };
    Toast::new(app_id)
        .title(&text.title)
        .text1(&text.body)
        .sound(sound)
        .duration(duration)
        .show()
        .map_err(|error| format!("Couldn't show the notification: {error}"))
}

#[cfg(not(windows))]
fn show(_app: &AppHandle, _text: &ToastText) -> Result<(), String> {
    Ok(())
}
