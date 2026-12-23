//! Tells the config pages when a file Claude Code reads changes on disk.

use std::{
    collections::BTreeSet,
    path::{Path, PathBuf},
    sync::{
        Mutex, PoisonError,
        mpsc::{Receiver, RecvTimeoutError, channel},
    },
    thread,
    time::{Duration, Instant},
};

use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Manager, State, ipc::Channel};

use crate::instructions::{SKIPPED_FOLDERS, config_folder};

/// Editors and git write in several goes.
const QUIET: Duration = Duration::from_millis(250);
const LONGEST: Duration = Duration::from_secs(2);

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Change {
    /// Markdown that may be instructions, or be pulled in by them.
    Text,
    /// Claude Code's own state, which it writes to all the time.
    State,
    Setup,
}

#[derive(Default)]
pub struct Watching(Mutex<Option<RecommendedWatcher>>);

/// Takes the place of whatever was watched before.
#[tauri::command(async)]
pub fn watch_config(
    folders: Vec<PathBuf>,
    on_change: Channel<BTreeSet<Change>>,
    app: AppHandle,
    watching: State<Watching>,
) -> Result<(), String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let places = Places {
        config: config_folder(&home),
        home,
        folders,
    };
    let watcher = watch(places, move |changes| on_change.send(changes).is_ok())
        .map_err(|error| error.to_string())?;
    *watching.0.lock().unwrap_or_else(PoisonError::into_inner) = Some(watcher);
    Ok(())
}

#[tauri::command(async)]
pub fn unwatch_config(watching: State<Watching>) {
    *watching.0.lock().unwrap_or_else(PoisonError::into_inner) = None;
}

struct Places {
    home: PathBuf,
    config: PathBuf,
    folders: Vec<PathBuf>,
}

fn watch(
    places: Places,
    tell: impl Fn(BTreeSet<Change>) -> bool + Send + 'static,
) -> notify::Result<RecommendedWatcher> {
    let deep: Vec<PathBuf> = [&places.config]
        .into_iter()
        .chain(&places.folders)
        .cloned()
        .collect();
    let above = places
        .folders
        .iter()
        .flat_map(|folder| folder.ancestors().skip(1));
    let above: BTreeSet<PathBuf> = above
        .chain([places.home.as_path()])
        .filter(|dir| !deep.iter().any(|folder| dir.starts_with(folder)))
        .map(Path::to_path_buf)
        .collect();

    let (sender, receiver) = channel();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<Event>| {
        for change in event.map_or_else(|_| everything(), |event| places.changes(&event)) {
            let _ = sender.send(change);
        }
    })?;
    for folder in &deep {
        watcher.watch(folder, RecursiveMode::Recursive)?;
    }
    for dir in above {
        // Folders further up may be closed to you.
        let _ = watcher.watch(&dir, RecursiveMode::NonRecursive);
        let nested = dir.join(".claude");
        if nested.is_dir() && nested != deep[0] {
            let _ = watcher.watch(&nested, RecursiveMode::NonRecursive);
            let _ = watcher.watch(&nested.join("rules"), RecursiveMode::Recursive);
        }
    }
    thread::spawn(move || while collect(&receiver).is_some_and(&tell) {});
    Ok(watcher)
}

fn everything() -> BTreeSet<Change> {
    [Change::Text, Change::State, Change::Setup].into()
}

/// Waits for a change, then until it's quiet. Nothing once the watcher is gone.
fn collect(receiver: &Receiver<Change>) -> Option<BTreeSet<Change>> {
    let mut changes = BTreeSet::from([receiver.recv().ok()?]);
    let since = Instant::now();
    while since.elapsed() < LONGEST {
        match receiver.recv_timeout(QUIET) {
            Ok(change) => changes.insert(change),
            Err(RecvTimeoutError::Timeout) => break,
            Err(RecvTimeoutError::Disconnected) => return None,
        };
    }
    Some(changes)
}

impl Places {
    fn changes(&self, event: &Event) -> BTreeSet<Change> {
        if event.need_rescan() {
            return everything();
        }
        if matches!(event.kind, EventKind::Access(_)) {
            return BTreeSet::new();
        }
        let changes = event.paths.iter().filter_map(|path| self.change(path));
        changes.collect()
    }

