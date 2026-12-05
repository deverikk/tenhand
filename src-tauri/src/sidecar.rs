use std::{sync::Mutex, time::Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, async_runtime};
use tauri_plugin_shell::{
    ShellExt,
    process::{CommandChild, CommandEvent},
};

const SIDECAR: &str = "navarch-sidecar";

#[derive(Debug, Serialize)]
#[serde(tag = "type")]
pub enum Command {
    #[serde(rename = "ping")]
    Ping { id: String },
}

#[derive(Debug, Deserialize)]
pub struct Event {
    #[serde(rename = "type")]
    pub kind: String,
    pub v: u32,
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
        _ => println!("[sidecar] {} {}", event.kind, event.payload),
    }
}

pub fn kill(app: &AppHandle) {
    if let Some(child) = app.state::<Sidecar>().0.lock().unwrap().take() {
        let _ = child.kill();
    }
}
