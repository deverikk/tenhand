//! Skills from a link or a file. What's read waits in memory, so nothing is written until it's added.

use std::{
    collections::HashSet,
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use crate::{
    db::Database, github_api::limited, github_auth, instructions::config_folder, skill_files,
    skill_sources, skills::check_name,
};

pub const SKILL_FILE: &str = "SKILL.md";
const MAX_FILES: usize = 300;
pub const MAX_FILE_BYTES: u64 = 10 * 1024 * 1024;
pub const MAX_BYTES: u64 = 20 * 1024 * 1024;
const FETCHERS: usize = 8;
/// A branch name can have slashes, which a link doesn't tell apart from folders.
const MAX_BRANCH_PARTS: usize = 5;
const RUNS: [&str; 34] = [
    "app", "bash", "bat", "cjs", "cmd", "com", "dll", "dylib", "exe", "fish", "go", "hta", "jar",
    "js", "lnk", "lua", "mjs", "msi", "php", "pl", "ps1", "psm1", "py", "pyw", "rb", "reg", "scr",
    "sh", "so", "ts", "vbs", "wasm", "wsf", "zsh",
];

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ImportError {
    /// The text isn't a link this can follow.
    BadLink,
    /// Not a folder, a .zip or a .md file.
    BadFile,
    Nothing,
    NoSkill,
    Offline,
    RateLimited {
        until: u64,
    },
    Failed {
        message: String,
    },
}

pub fn failed(message: impl Into<String>) -> ImportError {
    ImportError::Failed {
        message: message.into(),
    }
}

#[derive(Debug, PartialEq)]
enum Link {
    GitHub {
        owner: String,
        repo: String,
        /// The branch and the folder, in one.
        rest: Vec<String>,
    },
    File {
        url: String,
    },
}

/// Where one skill is.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Place {
    #[serde(rename_all = "camelCase")]
    GitHub {
        owner: String,
        repo: String,
        /// What the link follows, which `commit` was the newest of.
        branch: String,
        commit: String,
        path: String,
    },
    File {
        url: String,
    },
    /// On this computer: a folder, a .zip or a single file, and where in it.
    Disk {
        file: PathBuf,
        path: String,
    },
}

impl Place {
    pub fn version(&self) -> Option<String> {
        match self {
            Place::GitHub { commit, .. } => Some(commit.clone()),
            _ => None,
        }
    }

    pub fn url(&self) -> Option<String> {
        match self {
            Place::GitHub {
                owner,
                repo,
                commit,
                path,
                ..
            } => Some(format!(
                "https://github.com/{owner}/{repo}/tree/{commit}/{}",
                encode(path)
            )),
            Place::File { url } => Some(url.clone()),
            Place::Disk { .. } => None,
        }
    }
}

