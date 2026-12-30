use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};
use tauri::ipc::Response;
use tauri_plugin_opener::OpenerExt;

use crate::files::OUTSIDE;
use crate::review::{is_binary, parse_name_status};
use crate::worktree::{git, git_bytes};

const MAX_MATCHES: usize = 20;
const WHOLE_FILE: u64 = 2 * 1024 * 1024;
const LARGEST: u64 = 64 * 1024 * 1024;
/// More than this is only read to show the line that was asked for.
const LARGEST_SHOWN: u64 = 10 * 1024 * 1024;
const LINES_AROUND: usize = 1000;
const MAX_LINE: usize = 5000;
const IMAGES: [&str; 9] = [
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif", "svg",
];

// Windows runs these, whatever app is set for them.
const PROGRAMS: [&str; 34] = [
    "exe",
    "com",
    "scr",
    "pif",
    "bat",
    "cmd",
    "msi",
    "msp",
    "msix",
    "appx",
    "appinstaller",
    "lnk",
    "url",
    "hta",
    "cpl",
    "msc",
    "jar",
    "reg",
    "chm",
    "vbs",
    "vbe",
    "jse",
    "wsf",
    "wsh",
    "ps1",
    "psm1",
    "psd1",
    "application",
    "appref-ms",
    "settingcontent-ms",
    "library-ms",
    "search-ms",
    "gadget",
    "diagcab",
];

const RUNNERS: [&str; 24] = [
    "wscript",
    "cscript",
    "cmd",
    "powershell",
    "pwsh",
    "py",
    "pyw",
    "python",
    "pythonw",
    "node",
    "deno",
    "bun",
    "java",
    "javaw",
    "ruby",
    "rubyw",
    "perl",
    "php",
    "lua",
    "bash",
    "git-bash",
    "sh",
    "mshta",
    "wsl",
];

#[derive(Deserialize)]
pub struct FileRef {
    path: String,
    line: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    pub path: String,
    /// Relative to the session's folder, with forward slashes; the full path when it's outside.
    pub shown: String,
    pub folder: bool,
    pub outside: bool,
    pub program: bool,
    pub line_text: Option<String>,
}

/// The files each reference in a reply could mean, none when nothing matches.
#[tauri::command]
pub async fn resolve_files(
    cwd: String,
    project: Option<String>,
    start: Option<PathBuf>,
    refs: Vec<FileRef>,
) -> Result<Vec<Vec<Target>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let place = Place {
            start,
            ..Place::new(Path::new(&cwd), project.as_deref().map(Path::new))
        };
        place.resolve(&refs)
    })
    .await
    .map_err(|error| error.to_string())
}

/// What a file on this computer is to a session, none for a place that isn't looked at.
pub(crate) fn target_in(cwd: &Path, project: Option<&Path>, path: &Path) -> Option<Target> {
    let place = Place::new(cwd, project);
    let path = place.locate(&path.display().to_string())?;
    Some(place.target(&path, None))
}

struct Place {
    cwd: PathBuf,
    root: PathBuf,
    project: Option<PathBuf>,
    /// Where Claude Code started, when it isn't `cwd`: the paths it writes can be from there.
    start: Option<PathBuf>,
}

impl Place {
    fn new(cwd: &Path, project: Option<&Path>) -> Self {
        let root = git(cwd, &["rev-parse", "--show-toplevel"])
            .map(|root| PathBuf::from(root.replace('/', "\\")))
            .unwrap_or_else(|_| cwd.to_path_buf());
        Self {
            cwd: cwd.to_path_buf(),
            root,
            project: project.map(Path::to_path_buf),
            start: None,
        }
    }

