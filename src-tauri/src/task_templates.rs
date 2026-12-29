//! Tasks to start from: Markdown files in the project, or this computer's own.

use std::path::{Path, PathBuf};
use std::{fs, io};

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::config_files::{read_text, recycle};

const LARGEST: u64 = 64 * 1024;

#[derive(Debug, PartialEq, Serialize)]
pub struct TemplateFile {
    path: PathBuf,
    file: String,
    project: bool,
    /// None when it can't be read.
    text: Option<String>,
}

fn in_project(project: &Path) -> PathBuf {
    project.join(".tenhand").join("tasks")
}

fn own(app: &AppHandle) -> Result<PathBuf, String> {
    let data = app.path().app_local_data_dir();
    Ok(data.map_err(|error| error.to_string())?.join("tasks"))
}

#[tauri::command(async)]
pub fn list_task_templates(
    project: Option<PathBuf>,
    app: AppHandle,
) -> Result<Vec<TemplateFile>, String> {
    let mut found = files_in(&own(&app)?, false);
    if let Some(project) = project {
        found.extend(files_in(&in_project(&project), true));
    }
    Ok(found)
}

/// Without a project it's for every project.
#[tauri::command(async)]
pub fn save_task_template(
    project: Option<PathBuf>,
    name: String,
    text: String,
    app: AppHandle,
) -> Result<(), String> {
    let folder = match project {
        Some(project) => in_project(&project),
        None => own(&app)?,
    };
    save(&folder, &name, &text).map_err(|error| format!("Couldn't save the template: {error}"))
}

#[tauri::command(async)]
pub fn remove_task_template(
    project: Option<PathBuf>,
    path: PathBuf,
    app: AppHandle,
) -> Result<(), String> {
    let folders = [Some(own(&app)?), project.as_deref().map(in_project)];
    if !is_template(&path)
        || !folders
            .iter()
            .flatten()
            .any(|one| path.parent() == Some(one))
    {
        return Err(format!("{} isn't a template.", path.display()));
    }
    recycle(&path)
}

fn is_template(path: &Path) -> bool {
    path.extension()
        .is_some_and(|kind| kind.eq_ignore_ascii_case("md"))
}

fn files_in(folder: &Path, project: bool) -> Vec<TemplateFile> {
    let Ok(entries) = fs::read_dir(folder) else {
        return Vec::new();
    };
    let mut paths: Vec<PathBuf> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| is_template(path) && path.is_file())
        .collect();
    paths.sort();
    paths
        .into_iter()
        .map(|path| {
            let small = path.metadata().is_ok_and(|about| about.len() <= LARGEST);
            TemplateFile {
                file: path
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into(),
                text: small.then(|| read_text(&path).ok()).flatten(),
                path,
                project,
            }
        })
        .collect()
}

fn save(folder: &Path, name: &str, text: &str) -> io::Result<()> {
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

pub fn file_stem(name: &str) -> String {
    let lower = name.to_lowercase();
    let words: Vec<&str> = lower
        .split(|letter: char| !letter.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .collect();
    let stem: String = words.join("-").chars().take(50).collect();
    match stem.trim_end_matches('-') {
        "" => "template".into(),
        stem => stem.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_beside_what_is_there_and_lists_it() {
        let folder = std::env::temp_dir().join(format!("tenhand-tasks-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        assert!(files_in(&folder, true).is_empty());
        save(&folder, "New: screen!", "one").unwrap();
        save(&folder, "New screen", "two").unwrap();
        fs::write(folder.join("broken.md"), [0xff, 0xfe, 0x00]).unwrap();
        fs::write(folder.join("notes.txt"), "no").unwrap();
        let found: Vec<_> = files_in(&folder, true)
            .into_iter()
            .map(|one| (one.file, one.text))
            .collect();
        fs::remove_dir_all(&folder).unwrap();
        assert_eq!(
            found,
            [
                ("broken.md".into(), None),
                ("new-screen-2.md".into(), Some("two".into())),
                ("new-screen.md".into(), Some("one".into())),
            ]
        );
    }

    #[test]
    fn names_a_file_after_its_template() {
        assert_eq!(file_stem("../Ekranas: naujas"), "ekranas-naujas");
        assert_eq!(file_stem("  "), "template");
    }
}
