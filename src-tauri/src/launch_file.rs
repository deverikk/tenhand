//! The servers a project lists in `.claude/launch.json`, as commands to save.

use std::{fs, path::Path};

use serde::Serialize;
use serde_json::{Map, Value};

use crate::{
    connectors::is_secret,
    logging::hide_secrets,
    run_commands::{self, SavedCommand},
};

pub const FILE: &str = ".claude/launch.json";

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Launch {
    #[serde(flatten)]
    pub saved: SavedCommand,
    /// Variables it sets that aren't copied, as they look like keys.
    left_out: Vec<String>,
    /// The folder it wants, when that isn't in the project.
    outside: Option<String>,
}

pub fn read(project: &Path) -> Result<Vec<Launch>, String> {
    let text = match fs::read_to_string(project.join(FILE)) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(format!("Couldn't read {FILE}: {error}")),
    };
    let root: Value = serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|error| format!("{FILE} can't be read: {error}"))?;
    let mut found: Vec<Launch> = Vec::new();
    for entry in root["configurations"].as_array().into_iter().flatten() {
        let Some(mut launch) = launch(project, entry) else {
            continue;
        };
        if found
            .iter()
            .any(|other| other.saved.line() == launch.saved.line())
        {
            continue;
        }
        launch.saved.name = run_commands::unused(&launch.saved.name, |name| {
            found
                .iter()
                .any(|other| other.saved.name.eq_ignore_ascii_case(name))
        });
        found.push(launch);
    }
    Ok(found)
}

fn launch(project: &Path, entry: &Value) -> Option<Launch> {
    let text = |key: &str| {
        let text = entry[key].as_str().map(str::trim);
        text.filter(|text| !text.is_empty())
    };
    let program = text("runtimeExecutable")?;
    let words: Vec<String> = match &entry["runtimeArgs"] {
        Value::Null => Vec::new(),
        Value::Array(words) => words.iter().map(plain).collect::<Option<_>>()?,
        _ => return None,
    };
    let (mut set, left_out) = variables(entry["env"].as_object());
    set.push(line(program, &words));
    let command = set.join("; ");

    let wanted = text("cwd").filter(|folder| !matches!(*folder, "." | "./" | ".\\"));
    let folder = wanted.and_then(|folder| folder_in(project, folder));
    let port = entry["port"]
        .as_u64()
        .and_then(|port| u16::try_from(port).ok())
        .filter(|port| *port != 0);
    let url = text("url").filter(|url| run_commands::is_local(url));
    let name = text("name").unwrap_or(program);
    // It would stand in a saved line, where nobody sees it.
    if [name, &command].iter().any(|text| text.contains(unseen)) {
        return None;
    }
    Some(Launch {
        saved: SavedCommand {
            name: name.to_owned(),
            command,
            folder: folder.clone().unwrap_or_default(),
            preview: port.is_some() || url.is_some(),
            port,
            url: url.map(str::to_owned),
            stop_on_archive: true,
            others: Map::new(),
        },
        left_out,
        outside: wanted.filter(|_| folder.is_none()).map(str::to_owned),
    })
}

fn unseen(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{ad}' | '\u{61c}' | '\u{180e}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')
}

fn plain(value: &Value) -> Option<String> {
    match value {
        Value::String(text) => Some(text.clone()),
        Value::Number(number) => Some(number.to_string()),
        Value::Bool(on) => Some(on.to_string()),
        _ => None,
    }
}

fn folder_in(project: &Path, folder: &str) -> Option<String> {
    let path = Path::new(folder);
    let inside = if path.is_absolute() {
        let whole = |path: &Path| path.display().to_string().replace('/', "\\").to_lowercase();
        let (root, wanted) = (whole(project), whole(path));
        let rest = wanted.strip_prefix(root.trim_end_matches('\\'))?;
        if !rest.is_empty() && !rest.starts_with('\\') {
            return None;
        }
        let depth = project.components().count();
        path.components().skip(depth).collect()
    } else {
        path.to_owned()
    };
    let inside = inside.display().to_string().replace('\\', "/");
    run_commands::inside(Path::new(""), &inside).ok()?;
    Some(
        inside
            .trim_start_matches("./")
            .trim_end_matches('/')
            .to_owned(),
    )
}

