//! Has Claude sum up a session, for a new one that goes on with its work.

use std::path::Path;

use tauri::{AppHandle, State};

use crate::{
    db::Database,
    session_options, sessions,
    sidecar::{Command, Sidecar},
};

/// The summary comes back as `handoff.drafted` events, matched to this request by its id.
#[tauri::command(async)]
pub fn draft_handoff(
    session_id: String,
    cwd: String,
    model: Option<String>,
    request_id: String,
    app: AppHandle,
    sidecar: State<'_, Sidecar>,
    database: State<'_, Database>,
) -> Result<(), String> {
    let folder = Path::new(&cwd);
    if !folder.is_dir() {
        return Err("this session's folder is gone".into());
    }
    let keys = crate::project_settings::for_session(&app, folder);
    let (resume_at, spent, limit) = {
        let connection = database.lock();
        let read = || {
            Ok::<_, rusqlite::Error>((
                sessions::saved(&connection, &session_id)?.and_then(|saved| saved.resume_at),
                session_options::cost(&connection, &session_id)?,
                session_options::saved(&connection, &session_id)?.limit,
            ))
        };
        read().map_err(|error| error.to_string())?
    };
    if limit.is_some_and(|limit| spent >= limit) {
        return Err("this session has reached its spending limit".into());
    }
    let account = crate::accounts::of_session(&app, &session_id)?;
    sidecar.send_as(
        &account,
        &Command::HandoffDraft {
            request_id,
            session_id,
            cwd,
            model,
            resume_at,
            keys,
            spent,
        },
    )
}

#[tauri::command]
pub fn stop_handoff(request_id: String, sidecar: State<'_, Sidecar>) -> Result<(), String> {
    sidecar.send(&Command::HandoffStop { request_id })
}
