use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};
use tauri::State;

use crate::db::Database;
use crate::file_links::list_files;

pub(crate) const MOST_FILES: usize = 20_000;
const DEEPEST: usize = 8;
const START: usize = 1_500;
const END: usize = 3_000;
const LEFT_OUT: [&str; 6] = [
    "node_modules",
    "target",
    "dist",
    "build",
    "venv",
    "__pycache__",
];

/// The files under a folder, relative to it with forward slashes, without what git ignores.
#[tauri::command]
pub async fn mention_files(cwd: PathBuf) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let listed = list_files(&cwd);
        if listed.is_empty() {
            walk(&cwd)
        } else {
            listed
        }
    })
    .await
    .map_err(|error| error.to_string())
}

pub(crate) fn walk(root: &Path) -> Vec<String> {
    let mut found = Vec::new();
    let mut folders = vec![(root.to_path_buf(), String::new(), 0)];
    while let Some((folder, inside, depth)) = folders.pop() {
        for entry in fs::read_dir(&folder).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if name.starts_with('.') {
                continue;
            }
            let shown = format!("{inside}{name}");
            if kind.is_file() {
                found.push(shown);
                if found.len() >= MOST_FILES {
                    return found;
                }
            } else if kind.is_dir() && depth < DEEPEST && !LEFT_OUT.contains(&name.as_str()) {
                folders.push((entry.path(), format!("{shown}/"), depth + 1));
            }
        }
    }
    found.sort();
    found
}

/// How a session began and where it got to, short enough to go along with a message.
#[tauri::command(async)]
pub fn session_excerpt(
    session_id: String,
    database: State<'_, Database>,
) -> Result<String, String> {
    excerpt_of(&database.lock(), &session_id)
        .map_err(|error| format!("Couldn't read the session: {error}"))?
        .ok_or_else(|| "This session hasn't been read yet.".into())
}

fn excerpt_of(connection: &Connection, id: &str) -> rusqlite::Result<Option<String>> {
    connection
        .query_row(
            "SELECT body FROM session_text WHERE session_id = ?1",
            params![id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map(|body| body.map(|body| shorten(&body)))
}

fn shorten(body: &str) -> String {
    let length = body.chars().count();
    if length <= START + END {
        return body.to_string();
    }
    let start: String = body.chars().take(START).collect();
    let end: String = body.chars().skip(length - END).collect();
    format!("{start}\n\n[The middle is left out.]\n\n{end}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn walks_a_folder_without_git() {
        let root = std::env::temp_dir().join(format!("tenhand-mentions-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for path in ["a.txt", "src/b.ts", "node_modules/c.js", ".secret/d"] {
            let path = root.join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, "x").unwrap();
        }
        assert_eq!(walk(&root), ["a.txt", "src/b.ts"]);
        assert!(walk(&root.join("gone")).is_empty());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn keeps_the_start_and_end_of_a_long_session() {
        assert_eq!(shorten("short"), "short");
        let long = format!("{}{}{}", "a".repeat(START), "é".repeat(50), "z".repeat(END));
        let shown = shorten(&long);
        assert!(shown.starts_with("aaa") && shown.ends_with("zzz"));
        assert!(!shown.contains('é') && shown.contains("left out"));
    }

    #[test]
    fn finds_nothing_for_a_session_that_was_not_read() {
        let connection = crate::db::in_memory();
        assert_eq!(excerpt_of(&connection, "missing").unwrap(), None);
    }
}
