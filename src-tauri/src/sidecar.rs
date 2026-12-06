use std::{
    path::Path,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_shell::{
    ShellExt,
    process::{CommandChild, CommandEvent},
};

const SIDECAR: &str = "navarch-sidecar";
const EVENT_CHANNEL: &str = "sidecar://event";
// Nothing can ask for permission yet, so only tools that never need it.
const READ_ONLY_TOOLS: [&str; 3] = ["Read", "Glob", "Grep"];
const MAX_RESTARTS: u32 = 5;
// A run this long counts as healthy, so the restart backoff starts over.
const STABLE_RUN: Duration = Duration::from_secs(60);

#[derive(Debug, Serialize)]
#[serde(tag = "type")]
pub enum Command {
    #[serde(rename = "ping")]
    Ping { id: String },
    #[serde(rename = "session.start", rename_all = "camelCase")]
    SessionStart {
        session_id: String,
        cwd: String,
        prompt: String,
        resume: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        max_turns: Option<u32>,
        #[serde(skip_serializing_if = "Option::is_none")]
        tools: Option<Vec<String>>,
    },
    #[serde(rename = "session.stop", rename_all = "camelCase")]
    SessionStop { session_id: String },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Event {
    #[serde(rename = "type")]
    pub kind: String,
    pub v: u32,
    pub ts: u64,
    pub payload: Value,
}

#[derive(Default)]
pub struct Sidecar {
    child: Mutex<Option<CommandChild>>,
    supervised: AtomicBool,
    shutting_down: AtomicBool,
}

impl Sidecar {
    pub fn send(&self, command: &Command) -> Result<(), String> {
        let mut line = serde_json::to_vec(command).map_err(|e| e.to_string())?;
        line.push(b'\n');
        let mut child = self.child.lock().unwrap();
        let child = child
            .as_mut()
            .ok_or("Not connected to Claude Code yet. Try again in a moment.")?;
        child.write(&line).map_err(|e| e.to_string())
    }

    fn status(&self) -> &'static str {
        if self.child.lock().unwrap().is_some() {
            "running"
        } else if self.supervised.load(Ordering::SeqCst) {
            "restarting"
        } else {
            "stopped"
        }
    }
}

pub fn start(app: &AppHandle) {
    if app
        .state::<Sidecar>()
        .supervised
        .swap(true, Ordering::SeqCst)
    {
        return;
    }
    let app = app.clone();
    thread::spawn(move || {
        supervise(&app);
        app.state::<Sidecar>()
            .supervised
            .store(false, Ordering::SeqCst);
    });
}

fn supervise(app: &AppHandle) {
    let mut failures = 0;
    loop {
        let started = Instant::now();
        let outcome = run(app);
        if app.state::<Sidecar>().shutting_down.load(Ordering::SeqCst) {
            return;
        }
        failures = if started.elapsed() >= STABLE_RUN {
            1
        } else {
            failures + 1
        };
        let restarting = failures <= MAX_RESTARTS;
        let (code, error) = match outcome {
            Ok(code) => (code, None),
            Err(error) => (None, Some(error)),
        };
        eprintln!("[sidecar] exited (code {code:?}, error {error:?}), restarting: {restarting}");
        forward(app, &exited_event(code, error, restarting));
        if !restarting {
            return;
        }
        thread::sleep(Duration::from_millis(500 << (failures - 1)));
    }
}

fn run(app: &AppHandle) -> Result<Option<i32>, String> {
    let (mut events, child) = app
        .shell()
        .sidecar(SIDECAR)
        .map_err(|e| e.to_string())?
        .spawn()
        .map_err(|e| e.to_string())?;

    println!("[sidecar] spawned pid {}", child.pid());
    *app.state::<Sidecar>().child.lock().unwrap() = Some(child);

    let mut ping_sent = None;
    let mut code = None;
    while let Some(event) = events.blocking_recv() {
        match event {
            CommandEvent::Stdout(line) => match serde_json::from_slice::<Event>(&line) {
                Ok(event) => handle(app, event, &mut ping_sent),
                Err(error) => eprintln!(
                    "[sidecar] unreadable event ({error}): {}",
                    String::from_utf8_lossy(&line)
                ),
            },
            CommandEvent::Stderr(line) => {
                eprintln!("[sidecar:stderr] {}", String::from_utf8_lossy(&line))
            }
            CommandEvent::Error(error) => eprintln!("[sidecar:error] {error}"),
            CommandEvent::Terminated(status) => {
                code = status.code;
                break;
            }
            _ => {}
        }
    }
    app.state::<Sidecar>().child.lock().unwrap().take();
    Ok(code)
}

fn handle(app: &AppHandle, event: Event, ping_sent: &mut Option<Instant>) {
    match event.kind.as_str() {
        "sidecar.ready" => {
            println!("[sidecar] ready (protocol v{}) {}", event.v, event.payload);
            let ping = Command::Ping {
                id: "startup".into(),
            };
            match app.state::<Sidecar>().send(&ping) {
                Ok(()) => *ping_sent = Some(Instant::now()),
                Err(error) => eprintln!("[sidecar] ping failed: {error}"),
            }
        }
        "pong" => match ping_sent.take() {
            Some(sent) => println!("[sidecar] pong {} in {:?}", event.payload, sent.elapsed()),
            None => println!("[sidecar] pong {}", event.payload),
        },
        _ => {}
    }
    forward(app, &event);
}

fn forward(app: &AppHandle, event: &Event) {
    if let Err(error) = app.emit(EVENT_CHANNEL, event) {
        eprintln!("[sidecar] could not forward {}: {error}", event.kind);
    }
}

fn exited_event(code: Option<i32>, error: Option<String>, restarting: bool) -> Event {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as u64);
    Event {
        kind: "sidecar.exited".into(),
        v: 0,
        ts,
        payload: json!({ "code": code, "error": error, "restarting": restarting }),
    }
}

#[tauri::command]
pub fn start_session(
    session_id: String,
    cwd: Option<String>,
    prompt: String,
    resume: bool,
    app: AppHandle,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    let cwd = match cwd {
        Some(cwd) if !Path::new(&cwd).is_dir() => {
            return Err(format!("The folder {cwd} doesn't exist anymore."));
        }
        Some(cwd) => cwd,
        None => crate::folders::scratch_folder(&app, &session_id)?,
    };
    sidecar.send(&Command::SessionStart {
        session_id,
        cwd,
        prompt,
        resume,
        max_turns: None,
        tools: Some(READ_ONLY_TOOLS.map(String::from).to_vec()),
    })
}

#[tauri::command]
pub fn stop_session(session_id: String, sidecar: State<'_, Sidecar>) -> Result<(), String> {
    sidecar.send(&Command::SessionStop { session_id })
}

#[tauri::command]
pub fn restart_sidecar(app: AppHandle) {
    start(&app);
}

#[tauri::command]
pub fn sidecar_status(sidecar: State<'_, Sidecar>) -> &'static str {
    sidecar.status()
}

pub fn kill(app: &AppHandle) {
    let sidecar = app.state::<Sidecar>();
    sidecar.shutting_down.store(true, Ordering::SeqCst);
    if let Some(child) = sidecar.child.lock().unwrap().take() {
        let _ = child.kill();
    }
}
