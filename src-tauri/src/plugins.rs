//! Claude Code's plugins: what's installed, what the marketplaces offer and what a plugin would add.

use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Component, Path, PathBuf},
    process::Command,
    sync::{
        Mutex, PoisonError,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha1::{Digest, Sha1};
use tauri::{AppHandle, Manager, State};

use crate::{
    claude_settings as settings,
    instructions::config_folder,
    skill_files,
    skill_import::{
        Entry, Fetched, Fetcher, ImportError, SKILL_FILE, can_run, encode, failed, fetch_all,
        is_safe, runs, text_of,
    },
    skills::same_folder,
    stoppable::{Commands, End, Pipe},
};

const MANIFEST: &str = ".claude-plugin/plugin.json";
const LIMIT: Duration = Duration::from_secs(240);
const MAX_READ: usize = 300;
const MAX_READ_BYTES: u64 = 6 * 1024 * 1024;
const MAX_FILE: u64 = 1024 * 1024;
/// Claude Code's own marks in the copy it keeps.
const MARKS: [&str; 2] = [".in_use", ".orphaned_at"];

type Json = Map<String, Value>;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    User,
    Project,
    Local,
}

impl Scope {
    fn name(self) -> &'static str {
        match self {
            Scope::User => "user",
            Scope::Project => "project",
            Scope::Local => "local",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Skill,
    Command,
    Agent,
    Hook,
    Connector,
    Language,
    Plugin,
    /// Something this doesn't know, by its name in the manifest.
    Other,
}

/// One thing a plugin brings.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Part {
    kind: Kind,
    name: String,
    /// What it runs, or where it connects to.
    about: Option<String>,
    file: Option<String>,
    runs: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    id: String,
    about: String,
    scope: Scope,
    enabled: bool,
    /// Where turning it on or off counts here.
    switch: Scope,
    version: Option<String>,
    /// The version there is now, when that's another one.
    newer: Option<String>,
    parts: Vec<Part>,
    /// Its files are gone from this computer.
    missing: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Offered {
    id: String,
    about: String,
    author: Option<String>,
    category: Option<String>,
    homepage: Option<String>,
    /// Known without fetching anything only when the marketplace has its files.
    parts: Option<Vec<Part>>,
    /// It's installed by running a command, which isn't done from here.
    by_command: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    name: String,
    owner: Option<String>,
    from: String,
    checked: Option<String>,
    /// Its list can't be read.
    broken: bool,
    /// Installed from it in any project. They go when it goes.
    plugins: Vec<String>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Plugins {
    installed: Vec<Installed>,
    offered: Vec<Offered>,
    sources: Vec<Source>,
}

#[derive(Debug, Clone, PartialEq)]
enum Place {
    Disk(PathBuf),
    GitHub {
        repo: String,
        path: String,
        at: String,
        pinned: bool,
    },
    Elsewhere(String),
    Command,
}

struct Market {
    name: String,
    folder: PathBuf,
    about: Json,
    known: Value,
}

#[tauri::command(async)]
pub fn list_plugins(folder: Option<PathBuf>, app: AppHandle) -> Result<Plugins, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    if let Some(folder) = folder.as_ref().filter(|folder| !folder.is_dir()) {
        return Err(format!("{} isn't there anymore.", folder.display()));
    }
    Ok(find(&config_folder(&home), folder.as_deref()))
}

fn find(config: &Path, folder: Option<&Path>) -> Plugins {
    let markets = markets(config);
    let entries: BTreeMap<String, (&Market, &Value)> = markets
        .iter()
        .flat_map(|market| {
            let plugins = market.about.get("plugins").and_then(Value::as_array);
            let named = move |entry| Some((id_of(entry, market)?, (market, entry)));
            plugins.into_iter().flatten().filter_map(named)
        })
        .collect();
    let mut installed = Vec::new();
    for (id, install) in installs(config, folder) {
        let place = PathBuf::from(text(&install, "installPath").unwrap_or_default());
        let entry = entries.get(&id);
        let manifest = manifest(&place);
        let (enabled, switch) = switch(config, folder, &id, scope_of(&install));
        installed.push(Installed {
            about: text(&manifest, "description")
                .or_else(|| entry.and_then(|(_, entry)| text(entry, "description")))
                .unwrap_or_default(),
            scope: scope_of(&install),
            enabled,
            switch,
            version: text(&install, "version").filter(|version| version != "unknown"),
            newer: entry.and_then(|(market, entry)| newer(&install, market, entry)),
            parts: parts_on_disk(&place, entry.map(|(_, entry)| *entry)),
            missing: !place.is_dir(),
            id,
        });
    }
    let offered = entries
        .iter()
        .filter(|(id, _)| !installed.iter().any(|one| one.id == **id))
        .map(|(id, (market, entry))| {
            let place = place_of(market, entry);
            Offered {
                id: id.clone(),
                about: text(entry, "description").unwrap_or_default(),
                author: text(&entry["author"], "name"),
                category: text(entry, "category"),
                homepage: text(entry, "homepage"),
                by_command: place == Place::Command,
                parts: match &place {
                    Place::Disk(place) => Some(parts_on_disk(place, Some(entry))),
                    _ => None,
                },
            }
        })
        .collect();
    let everywhere = all_installs(config);
    let sources = markets.iter().map(|market| {
        let source = &market.known["source"];
        let from = ["repo", "url", "path"]
            .into_iter()
            .find_map(|key| text(source, key));
        Source {
            name: market.name.clone(),
            owner: market
                .about
                .get("owner")
                .and_then(|owner| text(owner, "name")),
            from: from.unwrap_or_default(),
            checked: text(&market.known, "lastUpdated"),
            broken: !market.about.contains_key("plugins"),
            plugins: everywhere
                .keys()
                .filter_map(|id| id.strip_suffix(&format!("@{}", market.name)))
                .map(str::to_owned)
                .collect(),
        }
    });
    Plugins {
        sources: sources.collect(),
        offered,
        installed,
    }
}

fn text(from: &Value, key: &str) -> Option<String> {
    from[key].as_str().map(str::to_owned)
}

fn id_of(entry: &Value, market: &Market) -> Option<String> {
    let id = format!("{}@{}", entry["name"].as_str()?, market.name);
    is_id(&id).then_some(id)
}

/// Nothing that Claude Code could take for one of its options.
fn is_id(id: &str) -> bool {
    let is_name = |name: &str| {
        !name.is_empty()
            && !name.starts_with('-')
            && name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
    };
    id.split_once('@')
        .is_some_and(|(name, market)| is_name(name) && is_name(market))
}

fn markets(config: &Path) -> Vec<Market> {
    let known = settings::read(&config.join("plugins/known_marketplaces.json"));
    let read = |(name, known): (String, Value)| {
        let folder = PathBuf::from(text(&known, "installLocation")?);
        let list = match folder.is_file() {
            true => folder.clone(),
            false => folder.join(".claude-plugin/marketplace.json"),
        };
        Some(Market {
            about: settings::read(&list).unwrap_or_default(),
            name,
            folder,
            known,
        })
    };
    known
        .unwrap_or_default()
        .into_iter()
        .filter_map(read)
        .collect()
}

fn all_installs(config: &Path) -> Json {
    settings::read(&config.join("plugins/installed_plugins.json"))
        .and_then(|mut found| found.remove("plugins"))
        .and_then(|found| found.as_object().cloned())
        .unwrap_or_default()
}

/// Those that count in this folder. The nearest place comes first when there are several.
fn installs(config: &Path, folder: Option<&Path>) -> Vec<(String, Value)> {
    let here = |install: &Value| {
        let project = install["projectPath"].as_str().map(Path::new);
        install["scope"] == "user"
            || matches!((project, folder), (Some(project), Some(folder)) if same_folder(project, folder))
    };
    let nearest = |(id, installs): (String, Value)| {
        let mut found: Vec<Value> = installs
            .as_array()?
            .iter()
            .filter(|one| here(one))
            .cloned()
            .collect();
        found.sort_by_key(|install| match scope_of(install) {
            Scope::Local => 0,
            Scope::Project => 1,
            Scope::User => 2,
        });
        (is_id(&id) && !found.is_empty()).then(|| (id, found.remove(0)))
    };
    all_installs(config)
        .into_iter()
        .filter_map(nearest)
        .collect()
}

fn scope_of(install: &Value) -> Scope {
    match install["scope"].as_str() {
        Some("local") => Scope::Local,
        Some("project") => Scope::Project,
        _ => Scope::User,
    }
}

/// Whether it's on, and where that is decided. What's off only for you stays out of the shared file.
fn switch(config: &Path, folder: Option<&Path>, id: &str, installed: Scope) -> (bool, Scope) {
    let files = settings::files(config, folder);
    let said = files.iter().enumerate().rev().find_map(|(index, file)| {
        let settings = settings::read(file)?;
        Some((index, settings.get("enabledPlugins")?.get(id)?.as_bool()?))
    });
    let scope = match (said, installed) {
        (Some((0, _)), _) | (None, Scope::User) => Scope::User,
        _ => Scope::Local,
    };
    (said.is_some_and(|(_, on)| on), scope)
}

fn manifest(plugin: &Path) -> Value {
    settings::read(&plugin.join(MANIFEST)).map_or(Value::Null, Value::Object)
}

/// Inside `root`, whatever the text says.
fn inside(root: &Path, path: &str) -> Option<PathBuf> {
    let path = Path::new(path);
    let stays = path
        .components()
        .all(|part| matches!(part, Component::Normal(_) | Component::CurDir));
    stays.then(|| {
        root.join(
            path.components()
                .filter(|part| *part != Component::CurDir)
                .collect::<PathBuf>(),
        )
    })
}

fn github_repo(url: &str) -> Option<String> {
    let rest = [
        "https://github.com/",
        "git@github.com:",
        "ssh://git@github.com/",
    ]
    .iter()
    .find_map(|start| url.strip_prefix(start))?;
    let rest = rest.trim_end_matches('/').trim_end_matches(".git");
    let is_part = |part: &str| {
        !part.is_empty()
            && part
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
    };
    let (owner, name) = rest.split_once('/')?;
    (is_part(owner) && is_part(name)).then(|| rest.to_owned())
}

fn place_of(market: &Market, entry: &Value) -> Place {
    let source = &entry["source"];
    if let Some(path) = source.as_str() {
        let root = market
            .about
            .get("metadata")
            .and_then(|about| text(about, "pluginRoot"));
        let path = match root {
            Some(root) if !path.starts_with("./") => format!("{root}/{path}"),
            _ => path.to_owned(),
        };
        return inside(&market.folder, &path).map_or(Place::Elsewhere(path), Place::Disk);
    }
    if source["source"] == "command" || source.get("headersHelper").is_some() {
        return Place::Command;
    }
    let url = text(source, "repo")
        .filter(|_| source["source"] == "github")
        .map(|repo| format!("https://github.com/{repo}"))
        .or_else(|| text(source, "url"))
        .unwrap_or_default();
    let path = text(source, "path").unwrap_or_default();
    let path = path.trim_start_matches("./").trim_matches('/').to_owned();
    let sha = text(source, "sha");
    match github_repo(&url) {
        Some(repo) if path.is_empty() || is_safe(&path) => Place::GitHub {
            repo,
            path,
            pinned: sha.is_some(),
            at: sha.or_else(|| text(source, "ref")).unwrap_or("HEAD".into()),
        },
        _ => Place::Elsewhere(url),
    }
}

fn newer(install: &Value, market: &Market, entry: &Value) -> Option<String> {
    let have = text(install, "version");
    let offered = text(entry, "version");
    match place_of(market, entry) {
        Place::Disk(folder) => match text(&manifest(&folder), "version").or(offered) {
            Some(version) => (Some(&version) != have.as_ref()).then_some(version),
            None => {
                let mine = Files::on_disk(Path::new(install["installPath"].as_str()?)).ok()?;
                let theirs = Files::on_disk(&folder).ok()?;
                let differing = mine.differing(&theirs);
                (!differing.is_empty()).then(|| theirs.print_of(&differing))
            }
        },
        Place::GitHub {
            at, pinned: true, ..
        } => {
            let is_new = text(install, "gitCommitSha").is_some_and(|sha| sha != at);
            (is_new && (offered.is_none() || offered != have)).then(|| offered.unwrap_or(at))
        }
        _ => None,
    }
}

/// The files of a plugin, wherever they are.
struct Files {
    from: From,
    all: Vec<(Entry, Option<String>)>,
}

enum From {
    Disk(PathBuf),
    GitHub {
        repo: String,
        path: String,
        commit: String,
    },
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn blob(bytes: &[u8]) -> String {
    let mut hash = Sha1::new();
    hash.update(format!("blob {}\0", bytes.len()));
    hash.update(bytes);
    hex(&hash.finalize())
}

/// Git on Windows may have changed how the lines end.
fn plain(bytes: &[u8]) -> Vec<u8> {
    match text_of(bytes) {
        Some(text) => text.into_bytes(),
        None => bytes.to_vec(),
    }
}

impl Files {
    fn on_disk(folder: &Path) -> Result<Self, ImportError> {
        let entries = skill_files::list(folder)?.into_iter();
        let is_mark =
            |entry: &Entry| MARKS.contains(&entry.path.split('/').next().unwrap_or_default());
        Ok(Self {
            from: From::Disk(folder.to_owned()),
            all: entries
                .filter(|entry| !is_mark(entry))
                .map(|entry| (entry, None))
                .collect(),
        })
    }

