//! Windows that show one session, or one pane of it, beside the main one.

use std::sync::atomic::{AtomicBool, Ordering};

use serde::Deserialize;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window};

use crate::window_place;

pub const PREFIX: &str = "own-";
const CLOSED: &str = "window://closed";
/// Where the pointer is over the title bar of a window that was dragged out.
const GRIP: (f64, f64) = (80.0, 16.0);

pub fn is_own(label: &str) -> bool {
    label.starts_with(PREFIX)
}

fn all(app: &AppHandle) -> impl Iterator<Item = WebviewWindow> {
    app.webview_windows()
        .into_iter()
        .filter(|(label, _)| is_own(label))
        .map(|(_, window)| window)
}

pub fn hide_all(app: &AppHandle) {
    for window in all(app) {
        let _ = window.hide();
    }
}

pub fn show_all(app: &AppHandle) {
    for window in all(app) {
        let _ = window.show();
    }
}

static QUITTING: AtomicBool = AtomicBool::new(false);

/// Windows that close as Tenhand quits are opened again when it starts.
pub fn keep_for_next_start() {
    QUITTING.store(true, Ordering::Relaxed);
}

pub fn closed(window: &Window) {
    if QUITTING.load(Ordering::Relaxed) {
        return;
    }
    if let Err(error) = window.app_handle().emit(CLOSED, window.label()) {
        log_error!("[window] could not say that a window closed: {error}");
    }
}

fn front(window: &WebviewWindow) -> tauri::Result<()> {
    window.unminimize()?;
    window.show()?;
    window.set_focus()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnWindow {
    label: String,
    /// What the page is told to show.
    query: String,
    title: String,
    width: f64,
    height: f64,
    /// Where it was dropped, in screen pixels.
    at: Option<(f64, f64)>,
}

// Creating a window from a synchronous command deadlocks on Windows.
#[tauri::command(async)]
pub fn open_own_window(app: AppHandle, request: OwnWindow) -> Result<(), String> {
    if !is_own(&request.label) {
        return Err("That isn't a window of its own.".into());
    }
    if let Some(window) = app.get_webview_window(&request.label) {
        return front(&window).map_err(|error| error.to_string());
    }
    let page = WebviewUrl::App(format!("index.html?{}", request.query).into());
    let mut builder = WebviewWindowBuilder::new(&app, &request.label, page)
        .title(&request.title)
        .decorations(false)
        .visible(false)
        .inner_size(request.width, request.height)
        .min_inner_size(360.0, 280.0);
    if let Some((x, y)) = request.at {
        builder = builder.position((x - GRIP.0).max(0.0), (y - GRIP.1).max(0.0));
    }
    let window = builder.build().map_err(|error| error.to_string())?;
    if request.at.is_none() {
        window_place::restore(&window);
    }
    Ok(())
}

#[tauri::command]
pub fn focus_own_window(app: AppHandle, label: String) -> Result<(), String> {
    match app.get_webview_window(&label).filter(|_| is_own(&label)) {
        Some(window) => front(&window).map_err(|error| error.to_string()),
        None => Err("That window has closed.".into()),
    }
}

#[tauri::command]
pub fn close_own_window(app: AppHandle, label: String) -> Result<(), String> {
    match app.get_webview_window(&label).filter(|_| is_own(&label)) {
        Some(window) => window.close().map_err(|error| error.to_string()),
        None => Ok(()),
    }
}
