use std::process::Command;

use serde::Serialize;

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    pub branch: Option<String>,
    pub commit: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub changes: u32,
}

#[tauri::command]
pub async fn git_status(path: String) -> Result<Option<GitStatus>, String> {
    tauri::async_runtime::spawn_blocking(move || read(&path))
        .await
        .map_err(|error| error.to_string())
}

fn read(path: &str) -> Option<GitStatus> {
    let mut command = Command::new("git");
    command.args([
        "--no-optional-locks",
        "-C",
        path,
        "status",
        "--porcelain=v2",
        "--branch",
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command.output().ok()?;
    output
        .status
        .success()
        .then(|| parse(&String::from_utf8_lossy(&output.stdout)))
}

fn parse(porcelain: &str) -> GitStatus {
    let mut status = GitStatus::default();
    for line in porcelain.lines() {
        if let Some(oid) = line.strip_prefix("# branch.oid ") {
            status.commit = (oid != "(initial)").then(|| oid.chars().take(7).collect());
        } else if let Some(head) = line.strip_prefix("# branch.head ") {
            status.branch = (head != "(detached)").then(|| head.to_string());
        } else if let Some(counts) = line.strip_prefix("# branch.ab ") {
            for count in counts.split_whitespace() {
                if let Some(ahead) = count.strip_prefix('+') {
                    status.ahead = ahead.parse().unwrap_or(0);
                } else if let Some(behind) = count.strip_prefix('-') {
                    status.behind = behind.parse().unwrap_or(0);
                }
            }
        } else if !line.starts_with('#') && !line.is_empty() {
            status.changes += 1;
        }
    }
    status
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_branch_tracking_and_changed_files() {
        let porcelain = "# branch.oid 4f70644\n\
                         # branch.head feat/finish-toast\n\
                         # branch.upstream origin/feat/finish-toast\n\
                         # branch.ab +2 -1\n\
                         1 .M N... 100644 100644 100644 a b src/lib.rs\n\
                         ? notes.md\n";
        assert_eq!(
            parse(porcelain),
            GitStatus {
                branch: Some("feat/finish-toast".into()),
                commit: Some("4f70644".into()),
                ahead: 2,
                behind: 1,
                changes: 2,
            }
        );
    }

    #[test]
    fn reports_a_clean_detached_head_by_its_commit() {
        let status = parse("# branch.oid 4f706449c2d1e0\n# branch.head (detached)\n");
        assert_eq!(
            status,
            GitStatus {
                commit: Some("4f70644".into()),
                ..GitStatus::default()
            }
        );
    }

    #[test]
    fn is_none_outside_a_repository() {
        let outside = std::env::temp_dir().join("tenhand-not-a-repo");
        std::fs::create_dir_all(&outside).unwrap();
        assert_eq!(read(&outside.display().to_string()), None);
        std::fs::remove_dir_all(&outside).unwrap();
    }
}
