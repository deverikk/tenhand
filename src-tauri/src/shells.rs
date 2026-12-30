use std::env;
use std::path::{Path, PathBuf};

use portable_pty::CommandBuilder;
use serde::Serialize;

use crate::hook_test::git_bash;

pub const POWERSHELL: &str = "powershell";
pub const GIT_BASH: &str = "git-bash";
pub const CMD: &str = "cmd";
const WSL_PREFIX: &str = "wsl:";

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Shell {
    id: String,
    name: String,
    /// Linux, reached through WSL.
    wsl: bool,
}

/// The shells found on this computer, looked up anew each time.
#[tauri::command(async)]
pub fn list_shells() -> Vec<Shell> {
    let shell = |id: &str, name: &str| Shell {
        id: id.into(),
        name: name.into(),
        wsl: false,
    };
    let mut found = vec![shell(POWERSHELL, "PowerShell")];
    if bash().is_some() {
        found.push(shell(GIT_BASH, "Git Bash"));
    }
    if command_prompt().is_some() {
        found.push(shell(CMD, "Command Prompt"));
    }
    if wsl().is_some() {
        found.extend(distributions().into_iter().map(|name| Shell {
            id: format!("{WSL_PREFIX}{name}"),
            name,
            wsl: true,
        }));
    }
    found
}

/// The command that starts a shell in the folder, or the name of what is missing.
pub fn command(id: &str, folder: &Path) -> Result<CommandBuilder, String> {
    let mut command = match id {
        GIT_BASH => {
            let mut command = CommandBuilder::new(bash().ok_or("bash.exe")?);
            command.args(["--login", "-i"]);
            command.env("MSYSTEM", "MINGW64");
            // Without it a login shell moves to the home folder.
            command.env("CHERE_INVOKING", "1");
            command
        }
        CMD => CommandBuilder::new(command_prompt().ok_or("cmd.exe")?),
        _ => match id.strip_prefix(WSL_PREFIX) {
            Some(name) => {
                let program = wsl().ok_or("wsl.exe")?;
                if !distributions().iter().any(|other| other == name) {
                    return Err(name.into());
                }
                let mut command = CommandBuilder::new(program);
                command.args(["-d", name, "--cd"]);
                command.arg(folder);
                command.env(
                    "WSLENV",
                    shared_with_wsl(env::var("WSLENV").ok().as_deref()),
                );
                command
            }
            None => {
                let mut command = CommandBuilder::new(powershell());
                command.arg("-NoLogo");
                command
            }
        },
    };
    command.cwd(folder);
    Ok(command)
}

/// Runs one line instead of taking what you type, and ends with its exit code.
pub fn one_line(line: &str, folder: &Path) -> CommandBuilder {
    let mut command = unattended(folder);
    command.arg("-Command");
    command.arg(with_exit_code(line));
    command
}

pub fn with_exit_code(line: &str) -> String {
    format!(
        "{line}\n$ok = $?\nif (-not $ok) {{ if ($LASTEXITCODE) {{ exit $LASTEXITCODE }}; exit 1 }}\nexit 0"
    )
}

pub fn script(file: &Path, folder: &Path) -> CommandBuilder {
    let mut command = unattended(folder);
    command.arg("-File");
    command.arg(file);
    command
}

/// The PowerShell every Windows has, so a project's commands mean the same on each computer.
fn unattended(folder: &Path) -> CommandBuilder {
    let mut command = CommandBuilder::new("powershell.exe");
    command.args(["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass"]);
    command.cwd(folder);
    command
}

/// WSL passes on only the variables this list names.
fn shared_with_wsl(current: Option<&str>) -> String {
    let ours = "PORT:COLORTERM:TERM_PROGRAM";
    match current.filter(|names| !names.is_empty()) {
        Some(names) => format!("{names}:{ours}"),
        None => ours.into(),
    }
}

fn powershell() -> &'static str {
    let on_path = env::var_os("PATH")
        .is_some_and(|paths| env::split_paths(&paths).any(|dir| dir.join("pwsh.exe").is_file()));
    if on_path {
        "pwsh.exe"
    } else {
        "powershell.exe"
    }
}

fn command_prompt() -> Option<PathBuf> {
    env::var_os("ComSpec")
        .map(PathBuf::from)
        .into_iter()
        .chain(system("cmd.exe"))
        .find(|path| path.is_file())
}

fn wsl() -> Option<PathBuf> {
    system("wsl.exe").filter(|path| path.is_file())
}

fn system(program: &str) -> Option<PathBuf> {
    Some(
        PathBuf::from(env::var_os("SystemRoot")?)
            .join("System32")
            .join(program),
    )
}

fn bash() -> Option<PathBuf> {
    let installed = [
        env::var_os("ProgramFiles").map(PathBuf::from),
        env::var_os("LOCALAPPDATA").map(|path| Path::new(&path).join("Programs")),
    ];
    git_bash()
        .or_else(|| {
            installed
                .into_iter()
                .flatten()
                .map(|folder| folder.join("Git").join("bin").join("bash.exe"))
                .find(|path| path.is_file())
        })
        .map(|found| real_bash(&found))
}

