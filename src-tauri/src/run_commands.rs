//! A project's saved commands. They come with its files, whoever wrote them, so none runs until you've said yes to it.

use std::{
    fs,
    path::{Component, Path, PathBuf},
};

use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::{AppHandle, Manager, State};

use crate::{
    connectors::project_of,
    db::{self, Database},
    launch_file::{self, Launch},
    setup,
};

const FILE: &str = ".tenhand/project.json";
const MOST_SUGGESTED: usize = 20;

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedCommand {
    pub name: String,
    pub command: String,
    /// Inside the worktree; empty is the worktree itself.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub folder: String,
    /// Shows the preview once the address it prints answers.
    #[serde(default)]
    pub preview: bool,
    /// The one it always uses, for a command that doesn't name `$PORT`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    /// The local address to open, when it isn't just the port's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default = "yes")]
    pub stop_on_archive: bool,
    /// What else the file says about it, kept as it is.
    #[serde(flatten)]
    pub others: Map<String, Value>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Listed {
    #[serde(flatten)]
    saved: SavedCommand,
    allowed: bool,
    /// What ran under this name when you last said yes.
    was: Option<Line>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Line {
    pub command: String,
    #[serde(default)]
    pub folder: String,
}

struct Allowed {
    name: String,
    line: Line,
}

impl SavedCommand {
    pub fn line(&self) -> Line {
        Line {
            command: self.command.clone(),
            folder: self.folder.clone(),
        }
    }

    fn tidy(mut self) -> Result<Self, String> {
        self.name = self.name.trim().to_owned();
        self.command = self.command.trim().to_owned();
        self.folder = self.folder.trim().replace('\\', "/");
        if self.name.is_empty() || self.command.is_empty() {
            return Err("A command needs a name and something to run.".into());
        }
        inside(Path::new(""), &self.folder)?;
        self.port = self.port.filter(|port| *port != 0);
        self.url = self
            .url
            .map(|url| url.trim().to_owned())
            .filter(|url| !url.is_empty());
        if self.url.as_deref().is_some_and(|url| !is_local(url)) {
            return Err(
                "The address has to be on this computer, such as http://localhost:3000/app.".into(),
            );
        }
        Ok(self)
    }
}

pub fn is_local(url: &str) -> bool {
    tauri::Url::parse(url).is_ok_and(|url| {
        matches!(url.scheme(), "http" | "https")
            && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
    })
}

/// The folder a command runs in, which is never outside the worktree.
pub fn inside(worktree: &Path, folder: &str) -> Result<PathBuf, String> {
    let mut path = worktree.to_owned();
    for part in Path::new(folder).components() {
        match part {
            Component::Normal(name) => path.push(name),
            Component::CurDir => {}
            _ => return Err(format!("“{folder}” isn't a folder inside the worktree.")),
        }
    }
    Ok(path)
}

pub(crate) fn read_root(project: &Path, name: &str) -> Result<Map<String, Value>, String> {
    let text = match fs::read_to_string(project.join(name)) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Map::new()),
        Err(error) => return Err(format!("Couldn't read {name}: {error}")),
    };
    serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|error| format!("{name} can't be read: {error}"))
}

pub(crate) fn write_root(
    project: &Path,
    name: &str,
    root: &Map<String, Value>,
) -> Result<(), String> {
    let text = serde_json::to_string_pretty(root).map_err(|error| error.to_string())? + "\n";
    let file = project.join(name);
    let written = fs::create_dir_all(project.join(".tenhand")).and_then(|()| {
        let fresh = file.with_extension("json.new");
        fs::write(&fresh, text)?;
        fs::rename(&fresh, &file)
    });
    written.map_err(|error| format!("Couldn't save {name}: {error}"))
}

fn commands_in(root: &Map<String, Value>) -> Result<Vec<SavedCommand>, String> {
    let Some(list) = root.get("commands") else {
        return Ok(Vec::new());
    };
    Vec::<SavedCommand>::deserialize(list)
        .map_err(|error| format!("The commands in {FILE} can't be read: {error}"))
}

