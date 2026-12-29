//! The ways of writing Claude Code offers in a folder, besides its own.

use std::{
    fs, io,
    path::{Path, PathBuf},
};

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::{
    claude_settings as settings,
    config_files::read_text,
    instructions::config_folder,
    skills::{Origin, places, plugins, same_folder, sorted},
    task_templates::file_stem,
};

const FOLDER: &str = "output-styles";
const MAX_DEPTH: usize = 6;

#[derive(Debug, PartialEq, Serialize)]
pub struct Style {
    /// What Claude Code calls it.
    name: String,
    description: Option<String>,
    origin: Origin,
    plugin: Option<String>,
    path: PathBuf,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Styles {
    added: Vec<Style>,
    /// The one Claude Code's own settings choose here.
    usual: Option<String>,
}

/// Without a folder, only what counts everywhere.
#[tauri::command(async)]
pub fn list_output_styles(folder: Option<PathBuf>, app: AppHandle) -> Result<Styles, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    Ok(find(&config_folder(&home), folder.as_deref()))
}

/// Without a folder it's for every project.
#[tauri::command(async)]
pub fn create_output_style(
    folder: Option<PathBuf>,
    name: String,
    description: String,
    instructions: String,
    keep_coding: bool,
    app: AppHandle,
) -> Result<(), String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let place = match folder {
        Some(folder) => folder.join(".claude"),
        None => config_folder(&home),
    };
    let text = file_text(&name, &description, &instructions, keep_coding);
    write_new(&place.join(FOLDER), &name, &text)
        .map_err(|error| format!("Couldn't save the style: {error}"))
}

fn find(config: &Path, folder: Option<&Path>) -> Styles {
    let mut added = Vec::new();
    for root in folder.map(places).unwrap_or_default() {
        let place = root.join(".claude");
        if !same_folder(&place, config) {
            read_place(&place.join(FOLDER), 0, Origin::Project, None, &mut added);
        }
    }
    read_place(&config.join(FOLDER), 0, Origin::Yours, None, &mut added);
    let files = settings::files(config, folder);
    for (plugin, place) in plugins(config, folder, &settings::merged(&files, "enabledPlugins")) {
        let place = place.join(FOLDER);
        read_place(&place, 0, Origin::Plugin, Some(&plugin), &mut added);
    }
    let usual = files.iter().rev().find_map(|file| {
        let style = settings::read(file)?.remove("outputStyle")?;
        Some(style.as_str()?.to_owned())
    });
    Styles { added, usual }
}

fn read_place(
    folder: &Path,
    depth: usize,
    origin: Origin,
    plugin: Option<&str>,
    found: &mut Vec<Style>,
) {
    for path in sorted(folder) {
        if path.is_dir() {
            if depth < MAX_DEPTH {
                read_place(&path, depth + 1, origin, plugin, found);
            }
        } else if path.extension().is_some_and(|kind| kind == "md")
            && let Ok(text) = read_text(&path)
        {
            let plugin = plugin.map(|id| id.split('@').next().unwrap_or(id).to_owned());
            let own = value(&text, "name").unwrap_or_else(|| {
                path.file_stem()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into()
            });
            found.push(Style {
                name: match &plugin {
                    Some(plugin) => format!("{plugin}:{own}"),
                    None => own,
                },
                description: value(&text, "description"),
                origin,
                plugin,
                path,
            });
        }
    }
}

/// A one-line value, or a folded one, from the lines between the dashes at the top.
fn value(text: &str, key: &str) -> Option<String> {
    let (head, _) = text.strip_prefix("---\n")?.split_once("\n---")?;
    let mut lines = head.lines();
    let first = lines.find_map(|line| line.strip_prefix(key)?.strip_prefix(':'))?;
    let value = match first.trim() {
        ">" | "|" | ">-" | "|-" => lines
            .take_while(|line| line.starts_with(' '))
            .map(str::trim)
            .collect::<Vec<_>>()
            .join(" "),
        quoted if quoted.starts_with('"') => {
            serde_json::from_str(quoted).unwrap_or_else(|_| quoted.trim_matches('"').to_owned())
        }
        quoted if quoted.starts_with('\'') => quoted.trim_matches('\'').replace("''", "'"),
        plain => plain.to_owned(),
    };
    Some(value).filter(|value| !value.is_empty())
}

fn file_text(name: &str, description: &str, instructions: &str, keep_coding: bool) -> String {
    let quoted = |text: &str| serde_json::json!(text.trim()).to_string();
    let mut head = format!("name: {}\n", quoted(name));
    if !description.trim().is_empty() {
        head += &format!("description: {}\n", quoted(description));
    }
    if keep_coding {
        head += "keep-coding-instructions: true\n";
    }
    format!("---\n{head}---\n\n{}\n", instructions.trim())
}

fn write_new(folder: &Path, name: &str, text: &str) -> io::Result<()> {
    fs::create_dir_all(folder)?;
    let stem = file_stem(name);
    for number in 1.. {
        let file = match number {
            1 => format!("{stem}.md"),
            _ => format!("{stem}-{number}.md"),
        };
        match fs::File::create_new(folder.join(file)) {
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
            Ok(mut file) => return io::Write::write_all(&mut file, text.as_bytes()),
        }
    }
    unreachable!()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("tenhand-styles-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn write(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    #[test]
    fn finds_styles_as_claude_code_names_them() {
        let dir = scratch("find");
        let (config, project) = (dir.join("home"), dir.join("project"));
        let styles = project.join(".claude").join(FOLDER);
        fs::create_dir_all(project.join(".git")).unwrap();
        fs::create_dir_all(project.join("app")).unwrap();
        write(
            &styles.join("deep/a.md"),
            "---\nname: Notes\ndescription: >\n  Two\n  lines\n---\nx",
        );
        write(&styles.join("bare.md"), "only text");
        write(
            &config.join(FOLDER).join("plain.md"),
            "---\nname: 'It''s plain'\n---\nx",
        );
        write(
            &config.join("settings.json"),
            r#"{"outputStyle":"Concise"}"#,
        );
        let found = find(&config, Some(&project.join("app")));
        let named: Vec<_> = found
            .added
            .iter()
            .map(|style| (style.name.as_str(), style.origin))
            .collect();
        assert_eq!(
            named,
            [
                ("bare", Origin::Project),
                ("Notes", Origin::Project),
                ("It's plain", Origin::Yours)
            ]
        );
        assert_eq!(found.added[1].description.as_deref(), Some("Two lines"));
        assert_eq!(found.usual.as_deref(), Some("Concise"));
        assert_eq!(find(&config, None).added.len(), 1);
    }

    #[test]
    fn reads_back_what_it_writes() {
        let place = scratch("write").join(FOLDER);
        let text = file_text("Say: \"hi\"", " A # line ", " Be kind. ", true);
        write_new(&place, "Say: \"hi\"", &text).unwrap();
        write_new(&place, "say hi", &file_text("b", "", "x", false)).unwrap();
        let saved = fs::read_to_string(place.join("say-hi.md")).unwrap();
        assert_eq!(value(&saved, "name").as_deref(), Some("Say: \"hi\""));
        assert_eq!(value(&saved, "description").as_deref(), Some("A # line"));
        assert!(saved.ends_with("keep-coding-instructions: true\n---\n\nBe kind.\n"));
        let other = fs::read_to_string(place.join("say-hi-2.md")).unwrap();
        assert_eq!(other, "---\nname: \"b\"\n---\n\nx\n");
    }
}
