use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Command;

use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

use crate::gate::limit;
use crate::stoppable::{Commands, End};

const SCRIPT: &str = ".tenhand/setup.ps1";

pub(crate) fn script_path(repo: &Path) -> PathBuf {
    repo.join(SCRIPT)
}

#[tauri::command]
pub async fn read_setup_script(repo: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::read_to_string(script_path(Path::new(&repo))).ok()
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
pub async fn edit_setup_script(app: AppHandle, repo: String) -> Result<(), String> {
    let path = script_path(Path::new(&repo));
    if !path.exists() {
        let repo = PathBuf::from(&repo);
        let target = path.clone();
        tauri::async_runtime::spawn_blocking(move || {
            std::fs::create_dir_all(target.parent().unwrap())?;
            std::fs::write(&target, starter_script(&repo))
        })
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| format!("Couldn't create {SCRIPT}: {error}"))?;
    }
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|error| format!("Couldn't open {SCRIPT}: {error}"))
}

fn starter_script(repo: &Path) -> String {
    let install = [
        ("pnpm-lock.yaml", "pnpm install --frozen-lockfile"),
        ("yarn.lock", "yarn install --frozen-lockfile"),
        ("bun.lockb", "bun install --frozen-lockfile"),
        ("package-lock.json", "npm ci"),
    ]
    .into_iter()
    .find(|(lockfile, _)| repo.join(lockfile).exists())
    .map(|(_, command)| format!("{command}\n"))
    .unwrap_or_default();
    format!(
        "# Runs in every new worktree, from its folder, before the agent starts.\n\
         # Your .env files are copied over first. $env:TENHAND_PROJECT is your main checkout.\n\
         {install}"
    )
}

#[tauri::command]
pub async fn copy_env_files(repo: String, worktree: String) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || copy_env(Path::new(&repo), Path::new(&worktree)))
        .await
        .map_err(|error| error.to_string())?
}

fn copy_env(repo: &Path, worktree: &Path) -> Result<Vec<String>, String> {
    let entries = std::fs::read_dir(repo).map_err(|error| error.to_string())?;
    let mut copied: Vec<String> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name == ".env" || name.starts_with(".env."))
        .filter(|name| !worktree.join(name).exists())
        .collect();
    copied.sort();
    for name in &copied {
        std::fs::copy(repo.join(name), worktree.join(name))
            .map_err(|error| format!("Couldn't copy {name}: {error}"))?;
    }
    Ok(copied)
}

#[tauri::command]
pub async fn run_setup(
    app: AppHandle,
    id: String,
    repo: String,
    worktree: String,
    port: Option<u16>,
    minutes: f64,
    on_output: Channel<String>,
) -> Result<End, String> {
    let limit = limit(minutes)?;
    tauri::async_runtime::spawn_blocking(move || {
        let variables = crate::project_settings::variables(&app, Path::new(&repo));
        let command = script_command(Path::new(&repo), Path::new(&worktree), port, &variables);
        let Some(command) = command else {
            return Ok(End::Exited { code: 0 });
        };
        app.state::<Commands>()
            .run(&id, command, limit, |line| {
                let _ = on_output.send(line);
            })
            .map_err(|error| format!("Couldn't run {SCRIPT}: {error}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

fn script_command(
    repo: &Path,
    worktree: &Path,
    port: Option<u16>,
    variables: &BTreeMap<String, String>,
) -> Option<Command> {
    let script = script_path(repo);
    if !script.is_file() {
        return None;
    }
    let mut command = powershell(worktree);
    command
        .args(["-File"])
        .arg(&script)
        .envs(variables)
        .env("TENHAND_PROJECT", repo)
        .env("TENHAND_WORKTREE", worktree);
    if let Some(port) = port {
        command.env("PORT", port.to_string());
    }
    Some(command)
}

/// PowerShell without a profile or a window, in `dir`, ready for `-File` or `-Command`.
pub(crate) fn powershell(dir: &Path) -> Command {
    let mut command = Command::new("powershell.exe");
    command
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
        ])
        .current_dir(dir);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;
    use std::time::Duration;

    fn scratch(name: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("tenhand-setup-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("repo")).unwrap();
        std::fs::create_dir_all(root.join("wt")).unwrap();
        root
    }

    #[test]
    fn copies_env_files_the_worktree_lacks() {
        let root = scratch("env");
        let (repo, wt) = (root.join("repo"), root.join("wt"));
        for name in [".env", ".env.local", ".env.example", ".envrc", "notes.txt"] {
            std::fs::write(repo.join(name), name).unwrap();
        }
        std::fs::write(wt.join(".env.example"), "tracked").unwrap();

        assert_eq!(copy_env(&repo, &wt).unwrap(), [".env", ".env.local"]);
        assert_eq!(
            std::fs::read_to_string(wt.join(".env.local")).unwrap(),
            ".env.local"
        );
        assert_eq!(
            std::fs::read_to_string(wt.join(".env.example")).unwrap(),
            "tracked"
        );
        assert!(!wt.join(".envrc").exists());
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn suggests_the_install_command_for_the_lockfile() {
        let root = scratch("starter");
        let repo = root.join("repo");
        assert!(!starter_script(&repo).contains("npm"));
        std::fs::write(repo.join("package-lock.json"), "{}").unwrap();
        assert!(starter_script(&repo).ends_with("npm ci\n"));
        std::fs::remove_dir_all(&root).ok();
    }

    #[cfg(windows)]
    #[test]
    fn runs_the_script_in_the_worktree_and_reports_its_exit_code() {
        let root = scratch("run");
        let (repo, wt) = (root.join("repo"), root.join("wt"));
        assert!(script_command(&repo, &wt, None, &BTreeMap::new()).is_none());

        std::fs::create_dir_all(repo.join(".tenhand")).unwrap();
        std::fs::write(
            script_path(&repo),
            "Write-Output (Split-Path -Leaf (Get-Location))\nWrite-Output (Split-Path -Leaf $env:TENHAND_PROJECT)\nWrite-Output $env:PORT\nWrite-Output $env:API_URL\nexit 3\n",
        )
        .unwrap();
        let lines = Mutex::new(Vec::new());
        let variables = [("API_URL", "http://x"), ("TENHAND_PROJECT", "other")]
            .map(|(name, value)| (name.to_owned(), value.to_owned()))
            .into();
        let command = script_command(&repo, &wt, Some(5174), &variables).unwrap();
        let end = Commands::default()
            .run("setup", command, Some(Duration::from_secs(60)), |line| {
                lines.lock().unwrap().push(line)
            })
            .unwrap();

        assert_eq!(end, End::Exited { code: 3 });
        assert_eq!(*lines.lock().unwrap(), ["wt", "repo", "5174", "http://x"]);
        std::fs::remove_dir_all(&root).ok();
    }
}
