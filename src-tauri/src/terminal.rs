use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use crate::connectors::project_of;
use crate::run_commands::{self, Line};
use crate::{setup, shells};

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
    shell: String,
    cwd: Option<String>,
    port: Option<u16>,
    cols: u16,
    rows: u16,
    /// Instead of a shell to type in.
    run: Option<Run>,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Run {
    Command(Line),
    /// The project's setup script.
    Setup,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SpawnError {
    /// The shell isn't on this computer anymore.
    Missing {
        program: String,
    },
    Failed {
        message: String,
    },
}

fn failed(what: &str) -> impl Fn(String) -> SpawnError {
    move |error| SpawnError::Failed {
        message: format!("{what}: {error}"),
    }
}

/// How much of the output a window that joins later gets to see.
const MOST_KEPT: usize = 400_000;

/// The windows a terminal is shown in, and the end of what it printed.
#[derive(Default)]
struct Screen {
    watching: Vec<Channel<TerminalEvent>>,
    kept: String,
}

impl Screen {
    fn print(&mut self, data: String) {
        self.kept.push_str(&data);
        if self.kept.len() > MOST_KEPT {
            let cut = self.kept.len() - MOST_KEPT / 2;
            // From the start of a line, so no colour or cursor code is cut in half.
            let from = self.kept.as_bytes()[cut..]
                .iter()
                .position(|&byte| byte == b'\n')
                .map_or(self.kept.len(), |line| cut + line + 1);
            self.kept.drain(..from);
        }
        self.tell(&TerminalEvent::Output { data });
    }

    /// A window that has closed doesn't stop the others.
    fn tell(&mut self, event: &TerminalEvent) {
        self.watching
            .retain(|window| window.send(event.clone()).is_ok());
    }
}

fn on(screen: &Mutex<Screen>) -> std::sync::MutexGuard<'_, Screen> {
    screen.lock().unwrap_or_else(|e| e.into_inner())
}

struct Terminal {
    token: Arc<()>,
    screen: Arc<Mutex<Screen>>,
    process: Option<u32>,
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

fn start_folder(cwd: Option<&str>) -> PathBuf {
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

fn run_command(
    app: &AppHandle,
    request: &SpawnTerminal,
    run: &Run,
) -> Result<CommandBuilder, String> {
    let worktree = request.cwd.as_deref().map(Path::new);
    let worktree = worktree.ok_or("This session has no folder.")?;
    let folder = match run {
        Run::Command(line) => run_commands::inside(worktree, &line.folder)?,
        Run::Setup => worktree.to_owned(),
    };
    if !folder.is_dir() {
        return Err(format!("The folder {} isn't there.", folder.display()));
    }
    Ok(match run {
        Run::Command(line) => {
            let line = run_commands::line_to_run(app, worktree, line)?;
            shells::one_line(
                &run_commands::with_port(&line.command, request.port),
                &folder,
            )
        }
        Run::Setup => {
            let project = project_of(worktree);
            let mut command = shells::script(&setup::script_path(&project), &folder);
            for (name, value) in crate::project_settings::variables(app, &project) {
                command.env(name, value);
            }
            command.env("TENHAND_PROJECT", project);
            command.env("TENHAND_WORKTREE", worktree);
            command
        }
    })
}

#[tauri::command(async)]
pub fn spawn_terminal(
    app: AppHandle,
    terminals: State<'_, Terminals>,
    request: SpawnTerminal,
    on_event: Channel<TerminalEvent>,
) -> Result<(), SpawnError> {
    let mut command = match &request.run {
        Some(run) => {
            run_command(&app, &request, run).map_err(|message| SpawnError::Failed { message })?
        }
        None => shells::command(&request.shell, &start_folder(request.cwd.as_deref()))
            .map_err(|program| SpawnError::Missing { program })?,
    };
    command.env("COLORTERM", "truecolor");
    command.env("TERM_PROGRAM", "Tenhand");
    if let Some(port) = request.port {
        command.env("PORT", port.to_string());
    }

    let not_opened = failed("Couldn't open a terminal");
    let pair = native_pty_system()
        .openpty(size(request.cols, request.rows))
        .map_err(|error| not_opened(error.to_string()))?;
    let mut child = pair
        .slave
        .spawn_command(command)
        .map_err(|error| failed("Couldn't start the shell")(error.to_string()))?;
    drop(pair.slave);

    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|error| not_opened(error.to_string()))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|error| not_opened(error.to_string()))?;
    let killer = child.clone_killer();
    let process = child.process_id();

    let id = request.id.clone();
    let token = Arc::new(());
    let screen = Arc::new(Mutex::new(Screen {
        watching: vec![on_event],
        ..Screen::default()
    }));
    if let Some(previous) = terminals.lock().insert(
        id.clone(),
        Terminal {
            token: token.clone(),
            screen: screen.clone(),
            process,
            master: pair.master,
            writer,
            killer,
        },
    ) {
        let mut killer = previous.killer;
        let _ = killer.kill();
    }

