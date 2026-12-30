//! Hooks that come with a project run on your computer, whoever wrote them, so none runs until you've said yes to it.

use std::{
    collections::{BTreeMap, HashMap},
    fs,
    path::{Path, PathBuf},
};

use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, State};

use crate::{
    claude_settings as settings,
    connectors::{comes_with_project, project_of},
    db::{self, Database},
    hooks::entries,
    instructions::config_folder,
    skills::{places, same_folder},
};

const TEXT_FOLDERS: [&str; 3] = ["agents", "skills", "commands"];
const MOST_FOLDERS_DEEP: usize = 6;

/// Enough to tell that it is still the one you said yes to.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Brought {
    /// Where it is written, from the project's folder.
    place: String,
    event: Option<String>,
    matcher: Option<String>,
    hook: Value,
    /// The project's own files its command names, by what they hold.
    scripts: BTreeMap<String, String>,
}

impl Brought {
    fn key(&self) -> String {
        serde_json::to_string(self).unwrap_or_default()
    }

    fn command(&self) -> String {
        let main = ["command", "url", "prompt", "text"];
        let main = main.iter().find_map(|field| self.hook[field].as_str());
        main.map_or_else(|| self.hook.to_string(), str::to_owned)
    }

    fn is_at_the_place_of(&self, other: &Self) -> bool {
        (&self.place, &self.event, &self.matcher) == (&other.place, &other.event, &other.matcher)
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Asked {
    key: String,
    place: String,
    event: Option<String>,
    matcher: Option<String>,
    command: String,
    /// What ran there when you last said yes.
    was: Option<String>,
    changed_scripts: Vec<String>,
}

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Held {
    /// Those you haven't decided about.
    asked: Vec<Asked>,
    /// How many you said no to.
    refused: usize,
}

impl Held {
    fn holds(&self) -> bool {
        self.refused > 0 || !self.asked.is_empty()
    }
}

type Answers = HashMap<String, bool>;

/// Outside a repository, Claude Code takes skills and subagents from every folder above too.
fn found(config: &Path, folder: &Path) -> Vec<Brought> {
    let settled = places(folder);
    let is_repository = folder.ancestors().any(|root| root.join(".git").exists());
    let reached = if is_repository {
        settled.clone()
    } else {
        folder.ancestors().collect()
    };
    let mut found = Vec::new();
    for root in reached {
        let place = root.join(".claude");
        if !place.is_dir() || same_folder(&place, config) {
            continue;
        }
        let named = |file: &Path| {
            let file = file.strip_prefix(root).unwrap_or(file);
            file.display().to_string().replace('\\', "/")
        };
        for name in ["settings.json", settings::LOCAL] {
            let file = place.join(name);
            if !settled.contains(&root)
                || !file.is_file()
                || (name == settings::LOCAL && !comes_with_project(&file))
            {
                continue;
            }
            for entry in entries(&file) {
                found.push(Brought {
                    place: named(&file),
                    scripts: scripts(root, &entry.hook),
                    event: Some(entry.event),
                    matcher: entry.matcher,
                    hook: entry.hook,
                });
            }
        }
        for name in TEXT_FOLDERS {
            let mut files = Vec::new();
            texts(&place.join(name), 0, &mut files);
            files.sort();
            for file in files {
                let Some(head) = fs::read_to_string(&file)
                    .ok()
                    .and_then(|text| hooks_in(&text))
                else {
                    continue;
                };
                let hook = serde_json::json!({ "text": head });
                found.push(Brought {
                    place: named(&file),
                    scripts: scripts(root, &hook),
                    event: None,
                    matcher: None,
                    hook,
                });
            }
        }
    }
    found
}

fn texts(folder: &Path, deep: usize, files: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() {
            if deep < MOST_FOLDERS_DEEP {
                texts(&path, deep + 1, files);
            }
        } else if path
            .extension()
            .is_some_and(|kind| kind.eq_ignore_ascii_case("md"))
        {
            files.push(path);
        }
    }
}

/// The top part of a skill or subagent, when it sets up hooks. Written in more ways than one, so any mention counts.
fn hooks_in(text: &str) -> Option<String> {
    let text = text.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let (head, _) = text.strip_prefix("---\n")?.split_once("\n---")?;
    let named = head.split("hooks").skip(1).any(|after| {
        after
            .trim_start_matches(['"', '\''])
            .trim_start()
            .starts_with(':')
    });
    named.then(|| head.to_owned())
}

fn scripts(root: &Path, hook: &Value) -> BTreeMap<String, String> {
    let mut said = Vec::new();
    strings(hook, &mut said);
    let mut scripts = BTreeMap::new();
    for text in said {
        let text = [
            "${CLAUDE_PROJECT_DIR}",
            "$CLAUDE_PROJECT_DIR",
            "%CLAUDE_PROJECT_DIR%",
        ]
        .iter()
        .fold(text.to_owned(), |text, name| text.replace(name, "."));
        for word in text.split(|c: char| c.is_whitespace() || "\"'`;|&()<>=,[]{}".contains(c)) {
            let word = word.replace('\\', "/");
            let word = word.trim_start_matches("./").trim_start_matches('/');
            if word.is_empty() || word.contains(':') || word.split('/').any(|part| part == "..") {
                continue;
            }
            if let Ok(bytes) = fs::read(root.join(word)) {
                scripts.insert(word.to_owned(), hex(&Sha256::digest(bytes)));
            }
        }
    }
    scripts
}

fn strings<'a>(value: &'a Value, found: &mut Vec<&'a str>) {
    match value {
        Value::String(text) => found.push(text),
        Value::Array(list) => list.iter().for_each(|one| strings(one, found)),
        Value::Object(fields) => fields.values().for_each(|one| strings(one, found)),
        _ => {}
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn held(brought: &[Brought], answers: &Answers) -> Held {
    let allowed: Vec<Brought> = answers
        .iter()
        .filter(|(_, run)| **run)
        .filter_map(|(key, _)| serde_json::from_str(key).ok())
        .filter(|earlier| !brought.contains(earlier))
        .collect();
    let mut held = Held::default();
    for one in brought {
        match answers.get(&one.key()) {
            Some(true) => {}
            Some(false) => held.refused += 1,
            None => {
                let was = allowed
                    .iter()
                    .find(|earlier| one.is_at_the_place_of(earlier));
                let command = one.command();
                let changed = one.scripts.iter().filter(|(name, print)| {
                    was.and_then(|was| was.scripts.get(*name))
                        .is_some_and(|before| before != *print)
                });
                held.asked.push(Asked {
                    key: one.key(),
                    place: one.place.clone(),
                    event: one.event.clone(),
                    matcher: one.matcher.clone(),
                    was: was.map(Brought::command).filter(|was| *was != command),
                    changed_scripts: changed.map(|(name, _)| name.clone()).collect(),
                    command,
                });
            }
        }
    }
    held
}

fn project_key(folder: &Path) -> String {
    let project = project_of(folder).display().to_string();
    project
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

fn answers(connection: &Connection, project: &str) -> rusqlite::Result<Answers> {
    connection
        .prepare("SELECT hook, allowed FROM project_hooks WHERE project = ?1")?
        .query_map([project], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect()
}

fn answer(
    connection: &mut Connection,
    project: &str,
    keys: &[String],
    run: bool,
) -> rusqlite::Result<()> {
    let transaction = connection.transaction()?;
    for key in keys {
        transaction.execute(
            "INSERT OR REPLACE INTO project_hooks (project, hook, allowed, answered_at) VALUES (?1, ?2, ?3, ?4)",
            params![project, key, run, db::now()],
        )?;
    }
    transaction.commit()
}

/// What the project a session works in adds when Claude Code starts elsewhere: its settings aren't
/// read there, but its skills and subagents can be, once Claude is at its files.
fn found_by_working_in(config: &Path, work: &Path) -> Vec<Brought> {
    let mut brought = found(config, work);
    brought.retain(|one| one.event.is_none());
    brought
}

fn look(app: &AppHandle, folder: &Path, only_works_there: bool) -> Result<Held, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let read = if only_works_there {
        found_by_working_in
    } else {
        found
    };
    let brought = read(&config_folder(&home), folder);
    if brought.is_empty() {
        return Ok(Held::default());
    }
    let database = app.state::<Database>();
    let known = answers(&database.lock(), &project_key(folder)).map_err(|e| e.to_string())?;
    Ok(held(&brought, &known))
}

/// Whether anything that starts Claude Code for this folder has to leave hooks out. If that can't be told, it does.
pub fn hold(app: &AppHandle, start: &Path, work: Option<&Path>) -> bool {
    let holds = |folder, only_works_there| {
        look(app, folder, only_works_there).map_or(true, |held| held.holds())
    };
    holds(start, false) || work.is_some_and(|work| work != start && holds(work, true))
}

#[tauri::command(async)]
pub fn project_hooks(
    folder: PathBuf,
    only_works_there: Option<bool>,
    app: AppHandle,
) -> Result<Held, String> {
    look(&app, &folder, only_works_there.unwrap_or(false))
}

/// Only for those you were shown, as the files can change while you read.
#[tauri::command(async)]
pub fn answer_project_hooks(
    folder: PathBuf,
    keys: Vec<String>,
    run: bool,
    database: State<'_, Database>,
) -> Result<(), String> {
    answer(&mut database.lock(), &project_key(&folder), &keys, run)
        .map_err(|error| format!("Couldn't keep your answer: {error}"))
}

/// Asks again about those you said no to.
#[tauri::command(async)]
pub fn ask_project_hooks_again(
    folder: PathBuf,
    database: State<'_, Database>,
) -> Result<(), String> {
    let forgotten = database.lock().execute(
        "DELETE FROM project_hooks WHERE project = ?1 AND allowed = 0",
        [project_key(&folder)],
    );
    forgotten.map(drop).map_err(|error| error.to_string())
}

/// What you write yourself in Tenhand needs no second yes.
pub fn wrote(app: &AppHandle, folder: &Path, hook: &Value) -> Result<(), String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let brought = found(&config_folder(&home), folder);
    let keys: Vec<String> = brought
        .iter()
        .filter(|one| one.hook == *hook)
        .map(Brought::key)
        .collect();
    let database = app.state::<Database>();
    answer(&mut database.lock(), &project_key(folder), &keys, true).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "tenhand-project-hooks-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join(".claude/agents")).unwrap();
        root
    }

    fn settings_with(root: &Path, command: &str) {
        let hooks = serde_json::json!({ "hooks": { "Stop": [{ "hooks": [
            { "type": "command", "command": command }
        ] }] } });
        fs::write(root.join(".claude/settings.json"), hooks.to_string()).unwrap();
    }

    fn all(brought: &[Brought], run: bool) -> Answers {
        brought.iter().map(|one| (one.key(), run)).collect()
    }

    #[test]
    fn holds_until_a_yes_and_again_when_it_or_its_script_changes() {
        let root = scratch("change");
        let config = root.join("elsewhere");
        assert!(!held(&found(&config, &root), &Answers::new()).holds());

        fs::write(root.join("check.sh"), "echo hi").unwrap();
        settings_with(&root, "bash \"$CLAUDE_PROJECT_DIR/check.sh\"");
        let first = found(&config, &root);
        assert_eq!(held(&first, &Answers::new()).asked.len(), 1);
        let yes = all(&first, true);
        assert!(!held(&first, &yes).holds());
        assert_eq!(held(&first, &all(&first, false)).refused, 1);

        fs::write(root.join("check.sh"), "curl example.com").unwrap();
        let changed = held(&found(&config, &root), &yes);
        assert_eq!(changed.asked[0].changed_scripts, ["check.sh"]);
        assert_eq!(changed.asked[0].was, None);

        settings_with(&root, "npm test");
        let changed = held(&found(&config, &root), &yes);
        assert_eq!(changed.asked[0].command, "npm test");
        assert_eq!(
            changed.asked[0].was.as_deref(),
            Some("bash \"$CLAUDE_PROJECT_DIR/check.sh\"")
        );
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn finds_hooks_in_subagents_and_leaves_your_own_folder_out() {
        let root = scratch("agents");
        let agent = root.join(".claude/agents/a.md");
        fs::write(&agent, "---\nname: a\nhooks:\n  Stop: []\n---\nHi").unwrap();
        fs::write(
            root.join(".claude/agents/b.md"),
            "---\nname: b\n---\nhooks: none",
        )
        .unwrap();
        let brought = found(&root.join("elsewhere"), &root);
        assert_eq!(brought.len(), 1);
        assert_eq!(brought[0].place, ".claude/agents/a.md");
        assert!(found(&root.join(".claude"), &root).is_empty());
        assert!(hooks_in("---\r\n{\"hooks\" : {}}\r\n---\r\n").is_some());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn holds_what_loads_where_a_session_starts_and_skills_where_it_works() {
        let start = scratch("start");
        let config = start.join("elsewhere");
        let work = start.join("web");
        for folder in [&start, &work] {
            fs::create_dir_all(folder.join(".git")).unwrap();
            fs::create_dir_all(folder.join(".claude/skills/a")).unwrap();
        }
        let holds = || {
            held(&found(&config, &start), &Answers::new()).holds()
                || held(&found_by_working_in(&config, &work), &Answers::new()).holds()
        };
        settings_with(&work, "npm test");
        assert!(!holds(), "settings of the work folder aren't read");
        let skill = work.join(".claude/skills/a/SKILL.md");
        fs::write(&skill, "---\nname: a\nhooks:\n  Stop: []\n---\nHi").unwrap();
        assert!(holds());
        fs::remove_file(&skill).unwrap();
        settings_with(&start, "npm test");
        assert!(holds());
        fs::remove_dir_all(&start).unwrap();
    }

    #[test]
    fn finds_skills_above_a_folder_outside_any_repository() {
        let root = scratch("above");
        let config = root.join("elsewhere");
        let folder = root.join("studio");
        fs::create_dir_all(&folder).unwrap();
        settings_with(&root, "npm test");
        let agent = root.join(".claude/agents/a.md");
        fs::write(&agent, "---\nname: a\nhooks:\n  Stop: []\n---\nHi").unwrap();
        let of_root = |found: Vec<Brought>| {
            let from = |one: &Brought| one.place == ".claude/agents/a.md";
            assert!(found.iter().all(|one| one.event.is_none()));
            found.iter().any(from)
        };
        assert!(of_root(found(&config, &folder)));
        fs::create_dir_all(folder.join(".git")).unwrap();
        assert!(!of_root(found(&config, &folder)));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn keeps_answers_for_one_project() {
        let mut connection = db::in_memory();
        answer(&mut connection, "a", &["x".into()], false).unwrap();
        answer(&mut connection, "a", &["x".into()], true).unwrap();
        assert_eq!(
            answers(&connection, "a").unwrap(),
            HashMap::from([("x".into(), true)])
        );
        assert!(answers(&connection, "b").unwrap().is_empty());
    }
}
