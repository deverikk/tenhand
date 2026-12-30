//! Every version of what Claude makes to be looked at. A copy is kept in the app's own data folder
//! each time a file in `.artifacts` changes, for as long as the session that made it.

use std::{
    collections::HashMap,
    fs,
    io::ErrorKind,
    ops::Deref,
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex, PoisonError},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use crate::{
    artifacts::{self, MAX_BYTES},
    db::{self, Database},
    folders::is_valid_session_id,
    sessions,
    sidecar::{Command, Sidecar},
    worktree::git_output,
};

const KEPT_CHANNEL: &str = "artifacts://kept";
const MOST: i64 = 50;
/// A file that changed more recently may still be being written.
const SETTLED: Duration = Duration::from_secs(2);

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    id: i64,
    number: i64,
    message: Option<String>,
    /// The number of the version this one brought back.
    restored: Option<i64>,
    added: Option<i64>,
    removed: Option<i64>,
    created_at: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Versions {
    versions: Vec<Version>,
    /// False while the file has changes no version has yet.
    complete: bool,
}

struct Working {
    cwd: String,
    message: Option<String>,
}

static WORKING: LazyLock<Mutex<HashMap<String, Working>>> = LazyLock::new(Default::default);
/// One look at a time, or two could keep the same change twice.
static KEEPING: Mutex<()> = Mutex::new(());

fn working<T>(with: impl FnOnce(&mut HashMap<String, Working>) -> T) -> T {
    with(&mut WORKING.lock().unwrap_or_else(PoisonError::into_inner))
}

fn root<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())?
        .join("artifacts"))
}

/// Keeps what is there before the session goes on, then remembers the message it goes on with.
pub fn starting(app: &AppHandle, session_id: &str, cwd: &str, message: &str) {
    keep(app, session_id, cwd, None);
    let message = sessions::title_from(message);
    let cwd = cwd.to_string();
    working(|all| all.insert(session_id.into(), Working { cwd, message }));
}

pub fn observe(app: &AppHandle, kind: &str, payload: &Value) {
    let Some(id) = payload["sessionId"].as_str() else {
        return;
    };
    match kind {
        "session.messagesRead" => {
            let Some(message) = payload["text"].as_str().and_then(sessions::title_from) else {
                return;
            };
            working(|all| {
                if let Some(run) = all.get_mut(id) {
                    run.message = Some(message);
                }
            });
        }
        "session.message" if has_result(&payload["message"]) => keep_soon(app, id, None),
        "session.ended" => {
            keep_soon(app, id, None);
            // Before the window hears of it, as it can start the next run at once.
            working(|all| all.remove(id));
        }
        _ => {}
    }
}

fn has_result(message: &Value) -> bool {
    message["type"] == "user"
        && message["message"]["content"]
            .as_array()
            .is_some_and(|blocks| blocks.iter().any(|block| block["type"] == "tool_result"))
}

/// Claude Code waits for the answer, so its next step can't overwrite what isn't kept yet.
pub fn written(app: &AppHandle, payload: &Value) {
    if let (Some(id), Some(request)) =
        (payload["sessionId"].as_str(), payload["requestId"].as_str())
    {
        keep_soon(app, id, Some(request.into()));
    }
}

fn keep_soon(app: &AppHandle, session_id: &str, request: Option<String>) {
    let (app, id) = (app.clone(), session_id.to_string());
    let run = working(|all| {
        all.get(&id)
            .map(|run| (run.cwd.clone(), run.message.clone()))
    });
    std::thread::spawn(move || {
        if let Some((cwd, message)) = run {
            keep(&app, &id, &cwd, message.as_deref());
        }
        if let Some(request_id) = request {
            let _ = app
                .state::<Sidecar>()
                .send(&Command::ArtifactsKept { request_id });
        }
    });
}