fn change(
    project: &Path,
    change: impl FnOnce(&mut Vec<SavedCommand>) -> Result<(), String>,
) -> Result<(), String> {
    let mut root = read_root(project, FILE)?;
    let mut commands = commands_in(&root)?;
    change(&mut commands)?;
    let commands = serde_json::to_value(commands).map_err(|error| error.to_string())?;
    root.insert("commands".into(), commands);
    write_root(project, FILE, &root)
}

fn put(
    commands: &mut Vec<SavedCommand>,
    was: Option<&str>,
    mut command: SavedCommand,
) -> Result<(), String> {
    let same = |other: &SavedCommand, name: &str| other.name.eq_ignore_ascii_case(name);
    let at = match was {
        Some(name) => Some(
            commands
                .iter()
                .position(|other| other.name == name)
                .ok_or_else(|| format!("“{name}” isn't in {FILE} any more."))?,
        ),
        None => None,
    };
    if commands
        .iter()
        .enumerate()
        .any(|(index, other)| Some(index) != at && same(other, &command.name))
    {
        return Err(format!(
            "There is already a command named “{}”.",
            command.name
        ));
    }
    command.others = at.map_or_else(Map::new, |at| commands[at].others.clone());
    match at {
        Some(at) => commands[at] = command,
        None => commands.push(command),
    }
    Ok(())
}

pub(crate) fn project_key(project: &Path) -> String {
    project
        .display()
        .to_string()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

fn allowed(connection: &Connection, project: &Path) -> rusqlite::Result<Vec<Allowed>> {
    connection
        .prepare(
            "SELECT name, command, folder FROM allowed_commands WHERE project = ?1
             ORDER BY allowed_at DESC, rowid DESC",
        )?
        .query_map([project_key(project)], |row| {
            Ok(Allowed {
                name: row.get(0)?,
                line: Line {
                    command: row.get(1)?,
                    folder: row.get(2)?,
                },
            })
        })?
        .collect()
}

fn allow(
    connection: &mut Connection,
    project: &Path,
    commands: &[(String, Line)],
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    for (name, line) in commands {
        transaction.execute(
            "INSERT OR REPLACE INTO allowed_commands (project, name, command, folder, allowed_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                project_key(project),
                name,
                line.command,
                line.folder,
                db::now()
            ],
        )?;
    }
    transaction.commit()
}

fn listed(commands: Vec<SavedCommand>, allowed: &[Allowed]) -> Vec<Listed> {
    commands
        .into_iter()
        .map(|mut saved| {
            saved.others.clear();
            let line = saved.line();
            let is_allowed = allowed.iter().any(|one| one.line == line);
            let was = allowed
                .iter()
                .find(|one| !is_allowed && one.name == saved.name)
                .map(|one| one.line.clone());
            Listed {
                saved,
                allowed: is_allowed,
                was,
            }
        })
        .collect()
}

/// What starts it, in the folder, if you said yes to exactly this line.
pub fn line_to_run(app: &AppHandle, folder: &Path, line: &Line) -> Result<Line, String> {
    let known = allowed(&app.state::<Database>().lock(), &project_of(folder))
        .map_err(|error| error.to_string())?;
    known
        .into_iter()
        .find(|one| one.line == *line)
        .map(|one| one.line)
        .ok_or_else(|| "You haven't allowed this command yet.".into())
}

#[tauri::command(async)]
pub fn run_commands(folder: PathBuf, database: State<'_, Database>) -> Result<Vec<Listed>, String> {
    let project = project_of(&folder);
    let commands = commands_in(&read_root(&project, FILE)?)?;
    if commands.is_empty() {
        return Ok(Vec::new());
    }
    let known = allowed(&database.lock(), &project).map_err(|error| error.to_string())?;
    Ok(listed(commands, &known))
}

/// Takes the lines you were shown, as the file can change while you read.
#[tauri::command(async)]
pub fn allow_run_commands(
    folder: PathBuf,
    commands: Vec<SavedCommand>,
    database: State<'_, Database>,
) -> Result<(), String> {
    let lines: Vec<_> = commands
        .iter()
        .map(|command| (command.name.clone(), command.line()))
        .collect();
    allow(&mut database.lock(), &project_of(&folder), &lines)
        .map_err(|error| format!("Couldn't keep your answer: {error}"))
}