    fn at(place: &Place) -> Result<Self, ImportError> {
        let (repo, path, at, pinned) = match place {
            Place::Disk(folder) => return Self::on_disk(folder),
            Place::GitHub {
                repo,
                path,
                at,
                pinned,
            } => (repo, path, at, *pinned),
            Place::Elsewhere(url) => {
                return Err(failed(format!(
                    "Tenhand can only look inside plugins on GitHub. This one is at {url}."
                )));
            }
            Place::Command => return Err(failed("It's installed by running a command.")),
        };
        let fetcher = Fetcher::for_github(repo);
        let commit = if pinned {
            at.clone()
        } else {
            fetcher.commit(repo, at)?
        };
        let tree = match path.as_str() {
            "" => commit.clone(),
            _ => format!("{commit}:{}", encode(path)),
        };
        let found = fetcher.api(&format!("repos/{repo}/git/trees/{tree}?recursive=1"))?;
        if found["truncated"] == true {
            return Err(failed("It has too many files to look through."));
        }
        let entries = found["tree"].as_array().into_iter().flatten();
        let read = |entry: &Value| {
            let path = text(entry, "path")?;
            let special = entry["type"] != "blob" || entry["mode"] == "120000";
            (entry["type"] != "tree").then(|| {
                let entry_ = Entry {
                    path,
                    size: entry["size"].as_u64().unwrap_or(0),
                    executable: entry["mode"] == "100755",
                    special,
                };
                (entry_, text(entry, "sha"))
            })
        };
        Ok(Self {
            all: entries.filter_map(read).collect(),
            from: From::GitHub {
                repo: repo.clone(),
                path: path.clone(),
                commit,
            },
        })
    }