/// Statements that set the variables, and the names of those that look like keys.
fn variables(all: Option<&Map<String, Value>>) -> (Vec<String>, Vec<String>) {
    let mut set = Vec::new();
    let mut left_out = Vec::new();
    for (name, value) in all.into_iter().flatten() {
        let named = name.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_')
            && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
        match plain(value) {
            Some(value) if named && !is_secret(name, &value) && hide_secrets(&value) == value => {
                set.push(format!("$env:{name} = {}", quoted(&value)));
            }
            _ => left_out.push(name.clone()),
        }
    }
    (set, left_out)
}

/// The line that runs a program with these words in PowerShell, each reaching it as it is.
fn line(program: &str, words: &[String]) -> String {
    let start = if program.starts_with(|c: char| c.is_ascii_alphabetic() || c == '.')
        && program.chars().all(is_plain)
    {
        program.to_owned()
    } else {
        format!("& {}", quoted(program))
    };
    let words = words.iter().map(|word| argument(word));
    std::iter::once(start)
        .chain(words)
        .collect::<Vec<_>>()
        .join(" ")
}

fn is_plain(c: char) -> bool {
    c.is_ascii_alphanumeric() || "_-./\\:".contains(c)
}

fn argument(word: &str) -> String {
    let option = word.trim_start_matches('-');
    let dashes = word.len() - option.len();
    // PowerShell keeps a bare `--` for itself, and splits an option at a dot or colon.
    let bare = match dashes {
        0 => {
            word.starts_with(|c: char| c.is_ascii_alphabetic() || "./".contains(c))
                && word.chars().all(is_plain)
                || is_count(word)
        }
        1 | 2 => {
            option.starts_with(|c: char| c.is_ascii_alphabetic())
                && option
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "_-=/".contains(c))
        }
        _ => false,
    };
    if bare {
        return word.to_owned();
    }
    if word.is_empty() {
        return r#"'""'"#.into();
    }
    quoted(&escaped(word))
}

/// PowerShell reads other numbers its own way, such as `007` or `1.10`.
fn is_count(word: &str) -> bool {
    word.len() < 10
        && !(word.len() > 1 && word.starts_with('0'))
        && !word.is_empty()
        && word.bytes().all(|byte| byte.is_ascii_digit())
}

/// Windows PowerShell puts quotes around a word with a space, but escapes nothing in it.
fn escaped(word: &str) -> String {
    let mut text = String::new();
    let mut slashes = 0;
    for c in word.chars() {
        if c == '"' {
            text.push_str(&"\\".repeat(slashes + 1));
        }
        slashes = if c == '\\' { slashes + 1 } else { 0 };
        text.push(c);
    }
    if word.contains(char::is_whitespace) {
        text.push_str(&"\\".repeat(slashes));
    }
    text
}