fn keep(app: &AppHandle, session_id: &str, cwd: &str, message: Option<&str>) {
    if !artifacts::folder(cwd).is_dir() {
        return;
    }
    let kept = store(app, session_id).and_then(|store| {
        let _one = KEEPING.lock().unwrap_or_else(PoisonError::into_inner);
        let database = app.state::<Database>();
        store.keep(|| database.lock(), cwd, message, false)
    });
    match kept {
        Ok(true) => {
            let _ = app.emit(KEPT_CHANNEL, cwd);
        }
        Ok(false) => {}
        Err(error) => log_error!("[artifacts] kept no version for {session_id}: {error}"),
    }
}

fn store(app: &AppHandle, session_id: &str) -> Result<Store, String> {
    if !is_valid_session_id(session_id) {
        return Err(format!("Invalid session id: {session_id}"));
    }
    Ok(Store {
        root: root(app)?,
        session_id: session_id.into(),
    })
}

struct Store {
    root: PathBuf,
    session_id: String,
}

struct Latest {
    session_id: String,
    hash: String,
    number: i64,
    size: i64,
    modified: i64,
}

fn blob(root: &Path, session_id: &str, hash: &str) -> PathBuf {
    root.join(session_id).join(hash)
}

/// The same folder however its path is written.
fn key(cwd: &str) -> String {
    cwd.replace('/', "\\").trim_end_matches('\\').to_lowercase()
}

fn stamp(meta: &fs::Metadata) -> (i64, i64) {
    let modified = meta
        .modified()
        .ok()
        .and_then(|at| at.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |at| at.as_nanos() as i64);
    (meta.len() as i64, modified)
}

fn text<E: ToString>(error: E) -> String {
    error.to_string()
}

fn latest(connection: &Connection, folder: &str, name: &str) -> rusqlite::Result<Option<Latest>> {
    connection
        .query_row(
            "SELECT session_id, hash, number, size, modified FROM artifact_versions
             WHERE folder = ?1 AND name = ?2 ORDER BY number DESC LIMIT 1",
            [folder, name],
            |row| {
                Ok(Latest {
                    session_id: row.get(0)?,
                    hash: row.get(1)?,
                    number: row.get(2)?,
                    size: row.get(3)?,
                    modified: row.get(4)?,
                })
            },
        )
        .optional()
}

impl Store {
    /// Keeps a version of every file that changed since its last one. True when there was one.
    fn keep<G: Deref<Target = Connection>>(
        &self,
        lock: impl Fn() -> G,
        cwd: &str,
        message: Option<&str>,
        only_settled: bool,
    ) -> Result<bool, String> {
        let mut kept = false;
        let mut failed = None;
        for name in artifacts::names(cwd)? {
            match self.keep_one(&lock, cwd, &name, message, None, only_settled) {
                Ok(new) => kept |= new,
                Err(error) => failed = Some(format!("{name}: {error}")),
            }
        }
        match failed {
            Some(error) if !kept => Err(error),
            _ => Ok(kept),
        }
    }