/// Git's `bin\bash.exe` only starts `usr\bin\bash.exe`, which would look like a command that
/// never ends.
fn real_bash(found: &Path) -> PathBuf {
    found
        .parent()
        .and_then(Path::parent)
        .map(|root| root.join("usr").join("bin").join("bash.exe"))
        .filter(|path| path.is_file())
        .unwrap_or_else(|| found.to_path_buf())
}

/// Read from the registry: asking `wsl.exe` can take seconds and offers to install it when it's missing.
#[cfg(windows)]
fn distributions() -> Vec<String> {
    use windows::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, KEY_READ, REG_VALUE_TYPE, RRF_RT_REG_SZ, RegCloseKey,
        RegEnumKeyExW, RegGetValueW, RegOpenKeyExW,
    };
    use windows::core::{HSTRING, PWSTR, w};

    let mut names = Vec::new();
    let mut root = HKEY::default();
    // SAFETY: every buffer outlives the call that fills it, with its true size, and the key is closed below.
    unsafe {
        let path = w!(r"Software\Microsoft\Windows\CurrentVersion\Lxss");
        if RegOpenKeyExW(HKEY_CURRENT_USER, path, None, KEY_READ, &mut root).is_err() {
            return names;
        }
        for index in 0.. {
            let mut key = [0u16; 256];
            let mut length = key.len() as u32;
            let found = RegEnumKeyExW(
                root,
                index,
                Some(PWSTR(key.as_mut_ptr())),
                &mut length,
                None,
                None,
                None,
                None,
            );
            if found.is_err() {
                break;
            }
            let mut name = [0u16; 256];
            let mut bytes = size_of_val(&name) as u32;
            let mut kind = REG_VALUE_TYPE::default();
            let read = RegGetValueW(
                root,
                &HSTRING::from_wide(&key[..length as usize]),
                w!("DistributionName"),
                RRF_RT_REG_SZ,
                Some(&mut kind),
                Some(name.as_mut_ptr().cast()),
                Some(&mut bytes),
            );
            if read.is_ok() {
                let end = name.iter().position(|&c| c == 0).unwrap_or(name.len());
                names.push(String::from_utf16_lossy(&name[..end]));
            }
        }
        let _ = RegCloseKey(root);
    }
    names.retain(|name| !is_docker(name));
    names.sort();
    names
}

#[cfg(not(windows))]
fn distributions() -> Vec<String> {
    Vec::new()
}

/// Docker Desktop keeps its engine in distributions without a usable shell.
fn is_docker(name: &str) -> bool {
    name.starts_with("docker-desktop")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_shell_that_is_gone_is_named() {
        let folder = env::temp_dir();
        assert!(command("wsl:No such Linux", &folder).is_err());
        assert!(command(POWERSHELL, &folder).is_ok());
    }

    #[test]
    fn an_unknown_shell_falls_back_to_powershell() {
        let command = command("fish", &env::temp_dir()).unwrap();
        let program = command.get_argv()[0].to_string_lossy().into_owned();
        assert!(program == "pwsh.exe" || program == "powershell.exe");
    }

    #[cfg(windows)]
    #[test]
    fn a_line_ends_with_its_own_exit_code() {
        let folder = env::temp_dir();
        let code = |line: &str| {
            let command = one_line(line, &folder);
            let argv = command.get_argv();
            std::process::Command::new(&argv[0])
                .args(&argv[1..])
                .current_dir(&folder)
                .output()
                .unwrap()
                .status
                .code()
        };
        assert_eq!(code("cmd /c exit 3 # why"), Some(3));
        assert_eq!(code(r#"cmd /c "exit 4""#), Some(4));
        assert_eq!(code("no-such-program"), Some(1));
        assert_eq!(code("Write-Output 'a \"b\"'"), Some(0));
    }

    #[test]
    fn keeps_what_wsl_already_shares() {
        assert_eq!(shared_with_wsl(None), "PORT:COLORTERM:TERM_PROGRAM");
        assert_eq!(
            shared_with_wsl(Some("GOPATH/p")),
            "GOPATH/p:PORT:COLORTERM:TERM_PROGRAM"
        );
    }

    #[test]
    fn skips_the_wrapper_git_puts_before_bash() {
        let root = env::temp_dir().join(format!("tenhand-shells-{}", std::process::id()));
        let wrapper = root.join("bin").join("bash.exe");
        assert_eq!(real_bash(&wrapper), wrapper);
        let real = root.join("usr").join("bin").join("bash.exe");
        std::fs::create_dir_all(real.parent().unwrap()).unwrap();
        std::fs::write(&real, "").unwrap();
        assert_eq!(real_bash(&wrapper), real);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn leaves_out_the_distributions_of_docker() {
        assert!(is_docker("docker-desktop-data"));
        assert!(!is_docker("Ubuntu"));
    }
}
