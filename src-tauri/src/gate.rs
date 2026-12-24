use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

use crate::setup::powershell;
use crate::stoppable::{Commands, End};
use crate::worktree::git;

const CHECKS: &str = ".tenhand/checks.json";
const DEFAULT_MINUTES: f64 = 10.0;

/// One of a project's quality checks, run in a card's worktree before it reaches Review.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Check {
    pub name: String,
    pub command: String,
    /// How long it may take; 0 is no limit. Left out of the file, it's the default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub minutes: Option<f64>,
}

/// None is no limit.
pub(crate) fn limit(minutes: f64) -> Result<Option<Duration>, String> {
    let limit = Duration::try_from_secs_f64(minutes * 60.0)
        .map_err(|_| format!("{minutes} minutes isn't a time limit"))?;
    Ok((!limit.is_zero()).then_some(limit))
}

/// The worktree's own checks file, else the main checkout's, so an uncommitted file still counts.
fn checks_file(worktree: &Path) -> Option<PathBuf> {
    let own = worktree.join(CHECKS);
    if own.is_file() {
        return Some(own);
    }
    let common = git(
        worktree,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )
    .ok()?;
    let main = Path::new(&common).parent()?.join(CHECKS);
    main.is_file().then_some(main)
}

fn read(worktree: &Path) -> Result<Vec<Check>, String> {
    let Some(path) = checks_file(worktree) else {
        return Ok(Vec::new());
    };
    let text = std::fs::read_to_string(&path).map_err(|error| error.to_string())?;
    let mut checks: Vec<Check> = serde_json::from_str(&text)
        .map_err(|error| format!("{CHECKS} isn't a list of checks: {error}"))?;
    for check in &mut checks {
        let minutes = *check.minutes.get_or_insert(DEFAULT_MINUTES);
        limit(minutes).map_err(|error| format!("{} in {CHECKS}: {error}", check.name))?;
    }
    Ok(checks)
}

#[tauri::command]
pub async fn read_checks(worktree: String) -> Result<Vec<Check>, String> {
    tauri::async_runtime::spawn_blocking(move || read(Path::new(&worktree)))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn edit_checks(app: AppHandle, repo: String) -> Result<(), String> {
    let path = Path::new(&repo).join(CHECKS);
    if !path.exists() {
        let repo = PathBuf::from(&repo);
        let target = path.clone();
        tauri::async_runtime::spawn_blocking(move || {
            std::fs::create_dir_all(target.parent().unwrap())?;
            std::fs::write(&target, starter(&repo))
        })
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| format!("Couldn't create {CHECKS}: {error}"))?;
    }
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|error| format!("Couldn't open {CHECKS}: {error}"))
}

/// Checks guessed from the project's package.json scripts and Cargo.toml.
fn starter(repo: &Path) -> String {
    let mut checks = Vec::new();
    let scripts = std::fs::read_to_string(repo.join("package.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|package| package.get("scripts").cloned());
    for (script, name) in [
        ("typecheck", "Typecheck"),
        ("test", "Tests"),
        ("lint", "Lint"),
    ] {
        if scripts
            .as_ref()
            .is_some_and(|scripts| scripts.get(script).is_some())
        {
            let command = if script == "test" {
                "npm test".into()
            } else {
                format!("npm run {script}")
            };
            checks.push(Check {
                name: name.into(),
                command,
                minutes: None,
            });
        }
    }
    if repo.join("Cargo.toml").is_file() {
        checks.push(Check {
            name: "Rust tests".into(),
            command: "cargo test --quiet".into(),
            minutes: None,
        });
        checks.push(Check {
            name: "Clippy".into(),
            command: "cargo clippy --quiet -- -D warnings".into(),
            minutes: None,
        });
    }
    serde_json::to_string_pretty(&checks).unwrap_or_else(|_| "[]".into()) + "\n"
}

#[tauri::command]
pub async fn run_check(
    app: AppHandle,
    id: String,
    worktree: String,
    command: String,
    minutes: f64,
    on_output: Channel<String>,
) -> Result<End, String> {
    let limit = limit(minutes)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut shell = powershell(Path::new(&worktree));
        shell.args(["-Command", &command]);
        shell.envs(crate::project_settings::variables(
            &app,
            Path::new(&worktree),
        ));
        app.state::<Commands>().run(&id, shell, limit, |line| {
            let _ = on_output.send(line);
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("tenhand-gate-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn suggests_checks_from_package_scripts_and_cargo() {
        let root = scratch("starter");
        assert_eq!(starter(&root), "[]\n");
        std::fs::write(
            root.join("package.json"),
            r#"{"scripts":{"test":"vitest","lint":"eslint .","dev":"vite"}}"#,
        )
        .unwrap();
        std::fs::write(root.join("Cargo.toml"), "").unwrap();
        let checks: Vec<Check> = serde_json::from_str(&starter(&root)).unwrap();
        let names: Vec<&str> = checks.iter().map(|check| check.name.as_str()).collect();
        assert_eq!(names, ["Tests", "Lint", "Rust tests", "Clippy"]);
        assert_eq!(checks[0].command, "npm test");
        assert!(!starter(&root).contains("minutes"));
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn reads_the_checks_file_and_explains_a_bad_one() {
        let root = scratch("read");
        assert_eq!(read(&root).unwrap(), Vec::new());
        std::fs::create_dir_all(root.join(".tenhand")).unwrap();
        std::fs::write(
            root.join(CHECKS),
            r#"[{"name":"Lint","command":"npm run lint"}]"#,
        )
        .unwrap();
        assert_eq!(read(&root).unwrap()[0].name, "Lint");
        assert_eq!(read(&root).unwrap()[0].minutes, Some(DEFAULT_MINUTES));
        std::fs::write(
            root.join(CHECKS),
            r#"[{"name":"Tests","command":"npm test","minutes":20},{"name":"Lint","command":"x","minutes":0}]"#,
        )
        .unwrap();
        let limits: Vec<_> = read(&root)
            .unwrap()
            .iter()
            .map(|check| limit(check.minutes.unwrap()).unwrap())
            .collect();
        assert_eq!(limits, [Some(Duration::from_secs(1200)), None]);
        std::fs::write(
            root.join(CHECKS),
            r#"[{"name":"Tests","command":"npm test","minutes":-1}]"#,
        )
        .unwrap();
        assert!(read(&root).unwrap_err().contains("isn't a time limit"));
        std::fs::write(root.join(CHECKS), "{}").unwrap();
        assert!(read(&root).unwrap_err().contains("isn't a list of checks"));
        std::fs::remove_dir_all(&root).ok();
    }
}