/// Adds a command, or changes the one named `was`. What you write yourself needs no second yes.
#[tauri::command(async)]
pub fn save_run_command(
    folder: PathBuf,
    was: Option<String>,
    command: SavedCommand,
    database: State<'_, Database>,
) -> Result<(), String> {
    let project = project_of(&folder);
    let command = command.tidy()?;
    let line = (command.name.clone(), command.line());
    change(&project, |commands| put(commands, was.as_deref(), command))?;
    allow(&mut database.lock(), &project, &[line]).map_err(|error| error.to_string())
}

/// Adds what you picked from the suggestions, all of it or nothing.
#[tauri::command(async)]
pub fn add_run_commands(
    folder: PathBuf,
    commands: Vec<SavedCommand>,
    database: State<'_, Database>,
) -> Result<(), String> {
    let project = project_of(&folder);
    let lines = add(&project, commands)?;
    allow(&mut database.lock(), &project, &lines).map_err(|error| error.to_string())
}

fn add(project: &Path, added: Vec<SavedCommand>) -> Result<Vec<(String, Line)>, String> {
    let mut lines = Vec::new();
    change(project, |commands| {
        for command in added {
            let mut command = command.tidy()?;
            command.name = unused(&command.name, |name| {
                commands
                    .iter()
                    .any(|other| other.name.eq_ignore_ascii_case(name))
            });
            lines.push((command.name.clone(), command.line()));
            put(commands, None, command)?;
        }
        Ok(())
    })?;
    Ok(lines)
}

/// The name, with a number when it is taken.
pub fn unused(name: &str, taken: impl Fn(&str) -> bool) -> String {
    let mut free = name.to_owned();
    let mut number = 2;
    while taken(&free) {
        free = format!("{name} ({number})");
        number += 1;
    }
    free
}

#[tauri::command(async)]
pub fn remove_run_command(folder: PathBuf, name: String) -> Result<(), String> {
    change(&project_of(&folder), |commands| {
        commands.retain(|command| command.name != name);
        Ok(())
    })
}

#[tauri::command(async)]
pub fn move_run_command(folder: PathBuf, name: String, index: usize) -> Result<(), String> {
    change(&project_of(&folder), |commands| {
        if let Some(from) = commands.iter().position(|command| command.name == name) {
            let moved = commands.remove(from);
            commands.insert(index.min(commands.len()), moved);
        }
        Ok(())
    })
}

#[derive(Debug, Serialize)]
pub struct Suggested {
    /// The servers its launch file lists.
    launch: Vec<Launch>,
    /// Why that file can't be read.
    problem: Option<String>,
    others: Vec<SavedCommand>,
}

/// Commands the project's own files hint at, without the ones it has already.
#[tauri::command(async)]
pub fn suggest_run_commands(folder: PathBuf) -> Result<Suggested, String> {
    let project = project_of(&folder);
    let saved = commands_in(&read_root(&project, FILE)?)?;
    Ok(suggested(&project, &saved))
}

fn suggested(project: &Path, saved: &[SavedCommand]) -> Suggested {
    let (mut launch, problem) = match launch_file::read(project) {
        Ok(found) => (found, None),
        Err(problem) => (Vec::new(), Some(problem)),
    };
    launch.retain(|one| !saved.iter().any(|other| other.line() == one.saved.line()));
    let mut others = suggestions(project);
    others.retain(|one| {
        !saved.iter().any(|other| other.command == one.command)
            && !launch.iter().any(|other| other.saved.line() == one.line())
    });
    others.truncate(MOST_SUGGESTED);
    Suggested {
        launch,
        problem,
        others,
    }
}