    let output = screen.clone();
    let read = std::thread::spawn(move || {
        let mut stream = Utf8Stream::default();
        let mut buffer = [0u8; 8192];
        while let Ok(count) = reader.read(&mut buffer) {
            if count == 0 {
                break;
            }
            let data = stream.push(&buffer[..count]);
            if !data.is_empty() {
                on(&output).print(data);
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
        on(&screen).tell(&TerminalEvent::Exit { code });
    });
    Ok(())
}

/// Shows a running terminal in one more window. False when nothing runs under this id.
#[tauri::command]
pub fn attach_terminal(
    terminals: State<'_, Terminals>,
    id: String,
    on_event: Channel<TerminalEvent>,
) -> bool {
    let screen = match terminals.lock().get(&id) {
        Some(terminal) => terminal.screen.clone(),
        None => return false,
    };
    let mut screen = on(&screen);
    let data = screen.kept.clone();
    if on_event.send(TerminalEvent::Output { data }).is_ok() {
        screen.watching.push(on_event);
    }
    true
}

#[derive(Serialize)]
pub struct Printed {
    data: String,
    cols: u16,
    rows: u16,
}

/// The end of what a running terminal printed, with the size it printed it for.
#[tauri::command]
pub fn terminal_output(terminals: State<'_, Terminals>, id: String) -> Option<Printed> {
    let open = terminals.lock();
    let terminal = open.get(&id)?;
    let size = terminal.master.get_size().ok()?;
    let data = on(&terminal.screen).kept.clone();
    Some(Printed {
        data,
        cols: size.cols,
        rows: size.rows,
    })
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

#[derive(Debug, PartialEq, Serialize)]
pub struct Busy {
    id: String,
    /// The file name of what runs, such as `node.exe`.
    program: String,
}

/// The terminals whose shell has a process of its own now. A WSL shell always has one.
#[tauri::command(async)]
pub fn busy_terminals(terminals: State<'_, Terminals>) -> Vec<Busy> {
    let shells: Vec<(String, u32)> = terminals
        .lock()
        .iter()
        .filter_map(|(id, terminal)| Some((id.clone(), terminal.process?)))
        .collect();
    if shells.is_empty() {
        return Vec::new();
    }
    busy(shells, &processes())
}

struct Process {
    parent: u32,
    program: String,
}

fn busy(shells: Vec<(String, u32)>, processes: &[Process]) -> Vec<Busy> {
    shells
        .into_iter()
        .filter_map(|(id, shell)| {
            let command = processes.iter().find(|process| {
                process.parent == shell && !process.program.eq_ignore_ascii_case("conhost.exe")
            })?;
            Some(Busy {
                id,
                program: command.program.clone(),
            })
        })
        .collect()
}

#[cfg(windows)]
fn processes() -> Vec<Process> {
    use std::os::windows::io::{FromRawHandle, OwnedHandle};
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
        TH32CS_SNAPPROCESS,
    };
    let mut found = Vec::new();
    // SAFETY: the snapshot handle is owned until the end, and the entry has the size it says.
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return found;
        };
        let _closes = OwnedHandle::from_raw_handle(snapshot.0);
        let mut entry = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut next = Process32FirstW(snapshot, &mut entry);
        while next.is_ok() {
            let name = &entry.szExeFile;
            let end = name.iter().position(|&c| c == 0).unwrap_or(name.len());
            found.push(Process {
                parent: entry.th32ParentProcessID,
                program: String::from_utf16_lossy(&name[..end]),
            });
            next = Process32NextW(snapshot, &mut entry);
        }
    }
    found
}

