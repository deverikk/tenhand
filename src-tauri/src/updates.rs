//! Downloads new versions in the background, and installs one when asked to restart.

use std::{
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::Duration,
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_updater::{Update, Updater, UpdaterExt};

use crate::own_windows;

const CHANNEL: &str = "app://update";
const FIRST_CHECK: Duration = Duration::from_secs(15);
const CHECK_EVERY: Duration = Duration::from_secs(4 * 60 * 60);
const NO_ANSWER: Duration = Duration::from_secs(30);

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Status {
    #[default]
    Idle,
    Checking,
    Latest,
    Downloading {
        version: String,
    },
    Ready {
        version: String,
    },
    Failed {
        message: String,
    },
}

struct Downloaded {
    update: Update,
    installer: Vec<u8>,
}

#[derive(Default)]
pub struct Updates {
    status: Mutex<Status>,
    downloaded: Mutex<Option<Downloaded>>,
    checking: AtomicBool,
    shut_down: AtomicBool,
}

impl Updates {
    fn ready(&self) -> Option<String> {
        let downloaded = self.downloaded.lock().unwrap();
        downloaded.as_ref().map(|it| it.update.version.clone())
    }
}

fn show(app: &AppHandle, status: Status) {
    *app.state::<Updates>().status.lock().unwrap() = status.clone();
    if let Err(error) = app.emit(CHANNEL, status) {
        log_error!("[updates] could not tell the interface: {error}");
    }
}

pub fn keep_checking(app: &AppHandle) {
    if tauri::is_dev() {
        return;
    }
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(FIRST_CHECK);
        loop {
            tauri::async_runtime::block_on(check(&app, false));
            thread::sleep(CHECK_EVERY);
        }
    });
}

#[tauri::command]
pub fn update_status(updates: State<'_, Updates>) -> Status {
    updates.status.lock().unwrap().clone()
}

#[tauri::command]
pub async fn check_for_updates(app: AppHandle) {
    if tauri::is_dev() {
        let message = "Only the installed app can update.".into();
        return show(&app, Status::Failed { message });
    }
    check(&app, true).await;
}

async fn check(app: &AppHandle, asked: bool) {
    let updates = app.state::<Updates>();
    if updates.checking.swap(true, Ordering::SeqCst) {
        return;
    }
    let found = download_newer(app).await;
    if let Err(error) = &found {
        log_error!("[updates] could not get the newest version: {error}");
    }
    show(app, outcome(updates.ready(), found.is_err(), asked));
    updates.checking.store(false, Ordering::SeqCst);
}

fn outcome(ready: Option<String>, failed: bool, asked: bool) -> Status {
    match ready {
        Some(version) => Status::Ready { version },
        None if !failed => Status::Latest,
        None if asked => Status::Failed {
            message: "Couldn’t get the newest version. Try again later.".into(),
        },
        None => Status::Idle,
    }
}

async fn download_newer(app: &AppHandle) -> tauri_plugin_updater::Result<()> {
    let updates = app.state::<Updates>();
    let ready = updates.ready();
    if ready.is_none() {
        show(app, Status::Checking);
    }
    let Some(update) = updater(app)?.check().await? else {
        return Ok(());
    };
    if ready.as_ref() == Some(&update.version) {
        return Ok(());
    }
    if ready.is_none() {
        let version = update.version.clone();
        show(app, Status::Downloading { version });
    }
    let installer = update.download(|_, _| {}, || {}).await?;
    *updates.downloaded.lock().unwrap() = Some(Downloaded { update, installer });
    Ok(())
}

fn updater(app: &AppHandle) -> tauri_plugin_updater::Result<Updater> {
    let closing = app.clone();
    app.updater_builder()
        .configure_client(|client| client.connect_timeout(NO_ANSWER).read_timeout(NO_ANSWER))
        .on_before_exit(move || {
            closing
                .state::<Updates>()
                .shut_down
                .store(true, Ordering::SeqCst);
            own_windows::keep_for_next_start();
            crate::shut_down(&closing);
            closing.cleanup_before_exit();
        })
        // Restarting it the updater's way repeats `--tray`, which would leave it hidden.
        .restart_after_install(false)
        .installer_arg("/R")
        .build()
}

#[tauri::command(async)]
pub fn install_update(app: AppHandle) -> Result<(), String> {
    let updates = app.state::<Updates>();
    let installed = match &*updates.downloaded.lock().unwrap() {
        Some(it) => it.update.install(&it.installer),
        None => return Err("No update is ready.".into()),
    };
    let Err(error) = installed else {
        return Ok(());
    };
    log_error!("[updates] could not start the installer: {error}");
    if updates.shut_down.load(Ordering::SeqCst) {
        app.restart();
    }
    let message = format!("Couldn’t start the installer: {error}");
    show(&app, Status::Failed { message });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_downloaded_version_stays_ready() {
        let ready = Status::Ready {
            version: "0.2.0".into(),
        };
        assert_eq!(outcome(Some("0.2.0".into()), false, false), ready);
        assert_eq!(outcome(Some("0.2.0".into()), true, true), ready);
    }

    #[test]
    fn only_a_check_the_user_asked_for_shows_that_it_failed() {
        assert_eq!(outcome(None, true, false), Status::Idle);
        assert!(matches!(outcome(None, true, true), Status::Failed { .. }));
        assert_eq!(outcome(None, false, true), Status::Latest);
    }

    #[test]
    fn tells_the_interface_the_state_by_name() {
        let status = Status::Ready {
            version: "0.2.0".into(),
        };
        assert_eq!(
            serde_json::to_value(status).unwrap(),
            serde_json::json!({ "state": "ready", "version": "0.2.0" })
        );
    }
}
