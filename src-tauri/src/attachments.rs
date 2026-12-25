//! Pictures, files and long pasted text sent with a message. Copies are kept in the app's own data
//! folder, one folder per session, so the chat can show them again and Claude can read them.

use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Manager,
    ipc::{InvokeBody, Request},
};

use crate::{
    artifacts::decode,
    db::Database,
    file_links::{extension, target_in},
    folders::is_valid_session_id,
    review::is_binary,
};

const LARGEST: u64 = 30 * 1024 * 1024;
const PICTURES: [&str; 8] = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif"];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Image,
    File,
    Project,
    Text,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Attachment {
    pub kind: Kind,
    pub name: String,
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub about: Option<String>,
}

/// What a message is called in lists: its words, or what it carries when it has none.
pub fn label(text: &str, attachments: &[Attachment]) -> String {
    if !text.trim().is_empty() || attachments.is_empty() {
        return text.to_string();
    }
    let names: Vec<&str> = attachments.iter().map(|one| one.name.as_str()).collect();
    names.join(", ")
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    /// Still to be made ready by the window, which can draw every kind of picture.
    Picture,
    File,
    Project,
    Folder,
    Missing,
    TooBig,
    Unreadable,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Added {
    outcome: Outcome,
    name: String,
    path: String,
    size: u64,
    pages: Option<usize>,
}

fn root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())?
        .join("attachments"))
}

pub fn session_folder(app: &AppHandle, session_id: &str) -> Result<PathBuf, String> {
    if !is_valid_session_id(session_id) {
        return Err(format!("Invalid session id: {session_id}"));
    }
    Ok(root(app)?.join(session_id))
}

fn own_folder(app: &AppHandle, session_id: &str, id: &str) -> Result<PathBuf, String> {
    if !is_valid_session_id(id) {
        return Err(format!("Invalid attachment id: {id}"));
    }
    Ok(session_folder(app, session_id)?.join(id))
}

/// Looks at a dropped, picked or pasted file. One from outside the session's folder is copied.
#[tauri::command]
pub async fn add_attachment(
    session_id: String,
    id: String,
    path: String,
    cwd: Option<String>,
    project: Option<String>,
    app: AppHandle,
) -> Result<Added, String> {
    let folder = own_folder(&app, &session_id, &id)?;
    tauri::async_runtime::spawn_blocking(move || {
        add(
            &folder,
            Path::new(&path),
            cwd.as_deref().map(Path::new),
            project.as_deref().map(Path::new),
        )
        .map_err(|error| format!("Couldn't copy it: {error}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

fn add(
    folder: &Path,
    path: &Path,
    cwd: Option<&Path>,
    project: Option<&Path>,
) -> std::io::Result<Added> {
    let inside = cwd
        .and_then(|cwd| target_in(cwd, project, path))
        .filter(|target| !target.outside);
    let path = inside
        .as_ref()
        .map_or_else(|| path.to_path_buf(), |target| PathBuf::from(&target.path));
    let mut added = Added {
        outcome: Outcome::Missing,
        name: path.file_name().map_or_else(
            || path.display().to_string(),
            |name| name.to_string_lossy().into_owned(),
        ),
        path: path.display().to_string(),
        size: 0,
        pages: None,
    };
    let Ok(meta) = fs::metadata(&path) else {
        return Ok(added);
    };
    added.size = meta.len();
    let picture = PICTURES.contains(&extension(&path).as_str());
    added.outcome = if meta.is_dir() {
        Outcome::Folder
    } else if inside.is_some() && !picture {
        Outcome::Project
    } else if meta.len() > LARGEST {
        Outcome::TooBig
    } else if picture {
        Outcome::Picture
    } else {
        let bytes = fs::read(&path)?;
        let pdf = bytes.starts_with(b"%PDF-");
        if !pdf && is_binary(&bytes) {
            Outcome::Unreadable
        } else {
            added.pages = pdf.then(|| pdf_pages(&bytes)).flatten();
            added.path = write(folder, &added.name, &bytes)?;
            Outcome::File
        }
    };
    Ok(added)
}

/// Counts page objects. Newer PDFs can pack them away, and then there is no count.
fn pdf_pages(bytes: &[u8]) -> Option<usize> {
    let pages = bytes
        .windows(5)
        .enumerate()
        .filter(|(_, window)| window == b"/Type")
        .filter(|(at, _)| {
            let rest = bytes[at + 5..].trim_ascii_start();
            rest.starts_with(b"/Page") && rest.get(5).is_none_or(|next| !next.is_ascii_alphabetic())
        })
        .count();
    (pages > 0).then_some(pages)
}

fn write(folder: &Path, name: &str, bytes: &[u8]) -> std::io::Result<String> {
    fs::create_dir_all(folder)?;
    let path = folder.join(file_name(name));
    fs::write(&path, bytes)?;
    Ok(path.display().to_string())
}

fn file_name(name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '-',
            c if c.is_control() => '-',
            c => c,
        })
        .collect();
    match clean.trim_matches([' ', '.']) {
        "" => "file".into(),
        clean => clean.into(),
    }
}

/// Keeps what only the window has: a picture made ready, or a file without a path. The body is the
/// content itself, as JSON would be several times larger.
#[tauri::command]
pub async fn save_attachment(request: Request<'_>, app: AppHandle) -> Result<String, String> {
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .and_then(decode)
            .ok_or(format!("{name} is missing"))
    };
    let folder = own_folder(&app, &header("session")?, &header("attachment")?)?;
    let name = header("name")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("The content is missing".into());
    };
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || write(&folder, &name, &bytes))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| format!("Couldn't save it: {error}"))
}

