//! What Claude may do without asking, must ask about and never does, kept in Claude Code's settings files.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use tauri::{AppHandle, Manager};

use crate::{
    claude_settings as settings, connectors::is_trusted, instructions::config_folder,
    skills::Origin,
};

const KINDS: [&str; 3] = ["deny", "ask", "allow"];
const FOLDERS: &str = "additionalDirectories";

/// One line of one of the lists; for a folder, `kind` is `additionalDirectories`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Entry {
    file: PathBuf,
    kind: String,
    rule: String,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Rule {
    #[serde(flatten)]
    entry: Entry,
    origin: Origin,
    /// Kept out of git.
    private: bool,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct ExtraFolder {
    #[serde(flatten)]
    rule: Rule,
    exists: bool,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Permissions {
    rules: Vec<Rule>,
    folders: Vec<ExtraFolder>,
    /// Without trust, what the project's shared file allows doesn't count.
    trusted: bool,
    broken: Vec<settings::Broken>,
}

#[tauri::command(async)]
pub fn list_permissions(folder: Option<PathBuf>, app: AppHandle) -> Result<Permissions, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    if let Some(folder) = folder.as_ref().filter(|folder| !folder.is_dir()) {
        return Err(format!("{} isn't there anymore.", folder.display()));
    }
    let trusted = folder
        .as_ref()
        .is_none_or(|folder| is_trusted(&app, folder));
    Ok(find(
        &home,
        &config_folder(&home),
        folder.as_deref(),
        trusted,
    ))
}

fn find(home: &Path, config: &Path, folder: Option<&Path>, trusted: bool) -> Permissions {
    let files = settings::files(config, folder);
    let listed = |kind: &str| -> Vec<Rule> {
        let from = |(index, file): (usize, &PathBuf)| {
            let rules = lines(file, kind).into_iter();
            let rules = rules.map(|rule| Rule {
                entry: Entry {
                    file: file.clone(),
                    kind: kind.into(),
                    rule,
                },
                origin: [Origin::Yours, Origin::Project][index.min(1)],
                private: index > 1,
            });
            rules.collect::<Vec<_>>()
        };
        files.iter().enumerate().flat_map(from).collect()
    };
    let exists = |path: &str| match path.strip_prefix('~') {
        Some(rest) => home.join(rest.trim_start_matches(['/', '\\'])).is_dir(),
        None => folder.unwrap_or(home).join(path).is_dir(),
    };
    Permissions {
        rules: KINDS.iter().flat_map(|kind| listed(kind)).collect(),
        folders: listed(FOLDERS)
            .into_iter()
            .map(|rule| ExtraFolder {
                exists: exists(&rule.entry.rule),
                rule,
            })
            .collect(),
        trusted,
        broken: settings::broken(&files),
    }
}

fn lines(file: &Path, kind: &str) -> Vec<String> {
    let settings = settings::read(file).unwrap_or_default();
    let list = settings
        .get("permissions")
        .and_then(|permissions| permissions[kind].as_array());
    let lines = list.into_iter().flatten().filter_map(Value::as_str);
    lines.map(str::to_owned).collect()
}

/// Takes some lines out and puts others in, together.
#[tauri::command(async)]
pub fn change_permissions(
    folder: Option<PathBuf>,
    before: Vec<Entry>,
    after: Vec<Entry>,
    app: AppHandle,
) -> Result<(), String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let files = settings::files(&config_folder(&home), folder.as_deref());
    change(&files, &before, &after)
}

fn change(files: &[PathBuf], before: &[Entry], after: &[Entry]) -> Result<(), String> {
    for entry in before.iter().chain(after) {
        if !files.contains(&entry.file) {
            return Err("Rules can only be kept in Claude Code's own settings files.".into());
        }
        if !KINDS.contains(&entry.kind.as_str()) && entry.kind != FOLDERS {
            return Err("That isn't a kind of rule.".into());
        }
    }
    if after.iter().any(|entry| entry.rule.trim().is_empty()) {
        return Err("The rule is empty.".into());
    }
    let there = |entry: &Entry| lines(&entry.file, &entry.kind).contains(&entry.rule);
    if !before.iter().all(there) {
        return Err("This rule changed in its file in the meantime. Look at it again.".into());
    }
    // New ones first, so a failure halfway never leaves a rule out.
    let (gains, rest): (Vec<_>, Vec<_>) = files
        .iter()
        .partition(|file| after.iter().any(|entry| entry.file == **file));
    for file in gains.into_iter().chain(rest) {
        let here = |entries: &[Entry]| -> Vec<Entry> {
            let here = entries.iter().filter(|entry| entry.file == *file);
            here.cloned().collect()
        };
        let (out, new) = (here(before), here(after));
        if !out.is_empty() || !new.is_empty() {
            settings::edit(file, |settings| rewrite(settings, file, &out, &new))?;
        }
    }
    Ok(())
}