#[derive(Debug, PartialEq, Serialize)]
pub struct FoundSkill {
    name: String,
    place: Place,
    /// Whether any of its files can run.
    runs: bool,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Found {
    source: String,
    skills: Vec<FoundSkill>,
    /// False when the link had none and these are from a folder above it.
    inside: bool,
}

#[derive(Debug, Serialize)]
pub struct LookedAt {
    name: String,
    size: u64,
    runs: bool,
    /// Missing when it isn't text.
    text: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Look {
    id: u64,
    name: String,
    source: String,
    version: Option<String>,
    files: Vec<LookedAt>,
    /// Links to other places and nested repositories, which are left out.
    skipped: Vec<String>,
}

struct Waiting {
    id: u64,
    place: Place,
    source: String,
    files: Vec<(String, Vec<u8>)>,
}

/// The skill being looked at. There is one at a time.
#[derive(Default)]
pub struct Import(Mutex<Option<Waiting>>);

#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub path: String,
    pub size: u64,
    pub executable: bool,
    /// A link or a nested repository instead of a file.
    pub special: bool,
}

fn parse(link: &str) -> Option<Link> {
    let link = link.trim();
    let bare = match link.split_once("://") {
        Some((scheme, rest)) if scheme.eq_ignore_ascii_case("https") || scheme == "http" => rest,
        Some(_) => return None,
        None => link,
    };
    let bare = bare.split(['?', '#']).next()?.trim_end_matches('/');
    let mut parts = bare.split('/').map(decode).collect::<Vec<_>>().into_iter();
    let host = parts.next()?.to_lowercase();
    let rest: Vec<String> = parts.collect();
    let named = |rest: &[String], from: usize| {
        let safe = |name: &str| {
            !name.is_empty()
                && !name.starts_with('.')
                && name
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
        };
        let (owner, repo) = (rest.first()?, rest.get(1)?.trim_end_matches(".git"));
        (safe(owner) && safe(repo)).then(|| Link::GitHub {
            owner: owner.clone(),
            repo: repo.to_owned(),
            rest: rest.get(from..).unwrap_or_default().to_vec(),
        })
    };
    match host.as_str() {
        "github.com" | "www.github.com" => match rest.get(2).map(String::as_str) {
            None => named(&rest, 2),
            Some("tree" | "blob" | "raw") => named(&rest, 3),
            Some(_) => None,
        },
        "raw.githubusercontent.com" => {
            let from = if rest.get(2).is_some_and(|part| part == "refs") {
                4
            } else {
                2
            };
            named(&rest, from)
        }
        _ if host.contains('.') && bare.to_lowercase().ends_with(".md") => Some(Link::File {
            url: format!("https://{bare}"),
        }),
        _ => None,
    }
}

fn decode(part: &str) -> String {
    let bytes = part.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        let hex = part
            .get(at + 1..at + 3)
            .filter(|_| bytes[at] == b'%')
            .and_then(|hex| u8::from_str_radix(hex, 16).ok());
        out.push(hex.unwrap_or(bytes[at]));
        at += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn encode(path: &str) -> String {
    path.bytes()
        .map(|b| match b {
            b'/' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ if b.is_ascii_alphanumeric() => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

pub struct Fetcher {
    agent: ureq::Agent,
    token: Option<String>,
}

impl Fetcher {
    fn new() -> Self {
        Self {
            agent: ureq::Agent::config_builder()
                .timeout_global(Some(Duration::from_secs(60)))
                .http_status_as_error(false)
                .https_only(true)
                .build()
                .into(),
            token: None,
        }
    }

    /// Public repositories need no sign-in, and with one the private ones open too.
    pub fn for_github() -> Self {
        Self {
            token: github_auth::token().map(|(token, _)| token),
            ..Self::new()
        }
    }

    fn get(&self, url: &str, limit: u64) -> Result<Vec<u8>, ImportError> {
        match self.ask(url, limit, self.token.as_deref()) {
            // A sign-in that ran out shouldn't hide what everyone can see.
            Err(None) if self.token.is_some() => self.ask(url, limit, None),
            answer => answer,
        }
        .map_err(|error| error.unwrap_or(ImportError::Nothing))
    }

    /// Fails with nothing when the sign-in wasn't accepted.
    fn ask(
        &self,
        url: &str,
        limit: u64,
        token: Option<&str>,
    ) -> Result<Vec<u8>, Option<ImportError>> {
        let mut request = self.agent.get(url).header("User-Agent", "Tenhand");
        if let Some(token) = token {
            request = request.header("Authorization", &format!("Bearer {token}"));
        }
        let mut reply = request.call().map_err(|_| Some(ImportError::Offline))?;
        let status = reply.status().as_u16();
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |since| since.as_millis() as u64);
        if let Some(crate::github_api::ApiError::RateLimited { until }) =
            limited(status, reply.headers(), now)
        {
            return Err(Some(ImportError::RateLimited { until }));
        }
        match status {
            200..300 => {}
            401 => return Err(None),
            403 | 404 | 409 | 410 | 422 => return Err(Some(ImportError::Nothing)),
            _ => return Err(Some(failed(format!("The site answered {status}.")))),
        }
        let mut bytes = Vec::new();
        reply
            .body_mut()
            .as_reader()
            .take(limit + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| Some(ImportError::Offline))?;
        if bytes.len() as u64 > limit {
            return Err(Some(failed("A file there is too large.")));
        }
        Ok(bytes)
    }

    pub fn api(&self, path: &str) -> Result<Value, ImportError> {
        let bytes = self.get(&format!("https://api.github.com/{path}"), MAX_BYTES)?;
        serde_json::from_slice(&bytes).map_err(|_| failed("GitHub's answer made no sense."))
    }

    pub fn commit(&self, repo: &str, branch: &str) -> Result<String, ImportError> {
        let found = self.api(&format!("repos/{repo}/commits/{}", encode(branch)))?;
        let sha = found["sha"].as_str().ok_or(ImportError::Nothing)?;
        Ok(sha.to_owned())
    }

    /// Every file under `path`, and whether GitHub left some out.
    fn tree(
        &self,
        repo: &str,
        commit: &str,
        path: &str,
    ) -> Result<(Vec<Entry>, bool), ImportError> {
        let at = match path {
            "" => commit.to_owned(),
            _ => format!("{commit}:{}", encode(path)),
        };
        let found = self.api(&format!("repos/{repo}/git/trees/{at}?recursive=1"))?;
        Ok((
            entries(&found, path),
            found["truncated"].as_bool().unwrap_or(false),
        ))
    }
}

fn entries(tree: &Value, under: &str) -> Vec<Entry> {
    tree["tree"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|entry| entry["type"] != "tree")
        .filter_map(|entry| {
            Some(Entry {
                path: join(under, entry["path"].as_str()?),
                size: entry["size"].as_u64().unwrap_or(0),
                executable: entry["mode"] == "100755",
                special: entry["type"] != "blob" || entry["mode"] == "120000",
            })
        })
        .collect()
}

fn join(folder: &str, name: &str) -> String {
    match folder {
        "" => name.to_owned(),
        _ => format!("{folder}/{name}"),
    }
}

fn parent(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(folder, _)| folder)
}

fn is_under(path: &str, folder: &str) -> bool {
    folder.is_empty()
        || path
            .strip_prefix(folder)
            .is_some_and(|rest| rest.starts_with('/'))
}

/// The folders that hold a skill, under `folder` and not inside another skill.
fn skill_folders(files: &[Entry], folder: &str) -> Vec<String> {
    let mut found: Vec<&str> = files
        .iter()
        .filter(|file| !file.special && is_under(&file.path, folder))
        .filter(|file| file.path.rsplit('/').next() == Some(SKILL_FILE))
        .map(|file| parent(&file.path))
        .collect();
    found.sort_unstable();
    let mut kept: Vec<String> = Vec::new();
    for path in found {
        if !kept
            .iter()
            .any(|outer| !outer.is_empty() && is_under(path, outer))
        {
            kept.push(path.to_owned());
        }
    }
    kept
}

pub fn can_run(name: &str, executable: bool) -> bool {
    let kind = name.rsplit_once('.').map(|(_, kind)| kind.to_lowercase());
    executable || kind.is_some_and(|kind| RUNS.contains(&kind.as_str()))
}

#[tauri::command(async)]
pub fn find_skills(link: String) -> Result<Found, ImportError> {
    match parse(&link).ok_or(ImportError::BadLink)? {
        Link::File { url } => Ok(Found {
            source: host_of(&url),
            skills: vec![FoundSkill {
                name: name_from_url(&url),
                place: Place::File { url },
                runs: false,
            }],
            inside: true,
        }),
        Link::GitHub { owner, repo, rest } => find_in(&Fetcher::for_github(), owner, repo, &rest),
    }
}

fn host_of(url: &str) -> String {
    let bare = url.trim_start_matches("https://");
    bare.split('/').next().unwrap_or(bare).to_owned()
}

/// The folder a SKILL.md is in, or the name of any other file.
fn name_from_url(url: &str) -> String {
    let parts: Vec<&str> = url.trim_start_matches("https://").split('/').collect();
    match parts.as_slice() {
        [_, .., folder, file] if file.eq_ignore_ascii_case(SKILL_FILE) => decode(folder),
        [_, .., file] => decode(file).trim_end_matches(".md").to_owned(),
        _ => "skill".into(),
    }
}

fn find_in(
    fetcher: &Fetcher,
    owner: String,
    repo: String,
    rest: &[String],
) -> Result<Found, ImportError> {
    let full = format!("{owner}/{repo}");
    let (branch, commit, path) = locate(rest, |branch| fetcher.commit(&full, branch))?;
    let folder = match path.rsplit('/').next() {
        Some(file) if file == SKILL_FILE => parent(&path).to_owned(),
        Some(file) if file.to_lowercase().ends_with(".md") => return Err(ImportError::NoSkill),
        _ => path,
    };
    let (mut files, mut cut) = fetcher.tree(&full, &commit, "")?;
    if cut && !folder.is_empty() {
        (files, cut) = fetcher.tree(&full, &commit, &folder)?;
    }
    let mut from = folder.as_str();
    let mut found = skill_folders(&files, from);
    while found.is_empty() && !from.is_empty() {
        from = parent(from);
        found = skill_folders(&files, from);
    }
    if found.is_empty() {
        return Err(if cut {
            failed("That repository is too large to search. Link to the skill's own folder.")
        } else {
            ImportError::NoSkill
        });
    }
    let skills = found
        .into_iter()
        .map(|path| FoundSkill {
            name: name_in(&path, &repo),
            runs: any_runs(&files, &path),
            place: Place::GitHub {
                owner: owner.clone(),
                repo: repo.clone(),
                branch: branch.clone(),
                commit: commit.clone(),
                path,
            },
        })
        .collect();
    Ok(Found {
        source: full,
        inside: from == folder,
        skills,
    })
}

/// The top has no name of its own, so it goes by what holds it.
fn name_in(path: &str, top: &str) -> String {
    let name = path.rsplit('/').next().filter(|name| !name.is_empty());
    name.unwrap_or(top).to_owned()
}

fn any_runs(files: &[Entry], folder: &str) -> bool {
    files
        .iter()
        .any(|file| is_under(&file.path, folder) && can_run(&file.path, file.executable))
}

#[tauri::command(async)]
pub fn find_dropped(file: PathBuf) -> Result<Found, ImportError> {
    let files = skill_files::list(&file)?;
    let top = skill_files::name_of(&file);
    let skills: Vec<_> = skill_folders(&files, "")
        .into_iter()
        .map(|path| FoundSkill {
            name: name_in(&path, &top),
            runs: any_runs(&files, &path),
            place: Place::Disk {
                file: file.clone(),
                path,
            },
        })
        .collect();
    if skills.is_empty() {
        return Err(ImportError::NoSkill);
    }
    Ok(Found {
        source: file_name(&file),
        skills,
        inside: true,
    })
}

fn file_name(file: &Path) -> String {
    let name = file.file_name().unwrap_or(file.as_os_str());
    name.to_string_lossy().into_owned()
}

/// Tells the branch from the folder by asking for ever longer branch names.
fn locate(
    rest: &[String],
    commit: impl Fn(&str) -> Result<String, ImportError>,
) -> Result<(String, String, String), ImportError> {
    if rest.is_empty() {
        return Ok(("HEAD".into(), commit("HEAD")?, String::new()));
    }
    for parts in 1..=rest.len().min(MAX_BRANCH_PARTS) {
        let branch = rest[..parts].join("/");
        match commit(&branch) {
            Ok(sha) => return Ok((branch, sha, rest[parts..].join("/"))),
            Err(ImportError::Nothing) => {}
            Err(error) => return Err(error),
        }
    }
    Err(ImportError::Nothing)
}

/// A skill as it was fetched, in memory only.
pub struct Fresh {
    pub name: String,
    pub source: String,
    pub files: Vec<Fetched>,
    skipped: Vec<String>,
}

pub fn fetch(place: &Place) -> Result<Fresh, ImportError> {
    let fresh = match place {
        Place::File { url } => {
            let text = Fetcher::new().get(url, MAX_FILE_BYTES)?;
            if String::from_utf8(text.clone()).map_or(true, |text| looks_like_a_page(&text)) {
                return Err(ImportError::NoSkill);
            }
            Fresh {
                name: name_from_url(url),
                source: host_of(url),
                files: vec![(SKILL_FILE.to_owned(), text, false)],
                skipped: Vec::new(),
            }
        }
        Place::GitHub {
            owner,
            repo,
            commit,
            path,
            ..
        } => {
            let fetcher = Fetcher::for_github();
            let full = format!("{owner}/{repo}");
            let (entries, cut) = fetcher.tree(&full, commit, path)?;
            let (special, wanted): (Vec<_>, Vec<_>) =
                entries.into_iter().partition(|entry| entry.special);
            check_size(&wanted, cut)?;
            Fresh {
                name: name_in(path, repo),
                files: fetch_all(&fetcher, &format!("{full}/{commit}"), path, &wanted)?,
                source: full,
                skipped: special.into_iter().map(|entry| entry.path).collect(),
            }
        }
        Place::Disk { file, path } => {
            let entries = skill_files::list(file)?.into_iter();
            let (special, wanted): (Vec<_>, Vec<_>) = entries
                .filter(|entry| is_under(&entry.path, path))
                .partition(|entry| entry.special);
            check_size(&wanted, false)?;
            Fresh {
                name: name_in(path, &skill_files::name_of(file)),
                source: file_name(file),
                files: skill_files::read(file, path, &wanted)?,
                skipped: special.into_iter().map(|entry| entry.path).collect(),
            }
        }
    };
    if !fresh.files.iter().any(|(name, ..)| name == SKILL_FILE) {
        return Err(ImportError::NoSkill);
    }
    Ok(fresh)
}

/// The same place as it is now.
pub fn newest(place: &Place) -> Result<Place, ImportError> {
    let mut now = place.clone();
    if let Place::GitHub {
        owner,
        repo,
        branch,
        commit,
        ..
    } = &mut now
    {
        *commit = Fetcher::for_github().commit(&format!("{owner}/{repo}"), branch)?;
    }
    Ok(now)
}

pub fn text_of(bytes: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(bytes).ok()?;
    (!text.contains('\0')).then(|| text.replace("\r\n", "\n"))
}

pub fn runs((name, bytes, executable): &Fetched) -> bool {
    bytes.starts_with(b"#!") || can_run(name, *executable)
}

#[tauri::command(async)]
pub fn look_inside(place: Place, import: State<'_, Import>) -> Result<Look, ImportError> {
    static NEXT: AtomicUsize = AtomicUsize::new(1);
    let fresh = fetch(&place)?;
    let id = NEXT.fetch_add(1, Ordering::Relaxed) as u64;
    let look = Look {
        id,
        name: fresh.name,
        source: fresh.source.clone(),
        version: place.version(),
        files: fresh
            .files
            .iter()
            .map(|file| LookedAt {
                name: file.0.clone(),
                size: file.1.len() as u64,
                runs: runs(file),
                text: text_of(&file.1),
            })
            .collect(),
        skipped: fresh.skipped,
    };
    *import.0.lock().unwrap() = Some(Waiting {
        id,
        place,
        source: fresh.source,
        files: fresh
            .files
            .into_iter()
            .map(|(name, bytes, _)| (name, bytes))
            .collect(),
    });
    Ok(look)
}

pub fn looks_like_a_page(text: &str) -> bool {
    let start = text.trim_start().to_lowercase();
    start.starts_with("<!doctype html") || start.starts_with("<html")
}

fn check_size(files: &[Entry], cut: bool) -> Result<(), ImportError> {
    let total: u64 = files.iter().map(|file| file.size).sum();
    if cut || files.len() > MAX_FILES || total > MAX_BYTES {
        return Err(failed(format!(
            "It has {} files, {} MB in all, which is too much for a skill.",
            files.len(),
            total / 1024 / 1024
        )));
    }
    // Windows sees one name where git sees two, so one file would quietly replace the other.
    let mut names = HashSet::new();
    if let Some(file) = files
        .iter()
        .find(|file| !names.insert(file.path.to_lowercase()))
    {
        return Err(failed(format!(
            "It has two files with the same name: {}",
            file.path
        )));
    }
    if let Some(file) = files.iter().find(|file| !is_safe(&file.path)) {
        return Err(failed(format!(
            "It has a file name Windows can't use: {}",
            file.path
        )));
    }
    Ok(())
}

/// Stays inside the folder it's written to, whatever the name says.
pub fn is_safe(path: &str) -> bool {
    const DEVICES: [&str; 6] = ["con", "prn", "aux", "nul", "com", "lpt"];
    path.split('/').all(|part| {
        let stem = part.split('.').next().unwrap_or(part).to_lowercase();
        let device = DEVICES.iter().any(|name| {
            stem.strip_prefix(name).is_some_and(|rest| match *name {
                "com" | "lpt" => rest.len() == 1,
                _ => rest.is_empty(),
            })
        });
        !part.is_empty()
            && !device
            && !part.ends_with(['.', ' '])
            && !part
                .chars()
                .any(|c| c.is_control() || r#"\:*?"<>|"#.contains(c))
    })
}

/// The name inside the skill, what it holds and whether it's marked as a program.
pub type Fetched = (String, Vec<u8>, bool);

pub fn fetch_all(
    fetcher: &Fetcher,
    at: &str,
    folder: &str,
    files: &[Entry],
) -> Result<Vec<Fetched>, ImportError> {
    let next = AtomicUsize::new(0);
    let done = Mutex::new(Vec::with_capacity(files.len()));
    thread::scope(|scope| {
        let workers: Vec<_> = (0..FETCHERS.min(files.len()))
            .map(|_| {
                scope.spawn(|| {
                    while let Some(file) = files.get(next.fetch_add(1, Ordering::Relaxed)) {
                        let url = format!(
                            "https://raw.githubusercontent.com/{at}/{}",
                            encode(&file.path)
                        );
                        let bytes = fetcher.get(&url, MAX_FILE_BYTES).inspect_err(|_| {
                            next.store(files.len(), Ordering::Relaxed);
                        })?;
                        let name = file.path[folder.len()..].trim_start_matches('/');
                        done.lock()
                            .unwrap()
                            .push((name.to_owned(), bytes, file.executable));
                    }
                    Ok(())
                })
            })
            .collect();
        workers
            .into_iter()
            .try_for_each(|worker| worker.join().map_err(|_| failed("Fetching stopped."))?)
    })?;
    let mut done = done.into_inner().unwrap();
    done.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(done)
}

/// Writes what was looked at, and nothing else. Gives back the skill's file.
#[tauri::command(async)]
pub fn add_looked_at(
    id: u64,
    name: String,
    folder: Option<PathBuf>,
    app: AppHandle,
    import: State<'_, Import>,
    database: State<'_, Database>,
) -> Result<PathBuf, String> {
    let place = match folder {
        Some(folder) => folder.join(".claude"),
        None => config_folder(&app.path().home_dir().map_err(|error| error.to_string())?),
    };
    let mut waiting = import.0.lock().unwrap();
    let looked = waiting
        .as_ref()
        .filter(|waiting| waiting.id == id)
        .ok_or("Look inside it again first.")?;
    let path = write_skill(&place.join("skills"), &name, &looked.files)?;
    let added = skill_sources::Source::new(&looked.place, &looked.source, &looked.files);
    if let Some(folder) = path.parent()
        && let Err(error) = skill_sources::remember(&database.lock(), folder, &added)
    {
        log_error!("[skills] could not keep where {name} came from: {error}");
    }
    *waiting = None;
    Ok(path)
}

#[tauri::command]
pub fn drop_looked_at(import: State<'_, Import>) {
    *import.0.lock().unwrap() = None;
}

fn write_skill(skills: &Path, name: &str, files: &[(String, Vec<u8>)]) -> Result<PathBuf, String> {
    check_name(name)?;
    let failed = |error: std::io::Error| format!("Couldn't add {name}: {error}");
    let folder = skills.join(name);
    fs::create_dir_all(skills).map_err(failed)?;
    if folder.exists() {
        return Err(format!("There is a skill named {name} already."));
    }
    fs::create_dir(&folder).map_err(failed)?;
    let written = files.iter().try_for_each(|(file, bytes)| {
        let path = folder.join(file);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(path, bytes)
    });
    if let Err(error) = written {
        let _ = fs::remove_dir_all(&folder);
        return Err(failed(error));
    }
    Ok(folder.join(SKILL_FILE))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn github(rest: &[&str]) -> Option<Link> {
        Some(Link::GitHub {
            owner: "acme".into(),
            repo: "kit".into(),
            rest: rest.iter().map(|part| (*part).to_owned()).collect(),
        })
    }

    fn file(path: &str) -> Entry {
        Entry {
            path: path.into(),
            size: 1,
            executable: false,
            special: false,
        }
    }

    #[test]
    fn reads_the_ways_a_link_is_written() {
        assert_eq!(parse("github.com/acme/kit"), github(&[]));
        assert_eq!(parse(" https://github.com/acme/kit.git/ "), github(&[]));
        assert_eq!(
            parse("https://github.com/acme/kit/tree/main/skills/my%20pdf?tab=x#top"),
            github(&["main", "skills", "my pdf"])
        );
        assert_eq!(
            parse("https://raw.githubusercontent.com/acme/kit/main/a/SKILL.md"),
            github(&["main", "a", "SKILL.md"])
        );
        assert_eq!(
            parse("https://raw.githubusercontent.com/acme/kit/refs/heads/main/SKILL.md"),
            github(&["main", "SKILL.md"])
        );
        assert_eq!(
            parse("https://example.com/pdf/SKILL.md"),
            Some(Link::File {
                url: "https://example.com/pdf/SKILL.md".into()
            })
        );
        for bad in [
            "",
            "pdf",
            "github.com/acme",
            "github.com/acme/kit/pull/3",
            "github.com/../kit",
            "file:///C:/a/SKILL.md",
            "https://example.com/a.zip",
        ] {
            assert_eq!(parse(bad), None, "{bad}");
        }
    }

    #[test]
    fn tells_a_branch_with_slashes_from_a_folder() {
        let commit = |branch: &str| match branch {
            "feat/pdf" => Ok("abc".to_owned()),
            _ => Err(ImportError::Nothing),
        };
        let rest = ["feat", "pdf", "skills"].map(str::to_owned);
        assert_eq!(
            locate(&rest, commit).unwrap(),
            ("feat/pdf".into(), "abc".into(), "skills".into())
        );
        assert_eq!(locate(&rest[..1], commit), Err(ImportError::Nothing));
        let offline = |_: &str| Err(ImportError::Offline);
        assert_eq!(locate(&rest, offline), Err(ImportError::Offline));
    }

    #[test]
    fn finds_skills_and_leaves_out_what_isnt_a_file() {
        let tree = json!({ "tree": [
            { "path": "a", "type": "tree", "mode": "040000" },
            { "path": "a/SKILL.md", "type": "blob", "mode": "100644", "size": 5 },
            { "path": "a/run", "type": "blob", "mode": "100755", "size": 5 },
            { "path": "a/link", "type": "blob", "mode": "120000", "size": 5 },
            { "path": "a/sub", "type": "commit", "mode": "160000" },
        ]});
        let found = entries(&tree, "skills");
        assert_eq!(found.len(), 4);
        assert_eq!(found[0].path, "skills/a/SKILL.md");
        assert!(found[1].executable);
        assert!(found[2].special && found[3].special);

        let files = [
            "skills/a/SKILL.md",
            "skills/a/inner/SKILL.md",
            "skills/ab/SKILL.md",
            "docs/x.md",
        ]
        .map(file);
        assert_eq!(skill_folders(&files, ""), ["skills/a", "skills/ab"]);
        assert_eq!(skill_folders(&files, "skills/a"), ["skills/a"]);
        assert!(skill_folders(&files, "docs").is_empty());
        assert_eq!(skill_folders(&[file("SKILL.md")], ""), [""]);
    }

    #[test]
    fn knows_what_can_run() {
        assert!(can_run("scripts/fill.py", false));
        assert!(can_run("Setup.PS1", false));
        assert!(can_run("tool", true));
        assert!(!can_run("SKILL.md", false));
        assert!(!can_run("py", false));
    }

    #[test]
    fn refuses_names_that_could_land_elsewhere() {
        for bad in [
            "../a",
            "a/../b",
            "/a",
            "a//b",
            r"a\b",
            "C:/a",
            "a:b",
            "nul",
            "a/COM1.txt",
            "a.",
            "",
        ] {
            assert!(!is_safe(bad), "{bad}");
            assert!(check_size(&[file(bad)], false).is_err());
        }
        for fine in ["a/b.md", ".gitignore", "console.md", "company.txt", "é.md"] {
            assert!(is_safe(fine), "{fine}");
        }
    }

    #[test]
    fn refuses_two_files_windows_takes_for_one() {
        assert!(check_size(&[file("SKILL.md"), file("skill.md")], false).is_err());
        assert!(check_size(&[file("SKILL.md"), file("a/SKILL.md")], false).is_ok());
    }

    #[test]
    fn writes_all_of_it_and_never_over_another() {
        let root = std::env::temp_dir().join(format!("tenhand-import-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let files = [
            ("SKILL.md".to_owned(), b"text".to_vec()),
            ("scripts/a.py".to_owned(), vec![0, 255]),
        ];
        let path = write_skill(&root, "pdf", &files).unwrap();
        assert_eq!(path, root.join("pdf").join(SKILL_FILE));
        assert_eq!(fs::read(root.join("pdf/scripts/a.py")).unwrap(), [0, 255]);
        assert!(write_skill(&root, "pdf", &files).is_err());
        assert!(write_skill(&root, "../pdf", &files).is_err());

        let clash = [("a".to_owned(), vec![1]), ("a/b".to_owned(), vec![1])];
        assert!(write_skill(&root, "broken", &clash).is_err());
        assert!(!root.join("broken").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    #[ignore = "asks GitHub"]
    fn fetches_a_real_skill() {
        let found = find_skills("github.com/anthropics/skills/tree/main/skills/pdf".into());
        let found = found.unwrap();
        assert!(found.inside && found.skills.len() == 1 && found.skills[0].runs);
        let fetcher = Fetcher::new();
        let Place::GitHub { commit, path, .. } = &found.skills[0].place else {
            panic!()
        };
        let (files, _) = fetcher.tree("anthropics/skills", commit, path).unwrap();
        let at = format!("anthropics/skills/{commit}");
        let fetched = fetch_all(&fetcher, &at, path, &files).unwrap();
        assert_eq!(fetched.len(), files.len());
        assert!(fetched.iter().any(|(name, ..)| name == SKILL_FILE));

        let above = find_skills("github.com/anthropics/skills/tree/main/skills/nope".into());
        let above = above.unwrap();
        assert!(!above.inside && above.skills.len() > 1);
        assert_eq!(
            find_skills("github.com/anthropics/no-such-repo-here".into()),
            Err(ImportError::Nothing)
        );
    }
}