#[tauri::command(async)]
pub fn remove_attachment(session_id: String, id: String, app: AppHandle) -> Result<(), String> {
    remove(&own_folder(&app, &session_id, &id)?)
}

/// Gives a session its own copy of what a task on the board keeps, so either can be deleted alone.
#[tauri::command(async)]
pub fn copy_attachment(
    session_id: String,
    id: String,
    path: String,
    app: AppHandle,
) -> Result<String, String> {
    let from = own(&app, &path)?;
    let folder = own_folder(&app, &session_id, &id)?;
    let name = from.file_name().unwrap_or_default().to_string_lossy();
    let target = folder.join(name.as_ref());
    fs::create_dir_all(&folder)
        .and_then(|()| fs::copy(&from, &target))
        .map_err(|error| format!("Couldn't copy it: {error}"))?;
    Ok(target.display().to_string())
}

#[tauri::command(async)]
pub fn attachment_exists(path: String) -> bool {
    Path::new(&path).exists()
}

#[tauri::command(async)]
pub fn read_pasted_text(path: String, app: AppHandle) -> Result<String, String> {
    fs::read_to_string(own(&app, &path)?).map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn save_attachment_as(path: String, target: String, app: AppHandle) -> Result<(), String> {
    fs::copy(own(&app, &path)?, target)
        .map(drop)
        .map_err(|error| format!("Couldn't save it: {error}"))
}

/// The real path of an attachment, only when it is one of the app's own copies.
fn own(app: &AppHandle, path: &str) -> Result<PathBuf, String> {
    let real = |path: &Path| fs::canonicalize(path).map_err(|error| error.to_string());
    let path = real(Path::new(path))?;
    if !path.starts_with(real(&root(app)?)?) {
        return Err("This isn't an attachment.".into());
    }
    Ok(path)
}

fn remove(folder: &Path) -> Result<(), String> {
    match fs::remove_dir_all(folder) {
        Err(error) if error.kind() != ErrorKind::NotFound => {
            Err(format!("Couldn't delete the attachments: {error}"))
        }
        _ => Ok(()),
    }
}

pub fn forget(app: &AppHandle, session_id: &str) -> Result<(), String> {
    remove(&session_folder(app, session_id)?)
}

/// Deletes what is left of sessions that are gone or were never started.
pub fn sweep(app: &AppHandle) {
    let result = root(app).and_then(|root| {
        clear(&root, &app.state::<Database>().lock()).map_err(|error| error.to_string())
    });
    if let Err(error) = result {
        eprintln!("[attachments] could not clean up: {error}");
    }
}

fn clear(root: &Path, connection: &Connection) -> Result<(), Box<dyn std::error::Error>> {
    if !root.is_dir() {
        return Ok(());
    }
    let mut known = connection.prepare(
        "SELECT EXISTS (SELECT 1 FROM sessions WHERE id = ?1)
             OR EXISTS (SELECT 1 FROM queued_messages WHERE session_id = ?1)
             OR EXISTS (SELECT 1 FROM drafts WHERE session_id = ?1)
             OR EXISTS (SELECT 1 FROM cards WHERE instr(attachments, ?1))",
    )?;
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        let id = entry.file_name().to_string_lossy().into_owned();
        if !known.query_row([&id], |row| row.get(0))? {
            remove(&entry.path())?;
        }
    }
    Ok(())
}

/// The files copied in File Explorer. The page only gets their content, not where they are.
#[tauri::command(async)]
pub fn clipboard_files() -> Vec<String> {
    copied_files().unwrap_or_default()
}

#[cfg(windows)]
fn copied_files() -> windows::core::Result<Vec<String>> {
    use windows::Win32::{
        System::DataExchange::{CloseClipboard, GetClipboardData, OpenClipboard},
        UI::Shell::{DragQueryFileW, HDROP},
    };

    const CF_HDROP: u32 = 15;
    const COUNT: u32 = u32::MAX;

    unsafe {
        OpenClipboard(None)?;
        let files = GetClipboardData(CF_HDROP).map(|handle| {
            let drop = HDROP(handle.0);
            (0..DragQueryFileW(drop, COUNT, None))
                .map(|index| {
                    let mut name = vec![0; DragQueryFileW(drop, index, None) as usize + 1];
                    let length = DragQueryFileW(drop, index, Some(&mut name)) as usize;
                    String::from_utf16_lossy(&name[..length])
                })
                .collect()
        });
        CloseClipboard()?;
        files
    }
}