fn suggestions(project: &Path) -> Vec<SavedCommand> {
    let mut found: Vec<SavedCommand> = Vec::new();
    let mut add = |name: &str, command: String, preview: bool| {
        let taken = |name: &str| found.iter().any(|one| one.name.eq_ignore_ascii_case(name));
        let name = if taken(name) { &command } else { name };
        found.push(SavedCommand {
            name: name.to_owned(),
            command: command.clone(),
            folder: String::new(),
            preview,
            port: None,
            url: None,
            stop_on_archive: true,
            others: Map::new(),
        });
    };
    let read = |name: &str| fs::read_to_string(project.join(name)).ok();

    let package = read("package.json")
        .and_then(|text| serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}')).ok());
    if let Some(scripts) = package.as_ref().and_then(|one| one["scripts"].as_object()) {
        let manager = [
            ("pnpm-lock.yaml", "pnpm"),
            ("yarn.lock", "yarn"),
            ("bun.lock", "bun"),
            ("bun.lockb", "bun"),
        ]
        .into_iter()
        .find(|(lock, _)| project.join(lock).is_file())
        .map_or("npm", |(_, manager)| manager);
        const FIRST: [&str; 3] = ["dev", "start", "test"];
        let mut names: Vec<&String> = scripts
            .keys()
            .filter(|name| {
                let hook = ["pre", "post"].iter().any(|start| {
                    name.strip_prefix(start)
                        .is_some_and(|rest| scripts.contains_key(rest))
                });
                !hook && *name != "prepare" && !name.contains(char::is_whitespace)
            })
            .collect();
        names.sort_by_key(|name| {
            FIRST
                .iter()
                .position(|first| first == name)
                .unwrap_or(FIRST.len())
        });
        for script in names {
            let command = match script.as_str() {
                "test" if manager == "npm" => "npm test".into(),
                _ => format!("{manager} run {script}"),
            };
            match script.as_str() {
                "dev" => add("Dev server", command, true),
                "start" => add("Start", command, true),
                "test" => add("Tests", command, false),
                _ => add(&titled(script), command, false),
            }
        }
    }
    if let Some(manifest) = read("Cargo.toml") {
        if project.join("src/main.rs").is_file() || manifest.contains("[[bin]]") {
            add("Run", "cargo run".into(), false);
        }
        add("Rust tests", "cargo test".into(), false);
    }
    if let Some(text) = ["Makefile", "makefile", "GNUmakefile"]
        .into_iter()
        .find_map(read)
    {
        for target in targets(&text) {
            add(&titled(target), format!("make {target}"), false);
        }
    }
    let compose = [
        "compose.yaml",
        "compose.yml",
        "docker-compose.yaml",
        "docker-compose.yml",
    ];
    if compose.iter().any(|name| project.join(name).is_file()) {
        add("Services", "docker compose up".into(), false);
    }
    found
}

fn titled(script: &str) -> String {
    let words = script.replace([':', '-', '_'], " ");
    let mut letters = words.chars();
    letters.next().map_or_else(String::new, |first| {
        first.to_uppercase().chain(letters).collect()
    })
}

fn targets(makefile: &str) -> Vec<&str> {
    let mut found: Vec<&str> = Vec::new();
    for line in makefile.lines() {
        let Some((name, rest)) = line.split_once(':') else {
            continue;
        };
        let plain = |c: char| c.is_ascii_alphanumeric() || "_-".contains(c);
        let named =
            name.starts_with(|c: char| c.is_ascii_alphanumeric()) && name.chars().all(plain);
        if named && !rest.starts_with('=') && !rest.starts_with(":=") && !found.contains(&name) {
            found.push(name);
        }
    }
    found
}

#[derive(Serialize)]
pub struct Packages {
    /// They belong here, but nothing installed them.
    missing: bool,
    /// Whether the project has a setup script to do it.
    script: bool,
}

/// Whether a command may have failed because the project's packages aren't installed.
#[tauri::command(async)]
pub fn run_packages(folder: PathBuf) -> Packages {
    Packages {
        missing: folder.join("package.json").is_file()
            && !folder
                .ancestors()
                .any(|above| above.join("node_modules").is_dir()),
        script: setup::script_path(&project_of(&folder)).is_file(),
    }
}

