//! Where an added skill came from, and what a newer version of it would change.

use std::{
    collections::{BTreeMap, HashMap},
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::Mutex,
};

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::State;

use crate::{
    db::{self, Database},
    skill_import::{Fetched, ImportError, Place, failed, fetch, newest, runs, text_of},
};

/// Each file's name and what it held.
type Prints = BTreeMap<String, String>;

pub struct Source {
    place: Place,
    source: String,
    /// The files as they were when added, to tell your changes from theirs.
    files: Prints,
    added_at: i64,
    /// The newer version you didn't want.
    skipped: Option<String>,
}

impl Source {
    pub fn new(place: &Place, source: &str, files: &[(String, Vec<u8>)]) -> Self {
        let files = files.iter();
        Self {
            place: place.clone(),
            source: source.to_owned(),
            files: files
                .map(|(name, bytes)| (name.clone(), print(bytes)))
                .collect(),
            added_at: db::now(),
            skipped: None,
        }
    }
}

/// Git can change the line breaks of a file nobody edited.
fn print(bytes: &[u8]) -> String {
    let hash = match text_of(bytes) {
        Some(text) => Sha256::digest(text.as_bytes()),
        None => Sha256::digest(bytes),
    };
    hash.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub fn remember(db: &Connection, folder: &Path, source: &Source) -> Result<(), String> {
    let text = |value: serde_json::Result<String>| value.map_err(|error| error.to_string());
    db.execute(
        "INSERT OR REPLACE INTO skill_sources (folder, place, source, files, added_at, skipped)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            folder.display().to_string(),
            text(serde_json::to_string(&source.place))?,
            source.source,
            text(serde_json::to_string(&source.files))?,
            source.added_at,
            source.skipped,
        ],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

pub fn forget(db: &Connection, folder: &Path) -> Result<(), String> {
    let folder = folder.display().to_string();
    db.execute("DELETE FROM skill_sources WHERE folder = ?1", [folder])
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub fn moved(db: &Connection, from: &Path, to: &Path) -> Result<(), String> {
    db.execute(
        "UPDATE OR REPLACE skill_sources SET folder = ?2 WHERE folder = ?1",
        [from.display().to_string(), to.display().to_string()],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

fn recall(db: &Connection, folder: &Path) -> Result<Option<Source>, String> {
    let row = db
        .query_row(
            "SELECT place, source, files, added_at, skipped FROM skill_sources WHERE folder = ?1",
            [folder.display().to_string()],
            |row| {
                let (place, files): (String, String) = (row.get(0)?, row.get(2)?);
                Ok((place, files, row.get(1)?, row.get(3)?, row.get(4)?))
            },
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let Some((place, files, source, added_at, skipped)) = row else {
        return Ok(None);
    };
    let unreadable = |error: serde_json::Error| error.to_string();
    Ok(Some(Source {
        place: serde_json::from_str(&place).map_err(unreadable)?,
        source,
        files: serde_json::from_str(&files).map_err(unreadable)?,
        added_at,
        skipped,
    }))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct About {
    source: String,
    url: Option<String>,
    version: Option<String>,
    added_at: i64,
    /// The files you changed or deleted since.
    edited: Vec<String>,
}

#[tauri::command(async)]
pub fn skill_source(
    folder: PathBuf,
    database: State<'_, Database>,
) -> Result<Option<About>, String> {
    let Some(source) = recall(&database.lock(), &folder)? else {
        return Ok(None);
    };
    let edited = source.files.iter().filter_map(|(name, original)| {
        let now = on_disk(&folder, name).ok()?;
        (now.as_deref().map(print).as_ref() != Some(original)).then(|| name.clone())
    });
    Ok(Some(About {
        edited: edited.collect(),
        url: source.place.url(),
        version: source.place.version(),
        source: source.source,
        added_at: source.added_at,
    }))
}

fn on_disk(folder: &Path, name: &str) -> std::io::Result<Option<Vec<u8>>> {
    match fs::read(folder.join(name)) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    name: String,
    runs: bool,
    /// Missing when the file is new here, or isn't text.
    before: Option<String>,
    /// Missing when the file goes away, or isn't text.
    after: Option<String>,
    gone: bool,
    /// You changed it too, so taking theirs loses yours.
    yours: bool,
}

#[derive(Debug, Serialize)]
pub struct Update {
    version: Option<String>,
    changes: Vec<Change>,
}

struct Pending {
    place: Place,
    files: Vec<Fetched>,
}

/// Newer versions that were fetched but not taken, by the skill's folder.
#[derive(Default)]
pub struct Updates(Mutex<HashMap<PathBuf, Pending>>);

/// Fetches the newest version and says what it would change here. Writes nothing to the skill.
#[tauri::command(async)]
pub fn check_skill(
    folder: PathBuf,
    database: State<'_, Database>,
    updates: State<'_, Updates>,
) -> Result<Option<Update>, ImportError> {
    let Some(mut source) = recall(&database.lock(), &folder).map_err(failed)? else {
        return Ok(None);
    };
    if matches!(source.place, Place::Disk { .. }) {
        return Ok(None);
    }
    let place = newest(&source.place)?;
    if place == source.place && place.version().is_some() {
        return Ok(None);
    }
    let files = fetch(&place)?.files;
    let theirs = prints(&files);
    if source.skipped.as_ref() == Some(&digest(&theirs)) {
        return Ok(None);
    }
    let changes = changes(&folder, &source.files, &files)
        .map_err(|error| failed(format!("Couldn't read the skill: {error}")))?;
    if changes.is_empty() {
        source.place = place;
        source.files = theirs;
        remember(&database.lock(), &folder, &source).map_err(failed)?;
        return Ok(None);
    }
    let version = place.version();
    let pending = Pending { place, files };
    updates.0.lock().unwrap().insert(folder, pending);
    Ok(Some(Update { version, changes }))
}

fn prints(files: &[Fetched]) -> Prints {
    files
        .iter()
        .map(|(name, bytes, _)| (name.clone(), print(bytes)))
        .collect()
}

fn digest(files: &Prints) -> String {
    let all: Vec<String> = files
        .iter()
        .map(|(name, print)| format!("{name}:{print}"))
        .collect();
    print(all.join("\n").as_bytes())
}

/// What they changed since you added it. Files only you changed stay as they are.
fn changes(folder: &Path, original: &Prints, new: &[Fetched]) -> std::io::Result<Vec<Change>> {
    let theirs = prints(new);
    let mut found = Vec::new();
    for file in new {
        let (name, bytes, _) = file;
        if original.get(name) == theirs.get(name) {
            continue;
        }
        let here = on_disk(folder, name)?;
        let now = here.as_deref().map(print);
        if now.as_ref() == theirs.get(name) {
            continue;
        }
        found.push(Change {
            name: name.clone(),
            runs: runs(file),
            before: here.as_deref().and_then(text_of),
            after: text_of(bytes),
            gone: false,
            yours: now.as_ref() != original.get(name),
        });
    }
    for (name, was) in original
        .iter()
        .filter(|(name, _)| !theirs.contains_key(*name))
    {
        let Some(here) = on_disk(folder, name)? else {
            continue;
        };
        found.push(Change {
            name: name.clone(),
            runs: runs(&(name.clone(), here.clone(), false)),
            before: text_of(&here),
            after: None,
            gone: true,
            yours: print(&here) != *was,
        });
    }
    found.sort_by_key(|change| !change.runs);
    Ok(found)
}

/// Takes the version that was looked at. `agreed` names the files of yours that may be lost.
#[tauri::command(async)]
pub fn update_skill(
    folder: PathBuf,
    agreed: Vec<String>,
    database: State<'_, Database>,
    updates: State<'_, Updates>,
) -> Result<(), String> {
    let mut waiting = updates.0.lock().unwrap();
    let pending = waiting.get(&folder).ok_or("Look at what changed first.")?;
    let db = database.lock();
    let mut source = recall(&db, &folder)?.ok_or("It isn't known where this skill came from.")?;
    let changes = changes(&folder, &source.files, &pending.files)
        .map_err(|error| format!("Couldn't read the skill: {error}"))?;
    if let Some(change) = changes
        .iter()
        .find(|change| change.yours && !agreed.contains(&change.name))
    {
        return Err(format!(
            "{} changed here in the meantime. Look again.",
            change.name
        ));
    }
    take(&folder, &changes, &pending.files)?;
    source.place = pending.place.clone();
    source.files = prints(&pending.files);
    source.skipped = None;
    remember(&db, &folder, &source)?;
    waiting.remove(&folder);
    Ok(())
}

/// All of the changes, or none when one fails.
fn take(folder: &Path, changes: &[Change], new: &[Fetched]) -> Result<(), String> {
    let mut done: Vec<(PathBuf, Option<Vec<u8>>)> = Vec::new();
    let worked = changes.iter().try_for_each(|change| {
        let path = folder.join(&change.name);
        done.push((path.clone(), on_disk(folder, &change.name)?));
        if change.gone {
            return fs::remove_file(&path);
        }
        let file = new.iter().find(|(name, ..)| *name == change.name);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        file.map_or(Ok(()), |(_, bytes, _)| fs::write(&path, bytes))
    });
    worked.map_err(|error| {
        for (path, before) in done {
            let _ = match before {
                Some(bytes) => fs::write(path, bytes),
                None => fs::remove_file(path),
            };
        }
        format!("Couldn't update it, so nothing changed: {error}")
    })
}

/// Until there's a version after this one.
#[tauri::command(async)]
pub fn skip_skill_update(
    folder: PathBuf,
    database: State<'_, Database>,
    updates: State<'_, Updates>,
) -> Result<(), String> {
    let Some(pending) = updates.0.lock().unwrap().remove(&folder) else {
        return Ok(());
    };
    let db = database.lock();
    let Some(mut source) = recall(&db, &folder)? else {
        return Ok(());
    };
    source.skipped = Some(digest(&prints(&pending.files)));
    remember(&db, &folder, &source)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("tenhand-sources-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn files(all: &[(&str, &str)]) -> Vec<Fetched> {
        all.iter()
            .map(|(name, text)| ((*name).into(), text.as_bytes().to_vec(), false))
            .collect()
    }

    fn put(root: &Path, all: &[(&str, &str)]) {
        for (name, text) in all {
            fs::write(root.join(name), text).unwrap();
        }
    }

    fn github(commit: &str) -> Place {
        serde_json::from_value(serde_json::json!({
            "kind": "gitHub", "owner": "a", "repo": "b", "branch": "main",
            "commit": commit, "path": "pdf",
        }))
        .unwrap()
    }

    #[test]
    fn keeps_where_a_skill_came_from() {
        let db = db::in_memory();
        let (old, new) = (Path::new(r"C:\s\pdf"), Path::new(r"C:\s\pdf-2"));
        let mut source = Source::new(&github("abc"), "a/b", &[("SKILL.md".into(), b"x".to_vec())]);
        source.skipped = Some("later".into());
        remember(&db, old, &source).unwrap();
        moved(&db, old, new).unwrap();
        assert!(recall(&db, old).unwrap().is_none());
        let found = recall(&db, Path::new(r"c:\S\PDF-2")).unwrap().unwrap();
        assert_eq!(found.place, github("abc"));
        assert_eq!(found.files, source.files);
        assert_eq!(found.skipped.as_deref(), Some("later"));
        forget(&db, new).unwrap();
        assert!(recall(&db, new).unwrap().is_none());
    }

    #[test]
    fn tells_their_changes_from_yours() {
        let root = scratch("changes");
        let original = prints(&files(&[
            ("SKILL.md", "one\n"),
            ("mine.md", "a"),
            ("both.md", "a"),
            ("old.py", "x"),
            ("same.md", "a"),
        ]));
        put(
            &root,
            &[
                ("SKILL.md", "one\r\n"),
                ("mine.md", "edited"),
                ("both.md", "edited"),
                ("old.py", "x"),
                ("same.md", "b"),
            ],
        );
        let new = files(&[
            ("SKILL.md", "two\n"),
            ("mine.md", "a"),
            ("both.md", "b"),
            ("same.md", "b"),
            ("new.sh", "echo"),
        ]);
        let found = changes(&root, &original, &new).unwrap();
        let short: Vec<_> = found
            .iter()
            .map(|change| (change.name.as_str(), change.gone, change.yours))
            .collect();
        assert_eq!(
            short,
            [
                ("new.sh", false, false),
                ("old.py", true, false),
                ("SKILL.md", false, false),
                ("both.md", false, true),
            ]
        );

        take(&root, &found, &new).unwrap();
        assert_eq!(fs::read_to_string(root.join("SKILL.md")).unwrap(), "two\n");
        assert_eq!(fs::read_to_string(root.join("mine.md")).unwrap(), "edited");
        assert!(root.join("new.sh").exists() && !root.join("old.py").exists());
        assert!(
            changes(&root, &prints(&new), &new).unwrap().is_empty(),
            "nothing is left to take"
        );
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn puts_everything_back_when_one_file_fails() {
        let root = scratch("back");
        let original = files(&[("SKILL.md", "one")]);
        put(&root, &[("SKILL.md", "one"), ("docs", "in the way")]);
        let new = files(&[("SKILL.md", "two"), ("docs/a.md", "x")]);
        let found: Vec<Change> = new
            .iter()
            .map(|(name, ..)| Change {
                name: name.clone(),
                runs: false,
                before: None,
                after: None,
                gone: false,
                yours: false,
            })
            .collect();
        assert!(take(&root, &found, &new).is_err());
        assert_eq!(fs::read(root.join("SKILL.md")).unwrap(), original[0].1);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_version_you_skipped_is_told_by_its_files() {
        let one = prints(&files(&[("a", "1"), ("b", "2")]));
        let same = prints(&files(&[("b", "2"), ("a", "1")]));
        assert_eq!(digest(&one), digest(&same));
        assert_ne!(digest(&one), digest(&prints(&files(&[("a", "1")]))));
    }
}
