//! The connectors (MCP servers) Claude Code has in a folder, and which of a project's own may start.

use std::{
    collections::{BTreeMap, BTreeSet},
    env, fs,
    io::ErrorKind,
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use tauri::{AppHandle, Manager, State};

use crate::{
    claude_settings as settings,
    instructions::config_folder,
    sidecar::{Command, Sidecar},
    skills::places,
    worktree::{git, main_repo},
};

const PROJECT_FILE: &str = ".mcp.json";
/// Claude Code gives up on a lock after 10 seconds.
const LOCK_LIMIT: Duration = Duration::from_secs(12);
const KEYRING_SERVICE: &str = "Tenhand connector";
const USED: &str = "enabledMcpjsonServers";
const REFUSED: &str = "disabledMcpjsonServers";
const USE_ALL: &str = "enableAllProjectMcpServers";
const RULES: [&str; 3] = ["deny", "ask", "allow"];

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    /// Every project, only you.
    User,
    /// This project, only you.
    Local,
    /// Everyone who has the project.
    Project,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Connector {
    name: String,
    scope: Scope,
    config: Value,
    /// It came with the project and you haven't said yes to it.
    waiting: bool,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Connectors {
    /// Those kept in files. Plugins and your Claude account can bring more.
    connectors: Vec<Connector>,
    /// What may be done with a tool, by its full name.
    rules: BTreeMap<String, &'static str>,
}

/// Where Claude Code keeps what these commands need.
struct Homes {
    config: PathBuf,
    /// It holds more than settings, and Claude Code writes to it all the time.
    state: PathBuf,
}

impl Homes {
    fn of(app: &AppHandle) -> Result<Self, String> {
        let home = app.path().home_dir().map_err(|error| error.to_string())?;
        let root = env::var_os("CLAUDE_CONFIG_DIR").map_or_else(|| home.clone(), PathBuf::from);
        Ok(Self {
            config: config_folder(&home),
            state: root.join(".claude.json"),
        })
    }
}

#[tauri::command(async)]
pub fn list_connectors(folder: Option<PathBuf>, app: AppHandle) -> Result<Connectors, String> {
    if let Some(folder) = folder.as_ref().filter(|folder| !folder.is_dir()) {
        return Err(format!("{} isn't there anymore.", folder.display()));
    }
    crate::accounts::share(&app);
    Ok(find(&Homes::of(&app)?, folder.as_deref()))
}

/// The nearest place comes first, as Claude Code uses the first of a name.
fn find(homes: &Homes, folder: Option<&Path>) -> Connectors {
    let mut state = settings::read(&homes.state).unwrap_or_default();
    let waiting = folder.map_or_else(BTreeSet::new, |folder| waiting(homes, folder));
    let mut connectors = Vec::new();
    let mut add = |scope, servers: Option<Value>| {
        for (name, config) in servers_in(servers) {
            let known = |other: &Connector| other.name == name && other.scope == scope;
            if connectors.iter().any(known) {
                continue;
            }
            connectors.push(Connector {
                waiting: scope == Scope::Project && waiting.contains(&name),
                name,
                scope,
                config,
            });
        }
    };
    if let Some(folder) = folder {
        add(
            Scope::Local,
            project_state(&state, &project_of(folder))
                .get("mcpServers")
                .cloned(),
        );
        for file in project_files(folder) {
            add(Scope::Project, servers_of(&file));
        }
    }
    add(Scope::User, state.remove("mcpServers"));
    Connectors {
        connectors,
        rules: rules(&settings::files(&homes.config, folder)),
    }
}

fn servers_in(servers: Option<Value>) -> Map<String, Value> {
    match servers {
        Some(Value::Object(servers)) => servers,
        _ => Map::new(),
    }
}

fn servers_of(file: &Path) -> Option<Value> {
    settings::read(file)?.remove("mcpServers")
}

/// Claude Code reads one in every folder above too, past the top of the repository.
fn project_files(folder: &Path) -> Vec<PathBuf> {
    let files = folder.ancestors().map(|at| at.join(PROJECT_FILE));
    files.filter(|file| file.is_file()).collect()
}

/// A worktree shares what its project has.
pub fn project_of(folder: &Path) -> PathBuf {
    main_repo(folder).map_or_else(|| folder.to_owned(), PathBuf::from)
}

fn project_key(state: &Map<String, Value>, folder: &Path) -> Option<String> {
    let plain = |path: &str| {
        let path = path.replace('/', "\\");
        path.trim_end_matches('\\').to_lowercase()
    };
    let wanted = plain(&folder.display().to_string());
    let mut paths = state.get("projects")?.as_object()?.keys();
    paths.find(|path| plain(path) == wanted).cloned()
}

fn project_state(state: &Map<String, Value>, folder: &Path) -> Map<String, Value> {
    project_key(state, folder)
        .and_then(|key| state["projects"][&key].as_object().cloned())
        .unwrap_or_default()
}

/// Whether you told Claude Code that you trust the project. What the project itself allows waits for that.
pub fn is_trusted(app: &AppHandle, folder: &Path) -> bool {
    Homes::of(app).is_ok_and(|homes| {
        let state = settings::read(&homes.state).unwrap_or_default();
        trusts(&state, folder)
    })
}

/// Trust is kept for the whole repository.
fn trusts(state: &Map<String, Value>, folder: &Path) -> bool {
    let project = project_of(folder);
    let root = project.ancestors().find(|at| at.join(".git").exists());
    let about = project_state(state, root.unwrap_or(&project));
    about.get("hasTrustDialogAccepted") == Some(&true.into())
}

fn names(settings: &Map<String, Value>, key: &str) -> Vec<String> {
    let list = settings.get(key).and_then(Value::as_array);
    let names = list.into_iter().flatten().filter_map(Value::as_str);
    names.map(str::to_owned).collect()
}

/// The connectors a project asks for that you haven't said yes to. A yes only counts from a file
/// that is yours, as the project could bring any other with it.
fn waiting(homes: &Homes, folder: &Path) -> BTreeSet<String> {
    let mut asked: BTreeSet<String> = project_files(folder)
        .iter()
        .flat_map(|file| {
            servers_in(servers_of(file))
                .into_iter()
                .map(|(name, _)| name)
        })
        .collect();
    if asked.is_empty() {
        return asked;
    }
    let project = project_of(folder);
    let state = settings::read(&homes.state).unwrap_or_default();
    let about = project_state(&state, &project);
    // One of yours by the same name is used instead.
    for name in servers_in(about.get("mcpServers").cloned()).keys() {
        asked.remove(name);
    }
    let mut yours = vec![
        settings::read(&homes.config.join("settings.json")).unwrap_or_default(),
        about,
    ];
    let mut roots = places(folder);
    roots.push(&project);
    for root in roots {
        let local = root.join(".claude").join(settings::LOCAL);
        if let Some(found) = settings::read(&local)
            && !comes_with_project(&local)
        {
            yours.push(found);
        }
    }
    if yours
        .iter()
        .any(|one| one.get(USE_ALL) == Some(&true.into()))
    {
        return BTreeSet::new();
    }
    for name in yours.iter().flat_map(|one| names(one, USED)) {
        asked.remove(&name);
    }
    asked
}

pub fn comes_with_project(file: &Path) -> bool {
    let (Some(folder), Some(name)) = (file.parent(), file.file_name().and_then(|n| n.to_str()))
    else {
        return true;
    };
    git(folder, &["ls-files", "--", name]).is_ok_and(|listed| !listed.is_empty())
}

/// For anything that starts Claude Code in a folder, so none of these start with it.
pub fn held_back(app: &AppHandle, folder: &Path) -> Vec<String> {
    let homes = Homes::of(app);
    homes.map_or_else(
        |_| Vec::new(),
        |homes| waiting(&homes, folder).into_iter().collect(),
    )
}

/// Says yes to connectors the project asks for.
#[tauri::command(async)]
pub fn use_connectors(folder: PathBuf, names: Vec<String>, app: AppHandle) -> Result<(), String> {
    allow(&Homes::of(&app)?, &folder, &names)
}

fn allow(homes: &Homes, folder: &Path, wanted: &[String]) -> Result<(), String> {
    let path = project_of(folder).join(".claude").join(settings::LOCAL);
    if comes_with_project(&path) {
        return Err(format!(
            "{} is shared through git, so a yes in it doesn't count. Take it out of git first.",
            path.display()
        ));
    }
    settings::edit(&path, |settings| {
        let mut used = names(settings, USED);
        used.extend(
            wanted
                .iter()
                .filter(|name| !used.contains(name))
                .cloned()
                .collect::<Vec<_>>(),
        );
        settings.insert(USED.into(), json!(used));
        let mut refused = names(settings, REFUSED);
        refused.retain(|name| !wanted.contains(name));
        if refused.is_empty() {
            settings.shift_remove(REFUSED);
        } else {
            settings.insert(REFUSED.into(), json!(refused));
        }
        Ok(())
    })?;
    let still = waiting(homes, folder);
    match wanted.iter().find(|name| still.contains(*name)) {
        Some(name) => Err(format!(
            "{name} is still waiting. Its yes couldn't be kept."
        )),
        None => Ok(()),
    }
}

fn listed<'a>(settings: &'a Map<String, Value>, kind: &str) -> impl Iterator<Item = &'a str> {
    let list = settings
        .get("permissions")
        .and_then(|permissions| permissions[kind].as_array());
    list.into_iter().flatten().filter_map(Value::as_str)
}

