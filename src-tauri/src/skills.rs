//! The skills and commands Claude Code can use in a folder.

use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};

use serde::Serialize;
use serde_json::{Map, Value};
use tauri::{AppHandle, Manager, State};

use crate::{
    config_files::{Saved, leave_out_of_git, read_text, save},
    db::Database,
    instructions::config_folder,
    sidecar::{Command, Sidecar},
    skill_sources,
};

const SKILL_FILE: &str = "SKILL.md";
const LOCAL_SETTINGS: &str = "settings.local.json";
const OVERRIDES: &str = "skillOverrides";
const MAX_FILES: usize = 200;
const MAX_DEPTH: usize = 6;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Origin {
    Project,
    Yours,
    Plugin,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SkillFile {
    name: String,
    path: PathBuf,
    size: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Skill {
    path: PathBuf,
    /// What answers to it: the folder of a skill, the file of a command.
    name: String,
    origin: Origin,
    command: bool,
    plugin: Option<String>,
    /// Set for this folder in the settings: on, name-only, user-invocable-only or off.
    listing: String,
    files: Vec<SkillFile>,
    text: String,
}

/// Without a folder, only what counts everywhere.
#[tauri::command(async)]
pub fn list_skills(folder: Option<PathBuf>, app: AppHandle) -> Result<Vec<Skill>, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    if let Some(folder) = folder.as_ref().filter(|folder| !folder.is_dir()) {
        return Err(format!("{} isn't there anymore.", folder.display()));
    }
    Ok(find(&config_folder(&home), folder.as_deref()))
}

fn find(config: &Path, folder: Option<&Path>) -> Vec<Skill> {
    let mut found = Vec::new();
    for root in folder.map(places).unwrap_or_default() {
        let place = root.join(".claude");
        if !same_folder(&place, config) {
            read_place(&place, Origin::Project, None, &mut found);
        }
    }
    read_place(config, Origin::Yours, None, &mut found);

    let settings = settings_files(config, folder);
    let listings = merged(&settings, OVERRIDES);
    for skill in &mut found {
        if let Some(listing) = listings.get(&skill.name).and_then(Value::as_str) {
            skill.listing = listing.to_owned();
        }
    }
    for (plugin, place) in plugins(config, folder, &merged(&settings, "enabledPlugins")) {
        for skills in skill_folders(&place) {
            read_skills(&skills, Origin::Plugin, Some(&plugin), &mut found);
        }
        let commands = place.join("commands");
        read_commands(&commands, 0, Origin::Plugin, Some(&plugin), &mut found);
    }
    found
}

/// The folder and those above it, up to the top of its repository.
fn places(folder: &Path) -> Vec<&Path> {
    let above: Vec<&Path> = folder.ancestors().collect();
    match above.iter().position(|place| place.join(".git").exists()) {
        Some(top) => above[..=top].to_vec(),
        None => vec![folder],
    }
}

fn same_folder(a: &Path, b: &Path) -> bool {
    matches!((a.canonicalize(), b.canonicalize()), (Ok(a), Ok(b)) if a == b)
}

fn read_place(place: &Path, origin: Origin, plugin: Option<&str>, found: &mut Vec<Skill>) {
    read_skills(&place.join("skills"), origin, plugin, found);
    read_commands(&place.join("commands"), 0, origin, plugin, found);
}

fn sorted(folder: &Path) -> Vec<PathBuf> {
    let mut entries: Vec<PathBuf> = fs::read_dir(folder)
        .map(|entries| entries.flatten().map(|entry| entry.path()).collect())
        .unwrap_or_default();
    entries.sort();
    entries
}

fn read_skills(folder: &Path, origin: Origin, plugin: Option<&str>, found: &mut Vec<Skill>) {
    for place in sorted(folder) {
        let path = place.join(SKILL_FILE);
        let (Ok(text), Some(name)) = (read_text(&path), place.file_name()) else {
            continue;
        };
        let mut files = Vec::new();
        list_files(&place, &place, 0, &mut files);
        found.push(Skill {
            path,
            name: name.to_string_lossy().into_owned(),
            origin,
            command: false,
            plugin: plugin.map(str::to_owned),
            listing: "on".into(),
            files,
            text,
        });
    }
}

fn read_commands(
    folder: &Path,
    depth: usize,
    origin: Origin,
    plugin: Option<&str>,
    found: &mut Vec<Skill>,
) {
    for path in sorted(folder) {
        if path.is_dir() {
            if depth < MAX_DEPTH {
                read_commands(&path, depth + 1, origin, plugin, found);
            }
            continue;
        }
        if path.extension().is_none_or(|kind| kind != "md") {
            continue;
        }
        let (Ok(text), Some(name)) = (read_text(&path), path.file_stem()) else {
            continue;
        };
        found.push(Skill {
            name: name.to_string_lossy().into_owned(),
            path,
            origin,
            command: true,
            plugin: plugin.map(str::to_owned),
            listing: "on".into(),
            files: Vec::new(),
            text,
        });
    }
}

/// Everything next to the skill's own text.
fn list_files(root: &Path, folder: &Path, depth: usize, files: &mut Vec<SkillFile>) {
    for path in sorted(folder) {
        if files.len() >= MAX_FILES {
            return;
        }
        if path.is_dir() {
            if depth < MAX_DEPTH && path.file_name().is_some_and(|name| name != ".git") {
                list_files(root, &path, depth + 1, files);
            }
            continue;
        }
        let Ok(inside) = path.strip_prefix(root) else {
            continue;
        };
        if inside == Path::new(SKILL_FILE) {
            continue;
        }
        files.push(SkillFile {
            name: inside.display().to_string().replace('\\', "/"),
            size: fs::metadata(&path).map(|about| about.len()).unwrap_or(0),
            path,
        });
    }
}

/// In the order Claude Code reads them; a later one wins.
fn settings_files(config: &Path, folder: Option<&Path>) -> Vec<PathBuf> {
    let mut files = vec![config.join("settings.json")];
    if let Some(folder) = folder {
        let place = folder.join(".claude");
        files.push(place.join("settings.json"));
        files.push(place.join(LOCAL_SETTINGS));
    }
    files
}

fn merged(files: &[PathBuf], key: &str) -> Map<String, Value> {
    let mut all = Map::new();
    for file in files {
        if let Some(Value::Object(set)) = json(file).and_then(|mut found| found.remove(key)) {
            all.extend(set);
        }
    }
    all
}

fn json(path: &Path) -> Option<Map<String, Value>> {
    serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
}

/// The plugins that are installed for this folder and turned on, with where each one is.
fn plugins(
    config: &Path,
    folder: Option<&Path>,
    enabled: &Map<String, Value>,
) -> Vec<(String, PathBuf)> {
    let list = json(&config.join("plugins/installed_plugins.json"))
        .and_then(|mut found| found.remove("plugins"));
    let Some(Value::Object(list)) = list else {
        return Vec::new();
    };
    list.iter()
        .filter(|(id, _)| enabled.get(*id) == Some(&Value::Bool(true)))
        .filter_map(|(id, installs)| {
            let here = installs.as_array()?.iter().find(|install| {
                let project = install["projectPath"].as_str().map(Path::new);
                install["scope"] == "user"
                    || matches!((project, folder), (Some(project), Some(folder)) if same_folder(project, folder))
            })?;
            let name = id.split('@').next().unwrap_or(id).to_owned();
            Some((name, PathBuf::from(here["installPath"].as_str()?)))
        })
        .collect()
}

/// A plugin can name more folders than the usual one.
fn skill_folders(plugin: &Path) -> Vec<PathBuf> {
    let named = json(&plugin.join(".claude-plugin/plugin.json"))
        .and_then(|mut about| about.remove("skills"));
    let named = match named {
        Some(Value::String(one)) => vec![one],
        Some(Value::Array(many)) => many
            .iter()
            .filter_map(|one| one.as_str().map(str::to_owned))
            .collect(),
        _ => Vec::new(),
    };
    let mut folders = vec![plugin.join("skills")];
    for name in named {
        let folder = plugin.join(name);
        if !folders.iter().any(|known| same_folder(known, &folder)) {
            folders.push(folder);
        }
    }
    folders
}

#[derive(Debug, PartialEq, Serialize)]
pub struct SavedSkill {
    #[serde(flatten)]
    saved: Saved,
    path: PathBuf,
}

#[tauri::command(async)]
pub fn save_skill(
    path: PathBuf,
    text: String,
    before: Option<String>,
    name: Option<String>,
    database: State<'_, Database>,
) -> Result<SavedSkill, String> {
    let is_new = before.is_none();
    let saved = write_text(path.clone(), text, before, name)?;
    if let (Some(from), Some(to)) = (path.parent(), saved.path.parent()) {
        let db = database.lock();
        let kept = match () {
            () if is_new => skill_sources::forget(&db, to),
            () if from != to => skill_sources::moved(&db, from, to),
            () => Ok(()),
        };
        if let Err(error) = kept {
            log_error!("[skills] could not keep where a skill came from: {error}");
        }
    }
    Ok(saved)
}

/// A skill answers to the name of its folder, so a new name moves the folder.
fn write_text(
    path: PathBuf,
    text: String,
    before: Option<String>,
    name: Option<String>,
) -> Result<SavedSkill, String> {
    let folder = path.parent().ok_or("That isn't a skill.")?;
    let moved = match &name {
        Some(name) => {
            check_name(name)?;
            folder.with_file_name(name)
        }
        None => folder.to_path_buf(),
    };
    if moved != folder && moved.exists() && !same_folder(&moved, folder) {
        return Err(format!(
            "There is a skill named {} already.",
            name.unwrap_or_default()
        ));
    }
    let new_path = moved.join(path.file_name().unwrap_or(SKILL_FILE.as_ref()));
    if before.is_none() {
        let saved = save(&new_path, &text, None)?;
        return Ok(SavedSkill {
            saved,
            path: new_path,
        });
    }
    let saved = save(&path, &text, before.as_deref())?;
    if saved != Saved::Done || moved == folder {
        return Ok(SavedSkill { saved, path });
    }
    fs::rename(folder, &moved)
        .map_err(|error| format!("The text is saved, but the name couldn't change: {error}"))?;
    Ok(SavedSkill {
        saved,
        path: new_path,
    })
}

pub fn check_name(name: &str) -> Result<(), String> {
    let plain = !name.is_empty()
        && name.len() <= 64
        && !name.starts_with('-')
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if plain {
        Ok(())
    } else {
        Err("Use small letters and dashes for the name.".into())
    }
}

/// `listing` is what Claude Code calls it; nothing puts back how it was before.
#[tauri::command(async)]
pub fn set_skill_listing(
    folder: Option<PathBuf>,
    name: String,
    listing: Option<String>,
    app: AppHandle,
) -> Result<(), String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    set_listing(
        &config_folder(&home),
        folder.as_deref(),
        &name,
        listing.as_deref(),
    )
}