    fn names(&self) -> Vec<&str> {
        let files = self.all.iter().filter(|(entry, _)| !entry.special);
        files.map(|(entry, _)| entry.path.as_str()).collect()
    }

    fn entry(&self, name: &str) -> Option<&Entry> {
        self.all
            .iter()
            .map(|(entry, _)| entry)
            .find(|entry| entry.path == name)
    }

    fn read(&self, names: &[&str]) -> Result<Vec<Fetched>, ImportError> {
        let wanted: BTreeSet<&str> = names.iter().copied().collect();
        let entries = self.all.iter().map(|(entry, _)| entry);
        let entries =
            entries.filter(|entry| !entry.special && wanted.contains(entry.path.as_str()));
        match &self.from {
            From::Disk(folder) => entries
                .map(|entry| {
                    let bytes = fs::read(folder.join(&entry.path)).map_err(|error| {
                        failed(format!("Couldn't read {}: {error}", entry.path))
                    })?;
                    Ok((entry.path.clone(), bytes, entry.executable))
                })
                .collect(),
            From::GitHub { repo, path, commit } => {
                let entries: Vec<Entry> = entries
                    .map(|entry| Entry {
                        path: match path.as_str() {
                            "" => entry.path.clone(),
                            _ => format!("{path}/{}", entry.path),
                        },
                        ..entry.clone()
                    })
                    .collect();
                fetch_all(
                    &Fetcher::for_github(repo),
                    &format!("{repo}/{commit}"),
                    path,
                    &entries,
                )
            }
        }
    }

    /// Only for files on this computer, or those GitHub gave the prints of.
    fn is_same(&self, name: &str, bytes: &[u8]) -> bool {
        let print = self
            .all
            .iter()
            .find(|(entry, _)| entry.path == name)
            .and_then(|(_, print)| print.clone());
        match (&self.from, print) {
            (_, Some(print)) => blob(bytes) == print || blob(&plain(bytes)) == print,
            (From::Disk(folder), None) => {
                fs::read(folder.join(name)).is_ok_and(|theirs| plain(&theirs) == plain(bytes))
            }
            _ => false,
        }
    }

    /// Stands in for a version when there is none, so skipping one doesn't skip the next.
    fn print_of(&self, names: &[String]) -> String {
        let mut hash = Sha1::new();
        for name in names {
            hash.update(name);
            if let From::Disk(folder) = &self.from {
                hash.update(fs::read(folder.join(name)).unwrap_or_default());
            }
        }
        format!("files-{}", hex(&hash.finalize()))
    }