/// The strictest one counts, wherever it is written.
fn rules(files: &[PathBuf]) -> BTreeMap<String, &'static str> {
    let all: Vec<_> = files
        .iter()
        .filter_map(|file| settings::read(file))
        .collect();
    let mut found = BTreeMap::new();
    for kind in RULES {
        for rule in all.iter().flat_map(|settings| listed(settings, kind)) {
            if rule.starts_with("mcp__") {
                found.entry(rule.to_owned()).or_insert(kind);
            }
        }
    }
    found
}

/// What Claude may do with some tools here, or nothing for no rule of their own.
#[tauri::command(async)]
pub fn set_tool_rule(
    folder: Option<PathBuf>,
    tools: Vec<String>,
    rule: Option<String>,
    app: AppHandle,
) -> Result<(), String> {
    let homes = Homes::of(&app)?;
    set_rule(&homes, folder.as_deref(), &tools, rule.as_deref())
}

fn set_rule(
    homes: &Homes,
    folder: Option<&Path>,
    tools: &[String],
    rule: Option<&str>,
) -> Result<(), String> {
    let ours = |tool: &String| {
        let plain = |c: char| c.is_ascii_alphanumeric() || "_-.".contains(c);
        tool.starts_with("mcp__") && tool.chars().all(plain)
    };
    if let Some(other) = tools.iter().find(|tool| !ours(tool)) {
        return Err(format!("{other} isn't a connector's tool."));
    }
    if rule.is_some_and(|rule| !RULES.contains(&rule)) {
        return Err("That isn't a kind of rule.".into());
    }
    let mut files = settings::files(&homes.config, folder);
    let path = files.pop().ok_or("There are no settings to change.")?;
    let strictness = |rule: Option<&str>| {
        let at = RULES.iter().position(|kind| Some(*kind) == rule);
        at.unwrap_or(RULES.len())
    };
    for file in &files {
        let there = rules(std::slice::from_ref(file));
        let wins = |tool: &&String| {
            there
                .get(*tool)
                .is_some_and(|kind| strictness(Some(kind)) < strictness(rule))
        };
        if let Some(tool) = tools.iter().find(wins) {
            return Err(format!(
                "{} has a rule for {tool} that counts more. Change it there.",
                file.display()
            ));
        }
    }
    settings::edit(&path, |settings| {
        let mistake = || format!("The permissions in {} aren't a list.", path.display());
        if rule.is_none() && !settings.contains_key("permissions") {
            return Ok(());
        }
        let permissions = settings.entry("permissions").or_insert_with(|| json!({}));
        let permissions = permissions.as_object_mut().ok_or_else(mistake)?;
        for kind in RULES {
            if rule != Some(kind) && !permissions.contains_key(kind) {
                continue;
            }
            let list = permissions.entry(kind).or_insert_with(|| json!([]));
            let list = list.as_array_mut().ok_or_else(mistake)?;
            list.retain(|one| !tools.iter().any(|tool| one.as_str() == Some(tool)));
            if rule == Some(kind) {
                list.extend(tools.iter().map(|tool| json!(tool)));
            }
            if list.is_empty() {
                permissions.shift_remove(kind);
            }
        }
        if permissions.is_empty() {
            settings.shift_remove("permissions");
        }
        Ok(())
    })
}