    fn keep_one<G: Deref<Target = Connection>>(
        &self,
        lock: &impl Fn() -> G,
        cwd: &str,
        name: &str,
        message: Option<&str>,
        restored: Option<i64>,
        only_settled: bool,
    ) -> Result<bool, String> {
        let folder = key(cwd);
        let path = artifacts::resolve(cwd, name)?;
        let meta = fs::metadata(&path).map_err(text)?;
        let (size, modified) = stamp(&meta);
        if meta.len() > MAX_BYTES {
            return Ok(false);
        }
        if only_settled && !is_settled(&meta) {
            return Ok(false);
        }
        let last = latest(&lock(), &folder, name).map_err(text)?;
        if last
            .as_ref()
            .is_some_and(|last| (last.size, last.modified) == (size, modified))
        {
            return Ok(false);
        }
        let bytes = fs::read(&path).map_err(text)?;
        let hash: String = Sha256::digest(&bytes)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        if let Some(last) = last.as_ref().filter(|last| last.hash == hash) {
            lock()
                .execute(
                    "UPDATE artifact_versions SET modified = ?4
                     WHERE folder = ?1 AND name = ?2 AND number = ?3",
                    params![folder, name, last.number, modified],
                )
                .map_err(text)?;
            return Ok(false);
        }

        let target = blob(&self.root, &self.session_id, &hash);
        write_new(&target, &bytes).map_err(text)?;
        let changed = last.as_ref().and_then(|last| {
            lines_changed(&blob(&self.root, &last.session_id, &last.hash), &target)
        });
        let connection = lock();
        connection
            .execute(
                "INSERT INTO artifact_versions (session_id, folder, name, number, hash, size,
                     modified, message, restored, added, removed, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    self.session_id,
                    folder,
                    name,
                    last.map_or(1, |last| last.number + 1),
                    hash,
                    size,
                    modified,
                    message,
                    restored,
                    changed.map(|(added, _)| added),
                    changed.map(|(_, removed)| removed),
                    db::now()
                ],
            )
            .map_err(text)?;
        self.prune(&connection, &folder, name).map_err(text)?;
        Ok(true)
    }

    fn prune(&self, connection: &Connection, folder: &str, name: &str) -> rusqlite::Result<()> {
        let old: Vec<(String, String)> = connection
            .prepare(
                "DELETE FROM artifact_versions WHERE id IN (
                     SELECT id FROM artifact_versions WHERE folder = ?1 AND name = ?2
                     ORDER BY number DESC LIMIT -1 OFFSET ?3
                 ) RETURNING session_id, hash",
            )?
            .query_map(params![folder, name, MOST], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })?
            .collect::<rusqlite::Result<_>>()?;
        for (session_id, hash) in old {
            let used: bool = connection.query_row(
                "SELECT EXISTS (SELECT 1 FROM artifact_versions WHERE session_id = ?1 AND hash = ?2)",
                [&session_id, &hash],
                |row| row.get(0),
            )?;
            if !used {
                let _ = fs::remove_file(blob(&self.root, &session_id, &hash));
            }
        }
        Ok(())
    }

    /// Puts an old version back as the newest one, once what it replaces is kept.
    fn bring_back<G: Deref<Target = Connection>>(
        &self,
        lock: impl Fn() -> G,
        cwd: &str,
        name: &str,
        id: i64,
    ) -> Result<(), String> {
        let (path, number) = find(&lock(), &self.root, cwd, name, id)?;
        let bytes = fs::read(&path).map_err(|_| "That version isn't there anymore.")?;
        self.keep_one(&lock, cwd, name, None, None, false)?;
        let target = artifacts::resolve(cwd, name)?;
        let now = stamp(&fs::metadata(&target).map_err(text)?);
        let last = latest(&lock(), &key(cwd), name).map_err(text)?;
        if last.is_none_or(|last| (last.size, last.modified) != now) {
            return Err(format!(
                "Tenhand can't keep a copy of {name} as it is now, so it won't replace it."
            ));
        }
        replace(&target, &bytes)?;
        self.keep_one(&lock, cwd, name, None, Some(number), false)
            .map(drop)
    }
}

fn is_settled(meta: &fs::Metadata) -> bool {
    meta.modified()
        .ok()
        .and_then(|at| SystemTime::now().duration_since(at).ok())
        .is_some_and(|age| age >= SETTLED)
}

fn write_new(target: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if target.exists() {
        return Ok(());
    }
    if let Some(folder) = target.parent() {
        fs::create_dir_all(folder)?;
    }
    let unfinished = target.with_extension("part");
    fs::write(&unfinished, bytes)?;
    fs::rename(&unfinished, target)
}

/// Goes through a file beside it, whose dot keeps it out of the list.
fn replace(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let name = target.file_name().unwrap_or_default().to_string_lossy();
    let unfinished = target.with_file_name(format!(".{name}.part"));
    fs::write(&unfinished, bytes)
        .and_then(|()| fs::rename(&unfinished, target))
        .map_err(|error| {
            let _ = fs::remove_file(&unfinished);
            format!("Couldn't bring it back: {error}")
        })
}

/// Lines added and removed, or None for what isn't text.
fn lines_changed(before: &Path, after: &Path) -> Option<(i64, i64)> {
    let folder = after.parent()?;
    let (before, after) = (before.to_str()?, after.to_str()?);
    let args = ["diff", "--no-index", "--numstat", "--", before, after];
    let output = git_output(folder, &args).ok()?;
    let line = String::from_utf8_lossy(&output.stdout).into_owned();
    let mut counts = line.split('\t').map(str::parse);
    Some((counts.next()?.ok()?, counts.next()?.ok()?))
}

