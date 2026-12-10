use serde::Deserialize;
use tauri::{AppHandle, Emitter, Manager};

const OPEN_CHANNEL: &str = "notifications://open";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToastText {
    session_id: String,
    title: String,
    body: String,
    // Waits on the user: plays a sound and stays up longer.
    urgent: bool,
}

#[tauri::command]
pub fn show_toast(toast: ToastText, app: AppHandle) -> Result<(), String> {
    show(&app, toast)
}

#[cfg(windows)]
fn open_session(app: &AppHandle, session_id: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    if let Err(error) = app.emit(OPEN_CHANNEL, session_id) {
        eprintln!("[notify] could not open session {session_id}: {error}");
    }
}

#[cfg(windows)]
fn show(app: &AppHandle, text: ToastText) -> Result<(), String> {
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
    let handle = app.clone();
    let session_id = text.session_id;
    Toast::new(app_id)
        .title(&text.title)
        .text1(&text.body)
        .sound(sound)
        .duration(duration)
        .on_activated(move |_| {
            open_session(&handle, &session_id);
            Ok(())
        })
        .show()
        .map_err(|error| format!("Couldn't show the notification: {error}"))
}

#[cfg(not(windows))]
fn show(_app: &AppHandle, _text: ToastText) -> Result<(), String> {
    Ok(())
}