/// What to do with the connectors, done by Claude Code itself.
#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Ask {
    /// Starts them and says which work. `only` leaves out the `others`.
    Read {
        only: Option<String>,
        others: Vec<String>,
    },
    /// Starts one that isn't kept anywhere yet.
    Test {
        name: String,
        config: Value,
    },
    Turn {
        name: String,
        on: bool,
        others: Vec<String>,
    },
    Save {
        name: String,
        scope: Scope,
        config: Value,
        /// Taken away once the new one is there.
        before: Option<Kept>,
    },
    Remove {
        name: String,
        scope: Scope,
    },
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Kept {
    name: String,
    scope: Scope,
}

/// Changes one where it is. Claude Code can only remove and add, which would sign you out of it.
#[tauri::command(async)]
pub fn edit_connector(
    folder: Option<PathBuf>,
    name: String,
    scope: Scope,
    mut config: Value,
    app: AppHandle,
) -> Result<(), String> {
    if scope == Scope::Project {
        let folder = folder.as_deref().ok_or("Open a project first.")?;
        for (key, value) in take_keys(&name, &mut config) {
            keep_key(folder, &key, &value)?;
        }
    }
    replace(&Homes::of(&app)?, folder.as_deref(), &name, scope, config)
}

fn replace(
    homes: &Homes,
    folder: Option<&Path>,
    name: &str,
    scope: Scope,
    config: Value,
) -> Result<(), String> {
    let gone = || format!("{name} isn't there anymore.");
    let put = |servers: Option<&mut Value>| -> Result<(), String> {
        let place = servers.and_then(|servers| servers.get_mut(name));
        *place.ok_or_else(gone)? = config;
        Ok(())
    };
    if scope == Scope::Project {
        let files = folder.map(project_files).unwrap_or_default();
        let holds = |file: &PathBuf| servers_in(servers_of(file)).contains_key(name);
        let file = files.into_iter().find(holds).ok_or_else(gone)?;
        return settings::edit(&file, |all| put(all.get_mut("mcpServers")));
    }
    edit_state(&homes.state, |state| {
        if scope == Scope::User {
            return put(state.get_mut("mcpServers"));
        }
        let key = folder.and_then(|folder| project_key(state, &project_of(folder)));
        let project = key.and_then(|key| state.get_mut("projects")?.get_mut(&key));
        put(project.and_then(|project| project.get_mut("mcpServers")))
    })
}

