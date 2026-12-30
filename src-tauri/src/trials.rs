//! Trying a skill in a copy of the project that is thrown away afterwards.

use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
    thread,
    time::Duration,
};

use serde::Deserialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, State};

use crate::{
    folders::is_valid_session_id,
    instructions::{config_folder, project_key},
    sidecar::{Command, SessionMode, Sidecar, Trial},
    worktree::git,
};

const PREFIX: &str = "try-";
const DELETE_TRIES: u32 = 20;
const DELETE_PAUSE: Duration = Duration::from_millis(250);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tried {
    /// Where the skill is, for the files next to it. It doesn't have to be saved yet.
    path: PathBuf,
    name: String,
    command: bool,
    text: String,
}

/// Trials are never saved as sessions, so their events go their own way.
pub fn is_trial(payload: &Value) -> bool {
    [&payload["sessionId"], &payload["command"]["sessionId"]]
        .iter()
        .any(|id| id.as_str().is_some_and(|id| id.starts_with(PREFIX)))
}

/// Gives back the folder Claude works in.
#[tauri::command(async)]
pub fn start_trial(
    id: String,
    folder: Option<PathBuf>,
    skill: Tried,
    prompt: String,
    app: AppHandle,
    sidecar: State<'_, Sidecar>,
) -> Result<PathBuf, String> {
    let copy = copy_path(&app, &id)?;
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let config = config_folder(&home);
    let started = prepare(&copy, folder.as_deref(), &skill).and_then(|cwd| {
        sidecar.send_as(
            &crate::accounts::in_use(&app)?,
            &Command::SessionStart {
                session_id: id,
                cwd: cwd.display().to_string(),
                prompt,
                attachments: Vec::new(),
                attachments_folder: None,
                resume: false,
                permission_mode: Some(SessionMode::Default),
                model: None,
                effort: None,
                port: None,
                resume_at: None,
                without_connectors: crate::connectors::held_back(&app, &cwd),
                keys: crate::connectors::keys(&cwd),
                work_folder: None,
                fixing: None,
                without_hooks: crate::project_hooks::hold(
                    &app,
                    folder.as_deref().unwrap_or(&cwd),
                    None,
                ),
                options: None,
                spent: None,
                suggest: false,
                r#loop: false,
                starts_sessions: false,
                trial: Some(Trial {
                    without_user_settings: is_yours(&config, &skill),
                }),
            },
        )?;
        Ok(cwd)
    });
    if started.is_err() {
        let _ = delete(&copy);
    }
    started
}

#[tauri::command(async)]
pub fn stop_trial(id: String, sidecar: State<'_, Sidecar>) -> Result<(), String> {
    sidecar.send(&Command::SessionStop { session_id: id })
}

/// Deletes the copy, once whatever still runs in it has let go. Claude must have stopped first.
#[tauri::command(async)]
pub fn close_trial(id: String, app: AppHandle) -> Result<(), String> {
    let copy = copy_path(&app, &id)?;
    if let Ok(home) = app.path().home_dir() {
        forget(&config_folder(&home), &copy);
    }
    for _ in 1..DELETE_TRIES {
        if delete(&copy).is_ok() {
            return Ok(());
        }
        thread::sleep(DELETE_PAUSE);
    }
    delete(&copy).map_err(|error| format!("Couldn't delete the copy: {error}"))
}

/// Copies from before the app was closed or killed.
pub fn sweep(app: &AppHandle) {
    let Ok(root) = trials_root(app) else { return };
    let config = app.path().home_dir().map(|home| config_folder(&home));
    thread::spawn(move || {
        if let (Ok(config), Ok(copies)) = (config, fs::read_dir(&root)) {
            for copy in copies.flatten() {
                forget(&config, &copy.path());
            }
        }
        if let Err(error) = delete(&root) {
            log_error!("[trials] could not delete old copies: {error}");
        }
    });
}

