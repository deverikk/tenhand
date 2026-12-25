//! Changing the text files that tell Claude how to work.

use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};

use serde::Serialize;

use crate::worktree;

const PRIVATE_NOTES: &str = "CLAUDE.local.md";

/// Editors in the window work with plain line breaks. Saving puts the file's own back.
pub fn read_text(path: &Path) -> std::io::Result<String> {
    fs::read_to_string(path).map(|text| text.replace("\r\n", "\n"))
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Saved {
    Done,
    /// Someone else changed the file, so nothing was written.
    Changed {
        text: String,
    },
}

/// `before` is the text the edit started from, or nothing for a new file.
#[tauri::command(async)]
pub fn save_config_file(
    path: PathBuf,
    text: String,
    before: Option<String>,
) -> Result<Saved, String> {
    save(&path, &text, before.as_deref())
}

pub fn save(path: &Path, text: &str, before: Option<&str>) -> Result<Saved, String> {
    let failed = |error: std::io::Error| format!("Couldn't save {}: {error}", path.display());
    if path.extension().is_none_or(|kind| kind != "md") {
        return Err(format!("{} isn't a Markdown file.", path.display()));
    }
    let on_disk = match fs::read_to_string(path) {
        Ok(text) => Some(text),
        Err(error) if error.kind() == ErrorKind::NotFound => None,
        Err(error) => return Err(failed(error)),
    };
    let returns = on_disk.as_ref().is_some_and(|text| text.contains("\r\n"));
    if let Some(current) = &on_disk {
        let current = current.replace("\r\n", "\n");
        if before != Some(current.as_str()) {
            return Ok(Saved::Changed { text: current });
        }
    }
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder).map_err(failed)?;
    }
    let text = text.replace("\r\n", "\n");
    let text = if returns {
        text.replace('\n', "\r\n")
    } else {
        text
    };
    fs::write(path, text).map_err(failed)?;
    if on_disk.is_none() && path.file_name().is_some_and(|name| name == PRIVATE_NOTES) {
        leave_out_of_git(path)?;
    }
    Ok(Saved::Done)
}

/// Through the checkout's own list, so no shared file changes.
pub fn leave_out_of_git(path: &Path) -> Result<(), String> {
    let Some(folder) = path.parent() else {
        return Ok(());
    };
    let name = path.display().to_string();
    let line = match path.file_name() {
        Some(file) if file == PRIVATE_NOTES => PRIVATE_NOTES.to_owned(),
        Some(file) => format!("**/.claude/{}", file.to_string_lossy()),
        None => return Ok(()),
    };
    let output = worktree::git_output(folder, &["check-ignore", "-q", "--", &name])?;
    // 0 means ignored already, and anything but 1 that this isn't a repository.
    if output.status.code() != Some(1) {
        return Ok(());
    }
    let listed = worktree::git(folder, &["rev-parse", "--git-path", "info/exclude"])?;
    let list = folder.join(listed);
    let failed = |error: std::io::Error| format!("Saved, but git may still see it: {error}");
    if let Some(folder) = list.parent() {
        fs::create_dir_all(folder).map_err(failed)?;
    }
    let mut text = fs::read_to_string(&list).unwrap_or_default();
    if !text.is_empty() && !text.ends_with('\n') {
        text.push('\n');
    }
    text.push_str(&line);
    text.push('\n');
    fs::write(&list, text).map_err(failed)
}

/// Moves a file or folder to the Recycle Bin.
#[tauri::command(async)]
pub fn recycle_config(path: PathBuf) -> Result<(), String> {
    let inside = path
        .components()
        .any(|part| part.as_os_str() == ".claude" || part.as_os_str() == "CLAUDE.local.md");
    let is_instructions = path.file_name().is_some_and(|name| name == "CLAUDE.md");
    if !inside && !is_instructions {
        return Err(format!("{} isn't part of Claude's setup.", path.display()));
    }
    recycle(&path)
}

#[cfg(windows)]
pub(crate) fn recycle(path: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::{
        Win32::UI::Shell::{
            FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT,
            FOF_WANTNUKEWARNING, SHFILEOPSTRUCTW, SHFileOperationW,
        },
        core::PCWSTR,
    };

    if !path.is_absolute() || !path.exists() {
        return Err(format!("{} isn't there anymore.", path.display()));
    }
    // The list of paths ends with an empty one.
    let from: Vec<u16> = path.as_os_str().encode_wide().chain([0, 0]).collect();
    let flags =
        FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT | FOF_WANTNUKEWARNING;
    let mut operation = SHFILEOPSTRUCTW {
        wFunc: FO_DELETE,
        pFrom: PCWSTR(from.as_ptr()),
        fFlags: flags.0 as u16,
        ..Default::default()
    };
    // SAFETY: `from` is a double null-terminated list that outlives the call.
    let code = unsafe { SHFileOperationW(&mut operation) };
    if code != 0 || operation.fAnyOperationsAborted.as_bool() {
        return Err(format!(
            "Windows couldn't move {} to the Recycle Bin.",
            path.display()
        ));
    }
    Ok(())
}

#[cfg(not(windows))]
pub(crate) fn recycle(_: &Path) -> Result<(), String> {
    Err("There is no Recycle Bin on this system.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("tenhand-config-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn keeps_the_line_breaks_a_file_has() {
        let root = scratch("breaks");
        let path = root.join("CLAUDE.md");
        fs::write(&path, "one\r\ntwo\r\n").unwrap();
        assert_eq!(read_text(&path).unwrap(), "one\ntwo\n");
        let saved = save(&path, "one\n2\n", Some("one\ntwo\n")).unwrap();
        assert_eq!(saved, Saved::Done);
        assert_eq!(fs::read_to_string(&path).unwrap(), "one\r\n2\r\n");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn never_writes_over_a_change_it_hasnt_seen() {
        let root = scratch("changed");
        let path = root.join("sub/CLAUDE.md");
        assert_eq!(save(&path, "mine", None).unwrap(), Saved::Done);
        let theirs = Saved::Changed {
            text: "mine".into(),
        };
        assert_eq!(save(&path, "new", None).unwrap(), theirs);
        assert_eq!(save(&path, "new", Some("older")).unwrap(), theirs);
        assert_eq!(fs::read_to_string(&path).unwrap(), "mine");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn writes_markdown_only() {
        let root = scratch("kinds");
        assert!(save(&root.join("run.ps1"), "x", None).is_err());
        assert!(!root.join("run.ps1").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn leaves_private_notes_out_of_git() {
        let root = scratch("private");
        worktree::git(&root, &["init", "-q"]).unwrap();
        save(&root.join("CLAUDE.md"), "shared", None).unwrap();
        save(&root.join(PRIVATE_NOTES), "mine", None).unwrap();
        let status = worktree::git(&root, &["status", "--porcelain"]).unwrap();
        assert_eq!(status, "?? CLAUDE.md");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn removes_only_what_belongs_to_claude() {
        let root = scratch("remove");
        let path = root.join("notes.md");
        fs::write(&path, "x").unwrap();
        assert!(recycle_config(path.clone()).is_err());
        assert!(path.exists());
        fs::remove_dir_all(&root).unwrap();
    }
}