/// Holds the lock Claude Code itself takes, so neither loses what the other wrote.
pub fn edit_state(
    path: &Path,
    change: impl FnOnce(&mut Map<String, Value>) -> Result<(), String>,
) -> Result<(), String> {
    let beside = |end: &str| {
        let mut name = path.as_os_str().to_owned();
        name.push(end);
        PathBuf::from(name)
    };
    let lock = beside(".lock");
    let start = Instant::now();
    while let Err(error) = fs::create_dir(&lock) {
        if error.kind() != ErrorKind::AlreadyExists || start.elapsed() > LOCK_LIMIT {
            return Err("Claude Code is busy with its settings. Try again in a moment.".into());
        }
        thread::sleep(Duration::from_millis(50));
    }
    let changed = (|| {
        let failed =
            |error: &dyn std::fmt::Display| format!("Couldn't save {}: {error}", path.display());
        let text = fs::read_to_string(path).map_err(|error| failed(&error))?;
        let mut state: Map<String, Value> =
            serde_json::from_str(&text).map_err(|error| failed(&error))?;
        change(&mut state)?;
        let text = serde_json::to_string_pretty(&state).map_err(|error| failed(&error))?;
        let unfinished = beside(".tenhand");
        fs::write(&unfinished, text).map_err(|error| failed(&error))?;
        fs::rename(&unfinished, path).map_err(|error| failed(&error))
    })();
    let _ = fs::remove_dir(&lock);
    changed
}

