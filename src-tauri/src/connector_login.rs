//! Signs in to a connector through Claude Code, which opens the service's own page.

use std::{
    collections::HashMap,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError},
    thread,
};

use portable_pty::{ChildKiller, CommandBuilder, PtySize, native_pty_system};
use tauri::{AppHandle, Manager, State, ipc::Channel};

use crate::{accounts, connectors};

#[derive(Default)]
pub struct Logins(Mutex<HashMap<String, Box<dyn ChildKiller + Send + Sync>>>);

impl Logins {
    fn lock(
        &self,
    ) -> std::sync::MutexGuard<'_, HashMap<String, Box<dyn ChildKiller + Send + Sync>>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Ends when you're done in the browser. The link comes first, in case it didn't open.
#[tauri::command]
pub async fn sign_in_connector(
    id: String,
    folder: Option<PathBuf>,
    name: String,
    on_link: Channel<String>,
    app: AppHandle,
) -> Result<(), String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let folder = folder.unwrap_or(home);
    if connectors::held_back(&app, &folder).contains(&name) {
        return Err(format!("Say yes to {name} first."));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let logins = app.state::<Logins>();
        let link = |link| {
            let _ = on_link.send(link);
        };
        let account = accounts::in_use(&app)?;
        sign_in(&logins, &id, &folder, &name, &account.env(), link)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command(async)]
pub fn cancel_sign_in(id: String, logins: State<'_, Logins>) {
    if let Some(mut login) = logins.lock().remove(&id) {
        let _ = login.kill();
    }
}

fn failed(error: impl std::fmt::Display) -> String {
    format!("Couldn't start the sign-in: {error}")
}

/// It only signs in from a terminal, so it gets one nobody sees.
fn sign_in(
    logins: &Logins,
    id: &str,
    folder: &Path,
    name: &str,
    env: &[(&str, &Path)],
    on_link: impl Fn(String) + Send,
) -> Result<(), String> {
    let pair = native_pty_system()
        .openpty(PtySize {
            rows: 50,
            // The link would be broken over lines otherwise.
            cols: 4000,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(failed)?;
    let mut command = CommandBuilder::new("claude.exe");
    command.args(["mcp", "login", "--", name]);
    command.cwd(folder);
    for (name, value) in env {
        command.env(name, value);
    }
    let mut child = pair.slave.spawn_command(command).map_err(failed)?;
    drop(pair.slave);
    logins.lock().insert(id.to_owned(), child.clone_killer());
    let mut reader = pair.master.try_clone_reader().map_err(failed)?;
    let mut writer = pair.master.take_writer().map_err(failed)?;

    let (status, said): (_, String) = thread::scope(|scope| {
        let reading = scope.spawn(move || {
            let (mut said, mut linked, mut bytes) = (String::new(), false, [0; 4096]);
            while let Ok(read) = reader.read(&mut bytes)
                && read > 0
            {
                said.push_str(&String::from_utf8_lossy(&bytes[..read]));
                // Windows' terminal waits for this answer before it shows anything.
                if said.contains("\x1b[6n") {
                    said = said.replace("\x1b[6n", "");
                    let _ = writer.write_all(b"\x1b[1;1R");
                }
                if !linked && let Some(link) = link_in(&said) {
                    linked = true;
                    on_link(link);
                }
            }
            said
        });
        let status = child.wait();
        drop(pair.master);
        (status, reading.join().unwrap_or_default())
    });
    let canceled = logins.lock().remove(id).is_none();
    match status {
        Ok(status) if status.success() => Ok(()),
        _ if canceled => Err("canceled".into()),
        _ => Err(reason_in(&said, name)),
    }
}

fn plain(said: &str) -> String {
    let mut text = String::new();
    let mut chars = said.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\x1b' {
            text.push(c);
            continue;
        }
        match chars.next() {
            Some('[') => while chars.next().is_some_and(|c| !('@'..='~').contains(&c)) {},
            Some(']') => {
                while let Some(c) = chars.next() {
                    if c == '\x07' || (c == '\x1b' && chars.next().is_some()) {
                        break;
                    }
                }
            }
            _ => {}
        }
    }
    text
}

/// Once all of it is there: what comes after it has started.
fn link_in(said: &str) -> Option<String> {
    let text = plain(said);
    let start = text.find("https://").or_else(|| text.find("http://"))?;
    let link = &text[start..];
    let end = link.find(char::is_whitespace)?;
    Some(link[..end].to_owned())
}

fn reason_in(said: &str, name: &str) -> String {
    let text = plain(said);
    let line = text.lines().map(str::trim).find(|line| {
        ["Couldn't", "Error", "error", "No MCP", "failed"]
            .iter()
            .any(|word| line.contains(word))
    });
    line.map_or_else(
        || format!("Signing in to {name} didn't work."),
        str::to_owned,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_link_once_it_is_whole() {
        let start = "\x1b[2J\x1b]0;claude\x07Visit:\r\n  \x1b[4mhttps://a.test/authorize?x=1";
        assert_eq!(link_in(start), None);
        let whole = format!("{start}&y=2\x1b[24m\r\n\r\nWaiting");
        assert_eq!(link_in(&whole).unwrap(), "https://a.test/authorize?x=1&y=2");
    }

    #[test]
    fn says_why_in_claudes_words() {
        assert_eq!(
            reason_in(
                "Starting\r\n\x1b[31mCouldn't complete it: no\x1b[0m\r\n",
                "x"
            ),
            "Couldn't complete it: no"
        );
        assert_eq!(reason_in("", "x"), "Signing in to x didn't work.");
    }

    /// Needs Claude Code and a service to sign in to: TENHAND_TEST_LOGIN names the connector.
    #[test]
    #[ignore = "asks Claude Code"]
    fn signs_in_through_claude_code() {
        let name = std::env::var("TENHAND_TEST_LOGIN").unwrap();
        let link = Mutex::new(String::new());
        let done = sign_in(
            &Logins::default(),
            "a",
            &std::env::temp_dir(),
            &name,
            &[],
            |found| {
                *link.lock().unwrap() = found;
            },
        );
        assert_eq!(done, Ok(()));
        assert!(link.lock().unwrap().contains("authorize"));
    }
}