    fn resolve(&self, refs: &[FileRef]) -> Vec<Vec<Target>> {
        let mut listed: Option<Vec<String>> = None;
        refs.iter()
            .map(|wanted| {
                let Some(path) = self.locate(&wanted.path) else {
                    return Vec::new();
                };
                if path.is_file() || path.is_dir() {
                    return vec![self.target(&path, wanted.line)];
                }
                if let Some(path) = self.in_start_folder(&wanted.path) {
                    return vec![self.target(&path, wanted.line)];
                }
                if Path::new(&wanted.path).is_absolute() || !path.starts_with(&self.cwd) {
                    return Vec::new();
                }
                let listed = listed.get_or_insert_with(|| list_files(&self.root));
                let ending = wanted.path.replace('\\', "/").to_lowercase();
                let ending = ending.trim_start_matches("./").trim_start_matches('/');
                listed
                    .iter()
                    .filter(|file| ends_with_path(&file.to_lowercase(), ending))
                    .map(|file| self.root.join(file.replace('/', "\\")))
                    .filter(|path| path.is_file())
                    .take(MAX_MATCHES)
                    .map(|path| self.target(&path, wanted.line))
                    .collect()
            })
            .collect()
    }

    fn locate(&self, raw: &str) -> Option<PathBuf> {
        let raw = raw.replace('/', "\\");
        // Only looking at a network path would already sign in to a server the reply chose.
        if raw.is_empty() || raw.starts_with("\\\\") || raw.contains('\0') {
            return None;
        }
        let path = match raw.strip_prefix("~\\") {
            Some(rest) => std::env::home_dir()?.join(rest),
            None if Path::new(&raw).is_absolute() => PathBuf::from(&raw),
            None => self.cwd.join(raw.trim_start_matches('\\')),
        };
        let drive = raw.as_bytes().get(1) == Some(&b':') && Path::new(&raw).is_absolute();
        if raw[if drive { 2 } else { 0 }..].contains(':') {
            return None;
        }
        let path = without_dots(&path);
        Some(self.in_worktree(&path).unwrap_or(path))
    }

    fn in_start_folder(&self, raw: &str) -> Option<PathBuf> {
        let start = Place {
            cwd: self.start.clone()?,
            root: self.root.clone(),
            project: self.project.clone(),
            start: None,
        };
        let path = start.locate(raw)?;
        (path.is_file() || path.is_dir()).then_some(path)
    }

    /// A worktree session's reply may name the main copy; the worktree's own is the one that counts.
    fn in_worktree(&self, path: &Path) -> Option<PathBuf> {
        let project = self.project.as_deref()?;
        if within(path, &self.root) || !within(path, project) {
            return None;
        }
        let rest: PathBuf = path
            .components()
            .skip(project.components().count())
            .collect();
        let own = self.root.join(rest);
        own.exists().then_some(own)
    }

    fn target(&self, path: &Path, line: Option<usize>) -> Target {
        let real = fs::canonicalize(path).ok();
        let inside = |base: &Path| {
            fs::canonicalize(base)
                .is_ok_and(|base| real.as_deref().is_some_and(|real| within(real, &base)))
        };
        let outside = !inside(&self.cwd) && !inside(&self.root);
        let shown = if !outside && within(path, &self.cwd) {
            path.components()
                .skip(self.cwd.components().count())
                .collect::<PathBuf>()
        } else if !outside && within(path, &self.root) {
            path.components()
                .skip(self.root.components().count())
                .collect()
        } else {
            path.to_path_buf()
        };
        let shown = shown.display().to_string();
        Target {
            path: path.display().to_string(),
            shown: if outside {
                shown
            } else {
                shown.replace('\\', "/")
            },
            folder: path.is_dir(),
            outside,
            program: is_program(path),
            line_text: line
                .filter(|_| !outside)
                .and_then(|line| line_at(path, line)),
        }
    }
}

fn without_dots(path: &Path) -> PathBuf {
    let mut clean = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                clean.pop();
            }
            other => clean.push(other),
        }
    }
    clean
}

fn within(path: &Path, base: &Path) -> bool {
    let lower = |path: &Path| PathBuf::from(path.to_string_lossy().to_lowercase());
    lower(path).starts_with(lower(base))
}

fn ends_with_path(file: &str, ending: &str) -> bool {
    file.strip_suffix(ending)
        .is_some_and(|before| before.is_empty() || before.ends_with('/'))
}

