use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};

use crate::file_links::{current_line, is_runner, list_files, open_default};

#[derive(Debug, Clone, Copy, PartialEq)]
enum Style {
    Goto,
    Colon,
    JetBrains,
    NotepadPlus,
}

struct Known {
    id: &'static str,
    name: &'static str,
    style: Style,
    /// Below the user's or the computer's program folder.
    places: &'static [&'static str],
}

const KNOWN: [Known; 5] = [
    Known {
        id: "vscode",
        name: "VS Code",
        style: Style::Goto,
        places: &[r"Microsoft VS Code\Code.exe"],
    },
    Known {
        id: "cursor",
        name: "Cursor",
        style: Style::Goto,
        places: &[r"cursor\Cursor.exe"],
    },
    Known {
        id: "zed",
        name: "Zed",
        style: Style::Colon,
        places: &[r"Zed\bin\zed.exe", r"Zed\Zed.exe"],
    },
    Known {
        id: "sublime",
        name: "Sublime Text",
        style: Style::Colon,
        places: &[
            r"Sublime Text\sublime_text.exe",
            r"Sublime Text 3\sublime_text.exe",
        ],
    },
    Known {
        id: "notepad++",
        name: "Notepad++",
        style: Style::NotepadPlus,
        places: &[r"Notepad++\notepad++.exe"],
    },
];

const JETBRAINS: [(&str, &str); 9] = [
    ("idea64", "IntelliJ IDEA"),
    ("webstorm64", "WebStorm"),
    ("pycharm64", "PyCharm"),
    ("rider64", "Rider"),
    ("rustrover64", "RustRover"),
    ("goland64", "GoLand"),
    ("clion64", "CLion"),
    ("phpstorm64", "PhpStorm"),
    ("rubymine64", "RubyMine"),
];

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Editor {
    id: String,
    name: String,
    #[serde(skip)]
    program: PathBuf,
    #[serde(skip)]
    style: Style,
}

/// The editors found on this computer, looked up anew each time.
#[tauri::command(async)]
pub fn list_editors() -> Vec<Editor> {
    find_editors(&program_folders())
}

fn program_folders() -> Vec<PathBuf> {
    let folder = |name: &str| std::env::var_os(name).map(PathBuf::from);
    [
        folder("LOCALAPPDATA").map(|path| path.join("Programs")),
        folder("ProgramFiles"),
        folder("ProgramFiles(x86)"),
    ]
    .into_iter()
    .flatten()
    .collect()
}

fn find_editors(folders: &[PathBuf]) -> Vec<Editor> {
    let known = KNOWN.iter().filter_map(|editor| {
        let program = folders
            .iter()
            .flat_map(|folder| editor.places.iter().map(|place| folder.join(place)))
            .find(|path| path.is_file())?;
        Some(Editor {
            id: editor.id.into(),
            name: editor.name.into(),
            program,
            style: editor.style,
        })
    });
    let installs = jetbrains_installs(folders);
    let jetbrains = JETBRAINS.iter().filter_map(|(id, name)| {
        let program = installs
            .iter()
            .map(|install| install.join("bin").join(format!("{id}.exe")))
            .find(|path| path.is_file())?;
        Some(Editor {
            id: (*id).into(),
            name: (*name).into(),
            program,
            style: Style::JetBrains,
        })
    });
    known.chain(jetbrains).collect()
}

/// Newest first: each version installs into a folder of its own.
fn jetbrains_installs(folders: &[PathBuf]) -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = folders
        .iter()
        .flat_map(|folder| [folder.join("JetBrains"), folder.clone()])
        .filter_map(|folder| std::fs::read_dir(folder).ok())
        .flatten()
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .collect();
    found.sort_by_key(|path| std::cmp::Reverse(version_in(path)));
    found
}

fn version_in(path: &Path) -> Vec<u32> {
    path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .split(|c: char| !c.is_ascii_digit())
        .filter_map(|part| part.parse().ok())
        .collect()
}