#[cfg(not(windows))]
fn processes() -> Vec<Process> {
    Vec::new()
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

    fn window(seen: &Arc<Mutex<Vec<String>>>, open: bool) -> Channel<TerminalEvent> {
        let seen = seen.clone();
        Channel::new(move |body| {
            if !open {
                return Err(tauri::Error::WindowNotFound);
            }
            if let tauri::ipc::InvokeResponseBody::Json(json) = body {
                seen.lock().unwrap().push(json);
            }
            Ok(())
        })
    }

    #[test]
    fn prints_in_every_window_that_is_still_open() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let mut screen = Screen {
            watching: vec![window(&seen, false), window(&seen, true)],
            ..Screen::default()
        };
        screen.print("ready".into());
        assert_eq!(screen.watching.len(), 1);
        assert_eq!(
            *seen.lock().unwrap(),
            [r#"{"kind":"output","data":"ready"}"#]
        );
        assert_eq!(screen.kept, "ready");
    }

    #[test]
    fn keeps_whole_lines_of_a_long_output() {
        let mut screen = Screen::default();
        let line = format!("{}\r\n", "é".repeat(60));
        for _ in 0..MOST_KEPT / line.len() + 2 {
            screen.print(line.clone());
        }
        assert!(screen.kept.len() <= MOST_KEPT && screen.kept.len() > MOST_KEPT / 3);
        assert_eq!(screen.kept.len() % line.len(), 0);
    }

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
    #[test]
    fn a_shell_is_busy_while_it_has_a_child_of_its_own() {
        let process = |parent, program: &str| Process {
            parent,
            program: program.into(),
        };
        let running = [
            process(1, "conhost.exe"),
            process(2, "conhost.exe"),
            process(2, "node.exe"),
            process(9, "cargo.exe"),
        ];
        assert_eq!(
            busy(vec![("idle".into(), 1), ("dev".into(), 2)], &running),
            [Busy {
                id: "dev".into(),
                program: "node.exe".into()
            }]
        );
    }

    #[cfg(windows)]
    #[test]
    fn sees_the_processes_this_one_started() {
        let mut child = std::process::Command::new("ping")
            .args(["-n", "30", "127.0.0.1"])
            .stdout(std::process::Stdio::null())
            .spawn()
            .unwrap();
        let mine = busy(vec![("a".into(), std::process::id())], &processes());
        child.kill().unwrap();
        child.wait().unwrap();
        assert_eq!(mine.len(), 1);
    }

    #[cfg(windows)]
    #[test]
    fn a_line_without_enter_is_typed_but_never_runs() {
        use std::time::{Duration, Instant};
        for shell in [shells::POWERSHELL, shells::CMD, shells::GIT_BASH] {
            let folder =
                std::env::temp_dir().join(format!("tenhand-typed-{shell}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&folder);
            std::fs::create_dir_all(&folder).unwrap();
            let Ok(command) = shells::command(shell, &folder) else {
                continue;
            };
            let pair = native_pty_system().openpty(size(80, 24)).unwrap();
            let child = pair.slave.spawn_command(command).unwrap();
            drop(pair.slave);
            let printed = Arc::new(Mutex::new((Instant::now(), 0usize)));
            let mut reader = pair.master.try_clone_reader().unwrap();
            let seen = printed.clone();
            std::thread::spawn(move || {
                let mut buffer = [0u8; 4096];
                while let Ok(count @ 1..) = reader.read(&mut buffer) {
                    let mut seen = seen.lock().unwrap();
                    *seen = (Instant::now(), seen.1 + count);
                }
            });
            let mut writer = pair.master.take_writer().unwrap();
            writer.write_all(b"\x1b[1;1R").unwrap();
            let until = |done: &dyn Fn() -> bool| {
                let started = Instant::now();
                while !done() && started.elapsed() < Duration::from_secs(40) {
                    std::thread::sleep(Duration::from_millis(100));
                }
                done()
            };
            let still = || {
                let seen = printed.lock().unwrap();
                seen.1 > 20 && seen.0.elapsed() > Duration::from_secs(2)
            };
            assert!(until(&still), "{shell} never got to its prompt");

            let marker = folder.join("ran.txt");
            writer.write_all(b"echo ran > ran.txt").unwrap();
            writer.flush().unwrap();
            std::thread::sleep(Duration::from_secs(2));
            assert!(!marker.exists(), "{shell} ran it by itself");
            writer.write_all(b"\r").unwrap();
            writer.flush().unwrap();
            assert!(until(&|| marker.exists()), "{shell} didn't run it on Enter");

            let _ = child.clone_killer().kill();
            drop((writer, pair.master));
            let _ = std::fs::remove_dir_all(&folder);
        }
    }

    #[cfg(windows)]
    #[test]
    fn stopping_a_command_ends_what_it_started() {
        use std::net::TcpStream;
        use std::time::{Duration, Instant};
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .and_then(|free| free.local_addr())
            .unwrap()
            .port();
        let serve = format!(
            "powershell -NoProfile -Command '$l = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, {port}); $l.Start(); Start-Sleep 60'"
        );
        let pair = native_pty_system().openpty(size(80, 24)).unwrap();
        let child = pair
            .slave
            .spawn_command(shells::one_line(&serve, &std::env::temp_dir()))
            .unwrap();
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().unwrap();
        std::thread::spawn(move || std::io::copy(&mut reader, &mut std::io::sink()));
        // The pseudo console asks where the cursor is and waits for the answer.
        let mut writer = pair.master.take_writer().unwrap();
        writer.write_all(b"\x1b[1;1R").unwrap();

        let answers = |wanted: bool| {
            let started = Instant::now();
            while started.elapsed() < Duration::from_secs(20) {
                if TcpStream::connect(("127.0.0.1", port)).is_ok() == wanted {
                    return true;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            false
        };
        assert!(answers(true), "the command never answered");
        let _ = child.clone_killer().kill();
        drop((writer, pair.master));
        assert!(answers(false), "its child still answers");
    }
}