pub(crate) fn list_files(root: &Path) -> Vec<String> {
    git_bytes(
        root,
        &[
            "ls-files",
            "-co",
            "--exclude-standard",
            "--deduplicate",
            "-z",
        ],
    )
    .map(|out| {
        String::from_utf8_lossy(&out)
            .split('\0')
            .filter(|name| !name.is_empty())
            .map(str::to_string)
            .collect()
    })
    .unwrap_or_default()
}

pub(crate) fn extension(path: &Path) -> String {
    path.extension()
        .map(|ext| ext.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

fn is_program(path: &Path) -> bool {
    PROGRAMS.contains(&extension(path).as_str())
}

fn read_text(path: &Path) -> Option<(String, bool)> {
    let size = fs::metadata(path).ok()?.len();
    let bytes = (size <= LARGEST).then(|| fs::read(path).ok()).flatten()?;
    decode(&bytes)
}

/// What Windows-1252 has where Latin-1 has control characters.
const WINDOWS_1252: [char; 32] = [
    '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}',
    '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
];

/// The text in a file, and whether its encoding had to be guessed. Nothing when it isn't text.
pub(crate) fn decode(bytes: &[u8]) -> Option<(String, bool)> {
    let utf16 = |read: fn([u8; 2]) -> u16| {
        let units = bytes[2..].as_chunks::<2>().0.iter().map(|&pair| read(pair));
        char::decode_utf16(units)
            .map(|found| found.unwrap_or(char::REPLACEMENT_CHARACTER))
            .collect()
    };
    match bytes {
        [0xff, 0xfe, ..] => return Some((utf16(u16::from_le_bytes), false)),
        [0xfe, 0xff, ..] => return Some((utf16(u16::from_be_bytes), false)),
        _ if is_binary(bytes) => return None,
        _ => {}
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return Some((text.trim_start_matches('\u{feff}').to_string(), false));
    }
    let letter = |&byte: &u8| match byte {
        0x80..=0x9f => WINDOWS_1252[usize::from(byte - 0x80)],
        _ => char::from(byte),
    };
    Some((bytes.iter().map(letter).collect(), true))
}

/// Whether a path ends up in the folder once its links are followed. One that isn't there yet counts by its name.
pub(crate) fn stays_inside(folder: &Path, path: &Path) -> bool {
    if !within(&without_dots(path), &without_dots(folder)) {
        return false;
    }
    match (fs::canonicalize(folder), fs::canonicalize(path)) {
        (Ok(folder), Ok(path)) => path.starts_with(folder),
        _ => fs::symlink_metadata(path).is_err(),
    }
}

fn line_at(path: &Path, line: usize) -> Option<String> {
    if fs::metadata(path).ok()?.len() > WHOLE_FILE {
        return None;
    }
    let (text, _) = read_text(path)?;
    let found = text.lines().nth(line.checked_sub(1)?)?;
    Some(found.trim().chars().take(200).collect())
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileView {
    /// "text", "image", "big", "other" or "missing".
    pub kind: &'static str,
    pub size: u64,
    pub program: bool,
    pub text: String,
    pub first_line: usize,
    pub total_lines: usize,
    pub line: Option<usize>,
    /// It isn't in Unicode, so some letters may be wrong.
    pub guessed: bool,
}

/// `remembered` is what the line said when the reply was written, to follow it if it moved.
/// With a `folder`, only what is really in it can be read. `source` reads a picture as its text.
#[tauri::command]
pub async fn view_file(
    path: String,
    line: Option<usize>,
    remembered: Option<String>,
    folder: Option<String>,
    source: Option<bool>,
) -> Result<FileView, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = Path::new(&path);
        only_inside(folder.as_deref(), path)?;
        let source = source.unwrap_or_default();
        Ok(view(path, line, remembered.as_deref(), source, WHOLE_FILE))
    })
    .await
    .map_err(|error| error.to_string())?
}

fn only_inside(folder: Option<&str>, path: &Path) -> Result<(), String> {
    match folder {
        Some(folder) if !stays_inside(Path::new(folder), path) => Err(OUTSIDE.into()),
        _ => Ok(()),
    }
}