    fn change(&self, path: &Path) -> Option<Change> {
        let name = path.file_name()?.to_str()?;
        if name == ".claude.json" {
            return Some(Change::State);
        }
        let is_text = Path::new(name)
            .extension()
            .is_some_and(|kind| kind.eq_ignore_ascii_case("md"));
        let within = |folder: &PathBuf| {
            let inside = path.strip_prefix(folder).ok()?;
            let parts = inside.iter().map(|part| part.to_str().unwrap_or_default());
            Some(parts.collect::<Vec<_>>())
        };
        if let Some(parts) = within(&self.config) {
            return match parts[..] {
                ["projects", _, "memory", ..] => Some(Change::Text),
                ["skills" | "agents" | "commands" | "rules" | "plugins", ..] => {
                    (!parts.contains(&".git") && !parts.contains(&"node_modules"))
                        .then_some(Change::Setup)
                }
                [_] if is_text => Some(Change::Text),
                ["settings.json"] => Some(Change::Setup),
                _ => None,
            };
        }
        let parts = self.folders.iter().find_map(within);
        let parts = parts.unwrap_or_else(|| vec![name]);
        let is_skipped =
            |part: &&str| [".git", "worktrees"].contains(part) || SKIPPED_FOLDERS.contains(part);
        let setup = parts.iter().position(|part| *part == ".claude");
        let outside = &parts[..setup.map_or(parts.len(), |at| (at + 2).min(parts.len()))];
        if outside.iter().any(is_skipped) {
            return None;
        }
        if setup.is_some() || name == ".mcp.json" {
            return Some(Change::Setup);
        }
        is_text.then_some(Change::Text)
    }
}

#[cfg(test)]
mod tests {
    use std::{fs, sync::mpsc::Sender};

    use super::*;

    fn places() -> Places {
        Places {
            home: r"C:\Users\me".into(),
            config: r"C:\Users\me\.claude".into(),
            folders: vec![r"C:\code\app".into()],
        }
    }

    #[test]
    fn knows_which_files_claude_reads() {
        let change = |path: &str| places().change(Path::new(path));
        for (path, expected) in [
            (r"C:\code\app\CLAUDE.md", Some(Change::Text)),
            (r"C:\code\app\docs\style.md", Some(Change::Text)),
            (r"C:\code\CLAUDE.md", Some(Change::Text)),
            (r"C:\code\app\.mcp.json", Some(Change::Setup)),
            (
                r"C:\code\app\.claude\settings.local.json",
                Some(Change::Setup),
            ),
            (
                r"C:\code\app\.claude\skills\a\build\run.py",
                Some(Change::Setup),
            ),
            (r"C:\code\app\.claude\worktrees\x\CLAUDE.md", None),
            (r"C:\code\app\node_modules\a\README.md", None),
            (r"C:\code\app\.git\index", None),
            (r"C:\code\app\src\main.rs", None),
            (r"C:\Users\me\.claude.json", Some(Change::State)),
            (r"C:\Users\me\.claude\CLAUDE.md", Some(Change::Text)),
            (r"C:\Users\me\.claude\settings.json", Some(Change::Setup)),
            (r"C:\Users\me\.claude\agents\a.md", Some(Change::Setup)),
            (r"C:\Users\me\.claude\projects\C--code-app\1.jsonl", None),
            (
                r"C:\Users\me\.claude\projects\C--code-app\memory\a.md",
                Some(Change::Text),
            ),
            (r"C:\Users\me\.claude\todos\1.json", None),
            (
                r"C:\Users\me\.claude\plugins\marketplaces\a\.git\HEAD",
                None,
            ),
        ] {
            assert_eq!(change(path), expected, "{path}");
        }
    }

    fn told(sender: Sender<BTreeSet<Change>>) -> impl Fn(BTreeSet<Change>) -> bool + Send {
        move |changes| sender.send(changes).is_ok()
    }

    #[test]
    fn tells_once_about_changes_that_belong_together() {
        let root = std::env::temp_dir().join(format!("tenhand-watch-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let (home, project) = (root.join("home"), root.join("code/app"));
        fs::create_dir_all(home.join(".claude")).unwrap();
        fs::create_dir_all(&project).unwrap();
        let (sender, receiver) = channel();
        let places = Places {
            config: home.join(".claude"),
            home,
            folders: vec![project.clone()],
        };
        let watcher = watch(places, told(sender)).unwrap();
        let wait = Duration::from_secs(10);

        fs::write(project.join("main.rs"), "x").unwrap();
        fs::create_dir_all(project.join(".claude/skills/a")).unwrap();
        fs::write(project.join(".claude/skills/a/SKILL.md"), "a").unwrap();
        assert_eq!(receiver.recv_timeout(wait), Ok([Change::Setup].into()));
        assert!(receiver.recv_timeout(QUIET * 3).is_err(), "only once");

        fs::write(root.join("code/CLAUDE.md"), "above").unwrap();
        assert_eq!(receiver.recv_timeout(wait), Ok([Change::Text].into()));

        drop(watcher);
        assert_eq!(
            receiver.recv_timeout(wait),
            Err(RecvTimeoutError::Disconnected)
        );
        fs::remove_dir_all(&root).unwrap();
    }
}
