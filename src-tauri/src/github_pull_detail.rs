use serde::Serialize;
use serde_json::Value;

use crate::github_api::{self, ApiError};
use crate::review::{ChangedFile, FileVersions, MAX_TEXT, is_binary};

/// GitHub lists at most 3000 files for a pull request.
const FILE_PAGES: u32 = 30;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullDetail {
    pub number: u64,
    pub title: String,
    pub body: String,
    pub url: String,
    pub draft: bool,
    pub merged: bool,
    pub closed: bool,
    pub author: Option<String>,
    pub head: String,
    pub base: String,
    pub head_sha: String,
    pub same_repo: bool,
    /// What the files are compared against, as GitHub does: where the branch left its base.
    pub merge_base: String,
    pub additions: u32,
    pub deletions: u32,
    pub commits: u32,
    pub files: Vec<ChangedFile>,
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or("").to_string()
}

fn count(value: &Value) -> u32 {
    value.as_u64().unwrap_or(0) as u32
}

fn file_of(file: &Value) -> ChangedFile {
    let status = match file["status"].as_str().unwrap_or("") {
        "added" | "copied" => "A",
        "removed" => "D",
        "renamed" => "R",
        _ => "M",
    };
    // Binary files come without a patch and with nothing counted.
    let binary = file["patch"].is_null() && count(&file["changes"]) == 0 && status != "R";
    let lines = |key: &str| (!binary).then(|| count(&file[key]));
    ChangedFile {
        path: text(&file["filename"]),
        old_path: file["previous_filename"].as_str().map(str::to_string),
        status: status.to_string(),
        added: lines("additions"),
        removed: lines("deletions"),
        similarity: None,
    }
}

fn detail_of(pull: &Value, merge_base: String, files: Vec<ChangedFile>) -> PullDetail {
    PullDetail {
        number: pull["number"].as_u64().unwrap_or(0),
        title: text(&pull["title"]),
        body: text(&pull["body"]),
        url: text(&pull["html_url"]),
        draft: pull["draft"] == true,
        merged: !pull["merged_at"].is_null(),
        closed: pull["state"] == "closed",
        author: pull["user"]["login"].as_str().map(str::to_string),
        head: text(&pull["head"]["ref"]),
        base: text(&pull["base"]["ref"]),
        head_sha: text(&pull["head"]["sha"]),
        same_repo: pull["head"]["repo"]["full_name"].is_string()
            && pull["head"]["repo"]["full_name"] == pull["base"]["repo"]["full_name"],
        merge_base,
        additions: count(&pull["additions"]),
        deletions: count(&pull["deletions"]),
        commits: count(&pull["commits"]),
        files,
    }
}

fn detail(repo: &str, number: u64) -> Result<PullDetail, ApiError> {
    let pull = github_api::get(&format!("repos/{repo}/pulls/{number}"))?;
    let base = text(&pull["base"]["sha"]);
    let head = text(&pull["head"]["sha"]);
    let compare = github_api::get(&format!("repos/{repo}/compare/{base}...{head}?per_page=1"))?;
    let merge_base = compare["merge_base_commit"]["sha"]
        .as_str()
        .map_or(base, str::to_string);
    let mut files = Vec::new();
    for page in 1..=FILE_PAGES {
        let listed = github_api::get(&format!(
            "repos/{repo}/pulls/{number}/files?per_page=100&page={page}"
        ))?;
        let listed = listed.as_array().cloned().unwrap_or_default();
        files.extend(listed.iter().map(file_of));
        if listed.len() < 100 {
            break;
        }
    }
    Ok(detail_of(&pull, merge_base, files))
}