fn view(
    path: &Path,
    line: Option<usize>,
    remembered: Option<&str>,
    source: bool,
    whole: u64,
) -> FileView {
    let mut shown = FileView {
        kind: "missing",
        size: 0,
        program: is_program(path),
        text: String::new(),
        first_line: 1,
        total_lines: 0,
        line,
        guessed: false,
    };
    let Some(size) = fs::metadata(path)
        .ok()
        .filter(|meta| meta.is_file())
        .map(|meta| meta.len())
    else {
        return shown;
    };
    shown.size = size;
    shown.kind = "other";
    let picture = IMAGES.contains(&extension(path).as_str());
    if picture && ((line.is_none() && !source) || extension(path) != "svg") {
        shown.kind = if size <= LARGEST { "image" } else { "big" };
        return shown;
    }
    if size > LARGEST || (size > LARGEST_SHOWN && line.is_none()) {
        shown.kind = if starts_binary(path) { "other" } else { "big" };
        return shown;
    }
    let Some((text, guessed)) = read_text(path) else {
        return shown;
    };
    shown.guessed = guessed;
    let lines: Vec<&str> = text.lines().collect();
    shown.kind = "text";
    shown.total_lines = lines.len();
    shown.line = line.map(|line| follow_line(&lines, line, remembered));
    if size <= whole {
        shown.text = text;
        return shown;
    }
    let from = shown
        .line
        .unwrap_or(1)
        .min(lines.len())
        .saturating_sub(LINES_AROUND + 1);
    shown.first_line = from + 1;
    shown.text = lines[from..]
        .iter()
        .take(LINES_AROUND * 2)
        .map(|line| line.chars().take(MAX_LINE).collect::<String>())
        .collect::<Vec<_>>()
        .join("\n");
    shown
}

fn starts_binary(path: &Path) -> bool {
    let mut start = Vec::new();
    let read = fs::File::open(path).and_then(|file| file.take(8000).read_to_end(&mut start));
    read.is_err() || decode(&start).is_none()
}

fn follow_line(lines: &[&str], line: usize, remembered: Option<&str>) -> usize {
    let same = |text: &str, wanted: &str| text.trim().chars().take(200).eq(wanted.chars());
    // A lone bracket says nothing about where the line went.
    let Some(wanted) =
        remembered.filter(|text| text.chars().filter(|c| c.is_alphanumeric()).count() >= 3)
    else {
        return line;
    };
    lines
        .iter()
        .enumerate()
        .filter(|(_, text)| same(text, wanted))
        .map(|(index, _)| index + 1)
        .min_by_key(|found| found.abs_diff(line))
        .unwrap_or(line)
}

pub(crate) fn current_line(path: &Path, line: usize, remembered: Option<&str>) -> usize {
    match (remembered, read_text(path)) {
        (Some(_), Some((text, _))) => {
            follow_line(&text.lines().collect::<Vec<_>>(), line, remembered)
        }
        _ => line,
    }
}

#[tauri::command]
pub async fn read_picture(path: String, folder: Option<String>) -> Result<Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = Path::new(&path);
        only_inside(folder.as_deref(), path)?;
        if !IMAGES.contains(&extension(path).as_str()) {
            return Err("This isn't a picture.".to_string());
        }
        fs::read(path)
            .map(Response::new)
            .map_err(|error| format!("Couldn't read the picture: {error}"))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Where git says a file that's gone went, relative to the repository.
#[tauri::command]
pub async fn renamed_file(cwd: String, path: String) -> Result<Option<Target>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let place = Place::new(Path::new(&cwd), None);
        renamed(&place, Path::new(&path))
    })
    .await
    .map_err(|error| error.to_string())
}

fn renamed(place: &Place, path: &Path) -> Option<Target> {
    if !within(path, &place.root) {
        return None;
    }
    let mut old = path
        .components()
        .skip(place.root.components().count())
        .collect::<PathBuf>()
        .display()
        .to_string()
        .replace('\\', "/");
    for _ in 0..5 {
        old = renamed_now(&place.root, &old).or_else(|| renamed_before(&place.root, &old))?;
        let path = place.root.join(old.replace('/', "\\"));
        if path.is_file() {
            return Some(place.target(&path, None));
        }
    }
    None
}

