use std::{
    sync::Mutex,
    time::{Instant, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager, State, async_runtime};
use tauri_plugin_shell::{
    ShellExt,
    process::{CommandChild, CommandEvent},
};

const SIDECAR: &str = "navarch-sidecar";
const EVENT_CHANNEL: &str = "sidecar://event";
// Nothing can ask for permission yet, so only tools that never need it.
const READ_ONLY_TOOLS: [&str; 3] = ["Read", "Glob", "Grep"];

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
pub struct Sidecar(Mutex<Option<CommandChild>>);

impl Sidecar {
    pub fn send(&self, command: &Command) -> Result<(), String> {
        let mut line = serde_json::to_vec(command).map_err(|e| e.to_string())?;
        line.push(b'\n');
        let mut child = self.0.lock().unwrap();
        let child = child.as_mut().ok_or("sidecar is not running")?;
        child.write(&line).map_err(|e| e.to_string())
    }
}

pub fn spawn(app: &AppHandle) -> tauri::Result<()> {
    let (mut events, child) = app
        .shell()
        .sidecar(SIDECAR)
        .map_err(|e| tauri::Error::Anyhow(e.into()))?
        .spawn()
        .map_err(|e| tauri::Error::Anyhow(e.into()))?;

    println!("[sidecar] spawned pid {}", child.pid());
    *app.state::<Sidecar>().0.lock().unwrap() = Some(child);

    let app = app.clone();
    async_runtime::spawn(async move {
        let mut ping_sent = None;
        while let Some(event) = events.recv().await {
            match event {
                CommandEvent::Stdout(line) => match serde_json::from_slice::<Event>(&line) {
                    Ok(event) => handle(&app, event, &mut ping_sent),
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
                    eprintln!("[sidecar] exited with code {:?}", status.code);
                    app.state::<Sidecar>().0.lock().unwrap().take();
                    forward(&app, &exited_event(status.code));
                    break;
                }
                _ => {}
            }
        }
    });

    Ok(())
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

fn exited_event(code: Option<i32>) -> Event {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as u64);
    Event {
        kind: "sidecar.exited".into(),
        v: 0,
        ts,
        payload: json!({ "code": code }),
    }
}

#[tauri::command]
pub fn start_session(
    session_id: String,
    prompt: String,
    resume: bool,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    let cwd = std::env::current_dir()
        .map_err(|e| e.to_string())?
        .display()
        .to_string();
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

pub fn kill(app: &AppHandle) {
    if let Some(child) = app.state::<Sidecar>().0.lock().unwrap().take() {
        let _ = child.kill();
    }
}
