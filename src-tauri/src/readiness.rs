use std::{
    env,
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{
    accounts::{self, Account},
    hook_test::git_bash,
    stoppable::{Commands, End, Pipe},
};

const LIMIT: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Found {
    Yes,
    No,
    /// Claude Code from npm starts through a script, which can't be run in place of claude.exe.
    Npm,
    /// It's there but didn't answer.
    Broken,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Tool {
    pub found: Found,
    pub version: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Readiness {
    pub claude: Tool,
    /// None when Claude Code didn't say.
    pub signed_in: Option<bool>,
    pub git: Tool,
    pub git_bash: bool,
}

/// Programs installed while Tenhand is open aren't on the PATH it started with, so the folders
/// they install to are added up front.
pub fn extend_path() {
    #[cfg(windows)]
    {
        let current = env::var_os("PATH").unwrap_or_default();
        let known = install_folders(|name| env::var_os(name).map(PathBuf::from));
        let longer = with_folders(&current, known).unwrap_or(current.clone());
        let folders: Vec<PathBuf> = env::split_paths(&longer).collect();
        let longer = npm_claude(&folders)
            .and_then(|folder| with_folders(&longer, vec![folder]))
            .unwrap_or(longer);
        if longer != current {
            // SAFETY: changing the environment is always safe on Windows.
            unsafe { env::set_var("PATH", longer) };
        }
    }
}

/// npm puts only a script on the PATH, which can't be run in place of claude.exe.
#[cfg(any(windows, test))]
fn npm_claude(folders: &[PathBuf]) -> Option<PathBuf> {
    if find(folders, "claude.exe").is_some() {
        return None;
    }
    let script = find(folders, "claude.cmd")?;
    let bin = script
        .parent()?
        .join(r"node_modules\@anthropic-ai\claude-code\bin");
    bin.join("claude.exe").is_file().then_some(bin)
}

#[cfg(any(windows, test))]
fn install_folders(place: impl Fn(&str) -> Option<PathBuf>) -> Vec<PathBuf> {
    [
        ("USERPROFILE", r".local\bin"),
        ("LOCALAPPDATA", r"Microsoft\WinGet\Links"),
        ("ProgramFiles", r"Git\cmd"),
        ("LOCALAPPDATA", r"Programs\Git\cmd"),
        ("APPDATA", "npm"),
    ]
    .into_iter()
    .filter_map(|(root, folder)| Some(place(root)?.join(folder)))
    .collect()
}

#[cfg(any(windows, test))]
fn with_folders(path: &std::ffi::OsStr, folders: Vec<PathBuf>) -> Option<std::ffi::OsString> {
    let mut all: Vec<PathBuf> = env::split_paths(path).collect();
    let before = all.len();
    for folder in folders {
        if !all.iter().any(|listed| same_folder(listed, &folder)) {
            all.push(folder);
        }
    }
    (all.len() > before)
        .then(|| env::join_paths(all).ok())
        .flatten()
}

#[cfg(any(windows, test))]
fn same_folder(a: &Path, b: &Path) -> bool {
    let plain = |path: &Path| {
        path.to_string_lossy()
            .trim_end_matches(['\\', '/'])
            .to_lowercase()
    };
    plain(a) == plain(b)
}

#[tauri::command]
pub async fn check_readiness(app: AppHandle) -> Result<Readiness, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = app.path().home_dir().map_err(|error| error.to_string())?;
        let account = accounts::in_use(&app).unwrap_or_else(|_| Account::main());
        Ok(check(&app.state::<Commands>(), &home, &account))
    })
    .await
    .map_err(|error| error.to_string())?
}

pub fn check(commands: &Commands, home: &Path, account: &Account) -> Readiness {
    let path = env::var_os("PATH").unwrap_or_default();
    let folders: Vec<PathBuf> = env::split_paths(&path).collect();
    let (claude, signed_in) = match claude_program() {
        Some(program) => {
            let version = ask(commands, home, &program, &["--version"])
                .as_deref()
                .and_then(claude_version);
            let signed_in = auth_status(commands, home, account)
                .as_deref()
                .and_then(says_signed_in);
            (answered(version), signed_in)
        }
        None if find(&folders, "claude.cmd").is_some() => (missing(Found::Npm), None),
        None => (missing(Found::No), None),
    };
    let git = match find(&folders, "git.exe") {
        Some(program) => answered(
            ask(commands, home, &program, &["--version"])
                .as_deref()
                .and_then(git_version),
        ),
        None => missing(Found::No),
    };
    Readiness {
        claude,
        signed_in,
        git,
        git_bash: git_bash().is_some(),
    }
}