fn new_name(output: &[u8], old: &str) -> Option<String> {
    parse_name_status(&String::from_utf8_lossy(output))
        .into_iter()
        .find(|file| file.old_path.as_deref() == Some(old))
        .map(|file| file.path)
}

fn renamed_before(root: &Path, old: &str) -> Option<String> {
    let literal = format!(":(literal){old}");
    let commit = git(
        root,
        &[
            "log",
            "--no-renames",
            "--diff-filter=D",
            "-1",
            "--format=%H",
            "--",
            &literal,
        ],
    )
    .ok()
    .filter(|commit| !commit.is_empty())?;
    let args = ["show", "-M", "--name-status", "--format=", "-z", &commit];
    new_name(&git_bytes(root, &args).ok()?, old)
}

/// Git only pairs an uncommitted move once the new file is known, so a copy of the index learns of it.
fn renamed_now(root: &Path, old: &str) -> Option<String> {
    let index = git(
        root,
        &["rev-parse", "--path-format=absolute", "--git-path", "index"],
    )
    .ok()?;
    let copy = std::env::temp_dir().join(format!(
        "tenhand-index-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    fs::copy(index, &copy).ok()?;
    let run = |args: &[&str]| {
        let mut command = Command::new("git");
        command
            .arg("-C")
            .arg(root)
            .args(args)
            .env("GIT_INDEX_FILE", &copy);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            command.creation_flags(CREATE_NO_WINDOW);
        }
        command.output().ok().filter(|out| out.status.success())
    };
    let found = run(&["add", "-N", "."])
        .and_then(|_| run(&["diff", "-M", "--name-status", "-z", "HEAD"]))
        .and_then(|out| new_name(&out.stdout, old));
    let _ = fs::remove_file(&copy);
    found
}

#[tauri::command]
pub async fn open_folder(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let folder = Path::new(&path);
    if !folder.is_dir() {
        return Err(format!("The folder {path} doesn't exist anymore."));
    }
    // The ending slash keeps Windows from picking a program of the same name.
    let path = format!("{}\\", path.trim_end_matches(['\\', '/']));
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|error| format!("Couldn't open the folder: {error}"))
}

/// Opens a file in the app Windows has for it, or names the program that would run it instead.
pub(crate) fn open_default(app: &tauri::AppHandle, path: &str) -> Result<Option<String>, String> {
    let file = Path::new(path);
    if !file.is_file() {
        return Err(format!("{path} doesn't exist anymore."));
    }
    if is_program(file) {
        return Ok(Some("Windows".to_string()));
    }
    if let Some(runner) = default_app(&extension(file)).and_then(|app| runner_name(&app)) {
        return Ok(Some(runner));
    }
    app.opener()
        .open_path(path, None::<&str>)
        .map(|()| None)
        .map_err(|error| format!("Couldn't open it: {error}"))
}

struct DefaultApp {
    program: String,
    name: String,
}