fn list(connection: &Connection, cwd: &str, name: &str) -> rusqlite::Result<Vec<Version>> {
    connection
        .prepare(
            "SELECT id, number, message, restored, added, removed, created_at
             FROM artifact_versions WHERE folder = ?1 AND name = ?2 ORDER BY number DESC",
        )?
        .query_map([&key(cwd), name], |row| {
            Ok(Version {
                id: row.get(0)?,
                number: row.get(1)?,
                message: row.get(2)?,
                restored: row.get(3)?,
                added: row.get(4)?,
                removed: row.get(5)?,
                created_at: row.get(6)?,
            })
        })?
        .collect()
}

/// Where a version's content is, and its number.
fn find(
    connection: &Connection,
    root: &Path,
    cwd: &str,
    name: &str,
    id: i64,
) -> Result<(PathBuf, i64), String> {
    connection
        .query_row(
            "SELECT session_id, hash, number FROM artifact_versions
             WHERE id = ?1 AND folder = ?2 AND name = ?3",
            params![id, key(cwd), name],
            |row| {
                let (session_id, hash): (String, String) = (row.get(0)?, row.get(1)?);
                Ok((blob(root, &session_id, &hash), row.get(2)?))
            },
        )
        .optional()
        .map_err(text)?
        .ok_or("That version isn't there anymore.".into())
}

pub fn content<R: Runtime>(
    app: &AppHandle<R>,
    cwd: &str,
    name: &str,
    id: i64,
) -> Result<Vec<u8>, String> {
    let database = app.state::<Database>();
    let (path, _) = find(&database.lock(), &root(app)?, cwd, name, id)?;
    fs::read(path).map_err(|_| "That version isn't there anymore.".into())
}