pub fn windows_version(commands: &Commands, home: &Path) -> Option<String> {
    let shell = env::var_os("ComSpec").map(PathBuf::from)?;
    ask(commands, home, &shell, &["/d", "/c", "ver"])
        .as_deref()
        .and_then(version_in_brackets)
}

/// The words around the number are in the language of Windows.
fn version_in_brackets(said: &str) -> Option<String> {
    let (_, inside) = said.split_once('[')?;
    number(inside.split(']').next()?.split_whitespace().last()?)
}

fn missing(found: Found) -> Tool {
    Tool {
        found,
        version: None,
    }
}

fn answered(version: Option<String>) -> Tool {
    Tool {
        found: if version.is_some() {
            Found::Yes
        } else {
            Found::Broken
        },
        version,
    }
}

/// Same order as the bridge, which starts Claude Code.
pub fn claude_program() -> Option<PathBuf> {
    match env::var_os("TENHAND_CLAUDE_PATH").filter(|named| !named.is_empty()) {
        Some(named) => Some(PathBuf::from(named)).filter(|named| named.is_file()),
        None => {
            let path = env::var_os("PATH").unwrap_or_default();
            find(&env::split_paths(&path).collect::<Vec<_>>(), "claude.exe")
        }
    }
}

/// Without a window, and signed in as the account when it is Claude Code.
pub fn quiet_command(program: &Path, home: &Path, account: &Account) -> Command {
    let mut command = Command::new(program);
    command.current_dir(home).envs(account.env());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// Never logged, as it names the account.
pub fn auth_status(commands: &Commands, home: &Path, account: &Account) -> Option<String> {
    let args = ["auth", "status", "--json"];
    ask_as(commands, home, account, &claude_program()?, &args)
}

fn find(folders: &[PathBuf], name: &str) -> Option<PathBuf> {
    folders
        .iter()
        .filter(|folder| folder.is_absolute())
        .map(|folder| folder.join(name))
        .find(|program| program.is_file())
}

fn ask(commands: &Commands, home: &Path, program: &Path, args: &[&str]) -> Option<String> {
    ask_as(commands, home, &Account::main(), program, args)
}

fn ask_as(
    commands: &Commands,
    home: &Path,
    account: &Account,
    program: &Path,
    args: &[&str],
) -> Option<String> {
    let mut command = quiet_command(program, home, account);
    command.args(args);
    let said = Mutex::new(String::new());
    let name = program.file_stem().unwrap_or_default().to_string_lossy();
    let id = format!("readiness-{}-{name}-{}", account.id, args.join("-"));
    let end = commands.run_with(&id, command, Some(LIMIT), None, |pipe, line| {
        if pipe == Pipe::Output {
            let mut said = said.lock().unwrap();
            said.push_str(&line);
            said.push('\n');
        }
    });
    match end {
        // Claude Code ends with an error code when nobody is signed in.
        Ok(End::Exited { .. }) => Some(said.into_inner().unwrap()),
        Ok(_) => {
            log_error!("[readiness] {name} {} took too long", args.join(" "));
            None
        }
        Err(error) => {
            log_error!("[readiness] could not run {name}: {error}");
            None
        }
    }
}

fn claude_version(said: &str) -> Option<String> {
    number(said.split_whitespace().next()?)
}

fn git_version(said: &str) -> Option<String> {
    let version = said.trim().strip_prefix("git version ")?;
    let version = version.split_whitespace().next()?;
    number(version.split(".windows").next()?)
}

fn number(text: &str) -> Option<String> {
    text.starts_with(|c: char| c.is_ascii_digit())
        .then(|| text.into())
}

fn says_signed_in(said: &str) -> Option<bool> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Status {
        logged_in: bool,
    }
    serde_json::from_str::<Status>(said)
        .ok()
        .map(|status| status.logged_in)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_versions() {
        assert_eq!(
            claude_version("2.1.337 (Claude Code)\n").as_deref(),
            Some("2.1.337")
        );
        assert_eq!(claude_version("Something went wrong"), None);
        assert_eq!(claude_version(""), None);
        assert_eq!(
            git_version("git version 2.47.1.windows.2\n").as_deref(),
            Some("2.47.1")
        );
        assert_eq!(git_version("git version 2.50.0").as_deref(), Some("2.50.0"));
        assert_eq!(git_version("fatal: no"), None);
        assert_eq!(
            version_in_brackets("\nMicrosoft Windows [Version 10.0.26300.1]\n").as_deref(),
            Some("10.0.26300.1")
        );
        assert_eq!(version_in_brackets("nothing"), None);
    }

    #[test]
    fn takes_only_whether_someone_is_signed_in() {
        let said = r#"{ "loggedIn": true, "email": "someone@example.com" }"#;
        assert_eq!(says_signed_in(said), Some(true));
        assert_eq!(says_signed_in(r#"{"loggedIn":false}"#), Some(false));
        assert_eq!(says_signed_in("error: unknown command 'auth'"), None);
        assert_eq!(says_signed_in(r#"{"email":"someone@example.com"}"#), None);
    }

    #[cfg(windows)]
    #[test]
    fn adds_only_folders_the_path_lacks_and_puts_them_last() {
        let folders = install_folders(|name| match name {
            "USERPROFILE" => Some(r"C:\Users\me".into()),
            "ProgramFiles" => Some(r"C:\Program Files".into()),
            _ => None,
        });
        assert_eq!(folders.len(), 2);
        let path = std::ffi::OsStr::new(r"C:\Windows;c:\users\me\.local\bin\");
        assert_eq!(
            with_folders(path, folders).unwrap(),
            r"C:\Windows;c:\users\me\.local\bin\;C:\Program Files\Git\cmd"
        );
        assert_eq!(with_folders(path, vec![r"C:\windows".into()]), None);
    }

    #[cfg(windows)]
    #[test]
    fn finds_the_program_npm_keeps_beside_its_script() {
        let root = env::temp_dir().join(format!("tenhand-npm-{}", std::process::id()));
        let bin = root.join(r"node_modules\@anthropic-ai\claude-code\bin");
        std::fs::create_dir_all(&bin).unwrap();
        let folders = [root.clone()];
        assert_eq!(npm_claude(&folders), None);
        std::fs::write(root.join("claude.cmd"), "").unwrap();
        assert_eq!(npm_claude(&folders), None);
        std::fs::write(bin.join("claude.exe"), "").unwrap();
        assert_eq!(npm_claude(&folders), Some(bin));
        std::fs::write(root.join("claude.exe"), "").unwrap();
        assert_eq!(npm_claude(&folders), None);
        std::fs::remove_dir_all(root).ok();
    }

    #[test]
    fn finds_the_first_match_and_skips_relative_folders() {
        let root = env::temp_dir().join(format!("tenhand-readiness-{}", std::process::id()));
        let (first, second) = (root.join("a"), root.join("b"));
        std::fs::create_dir_all(&first).unwrap();
        std::fs::create_dir_all(&second).unwrap();
        std::fs::write(second.join("claude.exe"), "").unwrap();
        let folders = [PathBuf::new(), first, second.clone()];
        assert_eq!(
            find(&folders, "claude.exe"),
            Some(second.join("claude.exe"))
        );
        assert_eq!(find(&folders, "git.exe"), None);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_program_that_cannot_run_counts_as_broken() {
        let root = env::temp_dir().join(format!("tenhand-broken-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let program = root.join("claude.exe");
        std::fs::write(&program, "not a program").unwrap();
        let said = ask(&Commands::default(), &root, &program, &["--version"]);
        assert_eq!(said, None);
        assert_eq!(answered(said).found, Found::Broken);
        std::fs::remove_dir_all(root).unwrap();
    }

    /// Needs Claude Code and Git on this PC.
    #[test]
    #[ignore]
    fn checks_this_pc() {
        let found = check(&Commands::default(), &env::temp_dir(), &Account::main());
        let windows = windows_version(&Commands::default(), &env::temp_dir());
        println!("{found:?} {windows:?}");
        assert!(windows.is_some());
        assert_eq!(found.claude.found, Found::Yes);
        assert_eq!(found.git.found, Found::Yes);
        assert!(found.signed_in.is_some());
    }
}