    /// What changes when `theirs` takes the place of this copy on disk.
    fn differing(&self, theirs: &Files) -> Vec<String> {
        let From::Disk(folder) = &self.from else {
            return Vec::new();
        };
        let (mine, new): (BTreeSet<&str>, BTreeSet<&str>) = (
            self.names().into_iter().collect(),
            theirs.names().into_iter().collect(),
        );
        let differs = |name: &&&str| {
            !(mine.contains(**name)
                && new.contains(**name)
                && fs::read(folder.join(name)).is_ok_and(|bytes| theirs.is_same(name, &bytes)))
        };
        mine.union(&new)
            .filter(differs)
            .map(|name| name.to_string())
            .collect()
    }
}

fn parts_on_disk(folder: &Path, entry: Option<&Value>) -> Vec<Part> {
    let Ok(files) = Files::on_disk(folder) else {
        return Vec::new();
    };
    let read = |name: &str| fs::read(folder.join(name)).ok();
    parts(&files.names(), &read, entry.unwrap_or(&Value::Null))
}

/// Keys that only describe a plugin, or are read below.
const ABOUT_IT: [&str; 26] = [
    "$schema",
    "name",
    "displayName",
    "description",
    "version",
    "author",
    "homepage",
    "repository",
    "license",
    "keywords",
    "category",
    "tags",
    "source",
    "strict",
    "types",
    "userConfig",
    "icon",
    "skills",
    "commands",
    "agents",
    "hooks",
    "mcpServers",
    "lspServers",
    "dependencies",
    "id",
    "relevance",
];

/// Where a plugin's settings can be besides the manifest.
fn setup_files(names: &[&str], manifest: &Value, entry: &Value) -> Vec<String> {
    let mut found: Vec<String> = ["hooks/hooks.json", ".mcp.json", ".lsp.json"]
        .map(str::to_owned)
        .into();
    for key in ["hooks", "mcpServers", "lspServers"] {
        for value in declared(manifest, entry, key) {
            found.extend(value.as_str().map(tidy));
        }
    }
    found.retain(|file| names.contains(&file.as_str()));
    found.sort();
    found.dedup();
    found
}

fn tidy(path: &str) -> String {
    path.replace('\\', "/")
        .trim_start_matches("./")
        .trim_matches('/')
        .to_owned()
}

/// Both the plugin and its marketplace can say what's in it.
fn declared<'a>(manifest: &'a Value, entry: &'a Value, key: &str) -> Vec<&'a Value> {
    let said = [&manifest[key], &entry[key]].into_iter();
    said.flat_map(|value| match value {
        Value::Null => Vec::new(),
        Value::Array(many) => many.iter().collect(),
        one => vec![one],
    })
    .collect()
}

fn parts(names: &[&str], read: &dyn Fn(&str) -> Option<Vec<u8>>, entry: &Value) -> Vec<Part> {
    let json = |file: &str| -> Value {
        read(file)
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    };
    let manifest = json(MANIFEST);
    let mut found: Vec<Part> = Vec::new();
    let last = |path: &str| path.rsplit('/').next().unwrap_or(path).to_owned();
    let paths = |key: &str| -> Vec<String> {
        let mut paths = vec![key.to_owned()];
        paths.extend(
            declared(&manifest, entry, key)
                .into_iter()
                .filter_map(Value::as_str)
                .map(tidy),
        );
        paths
    };
    let under = |folder: &str| -> Vec<&str> {
        let start = format!("{folder}/");
        names
            .iter()
            .copied()
            .filter(|name| folder.is_empty() || name.starts_with(&start))
            .collect()
    };
    let mut seen = BTreeSet::new();
    let mut add = |kind, name: String, file: &str| {
        if seen.insert(file.to_owned()) {
            found.push(Part {
                kind,
                name,
                about: None,
                file: Some(file.to_owned()),
                runs: false,
            });
        }
    };

    for folder in paths("skills") {
        for file in under(&folder) {
            let Some(skill) = file
                .strip_suffix(SKILL_FILE)
                .map(|skill| skill.trim_end_matches('/'))
            else {
                continue;
            };
            let rest = skill[folder.len()..].trim_start_matches('/');
            if !rest.contains('/') && !(skill.is_empty() && !folder.is_empty()) {
                let name = if skill.is_empty() {
                    text(&manifest, "name").unwrap_or("skill".into())
                } else {
                    last(skill)
                };
                add(Kind::Skill, name, file);
            }
        }
    }
    let is_text = |file: &&str| file.to_lowercase().ends_with(".md") && last(file) != SKILL_FILE;
    for (key, kind) in [("commands", Kind::Command), ("agents", Kind::Agent)] {
        for path in paths(key) {
            let files = match names.contains(&path.as_str()) {
                true => names.iter().copied().filter(|name| *name == path).collect(),
                false => under(&path),
            };
            for file in files.iter().filter(|file| is_text(file)) {
                let stem = last(file);
                add(kind, stem[..stem.len() - 3].to_owned(), file);
            }
        }
    }
    if !found.iter().any(|part| part.kind == Kind::Skill) && names.contains(&SKILL_FILE) {
        found.push(Part {
            kind: Kind::Skill,
            name: text(&manifest, "name")
                .or_else(|| text(entry, "name"))
                .unwrap_or("skill".into()),
            about: None,
            file: Some(SKILL_FILE.into()),
            runs: false,
        });
    }

    let mut setups: Vec<(Option<String>, Value)> = setup_files(names, &manifest, entry)
        .into_iter()
        .map(|file| (Some(file.clone()), json(&file)))
        .collect();
    for key in ["hooks", "mcpServers", "lspServers"] {
        for value in declared(&manifest, entry, key)
            .into_iter()
            .filter(|value| value.is_object())
        {
            let inner = value.get(key).unwrap_or(value).clone();
            setups.push((
                None,
                Value::Object([(key.to_owned(), inner)].into_iter().collect()),
            ));
        }
    }
    let mut known = BTreeSet::new();
    for (file, setup) in setups {
        let default = match file.as_deref() {
            Some(".mcp.json") => "mcpServers",
            Some(".lsp.json") => "lspServers",
            _ => "",
        };
        let bare = !default.is_empty() && setup.get(default).is_none();
        let of = |key: &str| -> Json {
            let value = if bare && key == default {
                Some(&setup)
            } else {
                setup.get(key)
            };
            value
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default()
        };
        for (event, groups) in of("hooks") {
            for group in groups.as_array().into_iter().flatten() {
                for hook in group["hooks"].as_array().into_iter().flatten() {
                    let about = ["command", "url", "prompt"]
                        .into_iter()
                        .find_map(|key| text(hook, key));
                    found.push(Part {
                        kind: Kind::Hook,
                        name: event.clone(),
                        about,
                        file: file.clone(),
                        runs: true,
                    });
                }
            }
        }
        for (key, kind) in [
            ("mcpServers", Kind::Connector),
            ("lspServers", Kind::Language),
        ] {
            for (name, server) in of(key) {
                if !known.insert((key, name.clone())) {
                    continue;
                }
                let args = server["args"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str);
                let command = text(&server, "command")
                    .map(|command| args.fold(command, |line, arg| format!("{line} {arg}")));
                found.push(Part {
                    kind,
                    name,
                    runs: command.is_some(),
                    about: command.or_else(|| text(&server, "url")),
                    file: file.clone(),
                });
            }
        }
    }
    for needed in declared(&manifest, entry, "dependencies") {
        if let Some(name) = needed
            .as_str()
            .map(str::to_owned)
            .or_else(|| text(needed, "name"))
        {
            found.push(plain_part(Kind::Plugin, name));
        }
    }
    let keys = [&manifest, entry]
        .into_iter()
        .filter_map(Value::as_object)
        .flat_map(Map::keys);
    let others: BTreeSet<&String> = keys
        .filter(|key| !ABOUT_IT.contains(&key.as_str()))
        .collect();
    found.extend(
        others
            .into_iter()
            .map(|key| plain_part(Kind::Other, key.clone())),
    );
    found
}

fn plain_part(kind: Kind, name: String) -> Part {
    Part {
        kind,
        name,
        about: None,
        file: None,
        runs: false,
    }
}

#[derive(Debug, PartialEq, Serialize)]
pub struct LookedAt {
    name: String,
    size: u64,
    runs: bool,
    text: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Change {
    name: String,
    runs: bool,
    before: Option<String>,
    after: Option<String>,
    gone: bool,
    yours: bool,
}

#[derive(Debug, Serialize)]
pub struct Look {
    /// The commit it's at, when that's known.
    commit: Option<String>,
    from: String,
    url: Option<String>,
    parts: Vec<Part>,
    files: Vec<LookedAt>,
    /// Worth reading, but there was too much of it.
    unread: Vec<String>,
    /// Pictures, tests' data and the like.
    others: usize,
    /// Against what's installed, when asked for.
    changes: Vec<Change>,
}

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Which {
    Offered,
    Installed,
    /// What changes against the installed one.
    Update,
}

#[tauri::command(async)]
pub fn look_in_plugin(
    id: String,
    folder: Option<PathBuf>,
    which: Which,
    app: AppHandle,
) -> Result<Look, ImportError> {
    let home = app
        .path()
        .home_dir()
        .map_err(|error| failed(error.to_string()))?;
    let config = config_folder(&home);
    let mine = || {
        let mut installs = installs(&config, folder.as_deref()).into_iter();
        let (_, install) = installs
            .find(|(one, _)| *one == id)
            .ok_or_else(|| failed("It isn't installed here anymore."))?;
        Files::on_disk(Path::new(
            &text(&install, "installPath").unwrap_or_default(),
        ))
    };
    let markets = markets(&config);
    let found = entry_of(&markets, &id);
    if which == Which::Installed {
        let mut look = look_through(&mine()?, found.map_or(&Value::Null, |(_, entry)| entry))?;
        look.from = id.rsplit('@').next().unwrap_or_default().to_owned();
        return Ok(look);
    }
    let (market, entry) =
        found.ok_or_else(|| failed("None of your marketplaces has it anymore."))?;
    let theirs = Files::at(&place_of(market, entry))?;
    let mut look = match which {
        Which::Update => compare(&mine()?, &theirs)?,
        _ => look_through(&theirs, entry)?,
    };
    (look.from, look.commit, look.url) = match &theirs.from {
        From::GitHub { repo, path, commit } => (
            repo.clone(),
            Some(commit.clone()),
            Some(format!(
                "https://github.com/{repo}/tree/{commit}/{}",
                encode(path)
            )),
        ),
        From::Disk(_) => (market.name.clone(), None, text(entry, "homepage")),
    };
    Ok(look)
}

fn entry_of<'a>(markets: &'a [Market], id: &str) -> Option<(&'a Market, &'a Value)> {
    markets.iter().find_map(|market| {
        let mut plugins = market.about.get("plugins")?.as_array()?.iter();
        let entry = plugins.find(|entry| id_of(entry, market).as_deref() == Some(id))?;
        Some((market, entry))
    })
}

/// What fits, in the order it was asked for, and what doesn't.
fn fitting<'a>(files: &Files, names: Vec<&'a str>) -> (Vec<&'a str>, Vec<String>) {
    let mut room = MAX_READ_BYTES;
    let (mut taken, mut left) = (Vec::new(), Vec::new());
    for name in names {
        let size = files.entry(name).map_or(0, |entry| entry.size);
        if taken.len() < MAX_READ && size <= MAX_FILE.min(room) {
            room -= size;
            taken.push(name);
        } else {
            left.push(name.to_owned());
        }
    }
    (taken, left)
}

fn look_through(files: &Files, entry: &Value) -> Result<Look, ImportError> {
    let names = files.names();
    let manifest = files.read(&[MANIFEST])?;
    let about = manifest
        .first()
        .and_then(|file| serde_json::from_slice(&file.1).ok())
        .unwrap_or_default();
    let mut setup = setup_files(&names, &about, entry);
    setup.push(MANIFEST.into());
    let setup: Vec<&str> = setup.iter().map(String::as_str).collect();
    let mut read: Vec<Fetched> = files.read(&setup)?;
    let bytes = |name: &str| {
        read.iter()
            .find(|file| file.0 == name)
            .map(|file| file.1.clone())
    };
    let parts = parts(&names, &bytes, entry);

    let can_run = |name: &&str| {
        files
            .entry(name)
            .is_some_and(|entry| can_run(name, entry.executable))
    };
    let mut wanted: Vec<&str> = names.iter().copied().filter(can_run).collect();
    wanted.extend(parts.iter().filter_map(|part| part.file.as_deref()));
    // What a skill points to is read by Claude just the same.
    let skills: Vec<&str> = parts
        .iter()
        .filter(|part| part.kind == Kind::Skill)
        .filter_map(|part| part.file.as_deref()?.strip_suffix(SKILL_FILE))
        .filter(|folder| !folder.is_empty())
        .collect();
    let is_read = |name: &&str| {
        name.to_lowercase().ends_with(".md") && skills.iter().any(|skill| name.starts_with(skill))
    };
    wanted.extend(names.iter().copied().filter(is_read));
    let mut seen: BTreeSet<&str> = setup.iter().copied().collect();
    wanted.retain(|name| seen.insert(name));
    let (taken, unread) = fitting(files, wanted);
    read.extend(files.read(&taken)?);
    let others = names.len() - read.len() - unread.len();
    let mut looked: Vec<LookedAt> = read
        .iter()
        .map(|file| LookedAt {
            name: file.0.clone(),
            size: file.1.len() as u64,
            runs: runs(file),
            text: text_of(&file.1),
        })
        .collect();
    looked.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(Look {
        files: looked,
        parts,
        unread,
        others,
        commit: None,
        from: String::new(),
        url: None,
        changes: Vec::new(),
    })
}

fn compare(mine: &Files, theirs: &Files) -> Result<Look, ImportError> {
    let differing = mine.differing(theirs);
    let runs_there = |name: &str| {
        let entry = theirs.entry(name).or_else(|| mine.entry(name));
        entry.is_some_and(|entry| can_run(name, entry.executable))
    };
    let mut wanted: Vec<&str> = differing.iter().map(String::as_str).collect();
    wanted.sort_by_key(|name| {
        (
            !runs_there(name),
            !name.ends_with(".md") && !name.ends_with(".json"),
        )
    });
    let (taken, unread) = fitting(theirs, wanted);
    let after: BTreeMap<String, Fetched> = theirs
        .read(&taken)?
        .into_iter()
        .map(|file| (file.0.clone(), file))
        .collect();
    let kept: Vec<&str> = taken
        .iter()
        .copied()
        .filter(|name| mine.entry(name).is_some_and(|entry| entry.size <= MAX_FILE))
        .collect();
    let before: BTreeMap<String, Fetched> = mine
        .read(&kept)?
        .into_iter()
        .map(|file| (file.0.clone(), file))
        .collect();
    let changes = taken.iter().map(|name| {
        let (before, after) = (before.get(*name), after.get(*name));
        Change {
            name: name.to_string(),
            runs: runs_there(name) || after.is_some_and(runs),
            before: before.and_then(|file| text_of(&file.1)),
            gone: after.is_none(),
            after: after.and_then(|file| text_of(&file.1)),
            yours: false,
        }
    });
    Ok(Look {
        changes: changes.collect(),
        unread,
        parts: Vec::new(),
        files: Vec::new(),
        others: 0,
        commit: None,
        from: String::new(),
        url: None,
    })
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Ask {
    Install { id: String, scope: Scope },
    Remove { id: String, scope: Scope },
    Turn { id: String, scope: Scope, on: bool },
    Update { id: String, scope: Scope },
    AddSource { from: String },
    RemoveSource { name: String },
    CheckSource { name: String },
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Done {
    /// The commit that's installed now.
    commit: Option<String>,
    source: Option<String>,
    up_to_date: bool,
}

/// Claude Code does the changing, one at a time, as its files would get mixed up otherwise.
#[tauri::command(async)]
pub fn change_plugins(
    folder: Option<PathBuf>,
    ask: Ask,
    app: AppHandle,
    commands: State<'_, Commands>,
) -> Result<Done, String> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(PoisonError::into_inner);
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    carry_out(
        &commands,
        &config_folder(&home),
        folder.as_deref(),
        &home,
        &ask,
    )
}

fn carry_out(
    commands: &Commands,
    config: &Path,
    folder: Option<&Path>,
    home: &Path,
    ask: &Ask,
) -> Result<Done, String> {
    let at = folder.unwrap_or(home);
    let mut done = run(commands, at, &args(ask)?)?;
    if let Ask::Install { id, scope } = ask {
        // It may have been turned off here before it was removed.
        let (on, switch) = switch(config, folder, id, *scope);
        if !on {
            let id = id.clone();
            let turn = Ask::Turn {
                id,
                scope: switch,
                on: true,
            };
            run(commands, at, &args(&turn)?)?;
        }
    }
    if let Ask::Install { id, .. } | Ask::Update { id, .. } = ask {
        let install = installs(config, folder)
            .into_iter()
            .find(|(one, _)| one == id);
        done.commit = install.and_then(|(_, install)| text(&install, "gitCommitSha"));
    }
    Ok(done)
}

fn args(ask: &Ask) -> Result<Vec<String>, String> {
    let named = |id: &String| match is_id(id) {
        true => Ok(id.clone()),
        false => Err("That isn't the name of a plugin.".to_string()),
    };
    let source = |name: &String| named(&format!("x@{name}")).map(|_| name.clone());
    let words: Vec<String> = match ask {
        Ask::Install { id, scope } => vec![
            "install".into(),
            named(id)?,
            "--scope".into(),
            scope.name().into(),
        ],
        Ask::Remove { id, scope } => vec![
            "uninstall".into(),
            named(id)?,
            "--keep-data".into(),
            "--scope".into(),
            scope.name().into(),
        ],
        Ask::Turn { id, scope, on } => vec![
            if *on { "enable" } else { "disable" }.into(),
            named(id)?,
            "--scope".into(),
            scope.name().into(),
        ],
        Ask::Update { id, scope } => vec![
            "update".into(),
            named(id)?,
            "--scope".into(),
            scope.name().into(),
        ],
        Ask::AddSource { from } => {
            let from = from.trim();
            if from.is_empty() || from.starts_with('-') || from.chars().any(char::is_control) {
                return Err("That isn't a GitHub name or an address.".into());
            }
            vec!["marketplace".into(), "add".into(), from.into()]
        }
        Ask::RemoveSource { name } => vec!["marketplace".into(), "remove".into(), source(name)?],
        Ask::CheckSource { name } => vec!["marketplace".into(), "update".into(), source(name)?],
    };
    Ok(words)
}

fn run(commands: &Commands, folder: &Path, args: &[String]) -> Result<Done, String> {
    static NEXT: AtomicUsize = AtomicUsize::new(1);
    let mut command = Command::new("claude.exe");
    command
        .arg("plugin")
        .args(args)
        .arg("--json")
        .current_dir(folder);
    command.env("GIT_TERMINAL_PROMPT", "0");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let said = Mutex::new((String::new(), String::new()));
    let id = format!("plugin-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let end = commands.run_with(&id, command, Some(LIMIT), None, |pipe, line| {
        let mut said = said.lock().unwrap_or_else(PoisonError::into_inner);
        let to = if pipe == Pipe::Output {
            &mut said.0
        } else {
            &mut said.1
        };
        to.push_str(&line);
        to.push('\n');
    })?;
    let (output, errors) = said.into_inner().unwrap_or_else(PoisonError::into_inner);
    match end {
        End::TimedOut => Err("Claude Code took too long, so it was stopped.".into()),
        End::Stopped => Err("It was stopped.".into()),
        End::Exited { .. } => answer(&output, &errors),
    }
}

fn answer(output: &str, errors: &str) -> Result<Done, String> {
    let said = output
        .lines()
        .rev()
        .find_map(|line| serde_json::from_str::<Json>(line).ok());
    let Some(said) = said.map(Value::Object) else {
        let last = errors.lines().rev().find(|line| !line.trim().is_empty());
        return Err(last
            .unwrap_or("Claude Code didn't say what happened.")
            .trim()
            .to_owned());
    };
    if said["outcome"] == "ok" {
        return Ok(Done {
            commit: None,
            source: text(&said, "marketplace"),
            up_to_date: said["updateOutcome"] == "up_to_date",
        });
    }
    if said.get("shownCommand").is_some() {
        return Err("It's installed by running a command. Do that in a terminal, where you can read it first.".into());
    }
    let message = text(&said, "message").unwrap_or_default();
    if said["command"] == "marketplace-add" && message.contains("not found") {
        return Err("There's nothing at that address, or you may not see it.".into());
    }
    let last = message.lines().rev().find(|line| !line.trim().is_empty());
    Err(last
        .unwrap_or("Claude Code couldn't do that.")
        .trim()
        .to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let root =
                std::env::temp_dir().join(format!("tenhand-plugins-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(&root).unwrap();
            Self(root)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn write(root: &Path, name: &str, text: &str) {
        let path = root.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    /// A marketplace with its files on disk, and one plugin installed from it.
    fn setup(name: &str) -> (TempDir, PathBuf, PathBuf) {
        let root = TempDir::new(name);
        let config = root.path().join("config");
        let project = root.path().join("project");
        let market = root.path().join("market");
        fs::create_dir_all(&project).unwrap();
        write(
            &market,
            ".claude-plugin/marketplace.json",
            &json!({"name": "shop", "owner": {"name": "Someone"}, "plugins": [
                {"name": "tidy", "source": "./plugins/tidy", "description": "Tidies"},
                {"name": "far", "source": {"source": "url", "url": "https://github.com/a/far.git", "sha": "abc"}},
                {"name": "ran", "source": {"source": "command", "command": "get-it"}},
                {"name": "-y", "source": "./plugins/tidy"},
            ]})
            .to_string(),
        );
        for place in [market.join("plugins/tidy"), config.join("cache/tidy")] {
            write(&place, MANIFEST, r#"{"name":"tidy","version":"1.0"}"#);
            write(&place, "skills/sweep/SKILL.md", "Sweep");
        }
        write(
            &config,
            "plugins/known_marketplaces.json",
            &json!({"shop": {"source": {"source": "github", "repo": "a/shop"}, "installLocation": market}})
                .to_string(),
        );
        write(
            &config,
            "plugins/installed_plugins.json",
            &json!({"version": 2, "plugins": {"tidy@shop": [{
                "scope": "project", "projectPath": project,
                "installPath": config.join("cache/tidy"), "version": "1.0"}]}})
            .to_string(),
        );
        write(
            &project,
            ".claude/settings.json",
            r#"{"enabledPlugins":{"tidy@shop":true}}"#,
        );
        (root, config, project)
    }

    #[test]
    fn lists_what_is_installed_here_and_what_is_offered() {
        let (_root, config, project) = setup("listed");
        let found = find(&config, Some(&project));
        assert_eq!(found.installed.len(), 1);
        let tidy = &found.installed[0];
        assert!(tidy.enabled && !tidy.missing);
        assert_eq!((tidy.scope, tidy.switch), (Scope::Project, Scope::Local));
        assert_eq!(tidy.newer, None);
        assert_eq!(tidy.parts[0].name, "sweep");
        let offered: Vec<_> = found
            .offered
            .iter()
            .map(|one| (one.id.as_str(), one.by_command, one.parts.is_some()))
            .collect();
        assert_eq!(
            offered,
            [("far@shop", false, false), ("ran@shop", true, false)]
        );
        assert_eq!(found.sources[0].from, "a/shop");

        let elsewhere = find(&config, None);
        assert!(elsewhere.installed.is_empty());
        assert_eq!(elsewhere.offered.len(), 3);
    }

    #[test]
    fn your_own_settings_win_over_the_shared_ones() {
        let (_root, config, project) = setup("yours");
        write(
            &project,
            ".claude/settings.local.json",
            r#"{"enabledPlugins":{"tidy@shop":false}}"#,
        );
        assert!(!find(&config, Some(&project)).installed[0].enabled);
    }

    #[test]
    fn a_new_version_is_noticed_and_compared() {
        let (root, config, project) = setup("newer");
        let theirs = root.path().join("market/plugins/tidy");
        write(&theirs, MANIFEST, r#"{"name":"tidy","version":"1.1"}"#);
        write(&theirs, "scripts/go.sh", "echo hi");
        write(&config.join("cache/tidy"), "old.md", "Old");
        write(&config.join("cache/tidy"), ".in_use/1", "");
        let found = find(&config, Some(&project));
        assert_eq!(found.installed[0].newer.as_deref(), Some("1.1"));

        let mine = Files::on_disk(&config.join("cache/tidy")).unwrap();
        let look = compare(&mine, &Files::on_disk(&theirs).unwrap()).unwrap();
        let changes: Vec<_> = look
            .changes
            .iter()
            .map(|one| (one.name.as_str(), one.runs, one.gone))
            .collect();
        assert_eq!(changes[0], ("scripts/go.sh", true, false));
        assert!(changes.contains(&("old.md", false, true)));
        assert_eq!(changes.len(), 3);
    }

    #[test]
    fn line_endings_are_no_difference() {
        let root = TempDir::new("endings");
        let (a, b) = (root.path().join("a"), root.path().join("b"));
        write(&a, "x.md", "one\r\ntwo\r\n");
        write(&b, "x.md", "one\ntwo\n");
        let (a, b) = (Files::on_disk(&a).unwrap(), Files::on_disk(&b).unwrap());
        assert!(a.differing(&b).is_empty());
    }

    #[test]
    fn finds_everything_a_plugin_brings() {
        let files = [
            (
                MANIFEST,
                r#"{"name":"all","commands":["./more/go.md"],"mcpServers":{"web":{"url":"https://x.dev"}},"monitors":"./m.json"}"#,
            ),
            ("skills/one/SKILL.md", ""),
            ("skills/one/deep/SKILL.md", ""),
            ("commands/a.md", ""),
            ("more/go.md", ""),
            ("agents/helper.md", ""),
            (
                "hooks/hooks.json",
                r#"{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node x.js"}]}]}}"#,
            ),
            (
                ".mcp.json",
                r#"{"db":{"command":"npx","args":["-y","db"]}}"#,
            ),
        ];
        let names: Vec<&str> = files.iter().map(|(name, _)| *name).collect();
        let read = |name: &str| {
            let file = files.iter().find(|(one, _)| *one == name)?;
            Some(file.1.as_bytes().to_vec())
        };
        let found = parts(&names, &read, &Value::Null);
        let said: Vec<_> = found
            .iter()
            .map(|part| {
                (
                    part.kind,
                    part.name.as_str(),
                    part.about.as_deref(),
                    part.runs,
                )
            })
            .collect();
        assert_eq!(
            said,
            [
                (Kind::Skill, "one", None, false),
                (Kind::Command, "a", None, false),
                (Kind::Command, "go", None, false),
                (Kind::Agent, "helper", None, false),
                (Kind::Connector, "db", Some("npx -y db"), true),
                (Kind::Hook, "Stop", Some("node x.js"), true),
                (Kind::Connector, "web", Some("https://x.dev"), false),
                (Kind::Other, "monitors", None, false),
            ]
        );
    }

    #[test]
    fn nothing_is_taken_for_an_option_or_leaves_its_folder() {
        for id in ["a@b", "a.b-c@d_e"] {
            assert!(is_id(id));
        }
        for id in ["a", "-y@b", "a@--scope", "a b@c", "@b", "a@b@c"] {
            assert!(!is_id(id), "{id}");
        }
        let from = "--scope=project".to_string();
        assert!(args(&Ask::AddSource { from }).is_err());
        assert_eq!(inside(Path::new("a"), "../b"), None);
        assert_eq!(inside(Path::new("a"), "C:/b"), None);
        assert_eq!(
            github_repo("https://github.com/a/b.git").as_deref(),
            Some("a/b")
        );
        assert_eq!(github_repo("https://github.com/a/b/c"), None);
        assert_eq!(github_repo("https://example.com/a/b"), None);
    }

    #[test]
    fn reads_what_claude_code_answers() {
        let done = answer("note\n{\"outcome\":\"ok\",\"marketplace\":\"shop\"}\n", "").unwrap();
        assert_eq!(done.source.as_deref(), Some("shop"));
        let failed = r#"{"outcome":"failed","message":"Plugin not there"}"#;
        assert_eq!(answer(failed, "").unwrap_err(), "Plugin not there");
        assert_eq!(answer("", "a\nbroke\n").unwrap_err(), "broke");
    }

    #[test]
    #[ignore = "needs CLAUDE_CONFIG_DIR set to a throwaway folder, and GitHub"]
    fn changes_go_through_claude_code() {
        let config = PathBuf::from(std::env::var("CLAUDE_CONFIG_DIR").unwrap());
        assert!(
            config.starts_with(std::env::temp_dir()),
            "not a throwaway one"
        );
        let root = TempDir::new("cli");
        let project = root.path().join("project");
        write(
            &project,
            ".claude/settings.local.json",
            r#"{"enabledPlugins":{"logo-design@logo-design-skill":false}}"#,
        );
        let commands = Commands::default();
        let ask = |ask: Ask| carry_out(&commands, &config, Some(&project), root.path(), &ask);
        let id = || "logo-design@logo-design-skill".to_string();
        let scope = Scope::Local;

        let from = "kaankiziltug/logo-design-skill".to_string();
        assert_eq!(
            ask(Ask::AddSource { from }).unwrap().source.as_deref(),
            Some("logo-design-skill")
        );
        let done = ask(Ask::Install { id: id(), scope }).unwrap();
        assert!(done.commit.is_some());
        let found = find(&config, Some(&project));
        assert!(found.installed[0].enabled && found.installed[0].newer.is_none());
        assert_eq!(found.sources[0].plugins, ["logo-design"]);
        ask(Ask::Turn {
            id: id(),
            scope,
            on: false,
        })
        .unwrap();
        assert!(!find(&config, Some(&project)).installed[0].enabled);
        assert!(ask(Ask::Update { id: id(), scope }).unwrap().up_to_date);
        ask(Ask::Remove { id: id(), scope }).unwrap();
        assert!(find(&config, Some(&project)).installed.is_empty());
        let name = || "logo-design-skill".to_string();
        ask(Ask::CheckSource { name: name() }).unwrap();
        ask(Ask::RemoveSource { name: name() }).unwrap();
        assert!(find(&config, None).sources.is_empty());
        let from = "nope/nothing-here-xyz".to_string();
        assert!(
            ask(Ask::AddSource { from })
                .unwrap_err()
                .starts_with("There's nothing")
        );
    }

    #[test]
    #[ignore = "reads this computer's own plugins and GitHub"]
    fn looks_at_the_real_ones() {
        let config = PathBuf::from(std::env::var("PLUGINS_FROM").unwrap());
        let folder = std::env::current_dir()
            .unwrap()
            .parent()
            .unwrap()
            .to_owned();
        let start = std::time::Instant::now();
        let found = find(&config, Some(&folder));
        println!("listed in {:?}", start.elapsed());
        for one in &found.installed {
            println!(
                "{} {:?} on={} v={:?} newer={:?} parts={}",
                one.id,
                one.scope,
                one.enabled,
                one.version,
                one.newer,
                one.parts.len()
            );
        }
        println!(
            "{} offered, {} sources",
            found.offered.len(),
            found.sources.len()
        );
        let markets = markets(&config);
        for name in std::env::var("LOOK_AT").unwrap().split(',') {
            let start = std::time::Instant::now();
            let (market, entry) = entry_of(&markets, name).unwrap();
            let look =
                Files::at(&place_of(market, entry)).and_then(|files| look_through(&files, entry));
            match look {
                Ok(look) => println!(
                    "{name}: {} parts, {} files, {} unread, {} others, {:?}",
                    look.parts.len(),
                    look.files.len(),
                    look.unread.len(),
                    look.others,
                    start.elapsed()
                ),
                Err(error) => println!("{name}: {error:?}"),
            }
        }
    }
}
