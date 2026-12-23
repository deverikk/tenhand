//! Runs a hook the way Claude Code would, to see what comes of it.

use std::{
    env,
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{
    setup::powershell,
    stoppable::{Commands, End, Pipe},
};

const MOST_LINES: usize = 500;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Test {
    command: String,
    /// Given when the command is started itself and not through a shell.
    args: Option<Vec<String>>,
    shell: Option<String>,
    seconds: f64,
    /// What Claude Code would tell it, as JSON.
    input: String,
    folder: Option<PathBuf>,
    /// The folder of the plugin it comes with.
    plugin: Option<PathBuf>,
}

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Said {
    output: Vec<String>,
    errors: Vec<String>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Tested {
    end: End,
    said: Said,
    seconds: f64,
}

/// `stop_command` ends it by the same id.
#[tauri::command]
pub async fn test_hook(id: String, test: Test, app: AppHandle) -> Result<Tested, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        run(&id, &test, &home, &app.state::<Commands>())
            .map_err(|error| format!("Couldn't start it: {error}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

fn run(id: &str, test: &Test, home: &Path, commands: &Commands) -> Result<Tested, String> {
    let limit =
        Duration::try_from_secs_f64(test.seconds).map_err(|_| "the time limit isn't a number")?;
    let folder = test.folder.as_deref().unwrap_or(home);
    let said = Mutex::new(Said::default());
    let started = Instant::now();
    let end = commands.run_with(
        id,
        command(test, folder)?,
        Some(limit),
        Some(test.input.clone()),
        |pipe, line| {
            let mut said = said.lock().unwrap();
            let lines = match pipe {
                Pipe::Output => &mut said.output,
                Pipe::Errors => &mut said.errors,
            };
            if lines.len() < MOST_LINES {
                lines.push(line);
            }
        },
    )?;
    Ok(Tested {
        end,
        said: said.into_inner().unwrap(),
        seconds: started.elapsed().as_secs_f64(),
    })
}

fn command(test: &Test, folder: &Path) -> Result<Command, String> {
    let mut places = vec![("CLAUDE_PROJECT_DIR", folder)];
    if let Some(plugin) = &test.plugin {
        places.push(("CLAUDE_PLUGIN_ROOT", plugin));
    }
    let filled = |text: &str| {
        places.iter().fold(text.to_owned(), |text, (name, place)| {
            text.replace(&format!("${{{name}}}"), &place.display().to_string())
        })
    };
    let text = filled(&test.command);
    let bash = || git_bash().ok_or("Git Bash isn't installed.");
    let mut command = match (&test.args, test.shell.as_deref()) {
        (Some(args), _) => {
            let mut command = Command::new(text);
            command.args(args.iter().map(|arg| filled(arg)));
            command
        }
        (None, Some("powershell")) => in_powershell(&text, folder),
        (None, Some("bash")) => in_bash(&bash()?, &text),
        (None, _) => match git_bash() {
            Some(bash) => in_bash(&bash, &text),
            None => in_powershell(&text, folder),
        },
    };
    command.current_dir(folder).envs(places);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    Ok(command)
}

fn in_powershell(text: &str, folder: &Path) -> Command {
    let mut command = powershell(folder);
    command.args(["-Command", text]);
    command
}

fn in_bash(bash: &Path, text: &str) -> Command {
    let mut command = Command::new(bash);
    command.args(["-c", text]);
    command
}

/// Not the `bash.exe` of Windows itself, which opens Linux.
pub fn git_bash() -> Option<PathBuf> {
    if let Some(named) = env::var_os("CLAUDE_CODE_GIT_BASH_PATH").map(PathBuf::from)
        && named.is_file()
    {
        return Some(named);
    }
    env::split_paths(&env::var_os("PATH")?)
        .filter(|place| place.join("git.exe").is_file())
        .flat_map(|place| {
            let roots: Vec<_> = place.ancestors().skip(1).take(2).collect();
            roots
                .into_iter()
                .map(|root| root.join("bin").join("bash.exe"))
                .collect::<Vec<_>>()
        })
        .find(|bash| bash.is_file())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    fn test(command: &str, shell: Option<&str>) -> Test {
        Test {
            command: command.into(),
            args: None,
            shell: shell.map(str::to_owned),
            seconds: 30.0,
            input: r#"{"tool_input":{"command":"git push origin main"}}"#.into(),
            folder: None,
            plugin: None,
        }
    }

    fn tested(test: &Test) -> Tested {
        run("a", test, &env::temp_dir(), &Commands::default()).unwrap()
    }

    #[test]
    fn powershell_gets_the_details_and_its_answer_comes_back() {
        let found = tested(&test(
            "$command = ($input | ConvertFrom-Json).tool_input.command\n\
             if ($command -match 'git push.*\\bmain\\b') {\n\
             [Console]::Error.WriteLine('Pushing to main is off.')\nexit 2\n}",
            Some("powershell"),
        ));
        assert_eq!(found.end, End::Exited { code: 2 });
        assert_eq!(found.said.errors, ["Pushing to main is off."]);
        assert!(found.said.output.is_empty());
    }

    #[test]
    fn bash_gets_the_details_and_knows_the_places() {
        let mut one = test(
            r#"cat; echo; echo "$CLAUDE_PROJECT_DIR" | wc -l; echo '${CLAUDE_PLUGIN_ROOT}'"#,
            Some("bash"),
        );
        one.plugin = Some("C:/plugin".into());
        let found = tested(&one);
        assert_eq!(found.end, End::Exited { code: 0 });
        assert_eq!(found.said.output[0], one.input);
        assert_eq!(found.said.output[1..], ["1", "C:/plugin"]);
    }

    #[test]
    fn a_command_with_arguments_goes_without_a_shell_and_can_run_out_of_time() {
        let mut one = test("ping", None);
        one.args = Some(["-n", "20", "127.0.0.1"].map(str::to_owned).into());
        one.seconds = 1.0;
        assert_eq!(tested(&one).end, End::TimedOut);
        one.command = "not-a-program".into();
        assert!(run("a", &one, &env::temp_dir(), &Commands::default()).is_err());
    }
}
