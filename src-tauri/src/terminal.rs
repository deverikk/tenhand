use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};

use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TerminalEvent {
    Output { data: String },
    Exit { code: Option<u32> },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnTerminal {
    id: String,
    cwd: Option<String>,
    port: Option<u16>,
    cols: u16,
    rows: u16,
}

struct Terminal {
    token: Arc<()>,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

#[derive(Default)]
pub struct Terminals(Mutex<HashMap<String, Terminal>>);

impl Terminals {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Terminal>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.max(1),
        cols: cols.max(1),
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn on_path(program: &str) -> bool {
    std::env::var_os("PATH")
        .is_some_and(|paths| std::env::split_paths(&paths).any(|dir| dir.join(program).is_file()))
}

fn default_shell() -> &'static str {
    if on_path("pwsh.exe") {
        "pwsh.exe"
    } else {
        "powershell.exe"
    }
}

fn start_folder(cwd: Option<&str>) -> std::path::PathBuf {
    cwd.map(Path::new)
        .filter(|path| path.is_dir())
        .map(Path::to_path_buf)
        .or_else(|| std::env::var_os("USERPROFILE").map(Into::into))
        .unwrap_or_else(|| ".".into())
}

/// Splits a byte stream into text without breaking a character that straddles two reads.
#[derive(Default)]
struct Utf8Stream {
    pending: Vec<u8>,
}

impl Utf8Stream {
    fn push(&mut self, bytes: &[u8]) -> String {
        self.pending.extend_from_slice(bytes);
        let valid = match std::str::from_utf8(&self.pending) {
            Ok(_) => self.pending.len(),
            Err(error) if error.error_len().is_none() => error.valid_up_to(),
            Err(_) => {
                let text = String::from_utf8_lossy(&self.pending).into_owned();
                self.pending.clear();
                return text;
            }
        };
        let rest = self.pending.split_off(valid);
        String::from_utf8(std::mem::replace(&mut self.pending, rest)).unwrap_or_default()
    }
}

#[tauri::command(async)]
pub fn spawn_terminal(
    app: AppHandle,
    terminals: State<'_, Terminals>,
    request: SpawnTerminal,
    on_event: Channel<TerminalEvent>,
) -> Result<(), String> {
    let pair = native_pty_system()
        .openpty(size(request.cols, request.rows))
        .map_err(|error| format!("Couldn't open a terminal: {error}"))?;

    let mut command = CommandBuilder::new(default_shell());
    command.arg("-NoLogo");
    command.cwd(start_folder(request.cwd.as_deref()));
    command.env("COLORTERM", "truecolor");
    command.env("TERM_PROGRAM", "Tenhand");
    if let Some(port) = request.port {
        command.env("PORT", port.to_string());
    }

    let mut child = pair
        .slave
        .spawn_command(command)
        .map_err(|error| format!("Couldn't start the shell: {error}"))?;
    drop(pair.slave);

    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|error| error.to_string())?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|error| error.to_string())?;
    let killer = child.clone_killer();

    let id = request.id.clone();
    let token = Arc::new(());
    if let Some(previous) = terminals.lock().insert(
        id.clone(),
        Terminal {
            token: token.clone(),
            master: pair.master,
            writer,
            killer,
        },
    ) {
        let mut killer = previous.killer;
        let _ = killer.kill();
    }

    let output = on_event.clone();
    let read = std::thread::spawn(move || {
        let mut stream = Utf8Stream::default();
        let mut buffer = [0u8; 8192];
        while let Ok(count) = reader.read(&mut buffer) {
            if count == 0 {
                break;
            }
            let data = stream.push(&buffer[..count]);
            if !data.is_empty() && output.send(TerminalEvent::Output { data }).is_err() {
                break;
            }
        }
    });

    std::thread::spawn(move || {
        let code = child.wait().ok().map(|status| status.exit_code());
        // ConPTY keeps the output pipe open until the pseudo console closes, so close it before
        // waiting for the last output. A restart may already have put a new shell under this id.
        if let Some(terminals) = app.try_state::<Terminals>() {
            let mut open = terminals.lock();
            if open
                .get(&id)
                .is_some_and(|terminal| Arc::ptr_eq(&terminal.token, &token))
            {
                open.remove(&id);
            }
        }
        let _ = read.join();
        let _ = on_event.send(TerminalEvent::Exit { code });
    });
    Ok(())
}

#[tauri::command]
pub fn write_terminal(
    terminals: State<'_, Terminals>,
    id: String,
    data: String,
) -> Result<(), String> {
    let mut open = terminals.lock();
    let terminal = open.get_mut(&id).ok_or("That terminal has closed.")?;
    terminal
        .writer
        .write_all(data.as_bytes())
        .and_then(|()| terminal.writer.flush())
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn resize_terminal(
    terminals: State<'_, Terminals>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    match terminals.lock().get(&id) {
        Some(terminal) => terminal
            .master
            .resize(size(cols, rows))
            .map_err(|error| error.to_string()),
        None => Ok(()),
    }
}

#[tauri::command]
pub fn kill_terminal(terminals: State<'_, Terminals>, id: String) {
    if let Some(mut terminal) = terminals.lock().remove(&id) {
        let _ = terminal.killer.kill();
    }
}

pub fn kill_all(app: &AppHandle) {
    if let Some(terminals) = app.try_state::<Terminals>() {
        for (_, mut terminal) in terminals.lock().drain() {
            let _ = terminal.killer.kill();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_a_character_split_across_reads_whole() {
        let mut stream = Utf8Stream::default();
        let bytes = "→ ok".as_bytes();
        assert_eq!(stream.push(&bytes[..1]), "");
        assert_eq!(stream.push(&bytes[1..]), "→ ok");
    }

    #[test]
    fn replaces_bytes_that_are_not_text() {
        let mut stream = Utf8Stream::default();
        assert_eq!(stream.push(&[b'a', 0xff, b'b']), "a\u{fffd}b");
    }

    #[test]
    fn falls_back_to_the_home_folder_when_the_folder_is_gone() {
        let folder = start_folder(Some("Z:/definitely/not/here"));
        assert_ne!(folder, Path::new("Z:/definitely/not/here"));
    }
}
