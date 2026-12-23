//! What a link or a file can hold besides skills: subagents, commands, hooks and connectors.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::skill_import::Entry;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Skill,
    Agent,
    Command,
    Hook,
    Connector,
}

/// A hook or a connector, which is a part of a file instead of one of its own.
#[derive(Debug, PartialEq)]
pub struct Setup {
    pub kind: Kind,
    pub name: String,
    pub runs: bool,
    pub value: Value,
}

const NOTES: [&str; 7] = [
    "readme",
    "changelog",
    "license",
    "contributing",
    "claude",
    "agents",
    "skill",
];

fn file_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

/// A subagent or a command, by the folder it's in.
pub fn text_kind(path: &str) -> Option<Kind> {
    let name = file_name(path).to_lowercase();
    if NOTES.contains(&name.strip_suffix(".md")?) {
        return None;
    }
    let (folders, _) = path.rsplit_once('/')?;
    folders.split('/').find_map(|part| match part {
        "agents" => Some(Kind::Agent),
        "commands" => Some(Kind::Command),
        _ => None,
    })
}

/// A file that can set up hooks or connectors.
pub fn is_setup(path: &str) -> bool {
    let name = file_name(path);
    name == ".mcp.json"
        || path == "hooks.json"
        || path.ends_with("hooks/hooks.json")
        || path == ".claude/settings.json"
        || path.ends_with("/.claude/settings.json")
}

/// The files in a repository or a folder worth offering, apart from what belongs to a skill.
pub fn others<'a>(files: &'a [Entry], skills: &[String]) -> impl Iterator<Item = &'a Entry> {
    let skills = skills.to_vec();
    files.iter().filter(move |file| {
        let in_skill = skills.iter().any(|skill| {
            skill.is_empty()
                || file
                    .path
                    .strip_prefix(skill.as_str())
                    .is_some_and(|rest| rest.starts_with('/'))
        });
        !file.special && !in_skill && (text_kind(&file.path).is_some() || is_setup(&file.path))
    })
}

fn is_server(value: &Value) -> bool {
    value["command"].is_string() || value["url"].is_string()
}

pub fn setups(text: &[u8]) -> Vec<Setup> {
    let text = text.strip_prefix(b"\xef\xbb\xbf").unwrap_or(text);
    let Ok(Value::Object(all)) = serde_json::from_slice::<Value>(text) else {
        return Vec::new();
    };
    let mut found: Vec<Setup> = Vec::new();
    let mut add = |setup: Setup| {
        if !found.contains(&setup) {
            found.push(setup);
        }
    };
    for (event, groups) in all
        .get("hooks")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
    {
        for group in groups.as_array().into_iter().flatten() {
            for hook in group["hooks"].as_array().into_iter().flatten() {
                if hook.is_object() {
                    add(Setup {
                        kind: Kind::Hook,
                        name: event.clone(),
                        runs: true,
                        value: json!({ "event": event, "matcher": group["matcher"], "hook": hook }),
                    });
                }
            }
        }
    }
    for (name, server) in servers(&all).into_iter().flatten() {
        if is_server(server) {
            add(Setup {
                kind: Kind::Connector,
                name: name.clone(),
                runs: server["command"].is_string(),
                value: server.clone(),
            });
        }
    }
    found
}

/// Some files leave out the `mcpServers` around them.
fn servers(all: &Map<String, Value>) -> Option<&Map<String, Value>> {
    match all.get("mcpServers") {
        Some(servers) => servers.as_object(),
        None => (!all.is_empty() && all.values().all(is_server)).then_some(all),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn goes_by_the_folder_a_text_is_in() {
        assert_eq!(text_kind("agents/a.md"), Some(Kind::Agent));
        assert_eq!(
            text_kind("kit/.claude/commands/git/commit.md"),
            Some(Kind::Command)
        );
        assert_eq!(text_kind("commands/agents/new.md"), Some(Kind::Command));
        for other in [
            "agents/README.md",
            "a.md",
            "agents.md",
            "agents/run.py",
            "myagents/a.md",
        ] {
            assert_eq!(text_kind(other), None, "{other}");
        }
    }

    #[test]
    fn leaves_out_what_belongs_to_a_skill() {
        let files = [
            "skills/a/SKILL.md",
            "skills/a/agents/grader.md",
            "skills/ab/agents/x.md",
            "agents/b.md",
            "hooks/hooks.json",
            ".mcp.json",
            ".claude/settings.json",
            "settings.json",
        ]
        .map(|path| Entry {
            path: path.into(),
            size: 1,
            executable: false,
            special: false,
        });
        let found: Vec<_> = others(&files, &["skills/a".into()])
            .map(|file| file.path.as_str())
            .collect();
        assert_eq!(
            found,
            [
                "skills/ab/agents/x.md",
                "agents/b.md",
                "hooks/hooks.json",
                ".mcp.json",
                ".claude/settings.json"
            ]
        );
        assert_eq!(others(&files, &[String::new()]).count(), 0);
    }

    #[test]
    fn takes_hooks_and_connectors_out_of_a_file() {
        let found = setups(
            br#"{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"a"},{"type":"command","command":"a"}]}],
                "PostToolUse":[{"matcher":"Edit","hooks":[{"type":"command","command":"b"}]}]},
                "mcpServers":{"db":{"command":"npx"},"web":{"url":"https://x.dev"},"odd":1}}"#,
        );
        let said: Vec<_> = found
            .iter()
            .map(|one| (one.kind, one.name.as_str(), one.runs))
            .collect();
        assert_eq!(
            said,
            [
                (Kind::Hook, "Stop", true),
                (Kind::Hook, "PostToolUse", true),
                (Kind::Connector, "db", true),
                (Kind::Connector, "web", false),
            ]
        );
        let edit = found.iter().find(|one| one.name == "PostToolUse").unwrap();
        assert_eq!(edit.value["matcher"], "Edit");
        assert_eq!(edit.value["hook"]["command"], "b");

        assert_eq!(setups(br#"{"db":{"command":"npx"}}"#).len(), 1);
        for nothing in ["{}", "[]", "no", r#"{"name":"x","url":"y"}"#] {
            assert!(setups(nothing.as_bytes()).is_empty(), "{nothing}");
        }
    }
}
