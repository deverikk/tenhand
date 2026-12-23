//! The hooks Claude Code runs at set moments, kept in its settings files.

use std::{
    fs,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use tauri::{AppHandle, Manager};

use crate::{
    claude_settings as settings,
    instructions::config_folder,
    skills::{Origin, plugins},
};

const DISABLED: &str = "disableAllHooks";

/// One command, without the group it shares a matcher with.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Entry {
    file: PathBuf,
    event: String,
    matcher: Option<String>,
    hook: Value,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Hook {
    entry: Entry,
    origin: Origin,
    /// Kept out of git.
    private: bool,
    plugin: Option<String>,
}

/// A settings file Claude Code can't read, so nothing in it counts.
#[derive(Debug, PartialEq, Serialize)]
pub struct Broken {
    file: PathBuf,
    line: usize,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Hooks {
    hooks: Vec<Hook>,
    /// Every one of them is turned off here.
    off: bool,
    broken: Vec<Broken>,
}

/// Without a folder, only what counts everywhere.
#[tauri::command(async)]
pub fn list_hooks(folder: Option<PathBuf>, app: AppHandle) -> Result<Hooks, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    if let Some(folder) = folder.as_ref().filter(|folder| !folder.is_dir()) {
        return Err(format!("{} isn't there anymore.", folder.display()));
    }
    Ok(find(&config_folder(&home), folder.as_deref()))
}

fn find(config: &Path, folder: Option<&Path>) -> Hooks {
    let files = settings::files(config, folder);
    let mut hooks = Vec::new();
    for (index, file) in files.iter().enumerate() {
        let origin = [Origin::Yours, Origin::Project][index.min(1)];
        for entry in entries(file) {
            hooks.push(Hook {
                entry,
                origin,
                private: index > 1,
                plugin: None,
            });
        }
    }
    for (plugin, place) in plugins(config, folder, &settings::merged(&files, "enabledPlugins")) {
        for entry in entries(&place.join("hooks/hooks.json")) {
            hooks.push(Hook {
                entry,
                origin: Origin::Plugin,
                private: false,
                plugin: Some(plugin.clone()),
            });
        }
    }
    let broken = files.iter().filter_map(|file| {
        let text = fs::read_to_string(file).ok()?;
        let error = serde_json::from_str::<Map<String, Value>>(&text).err()?;
        Some(Broken {
            file: file.clone(),
            line: error.line(),
        })
    });
    Hooks {
        broken: broken.collect(),
        off: all_off(&files),
        hooks,
    }
}

fn all_off(files: &[PathBuf]) -> bool {
    let said = files
        .iter()
        .rev()
        .find_map(|file| settings::read(file)?.get(DISABLED)?.as_bool());
    said.unwrap_or(false)
}

fn entries(file: &Path) -> Vec<Entry> {
    let settings = settings::read(file).unwrap_or_default();
    let Some(Value::Object(events)) = settings.get("hooks") else {
        return Vec::new();
    };
    let mut found = Vec::new();
    for (event, groups) in events {
        for group in groups.as_array().into_iter().flatten() {
            for hook in group["hooks"].as_array().into_iter().flatten() {
                found.push(Entry {
                    file: file.to_owned(),
                    event: event.clone(),
                    matcher: group["matcher"].as_str().map(str::to_owned),
                    hook: hook.clone(),
                });
            }
        }
    }
    found
}

/// Changes one hook, adds one when there was none before, or takes one away when none comes after.
#[tauri::command(async)]
pub fn save_hook(
    folder: Option<PathBuf>,
    before: Option<Entry>,
    after: Option<Entry>,
    app: AppHandle,
) -> Result<(), String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let files = settings::files(&config_folder(&home), folder.as_deref());
    let known = |entry: &Entry| files.contains(&entry.file);
    if !before.iter().chain(&after).all(known) {
        return Err("Hooks can only be kept in Claude Code's own settings files.".into());
    }
    write(before.as_ref(), after.as_ref())
}