fn encode_path(path: &str) -> String {
    path.split('/')
        .map(|segment| {
            segment
                .bytes()
                .map(|b| match b {
                    b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                        (b as char).to_string()
                    }
                    _ => format!("%{b:02X}"),
                })
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn versions_of(before: Option<Vec<u8>>, after: Option<Vec<u8>>) -> FileVersions {
    let sides = [&before, &after];
    let binary = sides
        .iter()
        .any(|side| side.as_deref().is_some_and(is_binary));
    let too_big = sides
        .iter()
        .any(|side| side.as_ref().is_some_and(|b| b.len() > MAX_TEXT));
    let text = |side: Option<Vec<u8>>| {
        (!binary && !too_big)
            .then(|| side.map(|b| String::from_utf8_lossy(&b).into_owned()))
            .flatten()
    };
    FileVersions {
        before: text(before),
        after: text(after),
        binary,
        too_big,
    }
}

fn file_versions(
    repo: &str,
    before: &str,
    after: &str,
    file: &str,
    old_file: Option<&str>,
    status: &str,
) -> Result<FileVersions, ApiError> {
    let read = |path: &str, sha: &str| {
        github_api::get_raw(
            &format!("repos/{repo}/contents/{}?ref={sha}", encode_path(path)),
            MAX_TEXT,
        )
    };
    let before = match status {
        "A" => None,
        _ => read(old_file.unwrap_or(file), before)?,
    };
    let after = match status {
        "D" => None,
        _ => read(file, after)?,
    };
    Ok(versions_of(before, after))
}

#[tauri::command]
pub async fn github_pull_detail(repo: String, number: u64) -> Result<PullDetail, ApiError> {
    github_api::blocking(repo.clone(), move || detail(&repo, number)).await
}

#[tauri::command]
pub async fn github_file_versions(
    repo: String,
    before: String,
    after: String,
    file: String,
    old_file: Option<String>,
    status: String,
) -> Result<FileVersions, ApiError> {
    github_api::blocking(repo.clone(), move || {
        file_versions(&repo, &before, &after, &file, old_file.as_deref(), &status)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_each_kind_of_file() {
        let modified = file_of(&json!({ "filename": "src/a.ts", "status": "modified",
            "additions": 3, "deletions": 1, "changes": 4, "patch": "@@" }));
        assert_eq!(
            (modified.status.as_str(), modified.added, modified.removed),
            ("M", Some(3), Some(1))
        );
        let renamed = file_of(&json!({ "filename": "b.ts", "previous_filename": "a.ts",
            "status": "renamed", "additions": 0, "deletions": 0, "changes": 0 }));
        assert_eq!(renamed.status, "R");
        assert_eq!(renamed.old_path.as_deref(), Some("a.ts"));
        assert_eq!(renamed.added, Some(0));
        let image = file_of(&json!({ "filename": "logo.png", "status": "added", "changes": 0 }));
        assert_eq!((image.status.as_str(), image.added), ("A", None));
        let gone = file_of(
            &json!({ "filename": "c.ts", "status": "removed", "deletions": 9, "changes": 9 }),
        );
        assert_eq!(gone.status, "D");
    }

    #[test]
    fn reads_the_pull_request() {
        let pull = json!({ "number": 5, "title": "t", "body": null, "html_url": "u", "draft": false,
            "merged_at": "2026-12-20T00:00:00Z", "state": "closed", "user": { "login": "me" },
            "head": { "ref": "feat/x", "sha": "h" }, "base": { "ref": "main", "sha": "b" },
            "additions": 10, "deletions": 2, "commits": 3 });
        let detail = detail_of(&pull, "m".into(), vec![]);
        assert!(detail.merged && detail.closed);
        assert_eq!(detail.body, "");
        assert_eq!(
            (detail.head.as_str(), detail.base.as_str()),
            ("feat/x", "main")
        );
        assert_eq!(
            (detail.additions, detail.deletions, detail.commits),
            (10, 2, 3)
        );
    }

    #[test]
    fn encodes_each_path_segment() {
        assert_eq!(encode_path("src/my file#1.ts"), "src/my%20file%231.ts");
        assert_eq!(encode_path("a/ü.rs"), "a/%C3%BC.rs");
    }

    #[test]
    fn holds_back_binary_and_big_files() {
        let text = versions_of(Some(b"a\n".to_vec()), None);
        assert_eq!(text.before.as_deref(), Some("a\n"));
        assert_eq!(text.after, None);
        let binary = versions_of(Some(vec![0, 1]), Some(b"x".to_vec()));
        assert!(binary.binary && binary.before.is_none() && binary.after.is_none());
        let big = versions_of(None, Some(vec![b'a'; MAX_TEXT + 1]));
        assert!(big.too_big && big.after.is_none());
    }
}
