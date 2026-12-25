use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

use tauri::{AppHandle, Emitter, Manager};

use crate::{notify, own_windows};

const CHANNEL: &str = "app://closing";
const UNRESPONSIVE: Duration = Duration::from_secs(3);

/// When the interface was asked about closing, until it answers.
#[derive(Default)]
pub struct Closing(Mutex<Option<Instant>>);

#[derive(Debug, PartialEq)]
enum Next {
    Ask,
    Wait,
    Force,
}

fn next(asked: Option<Duration>) -> Next {
    match asked {
        None => Next::Ask,
        Some(waited) if waited < UNRESPONSIVE => Next::Wait,
        Some(_) => Next::Force,
    }
}

/// Lets the interface decide, as it knows what is working. Trying again once it has
/// stopped responding closes Tenhand anyway.
pub fn request(app: &AppHandle, from: &str) {
    let closing = app.state::<Closing>();
    let mut asked = closing.0.lock().unwrap();
    match next(asked.map(|at| at.elapsed())) {
        Next::Ask => match app.emit(CHANNEL, from) {
            Ok(()) => *asked = Some(Instant::now()),
            Err(error) => {
                log_error!("[closing] could not ask the interface: {error}");
                app.exit(0);
            }
        },
        Next::Wait => {}
        Next::Force => app.exit(0),
    }
}

#[tauri::command]
pub fn closing_received(app: AppHandle) {
    *app.state::<Closing>().0.lock().unwrap() = None;
}

#[tauri::command]
pub fn keep_in_tray(app: AppHandle) -> Result<(), String> {
    own_windows::hide_all(&app);
    match app.get_webview_window("main") {
        Some(window) => window.hide().map_err(|error| error.to_string()),
        None => Ok(()),
    }
}

#[tauri::command]
pub fn show_window(app: AppHandle) {
    notify::show_window(&app);
}

#[tauri::command]
pub fn quit(app: AppHandle) {
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forces_only_an_interface_that_stopped_answering() {
        assert_eq!(next(None), Next::Ask);
        assert_eq!(next(Some(Duration::from_millis(200))), Next::Wait);
        assert_eq!(next(Some(Duration::from_secs(4))), Next::Force);
    }
}