fn write(before: Option<&Entry>, after: Option<&Entry>) -> Result<(), String> {
    match (before, after) {
        (Some(before), Some(after)) if before.file == after.file => {
            settings::edit(&before.file, |settings| {
                if before.event == after.event && before.matcher == after.matcher {
                    *hook_in(settings, before)? = after.hook.clone();
                    return Ok(());
                }
                take_out(settings, before)?;
                put_in(settings, after)
            })
        }
        (before, after) => {
            if let Some(before) = before
                && !entries(&before.file).contains(before)
            {
                return Err(gone());
            }
            if let Some(after) = after {
                settings::edit(&after.file, |settings| put_in(settings, after))?;
            }
            before.map_or(Ok(()), |before| {
                settings::edit(&before.file, |settings| take_out(settings, before))
            })
        }
    }
}

fn gone() -> String {
    "This hook changed in its file in the meantime. Look at it again.".into()
}

type Settings = Map<String, Value>;

fn groups_of<'a>(settings: &'a mut Settings, event: &str) -> Option<&'a mut Vec<Value>> {
    settings
        .get_mut("hooks")?
        .get_mut(event)?
        .as_array_mut()
        .filter(|groups| !groups.is_empty())
}

/// Which group it is in, and where in there.
fn place_of(groups: &[Value], entry: &Entry) -> Option<(usize, usize)> {
    groups.iter().enumerate().find_map(|(index, group)| {
        if group["matcher"].as_str() != entry.matcher.as_deref() {
            return None;
        }
        let hooks = group["hooks"].as_array()?;
        let at = hooks.iter().position(|hook| *hook == entry.hook)?;
        Some((index, at))
    })
}

fn hook_in<'a>(settings: &'a mut Settings, entry: &Entry) -> Result<&'a mut Value, String> {
    let groups = groups_of(settings, &entry.event).ok_or_else(gone)?;
    let (group, at) = place_of(groups, entry).ok_or_else(gone)?;
    Ok(&mut groups[group]["hooks"][at])
}

/// Leaves nothing empty behind.
fn take_out(settings: &mut Settings, entry: &Entry) -> Result<(), String> {
    let groups = groups_of(settings, &entry.event).ok_or_else(gone)?;
    let (group, at) = place_of(groups, entry).ok_or_else(gone)?;
    if let Some(hooks) = groups[group]["hooks"].as_array_mut() {
        hooks.remove(at);
        if hooks.is_empty() {
            groups.remove(group);
        }
    }
    let no_groups = groups.is_empty();
    if let Some(events) = settings.get_mut("hooks").and_then(Value::as_object_mut) {
        if no_groups {
            events.shift_remove(&entry.event);
        }
        if events.is_empty() {
            settings.shift_remove("hooks");
        }
    }
    Ok(())
}

fn put_in(settings: &mut Settings, entry: &Entry) -> Result<(), String> {
    let mistake = || {
        format!(
            "The hooks in {} aren't written the way Claude Code reads them.",
            entry.file.display()
        )
    };
    let events = settings.entry("hooks").or_insert_with(|| json!({}));
    let events = events.as_object_mut().ok_or_else(mistake)?;
    let groups = events
        .entry(entry.event.clone())
        .or_insert_with(|| json!([]));
    let groups = groups.as_array_mut().ok_or_else(mistake)?;
    let shared = groups.iter_mut().find_map(|group| {
        let same = group["matcher"].as_str() == entry.matcher.as_deref();
        same.then(|| group["hooks"].as_array_mut()).flatten()
    });
    match shared {
        Some(hooks) => hooks.push(entry.hook.clone()),
        None => {
            let mut group = Map::new();
            if let Some(matcher) = &entry.matcher {
                group.insert("matcher".into(), matcher.clone().into());
            }
            group.insert("hooks".into(), json!([entry.hook]));
            groups.push(group.into());
        }
    }
    Ok(())
}

/// For this project, or everywhere without one.
#[tauri::command(async)]
pub fn set_hooks_off(folder: Option<PathBuf>, off: bool, app: AppHandle) -> Result<(), String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    set_off(&config_folder(&home), folder.as_deref(), off)
}