/// Keeps a changed rule in its place, and leaves nothing empty behind.
fn rewrite(
    settings: &mut Map<String, Value>,
    file: &Path,
    out: &[Entry],
    new: &[Entry],
) -> Result<(), String> {
    let mistake = || format!("The permissions in {} aren't a list.", file.display());
    let permissions = settings.entry("permissions").or_insert_with(|| json!({}));
    let permissions = permissions.as_object_mut().ok_or_else(mistake)?;
    for kind in KINDS.into_iter().chain([FOLDERS]) {
        let of = |entries: &[Entry]| -> Vec<Value> {
            let of = entries.iter().filter(|entry| entry.kind == kind);
            of.map(|entry| entry.rule.clone().into()).collect()
        };
        let (out, mut new) = (of(out), of(new));
        if out.is_empty() && new.is_empty() {
            continue;
        }
        let list = permissions.entry(kind).or_insert_with(|| json!([]));
        let list = list.as_array_mut().ok_or_else(mistake)?;
        let at = list.iter().position(|line| out.contains(line));
        list.retain(|line| !out.contains(line));
        new.retain(|line| !list.contains(line));
        let at = at.unwrap_or(list.len());
        list.splice(at..at, new);
        if list.is_empty() {
            permissions.shift_remove(kind);
        }
    }
    if permissions.is_empty() {
        settings.shift_remove("permissions");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn scratch(name: &str) -> (PathBuf, Vec<PathBuf>) {
        let root =
            std::env::temp_dir().join(format!("tenhand-permissions-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("project/.git/info")).unwrap();
        fs::create_dir_all(root.join("next door")).unwrap();
        let files = settings::files(&root.join("home"), Some(&root.join("project")));
        (root, files)
    }

    fn entry(file: &Path, kind: &str, rule: &str) -> Entry {
        Entry {
            file: file.to_owned(),
            kind: kind.into(),
            rule: rule.into(),
        }
    }

    #[test]
    fn changes_a_rule_in_its_place_and_moves_one_between_files() {
        let (root, files) = scratch("change");
        let [yours, shared, private] = [&files[0], &files[1], &files[2]];
        fs::create_dir_all(shared.parent().unwrap()).unwrap();
        fs::write(
            shared,
            r#"{"model":"opus","permissions":{"allow":["a","b","c"],"defaultMode":"plan"}}"#,
        )
        .unwrap();
        let b = entry(shared, "allow", "b");
        change(
            &files,
            std::slice::from_ref(&b),
            &[entry(shared, "allow", "B")],
        )
        .unwrap();
        assert_eq!(lines(shared, "allow"), ["a", "B", "c"]);
        assert!(change(&files, &[b], &[]).is_err(), "it isn't there anymore");

        let c = entry(shared, "allow", "c");
        change(
            &files,
            &[c],
            &[entry(private, "deny", "c"), entry(yours, "ask", "d")],
        )
        .unwrap();
        assert_eq!(lines(shared, "allow"), ["a", "B"]);
        assert_eq!(
            (lines(private, "deny"), lines(yours, "ask")),
            (vec!["c".into()], vec!["d".into()])
        );

        change(&files, &[entry(private, "deny", "c")], &[]).unwrap();
        assert_eq!(settings::read(private), Some(Map::new()));
        assert_eq!(
            settings::read(shared).unwrap()["permissions"]["defaultMode"],
            "plan"
        );
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn keeps_to_the_settings_files_and_adds_nothing_twice() {
        let (root, files) = scratch("keep");
        let twice = [entry(&files[2], "allow", "a")];
        change(&files, &[], &twice).unwrap();
        change(&files, &[], &twice).unwrap();
        assert_eq!(lines(&files[2], "allow"), ["a"]);
        assert!(change(&files, &[], &[entry(&root.join("x.json"), "allow", "a")]).is_err());
        assert!(change(&files, &[], &[entry(&files[2], "defaultMode", "a")]).is_err());
        assert!(change(&files, &[], &[entry(&files[2], "allow", " ")]).is_err());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn lists_the_strictest_first_and_says_which_folders_are_gone() {
        let (root, files) = scratch("find");
        let new = [
            entry(&files[0], "allow", "a"),
            entry(&files[2], "deny", "d"),
            entry(&files[2], FOLDERS, "../next door"),
            entry(&files[2], FOLDERS, "../gone"),
        ];
        change(&files, &[], &new).unwrap();
        let found = find(&root, &root.join("home"), Some(&root.join("project")), true);
        let rules = found
            .rules
            .iter()
            .map(|rule| (rule.entry.rule.as_str(), rule.private));
        assert_eq!(rules.collect::<Vec<_>>(), [("d", true), ("a", false)]);
        let exist = found.folders.iter().map(|folder| folder.exists);
        assert_eq!(exist.collect::<Vec<_>>(), [true, false]);
        fs::remove_dir_all(&root).unwrap();
    }
}