/// Claude Code keeps a folder with notes for each place it runs in.
fn forget(config: &Path, copy: &Path) {
    let key = project_key(&copy.display().to_string());
    let Ok(kept) = fs::read_dir(config.join("projects")) else {
        return;
    };
    for entry in kept.flatten() {
        if !entry.file_name().to_string_lossy().starts_with(&key) {
            continue;
        }
        if let Err(error) = delete(&entry.path()) {
            log_error!("[trials] could not delete the notes from a copy: {error}");
        }
    }
}

fn trials_root(app: &AppHandle) -> Result<PathBuf, String> {
    let data = app.path().app_local_data_dir();
    Ok(data.map_err(|error| error.to_string())?.join("trials"))
}

fn copy_path(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    if !id.starts_with(PREFIX) || !is_valid_session_id(id) {
        return Err(format!("Invalid trial id: {id}"));
    }
    Ok(trials_root(app)?.join(id))
}

/// Your own skill would win over the one being tried.
fn is_yours(config: &Path, skill: &Tried) -> bool {
    config.join("skills").join(&skill.name).exists()
        || config
            .join("commands")
            .join(format!("{}.md", skill.name))
            .exists()
}

fn prepare(copy: &Path, folder: Option<&Path>, skill: &Tried) -> Result<PathBuf, String> {
    let plain = !skill.name.is_empty()
        && !skill.name.starts_with('.')
        && !skill.name.contains(['/', '\\', ':']);
    if !plain {
        return Err("Give the skill a name first.".into());
    }
    let cwd = match folder.and_then(|folder| Some((folder, repository(folder)?))) {
        Some((folder, top)) => {
            clone(&top, copy)?;
            let inside = git(folder, &["rev-parse", "--show-prefix"])?;
            copy.join(inside)
        }
        None => copy.to_path_buf(),
    };
    let failed = |error: std::io::Error| format!("Couldn't put the skill in the copy: {error}");
    let place = cwd.join(".claude");
    if skill.command {
        let commands = place.join("commands");
        fs::create_dir_all(&commands).map_err(failed)?;
        fs::write(commands.join(format!("{}.md", skill.name)), &skill.text).map_err(failed)?;
    } else {
        let target = place.join("skills").join(&skill.name);
        delete(&target).map_err(failed)?;
        fs::create_dir_all(&target).map_err(failed)?;
        if let Some(files) = skill.path.parent().filter(|files| files.is_dir()) {
            copy_files(files, &target).map_err(failed)?;
        }
        fs::write(target.join("SKILL.md"), &skill.text).map_err(failed)?;
    }
    // Trying a skill works while it's off.
    let settings = json!({ "skillOverrides": { &skill.name: "on" } });
    fs::write(place.join("settings.local.json"), settings.to_string()).map_err(failed)?;
    Ok(cwd)
}

/// The top of the folder's repository, when it has something to copy.
fn repository(folder: &Path) -> Option<PathBuf> {
    git(folder, &["rev-parse", "--verify", "HEAD"]).ok()?;
    git(folder, &["rev-parse", "--show-toplevel"])
        .ok()
        .map(PathBuf::from)
}

fn clone(top: &Path, copy: &Path) -> Result<(), String> {
    if let Some(root) = copy.parent() {
        fs::create_dir_all(root).map_err(|error| format!("Couldn't make a copy: {error}"))?;
    }
    let target = copy.display().to_string();
    let source = top.display().to_string();
    let args = ["clone", "--quiet", "--shared", "--", &source, &target];
    git(top, &args).map_err(|error| format!("Couldn't copy the project: {error}"))?;
    // A clone calls the project itself its origin, and a push would reach it.
    match git(top, &["remote", "get-url", "origin"]) {
        Ok(url) => {
            git(copy, &["remote", "set-url", "origin", &url])?;
            git(copy, &["remote", "set-url", "--push", "origin", "disabled"])?;
        }
        Err(_) => {
            git(copy, &["remote", "remove", "origin"])?;
        }
    }
    Ok(())
}