#[tauri::command(async)]
pub fn artifact_versions(
    session_id: String,
    cwd: String,
    name: String,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<Versions, String> {
    let path = artifacts::resolve(&cwd, &name)?;
    let saved = sessions::saved(&database.lock(), &session_id).map_err(text)?;
    if saved.is_some() {
        let message = working(|all| all.get(&session_id).and_then(|run| run.message.clone()));
        let _one = KEEPING.lock().unwrap_or_else(PoisonError::into_inner);
        let kept = store(&app, &session_id)?.keep_one(
            &|| database.lock(),
            &cwd,
            &name,
            message.as_deref(),
            None,
            true,
        );
        if let Err(error) = kept {
            log_error!("[artifacts] kept no version of {name}: {error}");
        }
    }
    let connection = database.lock();
    let versions = list(&connection, &cwd, &name).map_err(text)?;
    let last = latest(&connection, &key(&cwd), &name).map_err(text)?;
    let now = stamp(&fs::metadata(path).map_err(text)?);
    let complete = saved.is_none() || last.is_some_and(|last| (last.size, last.modified) == now);
    Ok(Versions { versions, complete })
}

#[tauri::command(async)]
pub fn bring_back_artifact(
    session_id: String,
    cwd: String,
    name: String,
    version: i64,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<(), String> {
    let _one = KEEPING.lock().unwrap_or_else(PoisonError::into_inner);
    store(&app, &session_id)?.bring_back(|| database.lock(), &cwd, &name, version)?;
    let _ = app.emit(KEPT_CHANNEL, &cwd);
    Ok(())
}

fn remove(folder: &Path) -> Result<(), String> {
    match fs::remove_dir_all(folder) {
        Err(error) if error.kind() != ErrorKind::NotFound => {
            Err(format!("Couldn't delete the artifact versions: {error}"))
        }
        _ => Ok(()),
    }
}

/// The rows go with the session's own.
pub fn forget(app: &AppHandle, session_id: &str) -> Result<(), String> {
    working(|all| all.remove(session_id));
    let _one = KEEPING.lock().unwrap_or_else(PoisonError::into_inner);
    remove(&root(app)?.join(session_id))
}

/// Deletes what is left of sessions that are gone.
pub fn sweep(app: &AppHandle) {
    let result = root(app)
        .and_then(|root| clear(&root, &app.state::<Database>().lock()).map_err(|e| e.to_string()));
    if let Err(error) = result {
        log_error!("[artifacts] could not clean up: {error}");
    }
}

fn clear(root: &Path, connection: &Connection) -> Result<(), Box<dyn std::error::Error>> {
    if !root.is_dir() {
        return Ok(());
    }
    let mut known = connection.prepare("SELECT EXISTS (SELECT 1 FROM sessions WHERE id = ?1)")?;
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        let id = entry.file_name().to_string_lossy().into_owned();
        if !known.query_row([&id], |row| row.get(0))? {
            remove(&entry.path())?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Temp {
        dir: PathBuf,
        connection: Connection,
    }

    impl Temp {
        fn new(test: &str) -> Self {
            let dir = std::env::temp_dir()
                .join(format!("tenhand-versions-{test}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(dir.join("work/.artifacts")).unwrap();
            let connection = db::in_memory();
            connection
                .execute_batch(
                    "INSERT INTO sessions (id, created_at, updated_at) VALUES ('a', 0, 0), ('b', 0, 0);",
                )
                .unwrap();
            Self { dir, connection }
        }

        fn cwd(&self) -> String {
            self.dir.join("work").to_string_lossy().into_owned()
        }

        fn store(&self, session_id: &str) -> Store {
            Store {
                root: self.dir.join("kept"),
                session_id: session_id.into(),
            }
        }

        fn write(&self, content: &str) {
            let path = self.dir.join("work/.artifacts/page.html");
            let before = fs::metadata(&path).and_then(|meta| meta.modified()).ok();
            fs::write(&path, content).unwrap();
            // Writes this quick can get the same time, which reads as no change.
            let file = fs::File::options().write(true).open(&path).unwrap();
            let after = file.metadata().unwrap().modified().unwrap();
            if let Some(before) = before.filter(|before| after <= *before) {
                file.set_modified(before + Duration::from_millis(1))
                    .unwrap();
            }
        }

        fn now(&self) -> String {
            fs::read_to_string(self.dir.join("work/.artifacts/page.html")).unwrap()
        }

        fn keep(&self, session_id: &str, message: Option<&str>) -> bool {
            self.store(session_id)
                .keep(|| &self.connection, &self.cwd(), message, false)
                .unwrap()
        }

        fn list(&self) -> Vec<Version> {
            list(&self.connection, &self.cwd(), "page.html").unwrap()
        }

        fn content(&self, id: i64) -> Result<String, String> {
            find(
                &self.connection,
                &self.dir.join("kept"),
                &self.cwd(),
                "page.html",
                id,
            )
            .map(|(path, _)| fs::read_to_string(path).unwrap())
        }

        fn blobs(&self, session_id: &str) -> usize {
            fs::read_dir(self.dir.join("kept").join(session_id)).map_or(0, Iterator::count)
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }

    #[test]
    fn keeps_a_version_for_each_change_with_its_message() {
        let temp = Temp::new("keeps");
        temp.write("one\n");
        assert!(temp.keep("a", Some("Make a page")));
        assert!(!temp.keep("a", Some("Make a page")));
        temp.write("one\n");
        assert!(!temp.keep("a", Some("Same again")));
        temp.write("one\ntwo\n");
        assert!(temp.keep("b", Some("Add a line")));

        let versions = temp.list();
        let told: Vec<_> = versions
            .iter()
            .map(|one| (one.number, one.message.as_deref(), one.added, one.removed))
            .collect();
        assert_eq!(
            told,
            [
                (2, Some("Add a line"), Some(1), Some(0)),
                (1, Some("Make a page"), None, None)
            ]
        );
        assert_eq!(temp.content(versions[1].id).unwrap(), "one\n");
    }

    #[test]
    fn reads_a_version_only_as_the_file_it_is_of() {
        let temp = Temp::new("find");
        temp.write("one");
        temp.keep("a", None);
        let id = temp.list()[0].id;
        let root = temp.dir.join("kept");
        assert!(find(&temp.connection, &root, &temp.cwd(), "other.html", id).is_err());
        assert!(find(&temp.connection, &root, "C:/elsewhere", "page.html", id).is_err());
        let other_way = temp.cwd().replace('\\', "/").to_uppercase() + "/";
        assert!(find(&temp.connection, &root, &other_way, "PAGE.html", id).is_ok());
    }

    #[test]
    fn bringing_one_back_keeps_what_it_replaces() {
        let temp = Temp::new("back");
        temp.write("one");
        temp.keep("a", None);
        temp.write("two");
        temp.keep("a", None);
        temp.write("changed by hand");
        let first = temp.list().last().unwrap().id;
        temp.store("a")
            .bring_back(|| &temp.connection, &temp.cwd(), "page.html", first)
            .unwrap();

        assert_eq!(temp.now(), "one");
        let versions = temp.list();
        assert_eq!(versions.len(), 4);
        assert_eq!((versions[0].number, versions[0].restored), (4, Some(1)));
        let contents: Vec<_> = versions
            .iter()
            .map(|one| temp.content(one.id).unwrap())
            .collect();
        assert_eq!(contents, ["one", "changed by hand", "two", "one"]);
        assert_eq!(
            fs::read_dir(temp.dir.join("work/.artifacts"))
                .unwrap()
                .count(),
            1
        );
    }

    #[test]
    fn replaces_nothing_it_has_no_copy_of() {
        let temp = Temp::new("too-big");
        temp.write("one");
        temp.keep("a", None);
        let first = temp.list()[0].id;
        let path = temp.dir.join("work/.artifacts/page.html");
        fs::File::create(&path)
            .unwrap()
            .set_len(MAX_BYTES + 1)
            .unwrap();
        let back = temp
            .store("a")
            .bring_back(|| &temp.connection, &temp.cwd(), "page.html", first);
        assert!(back.unwrap_err().contains("can't keep a copy"));
        assert_eq!(fs::metadata(path).unwrap().len(), MAX_BYTES + 1);
    }

    #[test]
    fn keeps_the_newest_fifty() {
        let temp = Temp::new("prune");
        for number in 0..53 {
            // The first content comes back later, so its copy has to stay.
            temp.write(&if number == 40 {
                "0".into()
            } else {
                number.to_string()
            });
            temp.keep("a", None);
        }
        let versions = temp.list();
        assert_eq!(versions.len(), 50);
        assert_eq!((versions[0].number, versions[49].number), (53, 4));
        assert_eq!(temp.blobs("a"), 50);
        let back = versions.iter().find(|one| one.number == 41).unwrap();
        assert_eq!(temp.content(back.id).unwrap(), "0");
    }

    #[test]
    fn a_deleted_session_takes_only_its_own_versions() {
        let temp = Temp::new("delete");
        temp.write("one");
        temp.keep("a", None);
        temp.write("two");
        temp.keep("b", None);
        sessions::delete(&temp.connection, "a").unwrap();
        clear(&temp.dir.join("kept"), &temp.connection).unwrap();
        assert_eq!((temp.blobs("a"), temp.blobs("b")), (0, 1));
        assert_eq!(temp.list().len(), 1);
        assert_eq!(temp.list()[0].number, 2);
    }

    #[test]
    fn leaves_a_file_that_is_still_being_written() {
        let temp = Temp::new("settled");
        temp.write("half");
        let kept = |settled| {
            temp.store("a")
                .keep(|| &temp.connection, &temp.cwd(), None, settled)
                .unwrap()
        };
        assert!(!kept(true));
        assert!(kept(false));
    }

    #[test]
    fn looks_after_a_tool_ran() {
        let result = serde_json::json!({ "type": "user", "message": { "content": [{ "type": "tool_result" }] } });
        let typed = serde_json::json!({ "type": "user", "message": { "content": "hi" } });
        assert!(has_result(&result));
        assert!(!has_result(&typed));
    }
}