#[tauri::command(async)]
pub fn program_exists(program: String) -> bool {
    Path::new(&program).is_file()
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Choice {
    Default,
    Known { id: String },
    Custom { program: String, args: String },
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Opened {
    Done,
    /// The chosen editor isn't there anymore.
    Gone,
    /// The Windows default app would run the file instead of showing it.
    Runs {
        app: String,
    },
}

#[tauri::command]
pub async fn open_in_editor(
    app: tauri::AppHandle,
    path: String,
    line: Option<usize>,
    remembered: Option<String>,
    editor: Choice,
) -> Result<Opened, String> {
    if matches!(editor, Choice::Default) {
        return Ok(match open_default(&app, &path)? {
            Some(app) => Opened::Runs { app },
            None => Opened::Done,
        });
    }
    tauri::async_runtime::spawn_blocking(move || {
        let file = Path::new(&path);
        if !file.is_file() {
            return Err(format!("{path} doesn't exist anymore."));
        }
        let line = line.map(|line| current_line(file, line, remembered.as_deref()));
        let (program, args) = match editor {
            Choice::Default => return Ok(Opened::Done),
            Choice::Known { id } => {
                let found = find_editors(&program_folders())
                    .into_iter()
                    .find(|editor| editor.id == id);
                let Some(editor) = found else {
                    return Ok(Opened::Gone);
                };
                let args = known_args(editor.style, &path, line);
                (editor.program, args)
            }
            Choice::Custom { program, args } => {
                let program = PathBuf::from(program);
                if !program.is_file() {
                    return Ok(Opened::Gone);
                }
                check_program(&program)?;
                (program, custom_args(&args, &path, line)?)
            }
        };
        start(&program, &args)
            .map(|()| Opened::Done)
            .map_err(|error| format!("Couldn't start the editor: {error}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

fn known_args(style: Style, path: &str, line: Option<usize>) -> Vec<String> {
    let Some(line) = line else {
        return vec![path.to_string()];
    };
    match style {
        Style::Goto => vec!["-g".into(), format!("{path}:{line}")],
        Style::Colon => vec![format!("{path}:{line}")],
        Style::JetBrains => vec!["--line".into(), line.to_string(), path.into()],
        Style::NotepadPlus => vec![format!("-n{line}"), path.into()],
    }
}

/// Splits first and fills in after, so a path with spaces stays one argument.
fn custom_args(template: &str, path: &str, line: Option<usize>) -> Result<Vec<String>, String> {
    if !template.contains("{file}") {
        return Err("Say where the file goes with {file}.".into());
    }
    let mut args = vec![];
    let mut current = String::new();
    let mut quoted = false;
    for c in template.chars() {
        match c {
            '"' => quoted = !quoted,
            c if c.is_whitespace() && !quoted => {
                if !current.is_empty() {
                    args.push(std::mem::take(&mut current));
                }
            }
            c => current.push(c),
        }
    }
    if !current.is_empty() {
        args.push(current);
    }
    let line = line.unwrap_or(1).to_string();
    Ok(args
        .into_iter()
        .map(|arg| arg.replace("{line}", &line).replace("{file}", path))
        .collect())
}

fn check_program(program: &Path) -> Result<(), String> {
    let name = program.file_name().unwrap_or_default().to_string_lossy();
    if !name.to_lowercase().ends_with(".exe") {
        return Err("Choose a program that ends in .exe.".into());
    }
    if is_runner(program) {
        return Err(format!("{name} runs files instead of opening them."));
    }
    Ok(())
}

fn start(program: &Path, args: &[String]) -> std::io::Result<()> {
    let mut command = Command::new(program);
    // Set by some terminals, this turns VS Code into a plain script runner.
    command.args(args).env_remove("ELECTRON_RUN_AS_NODE");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command.spawn().map(drop)
}

fn top_level_files(root: &Path) -> Vec<String> {
    std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.path().is_file())
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect()
}

/// A text file to try an editor on: the readme when there is one.
#[tauri::command]
pub async fn sample_file(cwd: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = Path::new(&cwd);
        let mut files = list_files(root);
        if files.is_empty() {
            files = top_level_files(root);
        }
        let readme = |name: &&String| name.to_lowercase().starts_with("readme");
        let texts = ["md", "txt", "json", "toml", "ts", "js", "py", "rs", "cs"];
        let text = |name: &&String| texts.iter().any(|ext| name.ends_with(&format!(".{ext}")));
        files
            .iter()
            .find(readme)
            .or_else(|| files.iter().find(text))
            .map(|name| root.join(name.replace('/', "\\")).display().to_string())
    })
    .await
    .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_editor_gets_the_line_its_own_way() {
        let path = r"C:\my project\a.ts";
        let args = |style| known_args(style, path, Some(42));
        assert_eq!(args(Style::Goto), ["-g", r"C:\my project\a.ts:42"]);
        assert_eq!(args(Style::Colon), [r"C:\my project\a.ts:42"]);
        assert_eq!(args(Style::JetBrains), ["--line", "42", path]);
        assert_eq!(args(Style::NotepadPlus), ["-n42", path]);
        assert_eq!(known_args(Style::Goto, path, None), [path]);
    }

    #[test]
    fn a_path_with_spaces_stays_one_argument() {
        let path = r"C:\my project\{line}.ts";
        assert_eq!(
            custom_args(r#"--at "line {line}" {file}:{line}"#, path, Some(7)).unwrap(),
            ["--at", "line 7", r"C:\my project\{line}.ts:7"]
        );
        assert_eq!(custom_args("{file}:{line}", "a", None).unwrap(), ["a:1"]);
        assert!(custom_args("--line {line}", path, None).is_err());
    }

    #[test]
    fn refuses_programs_that_run_files() {
        for program in ["cmd.exe", "PowerShell.exe", "python.exe", "edit.bat"] {
            assert!(check_program(Path::new(program)).is_err(), "{program}");
        }
        assert!(check_program(Path::new(r"C:\Tools\editor.exe")).is_ok());
    }

    #[test]
    fn finds_installed_editors_and_the_newest_jetbrains() {
        let root = std::env::temp_dir().join(format!("tenhand-editors-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        for program in [
            r"Microsoft VS Code\Code.exe",
            r"JetBrains\JetBrains Rider 2025.3.1\bin\rider64.exe",
            r"JetBrains\JetBrains Rider 2026.1.4\bin\rider64.exe",
        ] {
            let path = root.join(program);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "").unwrap();
        }
        let found = find_editors(std::slice::from_ref(&root));
        let names: Vec<_> = found.iter().map(|editor| editor.name.as_str()).collect();
        assert_eq!(names, ["VS Code", "Rider"]);
        assert!(found[1].program.display().to_string().contains("2026.1.4"));
        std::fs::remove_dir_all(&root).unwrap();
    }
}
