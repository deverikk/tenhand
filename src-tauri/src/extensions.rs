//! Extensions add to Tenhand itself. Claude Code's own plugins are in `plugins.rs`.

use std::{
    collections::{BTreeMap, HashMap},
    fs,
    path::{Path, PathBuf},
    sync::{
        Mutex, PoisonError,
        atomic::{AtomicU64, Ordering},
        mpsc::{RecvTimeoutError, channel},
    },
    thread,
    time::Duration,
};

use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use tauri::{AppHandle, Manager, State, ipc::Channel};

use crate::{
    config_files::recycle,
    db::Database,
    extension_manifest::{self as manifest, Manifest, Problem},
    extension_net::forget_keys,
    skill_import::{Fetched, ImportError, Place, failed, fetch_files, newest, places_with},
};

const MAX_VALUE: usize = 1024 * 1024;
const QUIET: Duration = Duration::from_millis(250);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Extension {
    id: String,
    folder: PathBuf,
    /// Loaded from a folder someone works on, which stays theirs.
    linked: bool,
    enabled: bool,
    source: String,
    url: Option<String>,
    manifest: Option<Manifest>,
    problem: Option<Problem>,
    /// What was answered so far. The rest hasn't been asked.
    allowed: BTreeMap<String, bool>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Look {
    id: u64,
    manifest: Option<Manifest>,
    problem: Option<Problem>,
    source: String,
    url: Option<String>,
    files: usize,
    installed: Option<String>,
    linked: bool,
}

struct Looked {
    id: u64,
    manifest: Manifest,
    place: Place,
    source: String,
    files: Vec<Fetched>,
}

#[derive(Default)]
pub struct Looking(Mutex<Option<Looked>>);

#[derive(Default)]
pub struct Watching(Mutex<HashMap<String, RecommendedWatcher>>);

struct Row {
    folder: PathBuf,
    linked: bool,
    enabled: bool,
    source: String,
    place: Option<Place>,
}

fn unreadable(error: rusqlite::Error) -> String {
    format!("Couldn't read the extensions: {error}")
}

fn unsaved(error: rusqlite::Error) -> String {
    format!("Couldn't save the extensions: {error}")
}

fn row(connection: &Connection, id: &str) -> Result<Option<Row>, String> {
    connection
        .query_row(
            "SELECT folder, linked, enabled, source, place FROM extensions WHERE id = ?1",
            [id],
            |row| {
                Ok(Row {
                    folder: PathBuf::from(row.get::<_, String>(0)?),
                    linked: row.get(1)?,
                    enabled: row.get(2)?,
                    source: row.get(3)?,
                    place: row
                        .get::<_, Option<String>>(4)?
                        .and_then(|place| serde_json::from_str(&place).ok()),
                })
            },
        )
        .optional()
        .map_err(unreadable)
}

pub fn read_manifest(folder: &Path) -> Result<Manifest, Problem> {
    let text = fs::read(folder.join(manifest::FILE)).map_err(|error| Problem::Broken {
        message: format!("Couldn't read {}: {error}", manifest::FILE),
    })?;
    manifest::read(&text, |file| folder.join(file).is_file())
}

pub fn running(app: &AppHandle, id: &str) -> Result<(PathBuf, Manifest), String> {
    let row = row(&app.state::<Database>().lock(), id)?
        .filter(|row| row.enabled)
        .ok_or("This extension is off.")?;
    let manifest = read_manifest(&row.folder).map_err(|problem| match problem {
        Problem::NewerTenhand => "It was made for a newer Tenhand.".to_owned(),
        Problem::Broken { message } => message,
    })?;
    if manifest.id != id {
        return Err(renamed(id, &manifest.id));
    }
    Ok((row.folder, manifest))
}

fn renamed(from: &str, to: &str) -> String {
    format!("Its id changed from {from} to {to}. Remove it here, then load the folder again.")
}

/// Whether you said yes to this, for an extension that is on and still names it.
pub fn may(app: &AppHandle, id: &str, permission: &str) -> Result<(), String> {
    let (_, manifest) = running(app, id)?;
    let allowed = allowed(&app.state::<Database>().lock(), id).map_err(unreadable)?;
    if manifest.names(permission) && allowed.get(permission) == Some(&true) {
        return Ok(());
    }
    Err(format!("{} isn't allowed to do that.", manifest.name))
}

fn allowed(connection: &Connection, id: &str) -> rusqlite::Result<BTreeMap<String, bool>> {
    connection
        .prepare("SELECT permission, allowed FROM extension_grants WHERE extension = ?1")?
        .query_map([id], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect()
}

#[tauri::command(async)]
pub fn list_extensions(database: State<'_, Database>) -> Result<Vec<Extension>, String> {
    list(&database.lock())
}

fn list(connection: &Connection) -> Result<Vec<Extension>, String> {
    let ids: Vec<String> = connection
        .prepare("SELECT id FROM extensions ORDER BY added_at, id")
        .and_then(|mut query| query.query_map([], |row| row.get(0))?.collect())
        .map_err(unreadable)?;
    let mut all = Vec::with_capacity(ids.len());
    for id in ids {
        let Some(row) = row(connection, &id)? else {
            continue;
        };
        let (manifest, problem) = match read_manifest(&row.folder) {
            Ok(manifest) if manifest.id != id => {
                let message = renamed(&id, &manifest.id);
                (Some(manifest), Some(Problem::Broken { message }))
            }
            Ok(manifest) => (Some(manifest), None),
            Err(problem) => (None, Some(problem)),
        };
        let mut allowed = allowed(connection, &id).map_err(unreadable)?;
        if let Some(manifest) = &manifest {
            allowed.retain(|permission, _| manifest.names(permission));
        }
        all.push(Extension {
            folder: row.folder,
            linked: row.linked,
            enabled: row.enabled,
            source: row.source,
            url: row.place.and_then(|place| place.url()),
            manifest,
            problem,
            allowed,
            id,
        });
    }
    Ok(all)
}

fn has(files: &[Fetched]) -> impl Fn(&str) -> bool {
    |name| files.iter().any(|(file, ..)| file == name)
}

/// `from` is a GitHub link, or a folder or .zip on this computer.
#[tauri::command(async)]
pub fn look_in_extension(from: String, app: AppHandle) -> Result<Look, ImportError> {
    let mut places = places_with(from.trim(), manifest::FILE)?;
    if places.len() > 1 {
        let path = |place: &Place| match place {
            Place::GitHub { path, .. } | Place::Disk { path, .. } => path.clone(),
            Place::File { .. } => String::new(),
        };
        // One at the top is the extension, and any deeper one is part of it, such as an example.
        match places.iter().position(|place| path(place).is_empty()) {
            Some(top) => places = vec![places.swap_remove(top)],
            None => {
                let names: Vec<String> = places.iter().map(path).collect();
                return Err(failed(format!(
                    "It has {} extensions. Choose one of its folders: {}.",
                    names.len(),
                    names.join(", ")
                )));
            }
        }
    }
    look_at(places.pop().ok_or(ImportError::Nothing)?, &app)
}

#[tauri::command(async)]
pub fn look_in_extension_folder(folder: PathBuf, app: AppHandle) -> Result<Look, String> {
    if !folder.join(manifest::FILE).is_file() {
        return Err(format!("That folder has no {}.", manifest::FILE));
    }
    let (manifest, problem) = match read_manifest(&folder) {
        Ok(manifest) => (Some(manifest), None),
        Err(problem) => (None, Some(problem)),
    };
    let there = match &manifest {
        Some(manifest) => row(&app.state::<Database>().lock(), &manifest.id)?,
        None => None,
    };
    Ok(Look {
        id: 0,
        manifest,
        problem,
        source: folder.to_string_lossy().into_owned(),
        url: None,
        files: 0,
        // Loading a folder again is fine, so only an installed one is in the way.
        installed: there
            .filter(|there| !there.linked)
            .map(|there| read_manifest(&there.folder).map_or(String::new(), |old| old.version)),
        linked: true,
    })
}

fn look_at(place: Place, app: &AppHandle) -> Result<Look, ImportError> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let fresh = fetch_files(&place)?;
    let text = fresh
        .files
        .iter()
        .find(|(name, ..)| name == manifest::FILE)
        .ok_or(ImportError::Nothing)?;
    let read = manifest::read(&text.1, has(&fresh.files));
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let mut look = Look {
        id,
        manifest: None,
        problem: None,
        source: fresh.source.clone(),
        url: place.url(),
        files: fresh.files.len(),
        installed: None,
        linked: false,
    };
    match read {
        Err(problem) => look.problem = Some(problem),
        Ok(manifest) => {
            let there = row(&app.state::<Database>().lock(), &manifest.id).map_err(failed)?;
            if let Some(there) = there {
                let version = read_manifest(&there.folder).map(|old| old.version);
                look.installed = Some(version.unwrap_or_default());
                look.linked = there.linked;
            }
            look.manifest = Some(manifest.clone());
            *lock(&app.state::<Looking>().0) = Some(Looked {
                id,
                manifest,
                place,
                source: fresh.source,
                files: fresh.files,
            });
        }
    }
    Ok(look)
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[tauri::command(async)]
pub fn look_for_extension_update(id: String, app: AppHandle) -> Result<Option<Look>, ImportError> {
    let there = row(&app.state::<Database>().lock(), &id).map_err(failed)?;
    let Some(place @ Place::GitHub { .. }) = there.and_then(|row| row.place) else {
        return Ok(None);
    };
    let now = newest(&place)?;
    if now == place {
        return Ok(None);
    }
    let look = look_at(now, &app)?;
    let same = look
        .manifest
        .as_ref()
        .is_some_and(|new| new.id != id || Some(&new.version) == look.installed.as_ref());
    Ok((!same).then_some(look))
}

#[tauri::command(async)]
pub fn add_extension(look: u64, app: AppHandle) -> Result<String, String> {
    let looking = app.state::<Looking>();
    let mut looked = lock(&looking.0);
    let found = looked
        .as_ref()
        .filter(|looked| looked.id == look)
        .ok_or("Look inside it again first.")?;
    let id = found.manifest.id.clone();
    if row(&app.state::<Database>().lock(), &id)?.is_some_and(|row| row.linked) {
        return Err("You have it loaded from a folder. Remove that one first.".into());
    }
    let all = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("extensions");
    let folder = write(&all, &id, &found.files)?;
    let place = serde_json::to_string(&found.place).ok();
    keep(
        &app.state::<Database>().lock(),
        &id,
        &folder,
        false,
        &found.source,
        place,
    )?;
    *looked = None;
    Ok(id)
}

fn keep(
    connection: &Connection,
    id: &str,
    folder: &Path,
    linked: bool,
    source: &str,
    place: Option<String>,
) -> Result<(), String> {
    connection
        .execute(
            "INSERT INTO extensions (id, folder, linked, source, place) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (id) DO UPDATE SET folder = ?2, linked = ?3, source = ?4, place = ?5",
            params![id, folder.to_string_lossy(), linked, source, place],
        )
        .map_err(unsaved)?;
    Ok(())
}

/// The version before stays until all of the new one is written.
fn write(all: &Path, id: &str, files: &[Fetched]) -> Result<PathBuf, String> {
    let failed = |error: std::io::Error| format!("Couldn't write its files: {error}");
    let folder = all.join(id);
    let (new, old) = (all.join(format!("{id}~new")), all.join(format!("{id}~old")));
    for left in [&new, &old] {
        if left.exists() {
            fs::remove_dir_all(left).map_err(failed)?;
        }
    }
    let written = files.iter().try_for_each(|(name, bytes, _)| {
        let file = new.join(name);
        fs::create_dir_all(file.parent().unwrap_or(&new))?;
        fs::write(file, bytes)
    });
    if let Err(error) = written {
        let _ = fs::remove_dir_all(&new);
        return Err(failed(error));
    }
    if folder.exists() {
        fs::rename(&folder, &old).map_err(failed)?;
    }
    if let Err(error) = fs::rename(&new, &folder) {
        let _ = fs::rename(&old, &folder);
        return Err(failed(error));
    }
    let _ = fs::remove_dir_all(&old);
    Ok(folder)
}

#[tauri::command(async)]
pub fn load_extension_folder(folder: PathBuf, app: AppHandle) -> Result<String, String> {
    if !folder.join(manifest::FILE).is_file() {
        return Err(format!("That folder has no {}.", manifest::FILE));
    }
    let manifest = read_manifest(&folder).map_err(|problem| match problem {
        Problem::NewerTenhand => "It was made for a newer Tenhand.".to_owned(),
        Problem::Broken { message } => message,
    })?;
    let database = app.state::<Database>();
    let connection = database.lock();
    if row(&connection, &manifest.id)?.is_some_and(|row| !row.linked) {
        return Err(format!(
            "You have {} already. Remove it first to work on this one.",
            manifest.name
        ));
    }
    let name = folder.file_name().unwrap_or_default().to_string_lossy();
    keep(&connection, &manifest.id, &folder, true, &name, None)?;
    Ok(manifest.id)
}

/// Everything it kept goes too. A folder someone works on is left alone.
#[tauri::command(async)]
pub fn remove_extension(id: String, app: AppHandle) -> Result<(), String> {
    let database = app.state::<Database>();
    let there = row(&database.lock(), &id)?.ok_or("It's gone already.")?;
    let keys = read_manifest(&there.folder).map(|manifest| manifest.adds.settings);
    forget_keys(&id, keys.unwrap_or_default().iter().map(|one| &one.id));
    if !there.linked && there.folder.exists() {
        recycle(&there.folder)?;
    }
    lock(&app.state::<Watching>().0).remove(&id);
    forget(&database.lock(), &id).map_err(unsaved)
}

fn forget(connection: &Connection, id: &str) -> rusqlite::Result<()> {
    connection.execute("DELETE FROM extension_grants WHERE extension = ?1", [id])?;
    connection.execute("DELETE FROM extension_data WHERE extension = ?1", [id])?;
    connection.execute("DELETE FROM extensions WHERE id = ?1", [id])?;
    Ok(())
}

#[tauri::command(async)]
pub fn turn_extension(id: String, on: bool, database: State<'_, Database>) -> Result<(), String> {
    database
        .lock()
        .execute(
            "UPDATE extensions SET enabled = ?2 WHERE id = ?1",
            params![id, on],
        )
        .map_err(unsaved)?;
    Ok(())
}

/// Keeps your answer. Without one it asks again.
#[tauri::command(async)]
pub fn allow_extension(
    id: String,
    permission: String,
    allowed: Option<bool>,
    database: State<'_, Database>,
) -> Result<(), String> {
    let connection = database.lock();
    match allowed {
        Some(allowed) => connection.execute(
            "INSERT OR REPLACE INTO extension_grants (extension, permission, allowed) VALUES (?1, ?2, ?3)",
            params![id, permission, allowed],
        ),
        None => connection.execute(
            "DELETE FROM extension_grants WHERE extension = ?1 AND permission = ?2",
            params![id, permission],
        ),
    }
    .map_err(unsaved)?;
    Ok(())
}

#[tauri::command(async)]
pub fn extension_data(
    id: String,
    database: State<'_, Database>,
) -> Result<BTreeMap<String, String>, String> {
    let connection = database.lock();
    connection
        .prepare("SELECT key, value FROM extension_data WHERE extension = ?1")
        .and_then(|mut query| {
            query
                .query_map([id], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect()
        })
        .map_err(unreadable)
}

#[tauri::command(async)]
pub fn save_extension_data(
    id: String,
    key: String,
    value: Option<String>,
    database: State<'_, Database>,
) -> Result<(), String> {
    let connection = database.lock();
    match value {
        Some(value) if value.len() > MAX_VALUE || key.len() > 200 => {
            return Err(format!("{key} is too large to keep. The most is 1 MB."));
        }
        Some(value) => connection.execute(
            "INSERT OR REPLACE INTO extension_data (extension, key, value)
             SELECT id, ?2, ?3 FROM extensions WHERE id = ?1",
            params![id, key, value],
        ),
        None => connection.execute(
            "DELETE FROM extension_data WHERE extension = ?1 AND key = ?2",
            params![id, key],
        ),
    }
    .map_err(unsaved)?;
    Ok(())
}

#[tauri::command(async)]
pub fn watch_extension(
    id: String,
    on_change: Channel<()>,
    app: AppHandle,
    watching: State<Watching>,
) -> Result<(), String> {
    let there = row(&app.state::<Database>().lock(), &id)?.ok_or("It isn't loaded.")?;
    let watcher = watch(&there.folder, move || on_change.send(()).is_ok())
        .map_err(|error| error.to_string())?;
    lock(&watching.0).insert(id, watcher);
    Ok(())
}

#[tauri::command(async)]
pub fn unwatch_extension(id: String, watching: State<Watching>) {
    lock(&watching.0).remove(&id);
}

fn watch(
    folder: &Path,
    tell: impl Fn() -> bool + Send + 'static,
) -> notify::Result<RecommendedWatcher> {
    let (sender, receiver) = channel();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<Event>| {
        let skipped = |path: &PathBuf| {
            path.components()
                .any(|part| part.as_os_str() == "node_modules" || part.as_os_str() == ".git")
        };
        if event.is_ok_and(|event| {
            !event.kind.is_access() && event.paths.iter().any(|path| !skipped(path))
        }) {
            let _ = sender.send(());
        }
    })?;
    watcher.watch(folder, RecursiveMode::Recursive)?;
    thread::spawn(move || {
        while receiver.recv().is_ok() {
            loop {
                match receiver.recv_timeout(QUIET) {
                    Ok(()) => {}
                    Err(RecvTimeoutError::Timeout) => break,
                    Err(RecvTimeoutError::Disconnected) => return,
                }
            }
            if !tell() {
                return;
            }
        }
    });
    Ok(watcher)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    const TEXT: &str = r#"{ "id": "acme.tickets", "name": "Tickets", "version": "1.0.0", "tenhand": 1,
        "main": "main.js", "permissions": { "chats.read": "To sum up" } }"#;

    fn scratch(name: &str) -> PathBuf {
        let folder =
            std::env::temp_dir().join(format!("tenhand-extensions-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        folder
    }

    fn files(version: &str) -> Vec<Fetched> {
        vec![
            (
                manifest::FILE.into(),
                TEXT.replace("1.0.0", version).into_bytes(),
                false,
            ),
            ("main.js".into(), b"tenhand.log('hi')".to_vec(), false),
            ("img/a.svg".into(), b"<svg/>".to_vec(), false),
        ]
    }

    #[test]
    fn an_update_takes_the_place_of_the_version_before() {
        let all = scratch("write");
        let folder = write(&all, "acme.tickets", &files("1.0.0")).unwrap();
        fs::write(folder.join("old.js"), "").unwrap();
        write(&all, "acme.tickets", &files("1.1.0")).unwrap();
        assert_eq!(read_manifest(&folder).unwrap().version, "1.1.0");
        assert!(folder.join("img/a.svg").is_file());
        assert!(!folder.join("old.js").exists());
        assert_eq!(fs::read_dir(&all).unwrap().count(), 1);
        fs::remove_dir_all(all).unwrap();
    }

    #[test]
    fn lists_what_is_there_and_what_was_answered() {
        let all = scratch("list");
        let folder = write(&all, "acme.tickets", &files("1.0.0")).unwrap();
        let connection = db::in_memory();
        keep(
            &connection,
            "acme.tickets",
            &folder,
            false,
            "acme/kit",
            None,
        )
        .unwrap();
        keep(&connection, "gone", &all.join("gone"), true, "gone", None).unwrap();
        connection
            .execute_batch(
                "INSERT INTO extension_grants VALUES ('acme.tickets', 'chats.read', 1);
                 INSERT INTO extension_grants VALUES ('acme.tickets', 'files.read', 1);",
            )
            .unwrap();
        let listed = list(&connection).unwrap();
        let tickets = listed.iter().find(|one| one.id == "acme.tickets").unwrap();
        assert!(tickets.enabled && tickets.problem.is_none());
        // No longer named by the extension, so an old yes doesn't count.
        assert_eq!(tickets.allowed, [("chats.read".to_owned(), true)].into());
        assert!(
            listed
                .iter()
                .any(|one| one.id == "gone" && one.problem.is_some())
        );

        forget(&connection, "acme.tickets").unwrap();
        assert_eq!(list(&connection).unwrap().len(), 1);
        assert!(allowed(&connection, "acme.tickets").unwrap().is_empty());
        fs::remove_dir_all(all).unwrap();
    }

    #[test]
    fn tells_once_about_a_burst_of_changes() {
        let folder = scratch("watch");
        let (sender, told) = channel();
        let watcher = watch(&folder, move || sender.send(()).is_ok()).unwrap();
        for text in ["a", "b", "c"] {
            fs::write(folder.join("main.js"), text).unwrap();
        }
        told.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(told.recv_timeout(Duration::from_millis(600)).is_err());
        drop(watcher);
        fs::remove_dir_all(folder).unwrap();
    }
}