fn quoted(text: &str) -> String {
    let mut quoted = String::from("'");
    for c in text.chars() {
        // PowerShell takes the curly ones for the same thing.
        if matches!(c, '\'' | '\u{2018}'..='\u{201b}') {
            quoted.push(c);
        }
        quoted.push(c);
    }
    quoted.push('\'');
    quoted
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn one(entry: Value) -> Option<Launch> {
        launch(Path::new(r"C:\code\app"), &entry)
    }

    #[test]
    fn turns_an_entry_into_a_command() {
        let found = one(json!({
            "name": "Web app",
            "runtimeExecutable": "npm",
            "runtimeArgs": ["run", "dev", "--", "--port", 3000],
            "port": 3000,
            "cwd": "packages/web",
        }))
        .unwrap();
        assert_eq!(found.saved.name, "Web app");
        assert_eq!(found.saved.command, "npm run dev '--' --port 3000");
        assert_eq!(found.saved.folder, "packages/web");
        assert_eq!((found.saved.port, found.saved.preview), (Some(3000), true));
        assert!(found.left_out.is_empty() && found.outside.is_none());

        let plain =
            one(json!({ "name": "Jobs", "runtimeExecutable": "node", "runtimeArgs": ["jobs.js"] }));
        assert!(!plain.unwrap().saved.preview);
        let address = json!({ "runtimeExecutable": "node", "url": "http://localhost:4000/app" });
        let address = one(address).unwrap().saved;
        assert_eq!((address.name.as_str(), address.preview), ("node", true));
        let far = one(json!({ "runtimeExecutable": "node", "url": "https://example.com" }));
        assert_eq!(far.unwrap().saved.url, None);
    }

    #[test]
    fn leaves_out_entries_it_cannot_run() {
        assert!(
            one(json!({ "name": "Running", "port": 3000, "url": "http://localhost:3000" }))
                .is_none()
        );
        assert!(one(json!({ "name": "Empty", "runtimeExecutable": " " })).is_none());
        assert!(one(json!({ "runtimeExecutable": "node", "runtimeArgs": "x" })).is_none());
        for hidden in ["a\nb", "a\u{202e}b", "a\u{200b}b"] {
            assert!(one(json!({ "runtimeExecutable": "node", "runtimeArgs": [hidden] })).is_none());
        }
    }

    #[test]
    fn never_copies_what_looks_like_a_key() {
        let found = one(json!({
            "runtimeExecutable": "npm",
            "env": {
                "NODE_ENV": "it's",
                "API_KEY": "abc",
                "DATABASE": "postgres://me:pw@host/db",
                "OTHER": "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
                "bad name": "x",
            },
        }))
        .unwrap();
        assert_eq!(found.saved.command, "$env:NODE_ENV = 'it''s'; npm");
        assert_eq!(found.left_out.len(), 4);
    }

    #[test]
    fn uses_a_folder_only_inside_the_project() {
        let folder = |cwd: &str| {
            let found = one(json!({ "runtimeExecutable": "x", "cwd": cwd })).unwrap();
            (found.saved.folder, found.outside.is_some())
        };
        assert_eq!(folder("."), (String::new(), false));
        assert_eq!(folder("./web/"), ("web".into(), false));
        assert_eq!(folder(r"c:\Code\app\Web"), ("Web".into(), false));
        for outside in ["../other", r"C:\code\apple", r"C:\Windows", "web/../../x"] {
            assert_eq!(folder(outside), (String::new(), true), "{outside}");
        }
    }

    #[test]
    fn quotes_only_what_needs_it() {
        let words = [
            "run",
            "dev:web",
            "--host=0.0.0.0",
            "-Dx.y=1",
            "a b",
            "$HOME",
            "it's",
            "",
            "007",
            "@x",
            "a;b",
        ];
        assert_eq!(
            words.map(argument).join(" "),
            r#"run dev:web '--host=0.0.0.0' '-Dx.y=1' 'a b' '$HOME' 'it''s' '""' '007' '@x' 'a;b'"#
        );
        assert_eq!(
            line(r"C:\Program Files\x.exe", &[]),
            r"& 'C:\Program Files\x.exe'"
        );
        assert_eq!(line("7z", &[]), "& '7z'");
    }

    #[cfg(windows)]
    #[test]
    fn every_word_reaches_the_program_as_it_is() {
        let words = [
            "plain",
            "a b",
            "$env:PATH",
            "`n",
            "it's",
            "\u{2019};exit 9;\u{2019}",
            r#"say "hi there""#,
            r#"{"a":"b"}"#,
            "",
            "007",
            "1.10",
            "0x10",
            "--host=0.0.0.0",
            "-Dx.y=1",
            "--a:b",
            "a,b",
            "@x",
            "(x)",
            "%PATH%",
            "a|b",
            "a;b",
            "#x",
            r"C:\dir with space\",
            r#"end\""#,
            "&& exit 9",
            "*",
        ];
        let mut all = vec!["rev-parse".to_owned(), "--sq-quote".into()];
        all.extend(words.map(str::to_owned));
        let folder = std::env::temp_dir();
        let command = crate::shells::one_line(&line("git", &all), &folder);
        let argv = command.get_argv();
        let output = std::process::Command::new(&argv[0])
            .args(&argv[1..])
            .current_dir(&folder)
            .output()
            .unwrap();
        let expected: String = words
            .iter()
            .map(|word| format!(" '{}'", word.replace('\'', r"'\''")))
            .collect();
        assert!(output.status.success());
        assert_eq!(String::from_utf8_lossy(&output.stdout).trim_end(), expected);
    }
}
