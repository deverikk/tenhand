//! The subagents Claude Code can hand work to in a folder.

use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Manager};

use crate::{
    claude_settings as settings,
    config_files::read_text,
    instructions::config_folder,
    skills::{Origin, places, plugins, same_folder, sorted},
};

const MAX_DEPTH: usize = 6;

#[derive(Debug, PartialEq, Serialize)]
pub struct Agent {
    path: PathBuf,
    origin: Origin,
    plugin: Option<String>,
    text: String,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Agents {
    /// The one Claude uses comes first when two have the same name.
    agents: Vec<Agent>,
    /// The names that are turned off here.
    off: Vec<String>,
}

/// Without a folder, only what counts everywhere.
#[tauri::command(async)]
pub fn list_agents(folder: Option<PathBuf>, app: AppHandle) -> Result<Agents, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    if let Some(folder) = folder.as_ref().filter(|folder| !folder.is_dir()) {
        return Err(format!("{} isn't there anymore.", folder.display()));
    }
    Ok(find(&config_folder(&home), folder.as_deref()))
}

fn find(config: &Path, folder: Option<&Path>) -> Agents {
    let mut agents = Vec::new();
    for root in folder.map(places).unwrap_or_default() {
        let place = root.join(".claude");
        if !same_folder(&place, config) {
            read_place(&place.join("agents"), 0, Origin::Project, None, &mut agents);
        }
    }
    read_place(&config.join("agents"), 0, Origin::Yours, None, &mut agents);
    let files = settings::files(config, folder);
    for (plugin, place) in plugins(config, folder, &settings::merged(&files, "enabledPlugins")) {
        let place = place.join("agents");
        read_place(&place, 0, Origin::Plugin, Some(&plugin), &mut agents);
    }
    let mut off: Vec<String> = files.iter().flat_map(|file| denied(file)).collect();
    off.sort();
    off.dedup();
    Agents { agents, off }
}

fn read_place(
    folder: &Path,
    depth: usize,
    origin: Origin,
    plugin: Option<&str>,
    found: &mut Vec<Agent>,
) {
    for path in sorted(folder) {
        if path.is_dir() {
            if depth < MAX_DEPTH {
                read_place(&path, depth + 1, origin, plugin, found);
            }
        } else if path.extension().is_some_and(|kind| kind == "md")
            && let Ok(text) = read_text(&path)
        {
            found.push(Agent {
                path,
                origin,
                plugin: plugin.map(str::to_owned),
                text,
            });
        }
    }
}

/// `Task` is what the tool was called before.
fn agent_in(rule: &str) -> Option<&str> {
    let named = rule
        .strip_prefix("Agent(")
        .or_else(|| rule.strip_prefix("Task("))?;
    named.strip_suffix(')')
}

fn denied(file: &Path) -> Vec<String> {
    let settings = settings::read(file).map(Value::Object).unwrap_or_default();
    let rules = settings["permissions"]["deny"].as_array();
    rules
        .into_iter()
        .flatten()
        .filter_map(|rule| Some(agent_in(rule.as_str()?)?.to_owned()))
        .collect()
}

#[tauri::command(async)]
pub fn set_agent_off(
    folder: Option<PathBuf>,
    name: String,
    off: bool,
    app: AppHandle,
) -> Result<(), String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    set_off(&config_folder(&home), folder.as_deref(), &name, off)
}

fn set_off(config: &Path, folder: Option<&Path>, name: &str, off: bool) -> Result<(), String> {
    if name.is_empty() || name.contains(['(', ')']) {
        return Err("Give the subagent a plain name first.".into());
    }
    let mut files = settings::files(config, folder);
    let path = files.pop().ok_or("There are no settings to change.")?;
    if !off
        && let Some(other) = files
            .iter()
            .find(|file| denied(file).iter().any(|one| one == name))
    {
        return Err(format!(
            "It's turned off for more than this project, in {}. Take the rule for {name} out there.",
            other.display()
        ));
    }
    settings::edit(&path, |settings| {
        let mistake = || format!("The permissions in {} aren't a list.", path.display());
        if !off && settings.get("permissions").is_none() {
            return Ok(());
        }
        let permissions = settings.entry("permissions").or_insert_with(|| json!({}));
        let permissions = permissions.as_object_mut().ok_or_else(mistake)?;
        let deny = permissions.entry("deny").or_insert_with(|| json!([]));
        let deny = deny.as_array_mut().ok_or_else(mistake)?;
        deny.retain(|rule| rule.as_str().and_then(agent_in) != Some(name));
        if off {
            deny.push(format!("Agent({name})").into());
        }
        if deny.is_empty() {
            permissions.shift_remove("deny");
        }
        if permissions.is_empty() {
            settings.shift_remove("permissions");
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("tenhand-agents-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn write(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    #[test]
    fn finds_the_nearest_first_and_looks_in_subfolders() {
        let root = scratch("find");
        let (config, project) = (root.join("home"), root.join("project"));
        fs::create_dir_all(project.join(".git")).unwrap();
        write(&project.join(".claude/agents/top.md"), "top");
        write(&project.join(".claude/agents/notes.txt"), "no");
        write(&project.join("app/.claude/agents/team/near.md"), "near");
        write(&config.join("agents/mine.md"), "mine");
        let found = find(&config, Some(&project.join("app"))).agents;
        let texts: Vec<_> = found.iter().map(|agent| agent.text.as_str()).collect();
        assert_eq!(texts, ["near", "top", "mine"]);
        assert_eq!(found[2].origin, Origin::Yours);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn turns_one_off_and_on_and_keeps_the_other_rules() {
        let root = scratch("off");
        let (config, project) = (root.join("home"), root.join("project"));
        let local = project.join(".claude").join(settings::LOCAL);
        write(
            &local,
            r#"{"permissions":{"deny":["Bash(rm *)"],"allow":["Read"]}}"#,
        );
        let before = settings::read(&local);
        let off = || find(&config, Some(&project)).off;
        set_off(&config, Some(&project), "Explore", true).unwrap();
        set_off(&config, Some(&project), "Explore", true).unwrap();
        assert_eq!(off(), ["Explore"]);
        assert_eq!(denied(&local).len(), 1);
        set_off(&config, Some(&project), "Explore", false).unwrap();
        assert_eq!(settings::read(&local), before);

        write(
            &config.join("settings.json"),
            r#"{"permissions":{"deny":["Task(Plan)"]}}"#,
        );
        assert_eq!(off(), ["Plan"]);
        assert!(set_off(&config, Some(&project), "Plan", false).is_err());
        set_off(&config, None, "Plan", false).unwrap();
        assert!(off().is_empty());
        assert!(set_off(&config, None, "a) Bash(", true).is_err());
        fs::remove_dir_all(&root).unwrap();
    }
}
