//! An added account's own Claude Code folder. Its sign-in stays in it; what you set up for Claude
//! Code is the same in every account.

use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{self, ErrorKind},
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

use crate::connectors::edit_state;

const LINKED: [&str; 11] = [
    "projects",
    "skills",
    "agents",
    "commands",
    "rules",
    "output-styles",
    "workflows",
    "agent-memory",
    "file-history",
    "plans",
    "themes",
];
const COPIED: [&str; 2] = ["settings.json", "CLAUDE.md"];
const STATE: &str = ".claude.json";
const FOR_ALL_PROJECTS: [&str; 1] = ["mcpServers"];
const PER_PROJECT: [&str; 6] = [
    "mcpServers",
    "enabledMcpServers",
    "disabledMcpServers",
    "enabledMcpjsonServers",
    "disabledMcpjsonServers",
    "hasTrustDialogAccepted",
];
const NOTES: &str = ".tenhand.json";

/// The folder Claude Code uses by itself, and its state file, which is beside it unless the folder was chosen.
pub struct Main {
    pub config: PathBuf,
    pub state: PathBuf,
}

/// Marks of what both sides had when they were last the same.
#[derive(Default, PartialEq, Clone, Serialize, Deserialize)]
#[serde(default)]
struct Notes {
    files: BTreeMap<String, String>,
    state: BTreeMap<String, String>,
}

#[derive(Debug, PartialEq)]
enum Step {
    Nothing,
    ToAccount { losing: bool },
    ToMain,
}

/// The side that changed wins, and the main one where both did.
fn step<T: PartialEq>(
    main: Option<&T>,
    account: Option<&T>,
    before: Option<&String>,
    mark: impl Fn(&T) -> String,
) -> Step {
    if main == account {
        return Step::Nothing;
    }
    let as_before = |side: Option<&T>| side.map(&mark).as_ref() == before;
    match account {
        Some(_) if as_before(main) => Step::ToMain,
        Some(_) => Step::ToAccount {
            losing: !as_before(account),
        },
        None => Step::ToAccount { losing: false },
    }
}

