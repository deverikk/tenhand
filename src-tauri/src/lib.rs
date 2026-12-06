mod sidecar;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .manage(sidecar::Sidecar::default())
        .invoke_handler(tauri::generate_handler![
            sidecar::start_session,
            sidecar::stop_session
        ])
        .setup(|app| {
            sidecar::spawn(app.handle())?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                sidecar::kill(app);
            }
        });
}