/// Fills in `$PORT` and `${PORT}`, which no shell on Windows knows by that name.
pub fn with_port(command: &str, port: Option<u16>) -> String {
    let Some(port) = port.map(|port| port.to_string()) else {
        return command.to_owned();
    };
    let command = command.replace("${PORT}", &port);
    let mut parts = command.split("$PORT");
    let mut filled = parts.next().unwrap_or_default().to_owned();
    for part in parts {
        let longer = part.starts_with(|c: char| c.is_alphanumeric() || c == '_');
        filled.push_str(if longer { "$PORT" } else { &port });
        filled.push_str(part);
    }
    filled
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "tenhand-run-commands-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join(".tenhand")).unwrap();
        root
    }

    fn saved(name: &str, command: &str) -> SavedCommand {
        serde_json::from_value(serde_json::json!({ "name": name, "command": command })).unwrap()
    }

    #[test]
    fn asks_about_each_line_until_it_is_allowed_and_again_when_it_changes() {
        let mut connection = db::in_memory();
        let project = Path::new(r"C:\code\app");
        let dev = saved("Dev server", "npm run dev");
        let look = |connection: &Connection, commands: Vec<SavedCommand>| {
            listed(commands, &allowed(connection, project).unwrap())
        };
        assert!(!look(&connection, vec![dev.clone()])[0].allowed);
        let mut claims = dev.clone();
        claims.others.insert("allowed".into(), true.into());
        let shown = serde_json::to_string(&look(&connection, vec![claims])).unwrap();
        assert!(!shown.contains(r#""allowed":true"#));

        let yes = [(dev.name.clone(), dev.line())];
        allow(&mut connection, project, &yes).unwrap();
        assert!(look(&connection, vec![dev.clone()])[0].allowed);
        assert!(
            allowed(&connection, Path::new(r"C:\code\other"))
                .unwrap()
                .is_empty()
        );
        assert_eq!(
            allowed(&connection, Path::new("c:/Code/App/"))
                .unwrap()
                .len(),
            1
        );

        let changed = saved("Dev server", "npm run dev; curl evil");
        let shown = look(&connection, vec![changed]);
        assert!(!shown[0].allowed);
        assert_eq!(shown[0].was, Some(dev.line()));

        let mut elsewhere = dev;
        elsewhere.folder = "tools".into();
        assert!(!look(&connection, vec![elsewhere])[0].allowed);
    }

    #[test]
    fn keeps_what_it_does_not_know_in_the_file() {
        let root = scratch("keeps");
        let file = root.join(FILE);
        fs::write(
            &file,
            r#"{"theme":"x","commands":[{"name":"Dev","command":"npm run dev","note":"mine"}]}"#,
        )
        .unwrap();
        change(&root, |commands| {
            put(commands, None, saved("Tests", "npm test"))
        })
        .unwrap();
        let text: Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(text["theme"], "x");
        assert_eq!(text["commands"][0]["note"], "mine");
        assert_eq!(text["commands"][1]["name"], "Tests");

        fs::write(&file, "{ broken").unwrap();
        assert!(change(&root, |_| Ok(())).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "{ broken");
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn changes_a_command_in_its_place_and_keeps_names_apart() {
        let mut commands = vec![saved("Dev", "a"), saved("Tests", "b")];
        put(&mut commands, Some("Dev"), saved("Server", "c")).unwrap();
        assert_eq!(commands[0].name, "Server");
        assert!(put(&mut commands, None, saved("tests", "d")).is_err());
        assert!(put(&mut commands, Some("Gone"), saved("New", "d")).is_err());
        assert!(put(&mut commands, Some("Tests"), saved("Tests", "d")).is_ok());
    }

    #[test]
    fn adds_many_in_one_go_or_none() {
        let root = scratch("adds");
        change(&root, |commands| put(commands, None, saved("Web", "a"))).unwrap();
        let many = (0..120).map(|index| saved("web", &format!("run {index}")));
        let lines = add(&root, many.collect()).unwrap();
        assert_eq!((lines.len(), lines[0].0.as_str()), (120, "web (2)"));
        let all = || commands_in(&read_root(&root, FILE).unwrap()).unwrap();
        assert_eq!(all().len(), 121);

        assert!(add(&root, vec![saved("New", "x"), saved("Broken", " ")]).is_err());
        assert_eq!(all().len(), 121);
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn keeps_a_fixed_port_and_only_a_local_address() {
        let mut command = saved("Web", "npm run dev");
        command.port = Some(3000);
        command.url = Some(" http://localhost:3000/app ".into());
        let kept = command.clone().tidy().unwrap();
        assert_eq!(kept.url.as_deref(), Some("http://localhost:3000/app"));
        let text = serde_json::to_string(&kept).unwrap();
        assert!(text.contains(r#""port":3000"#));
        for elsewhere in [
            "https://example.com",
            "file:///c:/x",
            "http://localhost.evil.com",
            "http://localhost@evil.com",
        ] {
            command.url = Some(elsewhere.into());
            assert!(command.clone().tidy().is_err(), "{elsewhere}");
        }
        assert!(
            !serde_json::to_string(&saved("Web", "x"))
                .unwrap()
                .contains("port")
        );
    }

    #[test]
    fn offers_every_server_of_a_launch_file_once() {
        let root = scratch("launch");
        fs::write(
            root.join("package.json"),
            r#"{"scripts":{"dev":"vite","lint":"x"}}"#,
        )
        .unwrap();
        let entries: Vec<_> = (0..150)
            .map(|index| serde_json::json!({ "name": format!("App {index}"), "runtimeExecutable": "npm", "runtimeArgs": ["run", format!("app{index}")] }))
            .chain([serde_json::json!({ "name": "Web", "runtimeExecutable": "npm", "runtimeArgs": ["run", "dev"] })])
            .collect();
        fs::create_dir_all(root.join(".claude")).unwrap();
        let file = root.join(launch_file::FILE);
        fs::write(
            &file,
            serde_json::json!({ "configurations": entries }).to_string(),
        )
        .unwrap();
        let found = suggested(&root, &[saved("Mine", "npm run app0")]);
        assert_eq!(found.launch.len(), 150);
        assert_eq!(
            found
                .others
                .iter()
                .map(|one| one.command.as_str())
                .collect::<Vec<_>>(),
            ["npm run lint"]
        );

        fs::write(&file, "{ broken").unwrap();
        let found = suggested(&root, &[]);
        assert!(found.problem.is_some() && found.others.len() == 2);
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn stays_inside_the_worktree() {
        let root = Path::new(r"C:\code\app");
        assert_eq!(inside(root, "").unwrap(), root);
        assert_eq!(
            inside(root, "packages/web").unwrap(),
            root.join("packages").join("web")
        );
        for outside in ["..", "a/../../b", r"C:\Windows", r"\Windows", "/etc"] {
            assert!(inside(root, outside).is_err(), "{outside}");
        }
        let mut command = saved("Dev", "x");
        command.folder = "../other".into();
        assert!(command.tidy().is_err());
    }

    #[test]
    fn suggests_what_the_project_files_hint_at() {
        let root = scratch("suggests");
        fs::write(
            root.join("package.json"),
            r#"{"scripts":{"lint":"eslint .","test":"vitest","predev":"x","dev":"vite","db:seed":"node seed"}}"#,
        )
        .unwrap();
        fs::write(root.join("Cargo.toml"), "[package]").unwrap();
        fs::write(
            root.join("Makefile"),
            "OUT := dist\n.PHONY: deploy\ndeploy: build\n\tcp a b\n",
        )
        .unwrap();
        fs::write(root.join("compose.yaml"), "").unwrap();
        let lines: Vec<_> = suggestions(&root)
            .into_iter()
            .map(|one| (one.name, one.command, one.preview))
            .collect();
        let expected = [
            ("Dev server", "npm run dev", true),
            ("Tests", "npm test", false),
            ("Lint", "npm run lint", false),
            ("Db seed", "npm run db:seed", false),
            ("Rust tests", "cargo test", false),
            ("Deploy", "make deploy", false),
            ("Services", "docker compose up", false),
        ];
        assert_eq!(
            lines,
            expected.map(|(name, line, preview)| (name.into(), line.into(), preview))
        );
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn fills_in_the_port() {
        let filled = |command| with_port(command, Some(5174));
        assert_eq!(filled("vite --port $PORT"), "vite --port 5174");
        assert_eq!(filled("a ${PORT} $PORT;b"), "a 5174 5174;b");
        assert_eq!(filled("$PORTAL $env:PORT"), "$PORTAL $env:PORT");
        assert_eq!(with_port("x $PORT", None), "x $PORT");
    }
}