fn mark(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

pub fn prepare(folder: &Path, main: &Main) -> io::Result<()> {
    fs::create_dir_all(folder)?;
    for name in LINKED {
        let link = folder.join(name);
        if fs::symlink_metadata(&link).is_ok() {
            continue;
        }
        let target = main.config.join(name);
        fs::create_dir_all(&target)?;
        link_folder(&target, &link)?;
    }
    share(folder, main)
}

#[cfg(windows)]
fn link_folder(target: &Path, link: &Path) -> io::Result<()> {
    junction::create(target, link)
}

#[cfg(not(windows))]
fn link_folder(target: &Path, link: &Path) -> io::Result<()> {
    std::os::unix::fs::symlink(target, link)
}

/// Brings the settings, instructions and connectors of the account and the main one together.
pub fn share(folder: &Path, main: &Main) -> io::Result<()> {
    let noted = folder.join(NOTES);
    let before: Notes = fs::read(&noted)
        .ok()
        .and_then(|text| serde_json::from_slice(&text).ok())
        .unwrap_or_default();
    let mut notes = before.clone();
    for name in COPIED {
        share_file(folder, main, name, &mut notes.files)?;
    }
    share_state(folder, main, &mut notes.state)?;
    if notes != before {
        write(&noted, &serde_json::to_vec(&notes)?)?;
    }
    Ok(())
}

fn share_file(
    folder: &Path,
    main: &Main,
    name: &str,
    notes: &mut BTreeMap<String, String>,
) -> io::Result<()> {
    let (ours, theirs) = (main.config.join(name), folder.join(name));
    let (from_main, from_account) = (read(&ours)?, read(&theirs)?);
    let is_whole = |text: &Vec<u8>| {
        !name.ends_with(".json") || serde_json::from_slice::<Map<String, Value>>(text).is_ok()
    };
    let agreed = match step(
        from_main.as_ref(),
        from_account.as_ref(),
        notes.get(name),
        |text| mark(text),
    ) {
        Step::Nothing => from_main,
        Step::ToMain => {
            let text = from_account.unwrap_or_default();
            if !is_whole(&text) {
                return Ok(());
            }
            write(&ours, &text)?;
            Some(text)
        }
        Step::ToAccount { losing } => {
            if losing && from_account.is_some() {
                fs::rename(&theirs, folder.join(format!("{name}.before")))?;
            }
            match &from_main {
                Some(text) => write(&theirs, text)?,
                None => match fs::remove_file(&theirs) {
                    Err(error) if error.kind() != ErrorKind::NotFound => return Err(error),
                    _ => {}
                },
            }
            from_main
        }
    };
    match agreed {
        Some(text) => notes.insert(name.into(), mark(&text)),
        None => notes.remove(name),
    };
    Ok(())
}

type State = Map<String, Value>;

fn state_of(path: &Path) -> Option<State> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

/// The connectors in one place of the state file, without the parts that say nothing.
fn part(state: &State, project: &str) -> State {
    let (from, keys): (_, &[&str]) = if project.is_empty() {
        (Some(state), &FOR_ALL_PROJECTS)
    } else {
        let project = state.get("projects").and_then(|all| all.get(project));
        (project.and_then(Value::as_object), &PER_PROJECT)
    };
    let says_something = |value: &&Value| match value {
        Value::Array(list) => !list.is_empty(),
        Value::Object(fields) => !fields.is_empty(),
        Value::Bool(yes) => *yes,
        _ => true,
    };
    keys.iter()
        .filter_map(|key| {
            let value = from?.get(*key).filter(says_something)?;
            Some((key.to_string(), value.clone()))
        })
        .collect()
}

fn put(state: &mut State, project: &str, part: &State) {
    let (into, keys): (_, &[&str]) = if project.is_empty() {
        (Some(state), &FOR_ALL_PROJECTS)
    } else {
        let projects = state
            .entry("projects")
            .or_insert_with(|| Map::new().into())
            .as_object_mut();
        let project = projects.map(|all| all.entry(project).or_insert_with(|| Map::new().into()));
        (project.and_then(Value::as_object_mut), &PER_PROJECT)
    };
    let Some(into) = into else { return };
    for key in keys {
        match part.get(*key) {
            Some(value) => into.insert(key.to_string(), value.clone()),
            None => into.shift_remove(*key),
        };
    }
}

fn share_state(folder: &Path, main: &Main, notes: &mut BTreeMap<String, String>) -> io::Result<()> {
    let theirs = folder.join(STATE);
    // Claude Code makes the account's own when it signs in.
    let (Some(from_main), Some(from_account)) = (state_of(&main.state), state_of(&theirs)) else {
        return Ok(());
    };
    let projects = |state: &State| -> Vec<String> {
        let all = state.get("projects").and_then(Value::as_object);
        all.into_iter()
            .flat_map(|all| all.keys().cloned())
            .collect()
    };
    let mut places = BTreeSet::from([String::new()]);
    places.extend(projects(&from_main));
    places.extend(projects(&from_account));
    let (mut to_main, mut to_account) = (Vec::new(), Vec::new());
    for place in places {
        let (ours, own) = (part(&from_main, &place), part(&from_account, &place));
        let marked = |part: &State| mark(Value::Object(part.clone()).to_string().as_bytes());
        // An empty part is one that isn't there.
        let there = |part| Some(part).filter(|part: &&State| !part.is_empty());
        let agreed = match step(there(&ours), there(&own), notes.get(&place), marked) {
            Step::ToMain => {
                to_main.push((place.clone(), own.clone()));
                own
            }
            Step::ToAccount { .. } => {
                to_account.push((place.clone(), ours.clone()));
                ours
            }
            Step::Nothing => ours,
        };
        if agreed.is_empty() {
            notes.remove(&place);
        } else {
            notes.insert(place, marked(&agreed));
        }
    }
    for (path, parts) in [(&main.state, to_main), (&theirs, to_account)] {
        if parts.is_empty() {
            continue;
        }
        edit_state(path, |state| {
            for (place, part) in &parts {
                put(state, place, part);
            }
            Ok(())
        })
        .map_err(io::Error::other)?;
    }
    Ok(())
}

fn read(path: &Path) -> io::Result<Option<Vec<u8>>> {
    match fs::read(path) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn write(path: &Path, text: &[u8]) -> io::Result<()> {
    let mut unfinished = path.as_os_str().to_owned();
    unfinished.push(".tenhand");
    fs::write(&unfinished, text)?;
    fs::rename(&unfinished, path)
}

/// Deletes the folder. The links go first, so nothing they lead to is ever touched.
pub fn delete(folder: &Path) -> io::Result<()> {
    if !folder.exists() {
        return Ok(());
    }
    for name in LINKED {
        let link = folder.join(name);
        if fs::symlink_metadata(&link).is_ok_and(|about| about.file_type().is_symlink()) {
            unlink(&link)?;
        }
    }
    fs::remove_dir_all(folder)
}

#[cfg(windows)]
fn unlink(link: &Path) -> io::Result<()> {
    fs::remove_dir(link)
}

#[cfg(not(windows))]
fn unlink(link: &Path) -> io::Result<()> {
    fs::remove_file(link)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct Place {
        root: PathBuf,
        folder: PathBuf,
        main: Main,
    }

    impl Drop for Place {
        fn drop(&mut self) {
            let _ = delete(&self.folder);
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    impl Place {
        fn new(name: &str) -> Self {
            let root =
                std::env::temp_dir().join(format!("tenhand-account-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            let main = Main {
                config: root.join("main"),
                state: root.join("main.json"),
            };
            fs::create_dir_all(main.config.join("skills/mine")).unwrap();
            fs::write(main.config.join("skills/mine/SKILL.md"), "hi").unwrap();
            fs::write(main.config.join("settings.json"), r#"{"a":1}"#).unwrap();
            let folder = root.join("work & home");
            Self { root, folder, main }
        }

        fn share(&self) {
            share(&self.folder, &self.main).unwrap();
        }

        fn main_text(&self, name: &str) -> String {
            fs::read_to_string(self.main.config.join(name)).unwrap()
        }

        fn own_text(&self, name: &str) -> String {
            fs::read_to_string(self.folder.join(name)).unwrap()
        }

        fn states(&self, main: Value, own: Value) {
            fs::write(&self.main.state, main.to_string()).unwrap();
            fs::write(self.folder.join(STATE), own.to_string()).unwrap();
        }

        fn read_states(&self) -> (Value, Value) {
            let read = |path: &Path| Value::Object(state_of(path).unwrap());
            (read(&self.main.state), read(&self.folder.join(STATE)))
        }
    }

    #[test]
    fn links_what_accounts_share_and_deletes_only_the_links() {
        let place = Place::new("links");
        prepare(&place.folder, &place.main).unwrap();
        prepare(&place.folder, &place.main).unwrap();
        assert_eq!(place.own_text("skills/mine/SKILL.md"), "hi");
        fs::write(place.folder.join("projects/said.jsonl"), "{}").unwrap();
        fs::write(place.folder.join(".credentials.json"), "{}").unwrap();

        delete(&place.folder).unwrap();
        assert!(!place.folder.exists());
        assert_eq!(place.main_text("projects/said.jsonl"), "{}");
        assert_eq!(place.main_text("skills/mine/SKILL.md"), "hi");
        assert!(!place.main.config.join(".credentials.json").exists());
    }

    #[test]
    fn takes_settings_from_the_side_that_changed() {
        let place = Place::new("settings");
        prepare(&place.folder, &place.main).unwrap();
        assert_eq!(place.own_text("settings.json"), r#"{"a":1}"#);

        fs::write(place.main.config.join("settings.json"), r#"{"a":2}"#).unwrap();
        place.share();
        assert_eq!(place.own_text("settings.json"), r#"{"a":2}"#);

        fs::write(place.folder.join("settings.json"), r#"{"a":3}"#).unwrap();
        place.share();
        assert_eq!(place.main_text("settings.json"), r#"{"a":3}"#);

        fs::write(place.folder.join("settings.json"), r#"{"a":"#).unwrap();
        place.share();
        assert_eq!(place.main_text("settings.json"), r#"{"a":3}"#);
    }

    #[test]
    fn keeps_the_accounts_version_beside_when_both_changed() {
        let place = Place::new("both");
        prepare(&place.folder, &place.main).unwrap();
        fs::write(place.main.config.join("settings.json"), r#"{"a":"main"}"#).unwrap();
        fs::write(place.folder.join("settings.json"), r#"{"a":"own"}"#).unwrap();
        place.share();
        assert_eq!(place.own_text("settings.json"), r#"{"a":"main"}"#);
        assert_eq!(place.own_text("settings.json.before"), r#"{"a":"own"}"#);
    }

    #[test]
    fn a_file_missing_from_the_account_comes_back() {
        let place = Place::new("missing");
        prepare(&place.folder, &place.main).unwrap();
        fs::remove_file(place.folder.join("settings.json")).unwrap();
        place.share();
        assert_eq!(place.main_text("settings.json"), r#"{"a":1}"#);
        assert_eq!(place.own_text("settings.json"), r#"{"a":1}"#);
    }

    #[test]
    fn shares_connectors_but_not_who_is_signed_in() {
        let place = Place::new("state");
        prepare(&place.folder, &place.main).unwrap();
        place.states(
            json!({ "oauthAccount": 1, "mcpServers": { "docs": {} },
                    "projects": { "C:/p": { "hasTrustDialogAccepted": true, "lastCost": 4 } } }),
            json!({ "oauthAccount": 2, "projects": { "C:/p": { "lastCost": 9 } } }),
        );
        place.share();
        let (_, own) = place.read_states();
        assert_eq!(
            own,
            json!({ "oauthAccount": 2, "mcpServers": { "docs": {} },
                    "projects": { "C:/p": { "lastCost": 9, "hasTrustDialogAccepted": true } } })
        );
    }

    #[test]
    fn a_connector_turned_off_in_the_account_is_off_everywhere() {
        let place = Place::new("off");
        prepare(&place.folder, &place.main).unwrap();
        let with = |off: Value| json!({ "projects": { "C:/p": { "disabledMcpServers": off } } });
        place.states(with(json!(["a"])), with(json!(["a"])));
        place.share();
        place.states(with(json!(["a"])), with(json!(["a", "b"])));
        place.share();
        assert_eq!(place.read_states().0, with(json!(["a", "b"])));
    }
}