fn set_off(config: &Path, folder: Option<&Path>, off: bool) -> Result<(), String> {
    let mut files = settings::files(config, folder);
    let path = files.pop().ok_or("There are no settings to change.")?;
    let elsewhere = all_off(&files);
    settings::edit(&path, |settings| {
        if off == elsewhere {
            settings.shift_remove(DISABLED);
        } else {
            settings.insert(DISABLED.into(), off.into());
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("tenhand-hooks-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn entry(file: &Path, event: &str, matcher: Option<&str>, command: &str) -> Entry {
        Entry {
            file: file.to_owned(),
            event: event.into(),
            matcher: matcher.map(str::to_owned),
            hook: json!({ "type": "command", "command": command }),
        }
    }

    #[test]
    fn changes_one_hook_and_leaves_the_rest_as_it_was() {
        let root = scratch("write");
        let file = root.join("settings.json");
        fs::write(
            &file,
            r#"{"model":"opus","hooks":{"PostToolUse":[{"matcher":"Edit","note":"mine","hooks":[
                {"type":"command","command":"a"},{"type":"command","command":"b"}]}]}}"#,
        )
        .unwrap();
        let (a, b) = (
            entry(&file, "PostToolUse", Some("Edit"), "a"),
            entry(&file, "PostToolUse", Some("Edit"), "b"),
        );
        assert_eq!(entries(&file), [a.clone(), b.clone()]);

        let c = entry(&file, "PostToolUse", Some("Edit"), "c");
        write(Some(&a), Some(&c)).unwrap();
        assert_eq!(entries(&file), [c.clone(), b.clone()]);
        assert_eq!(
            settings::read(&file).unwrap()["hooks"]["PostToolUse"][0]["note"],
            "mine"
        );
        assert!(write(Some(&a), Some(&b)).is_err(), "it isn't there anymore");

        let stop = entry(&file, "Stop", None, "c");
        write(Some(&c), Some(&stop)).unwrap();
        assert_eq!(entries(&file), [b.clone(), stop.clone()]);
        write(Some(&b), None).unwrap();
        write(Some(&stop), None).unwrap();
        let left = settings::read(&file).unwrap();
        assert_eq!(Value::Object(left), json!({ "model": "opus" }));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn moves_one_to_another_file_only_when_that_one_can_be_written() {
        let root = scratch("move");
        let (from, to) = (root.join("a.json"), root.join("b.json"));
        let here = entry(&from, "Stop", None, "a");
        let there = entry(&to, "Stop", None, "a");
        write(None, Some(&here)).unwrap();
        fs::write(&to, "{ broken").unwrap();
        assert!(write(Some(&here), Some(&there)).is_err());
        assert_eq!(entries(&from), std::slice::from_ref(&here));
        fs::remove_file(&to).unwrap();
        write(Some(&here), Some(&there)).unwrap();
        assert!(entries(&from).is_empty());
        assert_eq!(entries(&to), [there]);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn turns_all_of_them_off_for_one_project() {
        let root = scratch("off");
        let (config, project) = (root.join("home"), root.join("project"));
        let local = project.join(".claude").join(settings::LOCAL);
        let off = |folder| find(&config, folder).off;
        set_off(&config, Some(&project), true).unwrap();
        assert!(off(Some(&project)) && !off(None));
        set_off(&config, Some(&project), false).unwrap();
        assert!(settings::read(&local).unwrap().is_empty());

        set_off(&config, None, true).unwrap();
        assert!(off(Some(&project)));
        set_off(&config, Some(&project), false).unwrap();
        assert!(!off(Some(&project)) && off(None));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn says_where_each_one_is_from_and_which_file_is_broken() {
        let root = scratch("find");
        let (config, project) = (root.join("home"), root.join("project"));
        let file = |name: &str| project.join(".claude").join(name);
        write(
            None,
            Some(&entry(&config.join("settings.json"), "Stop", None, "a")),
        )
        .unwrap();
        write(
            None,
            Some(&entry(&file(settings::LOCAL), "Stop", None, "b")),
        )
        .unwrap();
        fs::write(file("settings.json"), "{\n  \"a\": 1\n  \"b\": 2\n}").unwrap();
        let found = find(&config, Some(&project));
        let from: Vec<_> = found
            .hooks
            .iter()
            .map(|one| (one.origin, one.private))
            .collect();
        assert_eq!(from, [(Origin::Yours, false), (Origin::Project, true)]);
        assert_eq!(found.broken.len(), 1);
        assert_eq!(found.broken[0].line, 3);
        fs::remove_dir_all(&root).unwrap();
    }
}
