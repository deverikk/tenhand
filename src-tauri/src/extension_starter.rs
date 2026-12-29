//! Writes the files a new extension starts with.

use std::{fs, path::PathBuf};

use serde::Deserialize;
use serde_json::{Value, json};
use tauri::AppHandle;

use crate::{
    extension_manifest::{API, FILE, is_id},
    extensions::load_extension_folder,
};

const TYPES: &str = include_str!("../../extensions/tenhand.d.ts");
const GUIDE: &str = include_str!("../../extensions/README.md");

#[derive(Debug, Deserialize)]
pub struct New {
    id: String,
    name: String,
    folder: PathBuf,
    pane: bool,
    command: bool,
}

#[tauri::command(async)]
pub fn make_extension(new: New, app: AppHandle) -> Result<String, String> {
    write(&new)?;
    load_extension_folder(new.folder, app)
}

fn write(new: &New) -> Result<(), String> {
    let failed = |error: std::io::Error| format!("Couldn't write the files: {error}");
    if !is_id(&new.id) {
        return Err("Use small letters, numbers, dashes and dots for the id.".into());
    }
    if !new.folder.is_absolute() {
        return Err("Choose a folder.".into());
    }
    if fs::read_dir(&new.folder).is_ok_and(|mut files| files.next().is_some()) {
        return Err("That folder has files in it. Choose an empty one.".into());
    }
    fs::create_dir_all(&new.folder).map_err(failed)?;
    for (name, text) in files(new) {
        fs::write(new.folder.join(name), text).map_err(failed)?;
    }
    Ok(())
}

fn files(new: &New) -> Vec<(&'static str, String)> {
    let mut adds = json!({});
    let mut permissions = json!({});
    if new.pane {
        adds["panes"] = json!([{ "id": "main", "title": new.name, "page": "pane.html" }]);
        adds["activityBar"] = json!({ "title": new.name, "pane": "main" });
        permissions["sessions.read"] = json!("To count your sessions");
    }
    if new.command {
        let title = match new.pane {
            true => format!("Open {}", new.name),
            false => format!("Say hello from {}", new.name),
        };
        if !new.pane {
            permissions["notifications"] = json!("To say hello");
        }
        adds["commands"] = json!([{ "id": "hello", "title": title }]);
    }
    let mut manifest = json!({
        "id": new.id,
        "name": new.name,
        "version": "0.1.0",
        "tenhand": API,
        "description": "",
        "author": "",
        "permissions": permissions,
        "network": {},
        "adds": adds,
    });
    if new.command {
        manifest["main"] = json!("main.js");
    }
    let mut files = vec![
        (FILE, pretty(&manifest)),
        ("tenhand.d.ts", TYPES.to_owned()),
        ("README.md", GUIDE.to_owned()),
        // Makes editors check the scripts and know what `tenhand` is.
        (
            "jsconfig.json",
            pretty(&json!({
                "compilerOptions": {
                    "checkJs": true,
                    "strict": true,
                    "noImplicitAny": false,
                    "target": "ESNext",
                    "module": "ESNext",
                    "moduleDetection": "force"
                }
            })),
        ),
    ];
    if new.command {
        files.push(("main.js", main(new)));
    }
    if new.pane {
        files.push(("pane.html", PANE.replace("NAME", &escaped(&new.name))));
        files.push(("pane.js", PANE_SCRIPT.to_owned()));
    }
    files
}

fn pretty(value: &Value) -> String {
    serde_json::to_string_pretty(value).unwrap_or_default() + "\n"
}

fn escaped(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;")
}

fn main(new: &New) -> String {
    if new.pane {
        return "tenhand.commands.on(\"hello\", () => tenhand.panes.open(\"main\"));\n".into();
    }
    let title = json!(format!("Hello from {}", new.name));
    format!("tenhand.commands.on(\"hello\", () => tenhand.toast({title}));\n")
}

const PANE: &str = r##"<!doctype html>
<html lang="en">
  <body>
    <h1>NAME</h1>
    <p id="count" class="muted">Press the button to count your sessions.</p>
    <button id="refresh" class="primary">Count</button>
    <script type="module" src="pane.js"></script>
  </body>
</html>
"##;

const PANE_SCRIPT: &str = r##"const count = /** @type {HTMLElement} */ (document.querySelector("#count"));
const refresh = /** @type {HTMLButtonElement} */ (document.querySelector("#refresh"));

refresh.addEventListener("click", async () => {
  try {
    const sessions = await tenhand.sessions.list();
    count.textContent = `You have ${sessions.length} sessions.`;
  } catch (error) {
    count.textContent = error instanceof Error ? error.message : String(error);
  }
});
"##;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::extension_manifest::read;

    #[test]
    fn what_it_writes_can_be_loaded() {
        for (pane, command) in [(true, false), (false, true), (true, true)] {
            let new = New {
                id: "my-tickets".into(),
                name: "My \"tickets\" <3".into(),
                folder: PathBuf::new(),
                pane,
                command,
            };
            let files = files(&new);
            let has = |name: &str| files.iter().any(|(file, _)| *file == name);
            let manifest = read(files[0].1.as_bytes(), has).unwrap();
            assert_eq!(manifest.name, new.name);
            assert_eq!(manifest.main.is_some(), command);
        }
    }

    #[test]
    fn leaves_a_folder_with_files_alone() {
        let folder =
            std::env::temp_dir().join(format!("tenhand-extension-starter-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("mine.txt"), "").unwrap();
        let new = New {
            id: "a".into(),
            name: "A".into(),
            folder: folder.clone(),
            pane: true,
            command: true,
        };
        assert!(write(&new).unwrap_err().contains("empty"));
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 1);
        fs::remove_dir_all(folder).unwrap();
    }
}