pub(crate) fn is_runner(program: &Path) -> bool {
    let stem = program
        .file_stem()
        .map(|stem| stem.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    RUNNERS.contains(&stem.as_str()) || stem.starts_with("python") || stem.starts_with("autohotkey")
}

fn runner_name(app: &DefaultApp) -> Option<String> {
    let stem = Path::new(&app.program)
        .file_stem()
        .map(|stem| stem.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let runs = app.program.starts_with('%') || is_runner(Path::new(&app.program));
    runs.then(|| {
        if app.name.is_empty() {
            stem
        } else {
            app.name.clone()
        }
    })
}

#[cfg(windows)]
fn default_app(extension: &str) -> Option<DefaultApp> {
    use windows::Win32::UI::Shell::{
        ASSOCF_NONE, ASSOCSTR, ASSOCSTR_EXECUTABLE, ASSOCSTR_FRIENDLYAPPNAME, AssocQueryStringW,
    };
    use windows::core::{HSTRING, PWSTR};

    if extension.is_empty() {
        return None;
    }
    let dotted = HSTRING::from(format!(".{extension}"));
    let read = |what: ASSOCSTR| {
        let mut buffer = [0u16; 1024];
        let mut length = buffer.len() as u32;
        let result = unsafe {
            AssocQueryStringW(
                ASSOCF_NONE,
                what,
                &dotted,
                None,
                Some(PWSTR(buffer.as_mut_ptr())),
                &mut length,
            )
        };
        let end = buffer.iter().position(|&unit| unit == 0)?;
        result
            .is_ok()
            .then(|| String::from_utf16_lossy(&buffer[..end]))
    };
    Some(DefaultApp {
        program: read(ASSOCSTR_EXECUTABLE)?,
        name: read(ASSOCSTR_FRIENDLYAPPNAME).unwrap_or_default(),
    })
}

#[cfg(not(windows))]
fn default_app(_extension: &str) -> Option<DefaultApp> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Repo(PathBuf);

    impl Repo {
        fn new(name: &str) -> Self {
            let root =
                std::env::temp_dir().join(format!("tenhand-links-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(&root).unwrap();
            let repo = Self(root);
            repo.git(&["init", "-q"]);
            repo.git(&["config", "user.email", "t@example.com"]);
            repo.git(&["config", "user.name", "T"]);
            repo.git(&["config", "commit.gpgsign", "false"]);
            repo
        }

        fn git(&self, args: &[&str]) {
            git(&self.0, args).unwrap();
        }

        fn write(&self, path: &str, text: &str) {
            let path = self.0.join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }

        fn commit(&self) {
            self.git(&["add", "-A"]);
            self.git(&["commit", "-qm", "x"]);
        }

        fn shown(&self, path: &str) -> Vec<String> {
            let refs = [FileRef {
                path: path.into(),
                line: None,
            }];
            Place::new(&self.0, None).resolve(&refs)[0]
                .iter()
                .map(|target| target.shown.clone())
                .collect()
        }
    }

    impl Drop for Repo {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn finds_files_by_path_or_by_name() {
        let repo = Repo::new("find");
        repo.write("src/app.ts", "one\ntwo\n");
        repo.write("src/format/index.ts", "");
        repo.write("tests/index.ts", "");
        for path in [
            "src/app.ts",
            r".\src\app.ts",
            "app.ts",
            "/src/app.ts",
            "SRC/App.ts",
        ] {
            assert_eq!(repo.shown(path).len(), 1, "{path}");
        }
        assert_eq!(repo.shown("app.ts"), ["src/app.ts"]);
        assert_eq!(repo.shown("src/format/"), ["src/format"]);
        assert_eq!(
            repo.shown("index.ts"),
            ["src/format/index.ts", "tests/index.ts"]
        );
        assert_eq!(repo.shown("format/index.ts"), ["src/format/index.ts"]);
        for path in ["src/nothere.ts", "pp.ts", "src/app.ts:stream", ""] {
            assert!(repo.shown(path).is_empty(), "{path}");
        }

        let refs = [FileRef {
            path: "src/app.ts".into(),
            line: Some(2),
        }];
        let found = Place::new(&repo.0, None).resolve(&refs);
        assert_eq!(found[0][0].line_text.as_deref(), Some("two"));
        assert!(!found[0][0].outside);
    }

    #[test]
    fn never_looks_at_network_paths_and_marks_outside_ones() {
        let repo = Repo::new("outside");
        repo.write("project/a.ts", "");
        repo.write("secret.txt", "x");
        let place = Place {
            cwd: repo.0.join("project"),
            root: repo.0.join("project"),
            project: None,
            start: None,
        };
        for path in [
            r"\\server\share\a.ts",
            "//server/share/a.ts",
            r"\\?\C:\Windows",
        ] {
            assert!(place.locate(path).is_none(), "{path}");
        }
        let refs = [
            "../secret.txt",
            &repo.0.join("secret.txt").display().to_string(),
        ]
        .map(|p| FileRef {
            path: p.to_string(),
            line: Some(1),
        });
        for found in place.resolve(&refs) {
            assert!(found[0].outside);
            assert!(found[0].line_text.is_none());
        }
    }

    #[test]
    fn finds_paths_written_from_where_the_session_started() {
        let repo = Repo::new("start");
        repo.write("studio/web/src/app.ts", "");
        repo.write("studio/notes.md", "");
        repo.write("tree/src/app.ts", "");
        let place = Place {
            cwd: repo.0.join("tree"),
            root: repo.0.join("tree"),
            project: Some(repo.0.join("studio/web")),
            start: Some(repo.0.join("studio")),
        };
        let found = |path: &str| {
            let refs = [FileRef {
                path: path.into(),
                line: None,
            }];
            place.resolve(&refs).remove(0).remove(0)
        };
        assert_eq!(found("src/app.ts").shown, "src/app.ts");
        assert_eq!(found("web/src/app.ts").shown, "src/app.ts");
        let notes = found("notes.md");
        assert!(notes.outside);
        assert_eq!(
            PathBuf::from(notes.path),
            repo.0.join("studio").join("notes.md")
        );
    }

    #[test]
    fn a_worktree_session_gets_its_own_copy() {
        let repo = Repo::new("worktree");
        repo.write("main/src/app.ts", "main");
        repo.write("tree/src/app.ts", "tree");
        repo.write("main/only.ts", "");
        let place = Place {
            cwd: repo.0.join("tree"),
            root: repo.0.join("tree"),
            project: Some(repo.0.join("main")),
            start: None,
        };
        let at = |path: &str| {
            place
                .locate(&repo.0.join(path).display().to_string())
                .unwrap()
        };
        assert_eq!(at("main/src/app.ts"), repo.0.join("tree/src/app.ts"));
        assert_eq!(at("main/only.ts"), repo.0.join("main").join("only.ts"));
    }

    #[test]
    fn follows_a_line_that_moved() {
        let lines = [
            "// four digits",
            "",
            "  return pad(id);",
            "}",
            "  return pad(id);",
        ];
        assert_eq!(follow_line(&lines, 1, Some("return pad(id);")), 3);
        assert_eq!(follow_line(&lines, 5, Some("return pad(id);")), 5);
        assert_eq!(follow_line(&lines, 2, Some("gone now")), 2);
        assert_eq!(follow_line(&lines, 1, Some("}")), 1);
        assert_eq!(follow_line(&lines, 9, None), 9);
    }

    #[test]
    fn shows_text_pictures_and_parts_of_large_files() {
        let repo = Repo::new("view");
        let long: String = (1..=5000).map(|n| format!("line {n}\n")).collect();
        repo.write("long.txt", &long);
        repo.write("a.png", "x");
        repo.write("a.svg", "<svg/>");
        repo.write("a.pdf", "%PDF\0");
        repo.write("run.bat", "echo");
        let see = |name: &str, line| view(&repo.0.join(name), line, None, false, WHOLE_FILE);
        assert_eq!(see("long.txt", Some(3)).first_line, 1);
        assert_eq!(see("a.png", None).kind, "image");
        assert_eq!(see("a.svg", None).kind, "image");
        assert_eq!(see("a.svg", Some(1)).kind, "text");
        let source = view(&repo.0.join("a.svg"), None, None, true, WHOLE_FILE);
        assert_eq!(source.kind, "text");
        assert_eq!(see("a.pdf", None).kind, "other");
        assert_eq!(see("gone.ts", None).kind, "missing");
        assert!(see("run.bat", None).program);

        let part = view(&repo.0.join("long.txt"), Some(3000), None, false, 100);
        assert_eq!(part.first_line, 2000);
        assert!(part.text.starts_with("line 2000\n"));
        assert_eq!(part.total_lines, 5000);
        assert_eq!(part.text.lines().count(), 2000);
        let past = view(&repo.0.join("long.txt"), Some(90_000), None, false, 100);
        assert!(past.text.ends_with("line 5000"));
    }

    #[test]
    fn leaves_big_files_alone_unless_a_line_is_asked_for() {
        let repo = Repo::new("big");
        repo.write("dump.sql", &"insert\n".repeat(1_600_000));
        let bytes = vec![0; LARGEST_SHOWN as usize + 1];
        fs::write(repo.0.join("disk.img"), bytes).unwrap();
        let see = |name: &str, line| view(&repo.0.join(name), line, None, false, WHOLE_FILE);
        assert_eq!(see("dump.sql", None).kind, "big");
        assert!(see("dump.sql", None).text.is_empty());
        assert_eq!(see("dump.sql", Some(9)).kind, "text");
        assert_eq!(see("disk.img", None).kind, "other");
    }

    #[test]
    fn reads_text_in_other_encodings() {
        let read = |bytes: &[u8]| decode(bytes);
        assert_eq!(read(b"\xef\xbb\xbfhi"), Some(("hi".into(), false)));
        assert_eq!(read("ąč".as_bytes()), Some(("ąč".into(), false)));
        assert_eq!(read(b"\xff\xfeh\0i\0"), Some(("hi".into(), false)));
        assert_eq!(read(b"\xfe\xff\0h\0i"), Some(("hi".into(), false)));
        assert_eq!(read(b"caf\xe9 \x80"), Some(("café €".into(), true)));
        assert_eq!(read(b""), Some((String::new(), false)));
        assert_eq!(read(b"MZ\0\0"), None);
    }

    #[test]
    fn reads_only_what_is_in_the_folder_when_one_is_given() {
        let repo = Repo::new("only");
        repo.write("project/a.ts", "");
        repo.write("project-2/b.ts", "");
        let project = repo.0.join("project").display().to_string();
        let check = |path: &str| only_inside(Some(&project), &repo.0.join(path));
        assert!(check("project/a.ts").is_ok());
        assert!(check("project/nothere.ts").is_ok());
        assert_eq!(check("project-2/b.ts").unwrap_err(), OUTSIDE);
        assert_eq!(check("project/../project-2/b.ts").unwrap_err(), OUTSIDE);
        assert!(only_inside(None, &repo.0.join("project-2/b.ts")).is_ok());
    }

    #[test]
    fn finds_the_new_name_of_a_moved_file() {
        let repo = Repo::new("rename");
        let text = "export const pad = 4;\nexport const width = 8;\nexport const fill = 0;\n";
        repo.write("pad.ts", text);
        repo.write("gone.ts", "something else entirely\n");
        repo.commit();
        let shown = |path: &str| {
            renamed(&Place::new(&repo.0, None), &repo.0.join(path)).map(|target| target.shown)
        };
        fs::rename(repo.0.join("pad.ts"), repo.0.join("number.ts")).unwrap();
        assert_eq!(shown("pad.ts").as_deref(), Some("number.ts"));
        assert_eq!(
            git(&repo.0, &["diff", "--cached", "--name-only"]).unwrap(),
            ""
        );

        repo.commit();
        repo.git(&["mv", "number.ts", "format.ts"]);
        assert_eq!(shown("pad.ts").as_deref(), Some("format.ts"));
        fs::remove_file(repo.0.join("gone.ts")).unwrap();
        assert_eq!(shown("gone.ts"), None);
    }

    #[test]
    fn stops_at_programs_that_run_a_file() {
        let app = |program: &str, name: &str| DefaultApp {
            program: program.into(),
            name: name.into(),
        };
        assert_eq!(
            runner_name(&app(
                r"C:\Windows\System32\WScript.exe",
                "Windows Script Host"
            ))
            .as_deref(),
            Some("Windows Script Host")
        );
        assert!(runner_name(&app(r"C:\Python312\python3.12.exe", "")).is_some());
        assert!(runner_name(&app("%1", "")).is_some());
        assert!(runner_name(&app(r"C:\VS Code\Code.exe", "VS Code")).is_none());
        assert!(is_program(Path::new("setup.EXE")));
        assert!(!is_program(Path::new("app.ts")));
    }
}
