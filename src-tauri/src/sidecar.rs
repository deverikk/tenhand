use std::sync::Mutex;

use tauri::{AppHandle, Manager, async_runtime};
use tauri_plugin_shell::{
    ShellExt,
    process::{CommandChild, CommandEvent},
};

const SIDECAR: &str = "navarch-sidecar";

#[derive(Default)]
pub struct Sidecar(Mutex<Option<CommandChild>>);

pub fn spawn(app: &AppHandle) -> tauri::Result<()> {
    let (mut events, child) = app
        .shell()
        .sidecar(SIDECAR)
        .map_err(|e| tauri::Error::Anyhow(e.into()))?
        .spawn()
        .map_err(|e| tauri::Error::Anyhow(e.into()))?;

    println!("[sidecar] spawned pid {}", child.pid());
    *app.state::<Sidecar>().0.lock().unwrap() = Some(child);

    async_runtime::spawn(async move {
        while let Some(event) = events.recv().await {
            match event {
                CommandEvent::Stdout(line) => {
                    println!("[sidecar] {}", String::from_utf8_lossy(&line))
                }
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

pub fn kill(app: &AppHandle) {
    if let Some(child) = app.state::<Sidecar>().0.lock().unwrap().take() {
        let _ = child.kill();
    }
}
