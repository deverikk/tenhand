use std::{
    collections::HashSet,
    fs::File,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
};

use rusqlite::Connection;
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, State};

use crate::{
    db::Database,
    instructions::{config_home, project_key},
};

const MOST_SESSIONS: i64 = 200;
/// Longer ones are mostly pasted text.
const LONGEST: usize = 4000;
/// A line this long holds pictures.
const LONGEST_LINE: usize = 1_000_000;

#[derive(Debug, PartialEq, Serialize)]
pub struct Typed {
    session: String,
    text: String,
}

fn transcripts(
    connection: &Connection,
    config: &Path,
    folder: &str,
) -> rusqlite::Result<Vec<(String, PathBuf)>> {
    connection
        .prepare(
            "SELECT id, coalesce(start_folder, worktree, folder) FROM sessions
             WHERE folder_key(folder) = folder_key(?1) ORDER BY updated_at DESC LIMIT ?2",
        )?
        .query_map((folder, MOST_SESSIONS), |row| {
            let (id, cwd): (String, String) = (row.get(0)?, row.get(1)?);
            let path = config
                .join("projects")
                .join(project_key(&cwd))
                .join(format!("{id}.jsonl"));
            Ok((id, path))
        })?
        .collect()
}

/// Leaves out the notes for Claude that are put in front of a message.
fn without_reminders(mut text: &str) -> &str {
    loop {
        text = text.trim();
        let rest = text
            .strip_prefix("<system-reminder>")
            .and_then(|rest| rest.split_once("</system-reminder>"));
        match rest {
            Some((_, rest)) => text = rest,
            None => return text,
        }
    }
}

/// When it was sent and what the user typed, for a line that is a message of theirs.
fn typed(line: &str) -> Option<(String, String)> {
    if line.len() > LONGEST_LINE || !line.contains(r#""type":"user""#) {
        return None;
    }
    let entry: Value = serde_json::from_str(line).ok()?;
    let is = |key: &str| entry[key].as_bool().unwrap_or(false);
    let origin = entry["origin"]["kind"].as_str().unwrap_or("human");
    if entry["type"] != "user"
        || is("isMeta")
        || is("isSidechain")
        || is("isCompactSummary")
        || origin != "human"
    {
        return None;
    }
    let blocks = match &entry["message"]["content"] {
        Value::String(text) => vec![text.as_str()],
        Value::Array(blocks) if blocks.iter().all(|block| block["type"] != "tool_result") => blocks
            .iter()
            .filter_map(|block| block["text"].as_str())
            .collect(),
        _ => return None,
    };
    let text = blocks
        .into_iter()
        .map(without_reminders)
        .filter(|text| !text.is_empty() && !text.starts_with(['<', '[']))
        .collect::<Vec<_>>()
        .join("\n");
    let at = entry["timestamp"].as_str().unwrap_or_default();
    (!text.is_empty() && text.len() <= LONGEST).then(|| (at.into(), text))
}

fn read(transcripts: Vec<(String, PathBuf)>) -> Vec<Typed> {
    let mut seen = HashSet::new();
    let mut found = Vec::new();
    for (session, path) in transcripts {
        let Ok(file) = File::open(path) else { continue };
        let mut reader = BufReader::new(file);
        let mut line = Vec::new();
        while matches!(reader.read_until(b'\n', &mut line), Ok(read) if read > 0) {
            let message = std::str::from_utf8(&line).ok().and_then(typed);
            line.clear();
            // A session made from another one starts with a copy of its messages.
            if let Some(message) = message
                && seen.insert(message.clone())
            {
                found.push(Typed {
                    session: session.clone(),
                    text: message.1,
                });
            }
        }
    }
    found
}

/// What the user typed in this project's sessions, the newest session first.
#[tauri::command(async)]
pub fn typed_messages(
    folder: String,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<Vec<Typed>, String> {
    let config = config_home(app)?;
    let transcripts =
        transcripts(&database.lock(), &config, &folder).map_err(|error| error.to_string())?;
    Ok(read(transcripts))
}

#[cfg(test)]
mod tests {
    use std::fs;

    use serde_json::json;

    use super::*;
    use crate::db;

    fn user(at: &str, content: Value) -> Value {
        json!({ "type": "user", "timestamp": at, "message": { "role": "user", "content": content } })
    }

    #[test]
    fn reads_only_what_the_user_typed() {
        let text = |entry: Value| typed(&entry.to_string()).map(|(_, text)| text);
        let plain = user("1", json!("Use pnpm"));
        assert_eq!(text(plain.clone()).as_deref(), Some("Use pnpm"));
        let noted = json!([
            { "type": "text", "text": "<system-reminder>Never say</system-reminder>\n<system-reminder>x</system-reminder>" },
            { "type": "text", "text": "<system-reminder>y</system-reminder> Fix it" },
        ]);
        assert_eq!(text(user("1", noted)).as_deref(), Some("Fix it"));
        let result = json!([{ "type": "tool_result", "content": "Never do this" }]);
        assert_eq!(text(user("1", result)), None);
        assert_eq!(text(user("1", json!("<command-name>/clear"))), None);
        assert_eq!(text(user("1", json!("x".repeat(LONGEST + 1)))), None);
        for (key, value) in [
            ("isMeta", json!(true)),
            ("isCompactSummary", json!(true)),
            ("origin", json!({ "kind": "peer" })),
        ] {
            let mut entry = plain.clone();
            entry[key] = value;
            assert_eq!(text(entry), None, "{key}");
        }
    }

    #[test]
    fn finds_the_sessions_of_a_project_and_skips_copied_messages() {
        let config = std::env::temp_dir().join(format!("tenhand-typed-{}", std::process::id()));
        let connection = db::in_memory();
        let add = |id: &str, folder: &str, worktree: Option<&str>, at: i64, lines: &[Value]| {
            connection
                .execute(
                    "INSERT INTO sessions (id, folder, worktree, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)",
                    (id, folder, worktree, at),
                )
                .unwrap();
            let kept = config
                .join("projects")
                .join(project_key(worktree.unwrap_or(folder)));
            fs::create_dir_all(&kept).unwrap();
            let text: String = lines.iter().map(|line| format!("{line}\n")).collect();
            fs::write(kept.join(format!("{id}.jsonl")), text).unwrap();
        };
        let first = user("1", json!("Use pnpm"));
        add("a", r"C:\app", None, 1, std::slice::from_ref(&first));
        add(
            "b",
            r"C:\app",
            Some(r"C:\app\wt"),
            2,
            &[first, user("2", json!("No npm"))],
        );
        add("c", r"C:\other", None, 3, &[user("3", json!("Else"))]);
        crate::sessions::set_start_folder(&connection, "a", Some(r"C:\studio")).unwrap();
        let paths = transcripts(&connection, &config, "c:/app").unwrap();
        assert!(paths[1].1.ends_with(r"projects\C--studio\a.jsonl"));
        crate::sessions::set_start_folder(&connection, "a", None).unwrap();
        let found = read(transcripts(&connection, &config, "c:/app").unwrap());
        let found: Vec<_> = found
            .iter()
            .map(|one| (one.session.as_str(), one.text.as_str()))
            .collect();
        fs::remove_dir_all(&config).unwrap();
        assert_eq!(found, [("b", "Use pnpm"), ("b", "No npm")]);
    }
}