#[cfg(not(windows))]
fn copied_files() -> Result<Vec<String>, String> {
    Ok(Vec::new())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    struct Temp(PathBuf);

    impl Temp {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir().join(format!("tenhand-attach-{name}"));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn file(&self, name: &str, content: &[u8]) -> PathBuf {
            let path = self.0.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, content).unwrap();
            path
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn copies_a_file_from_outside_and_points_at_one_from_the_project() {
        let temp = Temp::new("copies");
        let work = temp.0.join("work");
        let outside = temp.file("notes.txt", b"hello");
        let inside = temp.file("work/main.ts", b"let a");
        let folder = temp.0.join("kept");

        let copied = add(&folder, &outside, Some(&work), None).unwrap();
        assert_eq!(copied.outcome, Outcome::File);
        assert_eq!(Path::new(&copied.path), folder.join("notes.txt"));
        assert_eq!(fs::read(&copied.path).unwrap(), b"hello");

        let own = add(&folder, &inside, Some(&work), None).unwrap();
        assert_eq!(own.outcome, Outcome::Project);
        assert_eq!(Path::new(&own.path), inside);
        assert!(!folder.join("main.ts").exists());
    }

    #[test]
    fn says_why_a_file_cannot_go() {
        let temp = Temp::new("reasons");
        let outcome = |path: PathBuf| {
            add(&temp.0.join("kept"), &path, None, None)
                .unwrap()
                .outcome
        };
        assert_eq!(
            outcome(temp.file("a.zip", b"PK\x03\x04\0\0")),
            Outcome::Unreadable
        );
        assert_eq!(outcome(temp.0.join("gone.txt")), Outcome::Missing);
        assert_eq!(outcome(temp.0.clone()), Outcome::Folder);
        assert_eq!(outcome(temp.file("a.PNG", b"\x89PNG\0")), Outcome::Picture);
        let big = temp.0.join("big.log");
        fs::File::create(&big)
            .unwrap()
            .set_len(LARGEST + 1)
            .unwrap();
        assert_eq!(outcome(big), Outcome::TooBig);
        assert!(!temp.0.join("kept").exists());
    }

    #[test]
    fn counts_the_pages_of_a_pdf() {
        let pdf = b"%PDF-1.4 <</Type /Pages /Count 2>> <</Type /Page>> <</Type/Page/Parent 1 0 R>>";
        assert_eq!(pdf_pages(pdf), Some(2));
        assert_eq!(pdf_pages(b"%PDF-1.7 packed"), None);
    }

    #[test]
    fn keeps_a_name_inside_its_folder() {
        assert_eq!(file_name(r"..\..\evil:1.txt"), "-..-evil-1.txt");
        assert_eq!(file_name(".."), "file");
        assert_eq!(file_name("Schätze 1.png"), "Schätze 1.png");
    }

    #[test]
    fn a_message_without_words_is_called_after_its_attachments() {
        let one = |name: &str| Attachment {
            kind: Kind::File,
            name: name.into(),
            path: "p".into(),
            about: None,
        };
        assert_eq!(label(" ", &[one("a.pdf"), one("b.txt")]), "a.pdf, b.txt");
        assert_eq!(label("Look", &[one("a.pdf")]), "Look");
    }

    #[test]
    fn cleans_up_only_what_no_session_or_waiting_message_uses() {
        let temp = Temp::new("sweep");
        for id in ["kept", "waiting", "gone"] {
            temp.file(&format!("{id}/1/a.txt"), b"a");
        }
        let connection = db::in_memory();
        connection
            .execute_batch(
                "INSERT INTO sessions (id, created_at, updated_at) VALUES ('kept', 0, 0);
                 INSERT INTO queued_messages (id, session_id, position, text, held)
                 VALUES ('m', 'waiting', 0, 'hi', 0);",
            )
            .unwrap();
        temp.file("on-a-card/1/a.txt", b"a");
        connection
            .execute_batch(
                r#"INSERT INTO cards (project_key, title, prompt, position, created_at, updated_at, attachments)
                 VALUES ('c:/app', 'Task', '', 0, 0, 0, '[{"path":"C:\\\\x\\\\on-a-card\\\\1\\\\a.txt"}]');"#,
            )
            .unwrap();
        clear(&temp.0, &connection).unwrap();
        assert!(temp.0.join("on-a-card/1/a.txt").exists());
        assert!(temp.0.join("kept/1/a.txt").exists());
        assert!(temp.0.join("waiting").exists());
        assert!(!temp.0.join("gone").exists());
    }
}