fn set_listing(
    config: &Path,
    folder: Option<&Path>,
    name: &str,
    listing: Option<&str>,
) -> Result<(), String> {
    let mut files = settings_files(config, folder);
    let path = files.pop().ok_or("There are no settings to change.")?;
    let failed = |error: std::io::Error| format!("Couldn't save {}: {error}", path.display());
    let (mut settings, is_new) = match fs::read_to_string(&path) {
        Ok(text) => {
            let read = serde_json::from_str::<Map<String, Value>>(&text);
            let settings = read.map_err(|error| {
                format!(
                    "{} has a mistake in it, so it wasn't changed: {error}",
                    path.display()
                )
            })?;
            (settings, false)
        }
        Err(error) if error.kind() == ErrorKind::NotFound => (Map::new(), true),
        Err(error) => return Err(failed(error)),
    };
    let set = settings
        .entry(OVERRIDES)
        .or_insert_with(|| Map::new().into());
    let set = set
        .as_object_mut()
        .ok_or_else(|| format!("{OVERRIDES} in {} isn't a list of skills.", path.display()))?;
    // Settings read before this one can say something else, which only "on" undoes.
    let elsewhere = merged(&files, OVERRIDES).contains_key(name);
    match listing.or(elsewhere.then_some("on")) {
        Some(listing) => set.insert(name.to_owned(), listing.into()),
        None => set.shift_remove(name),
    };
    if set.is_empty() {
        settings.shift_remove(OVERRIDES);
    }
    if is_new && settings.is_empty() {
        return Ok(());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(failed)?;
    }
    let text = serde_json::to_string_pretty(&settings).map_err(|error| error.to_string())?;
    fs::write(&path, text + "\n").map_err(failed)?;
    if is_new && folder.is_some() {
        leave_out_of_git(&path)?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn draft_skill(
    folder: Option<PathBuf>,
    need: String,
    request_id: String,
    app: AppHandle,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    sidecar.send(&Command::SkillDraft {
        request_id,
        cwd: folder.unwrap_or(home).display().to_string(),
        need,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::worktree::git;

    fn scratch(name: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("tenhand-skills-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn write(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn names(found: &[Skill]) -> Vec<(&str, Origin)> {
        found
            .iter()
            .map(|skill| (skill.name.as_str(), skill.origin))
            .collect()
    }

    #[test]
    fn finds_skills_commands_and_plugins() {
        let root = scratch("find");
        let (config, project) = (root.join("home"), root.join("project"));
        let plugin = root.join("plugin");
        fs::create_dir_all(project.join(".git")).unwrap();
        write(&project.join(".claude/skills/notes/SKILL.md"), "notes");
        write(
            &project.join(".claude/skills/notes/docs/template.md"),
            "1234",
        );
        write(&project.join(".claude/skills/README.md"), "not a skill");
        write(&project.join(".claude/commands/git/check.md"), "check");
        write(&project.join("app/.claude/skills/near/SKILL.md"), "near");
        write(&config.join("skills/pdf/SKILL.md"), "pdf");
        write(
            &plugin.join(".claude-plugin/plugin.json"),
            r#"{"skills":"./more/"}"#,
        );
        write(&plugin.join("more/design/SKILL.md"), "design");
        write(
            &config.join("settings.json"),
            r#"{"enabledPlugins":{"kit@shop":true,"old@shop":false}}"#,
        );
        let installs = serde_json::json!({ "plugins": {
            "kit@shop": [{ "scope": "user", "installPath": plugin }],
            "old@shop": [{ "scope": "user", "installPath": plugin }],
        }});
        write(
            &config.join("plugins/installed_plugins.json"),
            &installs.to_string(),
        );

        let found = find(&config, Some(&project.join("app")));
        assert_eq!(
            names(&found),
            [
                ("near", Origin::Project),
                ("notes", Origin::Project),
                ("check", Origin::Project),
                ("pdf", Origin::Yours),
                ("design", Origin::Plugin),
            ]
        );
        assert_eq!(found[1].files[0].name, "docs/template.md");
        assert_eq!(found[1].files[0].size, 4);
        assert!(found[2].command);
        assert_eq!(found[4].plugin.as_deref(), Some("kit"));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn turns_a_skill_off_and_leaves_other_settings_alone() {
        let root = scratch("off");
        let (config, project) = (root.join("home"), root.join("project"));
        write(&config.join("skills/pdf/SKILL.md"), "pdf");
        let local = project.join(".claude").join(LOCAL_SETTINGS);
        write(&local, r#"{"zebra":1,"apple":{"b":1,"a":2}}"#);

        set_listing(&config, Some(&project), "pdf", Some("off")).unwrap();
        assert_eq!(find(&config, Some(&project))[0].listing, "off");
        assert_eq!(find(&config, None)[0].listing, "on");
        let text = fs::read_to_string(&local).unwrap();
        assert!(text.find("zebra") < text.find("apple"));
        assert!(text.find("\"b\"") < text.find("\"a\""));

        set_listing(&config, Some(&project), "pdf", None).unwrap();
        assert!(!fs::read_to_string(&local).unwrap().contains(OVERRIDES));

        set_listing(&config, None, "pdf", Some("off")).unwrap();
        set_listing(&config, Some(&project), "pdf", None).unwrap();
        assert_eq!(find(&config, Some(&project))[0].listing, "on");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn never_writes_over_settings_it_cant_read() {
        let root = scratch("broken");
        write(&root.join("settings.json"), "{ oops");
        assert!(set_listing(&root, None, "pdf", Some("off")).is_err());
        assert_eq!(
            fs::read_to_string(root.join("settings.json")).unwrap(),
            "{ oops"
        );
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn keeps_new_local_settings_out_of_git() {
        let root = scratch("ignored");
        git(&root, &["init", "-q"]).unwrap();
        set_listing(&root.join("home"), Some(&root), "pdf", Some("off")).unwrap();
        assert_eq!(git(&root, &["status", "--porcelain"]).unwrap(), "");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_new_name_moves_the_folder_with_its_files() {
        let root = scratch("rename");
        let path = root.join("notes/SKILL.md");
        write(&path, "old");
        write(&root.join("notes/template.md"), "x");
        write(&root.join("taken/SKILL.md"), "other");
        let rename = |name: &str| {
            write_text(
                path.clone(),
                "new".into(),
                Some("old".into()),
                Some(name.into()),
            )
        };

        assert!(rename("taken").is_err());
        assert!(rename("../out").is_err());
        assert!(rename("Release Notes").is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "old");

        let saved = rename("release-notes").unwrap();
        assert_eq!(saved.path, root.join("release-notes/SKILL.md"));
        assert_eq!(fs::read_to_string(&saved.path).unwrap(), "new");
        assert!(root.join("release-notes/template.md").exists());
        assert!(!root.join("notes").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_new_skill_never_replaces_one() {
        let root = scratch("new");
        write(&root.join("notes/SKILL.md"), "old");
        let add = |folder: &str, name: &str| {
            write_text(
                root.join(folder).join(SKILL_FILE),
                "new".into(),
                None,
                Some(name.into()),
            )
        };
        assert!(add("draft", "notes").is_err());
        assert_eq!(
            add("draft", "fresh").unwrap().path,
            root.join("fresh/SKILL.md")
        );
        assert!(!root.join("draft").exists());
        fs::remove_dir_all(&root).unwrap();
    }
}