fn copy_files(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        if entry.file_name() == ".git" {
            continue;
        }
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_files(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

fn delete(folder: &Path) -> std::io::Result<()> {
    match fs::remove_dir_all(folder) {
        Err(error) if error.kind() != ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("tenhand-trials-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn write(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn tried(path: PathBuf, text: &str) -> Tried {
        Tried {
            path,
            name: "notes".into(),
            command: false,
            text: text.into(),
        }
    }

    fn project(root: &Path) -> PathBuf {
        let project = root.join("project");
        write(&project.join("app/main.txt"), "one");
        write(&project.join(".claude/skills/notes/SKILL.md"), "saved");
        write(&project.join(".claude/skills/notes/docs/a.md"), "beside");
        for args in [
            &["init", "-q"][..],
            &["config", "user.name", "Test"],
            &["config", "user.email", "test@example.com"],
            &["add", "."],
            &["commit", "-qm", "first"],
        ] {
            git(&project, args).unwrap();
        }
        project
    }

    #[test]
    fn copies_the_project_and_the_text_as_it_is_now() {
        let root = scratch("copy");
        let project = project(&root);
        let skill = project.join(".claude/skills/notes/SKILL.md");
        let url = "https://example.com/a.git";
        git(&project, &["remote", "add", "origin", url]).unwrap();
        let copy = root.join("trials/try-1");

        let cwd = prepare(&copy, Some(&project.join("app")), &tried(skill, "draft")).unwrap();
        let read = |path: &str| fs::read_to_string(cwd.join(path)).unwrap();
        assert_eq!(read("main.txt"), "one");
        assert_eq!(read(".claude/skills/notes/SKILL.md"), "draft");
        assert_eq!(read(".claude/skills/notes/docs/a.md"), "beside");
        assert_eq!(
            git(&copy, &["remote", "get-url", "origin"]).unwrap(),
            "https://example.com/a.git"
        );
        assert!(git(&cwd, &["push", "origin", "HEAD"]).is_err());

        write(&cwd.join("main.txt"), "changed");
        let commit = [
            "-c",
            "user.name=T",
            "-c",
            "user.email=t@e.st",
            "commit",
            "-qam",
            "second",
        ];
        git(&cwd, &commit).unwrap();
        delete(&copy).unwrap();
        assert!(!copy.exists());
        assert_eq!(git(&project, &["status", "--porcelain"]).unwrap(), "");
        assert_eq!(
            git(&project, &["rev-list", "--count", "HEAD"]).unwrap(),
            "1"
        );
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_copy_cant_reach_a_project_without_a_remote() {
        let root = scratch("remote");
        let project = project(&root);
        let copy = root.join("try-1");
        clone(&project, &copy).unwrap();
        assert_eq!(git(&copy, &["remote"]).unwrap(), "");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn works_without_a_project() {
        let root = scratch("alone");
        let copy = root.join("try-1");
        let cwd = prepare(&copy, None, &tried(root.join("no/SKILL.md"), "new")).unwrap();
        assert_eq!(cwd, copy);
        assert!(copy.join(".claude/skills/notes/SKILL.md").exists());

        let mut command = tried(root.join("notes.md"), "do it");
        command.command = true;
        prepare(&root.join("try-2"), None, &command).unwrap();
        assert!(root.join("try-2/.claude/commands/notes.md").exists());

        command.name = "../out".into();
        assert!(prepare(&root.join("try-3"), None, &command).is_err());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn leaves_no_notes_behind() {
        let root = scratch("notes");
        let copy = root.join("trials").join("try-1");
        let projects = root.join("projects");
        let key = project_key(&copy.display().to_string());
        let other = projects.join(project_key(&root.join("project").display().to_string()));
        for kept in [
            &projects.join(&key),
            &projects.join(format!("{key}-app")),
            &other,
        ] {
            fs::create_dir_all(kept.join("memory")).unwrap();
        }
        forget(&root, &copy);
        assert_eq!(fs::read_dir(&projects).unwrap().count(), 1);
        assert!(other.exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn tells_trials_from_sessions() {
        assert!(is_trial(&json!({ "sessionId": "try-1" })));
        assert!(is_trial(&json!({ "command": { "sessionId": "try-1" } })));
        assert!(!is_trial(&json!({ "sessionId": "0b6f" })));
        assert!(!is_trial(&json!({ "message": "x" })));
    }
}