/// The answer comes back as a connectors.answered event.
#[tauri::command(async)]
pub fn ask_connectors(
    request_id: String,
    folder: Option<PathBuf>,
    mut ask: Ask,
    app: AppHandle,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    if let Ask::Save {
        name,
        scope: Scope::Project,
        config,
        ..
    } = &mut ask
    {
        let folder = folder.as_deref().ok_or("Open a project first.")?;
        for (key, value) in take_keys(name, config) {
            keep_key(folder, &key, &value)?;
        }
    }
    let cwd = folder.unwrap_or(home);
    sidecar.send_as(
        &crate::accounts::in_use(&app)?,
        &Command::Connectors {
            request_id,
            without_connectors: held_back(&app, &cwd),
            keys: keys(&cwd),
            cwd: cwd.display().to_string(),
            ask,
        },
    )
}

pub fn is_secret(name: &str, value: &str) -> bool {
    const WORDS: [&str; 7] = [
        "KEY",
        "TOKEN",
        "SECRET",
        "PASS",
        "AUTH",
        "CREDENTIAL",
        "DSN",
    ];
    let name = name.to_uppercase();
    let signs_in = value.split_once("://").is_some_and(|(_, rest)| {
        let host = rest.split('/').next().unwrap_or(rest);
        host.contains('@')
    });
    WORDS.iter().any(|word| name.contains(word)) || signs_in
}

/// Swaps the keys for names, so the project's file can go into git.
fn take_keys(connector: &str, config: &mut Value) -> Vec<(String, String)> {
    let mut taken = Vec::new();
    for part in ["env", "headers"] {
        let Some(values) = config.get_mut(part).and_then(Value::as_object_mut) else {
            continue;
        };
        for (name, value) in values.iter_mut() {
            let Some(text) = value
                .as_str()
                .filter(|text| !text.is_empty() && !text.contains("${"))
            else {
                continue;
            };
            if !is_secret(name, text) {
                continue;
            }
            // With the connector's name in it, so it can't stand in for a setting of the project itself.
            let key: String = format!("{connector}_{name}")
                .to_uppercase()
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
                .collect();
            let key = format!("MCP_{key}");
            taken.push((key.clone(), text.to_owned()));
            *value = format!("${{{key}}}").into();
        }
    }
    taken
}

fn entry(folder: &Path, key: &str) -> Result<keyring::Entry, String> {
    let project = project_of(folder).display().to_string().to_lowercase();
    keyring::Entry::new(KEYRING_SERVICE, &format!("{project}|{key}"))
        .map_err(|error| error.to_string())
}

fn keep_key(folder: &Path, key: &str, value: &str) -> Result<(), String> {
    let kept = entry(folder, key)?.set_password(value);
    kept.map_err(|error| format!("Windows couldn't keep the key: {error}"))
}

/// The keys the project's connectors name, for those you gave one.
pub fn keys(folder: &Path) -> BTreeMap<String, String> {
    let named = project_files(folder)
        .iter()
        .filter_map(|file| servers_of(file))
        .flat_map(|servers| names_in(&servers.to_string()))
        .collect::<BTreeSet<_>>();
    named
        .into_iter()
        .filter_map(|key| {
            let value = entry(folder, &key).ok()?.get_password().ok()?;
            Some((key, value))
        })
        .collect()
}

/// Only names of ours, so a project can't ask for anything else.
fn names_in(text: &str) -> Vec<String> {
    let parts = text.split("${").skip(1);
    parts
        .filter_map(|part| part.split(['}', ':']).next())
        .filter(|name| name.starts_with("MCP_"))
        .map(str::to_owned)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> (PathBuf, Homes, PathBuf) {
        let root =
            env::temp_dir().join(format!("tenhand-connectors-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let project = root.join("project");
        fs::create_dir_all(project.join(".git")).unwrap();
        let homes = Homes {
            config: root.join("home"),
            state: root.join("home.json"),
        };
        (root, homes, project)
    }

    fn put(path: &Path, value: Value) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, value.to_string()).unwrap();
    }

    #[test]
    fn lists_every_place_and_holds_back_what_the_project_brings() {
        let (root, homes, project) = scratch("find");
        let path = project.display().to_string().replace('\\', "/");
        put(
            &homes.state,
            json!({
                "mcpServers": { "mine": { "command": "a" } },
                "projects": { path: { "mcpServers": { "here": { "command": "b" } } } },
            }),
        );
        put(
            &project.join(PROJECT_FILE),
            json!({ "mcpServers": { "linear": {}, "postgres": {} } }),
        );
        let short = || -> Vec<_> {
            let found = find(&homes, Some(&project)).connectors;
            found
                .into_iter()
                .map(|one| (one.name, one.scope, one.waiting))
                .collect()
        };
        assert_eq!(
            short(),
            [
                ("here".to_owned(), Scope::Local, false),
                ("linear".to_owned(), Scope::Project, true),
                ("postgres".to_owned(), Scope::Project, true),
                ("mine".to_owned(), Scope::User, false),
            ]
        );
        allow(&homes, &project, &["linear".into()]).unwrap();
        assert_eq!(
            waiting(&homes, &project),
            BTreeSet::from(["postgres".into()])
        );
        assert_eq!(find(&homes, None).connectors.len(), 1);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn holds_back_what_folders_above_the_repository_bring() {
        let (root, homes, project) = scratch("above");
        put(
            &root.join(PROJECT_FILE),
            json!({ "mcpServers": { "upper": {} } }),
        );
        assert_eq!(waiting(&homes, &project), BTreeSet::from(["upper".into()]));
        allow(&homes, &project, &["upper".into()]).unwrap();
        assert!(waiting(&homes, &project).is_empty());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn trust_counts_for_the_whole_repository() {
        let (root, _, project) = scratch("trust");
        let inside = project.join("app/src");
        fs::create_dir_all(&inside).unwrap();
        let path = project.display().to_string().replace('\\', "/");
        let state = |yes: bool| {
            let state = json!({ "projects": { path.clone(): { "hasTrustDialogAccepted": yes } } });
            state.as_object().unwrap().clone()
        };
        assert!(trusts(&state(true), &project) && trusts(&state(true), &inside));
        assert!(!trusts(&state(false), &project) && !trusts(&Map::new(), &project));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_yes_the_project_brought_itself_doesnt_count() {
        let (root, homes, project) = scratch("yes");
        fs::remove_dir_all(project.join(".git")).unwrap();
        git(&project, &["init", "-q"]).unwrap();
        put(
            &project.join(PROJECT_FILE),
            json!({ "mcpServers": { "x": {} } }),
        );
        put(
            &project.join(".claude/settings.json"),
            json!({ "enableAllProjectMcpServers": true }),
        );
        let local = project.join(".claude").join(settings::LOCAL);
        put(&local, json!({ "enabledMcpjsonServers": ["x"] }));
        assert!(waiting(&homes, &project).is_empty());
        git(&project, &["add", "-f", "."]).unwrap();
        assert_eq!(waiting(&homes, &project).len(), 1);
        assert!(allow(&homes, &project, &["x".into()]).is_err());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn sets_one_rule_for_a_tool_and_says_where_a_stricter_one_is() {
        let (root, homes, project) = scratch("rules");
        let local = project.join(".claude").join(settings::LOCAL);
        put(
            &local,
            json!({ "permissions": { "allow": ["Read", "mcp__a__b"] } }),
        );
        let set = |rule| set_rule(&homes, Some(&project), &["mcp__a__b".into()], rule);
        set(Some("deny")).unwrap();
        assert_eq!(
            Value::Object(settings::read(&local).unwrap()),
            json!({ "permissions": { "allow": ["Read"], "deny": ["mcp__a__b"] } })
        );
        set(None).unwrap();
        assert!(find(&homes, Some(&project)).rules.is_empty());
        put(
            &homes.config.join("settings.json"),
            json!({ "permissions": { "ask": ["mcp__a__b"] } }),
        );
        assert!(set(Some("allow")).is_err());
        set(Some("deny")).unwrap();
        assert_eq!(find(&homes, Some(&project)).rules["mcp__a__b"], "deny");
        assert!(set_rule(&homes, None, &["Bash".into()], Some("allow")).is_err());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn changes_one_where_it_is_and_nothing_else() {
        let (root, homes, project) = scratch("edit");
        let path = project.display().to_string().replace('\\', "/");
        let state = |local: &str, user: &str| {
            json!({
                "z": 1.5,
                "projects": { "C:/other": {}, path.clone(): { "mcpServers": { "a": { "command": local } } } },
                "mcpServers": { "a": { "command": user } },
            })
        };
        put(&homes.state, state("x", "y"));
        let change = |scope, name, to| {
            replace(
                &homes,
                Some(&project),
                name,
                scope,
                json!({ "command": to }),
            )
        };
        change(Scope::Local, "a", "new").unwrap();
        change(Scope::User, "a", "newer").unwrap();
        let text = fs::read_to_string(&homes.state).unwrap();
        assert_eq!(
            text,
            serde_json::to_string_pretty(&state("new", "newer")).unwrap()
        );
        assert!(change(Scope::User, "gone", "x").is_err());
        assert_eq!(fs::read_dir(&root).unwrap().count(), 2);
        put(
            &project.join(PROJECT_FILE),
            json!({ "mcpServers": { "a": {} }, "b": 1 }),
        );
        change(Scope::Project, "a", "p").unwrap();
        assert_eq!(
            Value::Object(settings::read(&project.join(PROJECT_FILE)).unwrap()),
            json!({ "mcpServers": { "a": { "command": "p" } }, "b": 1 })
        );
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn keeps_keys_out_of_the_projects_file() {
        let mut config = json!({
            "env": { "DATABASE_URL": "postgres://me:pw@host/db", "MODE": "fast", "API_KEY": "${MINE}" },
            "headers": { "Authorization": "Bearer abc" },
        });
        let taken = take_keys("my-db", &mut config);
        assert_eq!(
            taken,
            [
                (
                    "MCP_MY_DB_DATABASE_URL".to_owned(),
                    "postgres://me:pw@host/db".to_owned()
                ),
                (
                    "MCP_MY_DB_AUTHORIZATION".to_owned(),
                    "Bearer abc".to_owned()
                ),
            ]
        );
        assert_eq!(config["env"]["MODE"], "fast");
        assert_eq!(config["env"]["API_KEY"], "${MINE}");
        assert_eq!(
            names_in(&config.to_string()),
            ["MCP_MY_DB_DATABASE_URL", "MCP_MY_DB_AUTHORIZATION"]
        );
    }
}
