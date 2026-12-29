use std::{env, fmt::Write};

use tauri::{AppHandle, Manager};

use crate::{
    accounts::{self, Account},
    logging::{self, HIDDEN},
    readiness::{self, Found, Readiness, Tool},
    stoppable::Commands,
};

const LOG_LINES: usize = 150;
const PATH: &str = "[path]";

/// Everything a bug report needs, as text the user reads before copying it. The settings come
/// from the interface, which keeps them.
#[tauri::command]
pub async fn read_diagnostics(settings: String, app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = app.path().home_dir().map_err(|error| error.to_string())?;
        let commands = app.state::<Commands>();
        let account = accounts::in_use(&app).unwrap_or_else(|_| Account::main());
        let found = readiness::check(&commands, &home, &account);
        let windows = readiness::windows_version(&commands, &home);
        let log = match logging::recent(&app, LOG_LINES) {
            Ok(lines) => lines,
            Err(error) => format!("Couldn't read the log: {error}"),
        };
        let versions = versions(
            &app.package_info().version.to_string(),
            windows.as_deref(),
            tauri::webview_version().ok().as_deref(),
            &found,
        );
        Ok(redact(&report(&versions, &settings, &log), &own_names()))
    })
    .await
    .map_err(|error| error.to_string())?
}

fn versions(
    tenhand: &str,
    windows: Option<&str>,
    webview: Option<&str>,
    found: &Readiness,
) -> String {
    let yes_no = |yes| if yes { "yes" } else { "no" };
    let mut text = String::new();
    let mut line = |name: &str, value: &str| {
        let _ = writeln!(text, "{name}: {value}");
    };
    line("Tenhand", tenhand);
    line("Windows", windows.unwrap_or("unknown"));
    line("WebView2", webview.unwrap_or("unknown"));
    line("Claude Code", tool(&found.claude));
    line("Signed in", found.signed_in.map_or("unknown", yes_no));
    line("Git", tool(&found.git));
    line("Git Bash", yes_no(found.git_bash));
    text
}

fn tool(tool: &Tool) -> &str {
    match (&tool.version, tool.found) {
        (Some(version), _) => version,
        (None, Found::No) => "not found",
        (None, Found::Npm) => "from npm",
        (None, _) => "doesn't start",
    }
}

fn report(versions: &str, settings: &str, log: &str) -> String {
    let log = if log.trim().is_empty() { "Empty" } else { log };
    format!(
        "Versions\n{}\n\nSettings\n{}\n\nLog\n{}\n",
        versions.trim_end(),
        settings.trim_end(),
        log.trim_end()
    )
}

fn own_names() -> Vec<String> {
    ["USERNAME", "COMPUTERNAME", "USERDOMAIN"]
        .into_iter()
        .filter_map(|name| env::var(name).ok())
        .filter(|name| name.chars().count() > 2)
        .collect()
}

fn redact(text: &str, names: &[String]) -> String {
    let mut cleaned = String::new();
    for line in text.lines() {
        let line = hide_paths(&shorten_urls(line));
        let line = hide_emails(&hide_named_secrets(&logging::hide_secrets(&line)));
        let line = names.iter().fold(line, |line, name| hide_name(&line, name));
        cleaned.push_str(&line);
        cleaned.push('\n');
    }
    cleaned
}

/// Keeps only the host of an address, as the rest can name a private repository or hold a token.
/// The interface's own files stay whole: they are where its errors point.
fn shorten_urls(text: &str) -> String {
    let mut shown = String::new();
    let mut rest = text;
    while let Some(at) = rest.find("://") {
        let (before, after) = rest.split_at(at + 3);
        shown.push_str(before);
        rest = after;
        if before.to_ascii_lowercase().ends_with("file://") {
            continue;
        }
        let end = after
            .find(|c: char| c.is_whitespace() || "\"'`)<>|,".contains(c))
            .unwrap_or(after.len());
        let (url, tail) = after.split_at(end);
        let url = url.split(['?', '#']).next().unwrap_or_default();
        let host_end = url.find(['/', '\\']).unwrap_or(url.len());
        let host = url[..host_end].rsplit('@').next().unwrap_or_default();
        shown.push_str(host);
        if host == "tauri.localhost" {
            shown.push_str(&url[host_end..]);
        } else if host_end < url.len() {
            shown.push_str("/…");
        }
        rest = tail;
    }
    shown + rest
}

/// A folder can have spaces in its name, so a path is taken to run up to the first character
/// Windows doesn't allow in one, even if that hides a few words too many.
fn hide_paths(text: &str) -> String {
    let mut shown = String::new();
    let mut rest = text;
    let mut before = ' ';
    while let Some(first) = rest.chars().next() {
        if !before.is_alphanumeric()
            && let Some(start) = path_start(rest, before)
        {
            let end = rest[start..]
                .find(|c| ":\"<>|*?".contains(c))
                .map_or(rest.len(), |end| start + end);
            shown.push_str(PATH);
            before = ']';
            rest = &rest[end..];
            continue;
        }
        shown.push(first);
        before = first;
        rest = &rest[first.len_utf8()..];
    }
    shown
}

/// How much of the text is surely the beginning of a full path.
fn path_start(text: &str, before: char) -> Option<usize> {
    const ROOTS: [&str; 6] = ["/home/", "/users/", "/mnt/", "/root/", "~/", "~\\"];
    let bytes = text.as_bytes();
    let is_slash = |index: usize| matches!(bytes.get(index), Some(b'/' | b'\\'));
    let is_drive = |index: usize| bytes.get(index).is_some_and(u8::is_ascii_alphabetic);
    if is_drive(0) && bytes.get(1) == Some(&b':') && is_slash(2) {
        return Some(3);
    }
    if text.starts_with(r"\\") && before != '\\' {
        return Some(2);
    }
    // Git Bash writes C:\ as /c/.
    if bytes.first() == Some(&b'/') && is_drive(1) && bytes.get(2) == Some(&b'/') {
        return Some(3);
    }
    ROOTS
        .iter()
        .find(|root| {
            bytes
                .get(..root.len())
                .is_some_and(|start| start.eq_ignore_ascii_case(root.as_bytes()))
        })
        .map(|root| root.len())
}

/// Hides what follows a name like `token=` or `"password": `.
fn hide_named_secrets(text: &str) -> String {
    const NAMES: [&str; 8] = [
        "token",
        "secret",
        "password",
        "passwd",
        "apikey",
        "api_key",
        "api-key",
        "authorization",
    ];
    let is_part = |c: char| c.is_alphanumeric() || "_-".contains(c);
    let mut shown = String::new();
    let mut rest = text;
    while let Some(at) = rest.find(['=', ':']) {
        let (before, after) = rest.split_at(at + 1);
        shown.push_str(before);
        rest = after;
        let name = before[..at].trim_end_matches(['"', '\'', ' ']);
        let name = name.rsplit(|c| !is_part(c)).next().unwrap_or_default();
        let name = name.to_ascii_lowercase();
        if !NAMES.iter().any(|secret| name.ends_with(secret)) {
            continue;
        }
        let start = after.find(|c| !" \"'".contains(c)).unwrap_or(after.len());
        let end = after[start..]
            .find(['"', '\'', ',', ';', '&'])
            .map_or(after.len(), |end| start + end);
        if end > start {
            shown.push_str(&after[..start]);
            shown.push_str(HIDDEN);
            rest = &after[end..];
        }
    }
    shown + rest
}

fn hide_emails(text: &str) -> String {
    let is_local = |c: char| c.is_alphanumeric() || "._%+-".contains(c);
    let is_domain = |c: char| c.is_alphanumeric() || ".-".contains(c);
    let mut shown = String::new();
    let mut rest = text;
    while let Some(at) = rest.find('@') {
        let start = rest[..at].trim_end_matches(is_local).len();
        let after = &rest[at + 1..];
        let end = after.find(|c| !is_domain(c)).unwrap_or(after.len());
        if start < at && after[..end].trim_end_matches('.').contains('.') {
            shown.push_str(&rest[..start]);
            shown.push_str("[email]");
        } else {
            shown.push_str(&rest[..at + 1 + end]);
        }
        rest = &after[end..];
    }
    shown + rest
}

fn hide_name(text: &str, name: &str) -> String {
    let mut shown = String::new();
    let mut rest = text;
    let mut before = ' ';
    while let Some(first) = rest.chars().next() {
        if !before.is_alphanumeric()
            && let Some(length) = matched(rest, name)
            && !rest[length..].starts_with(char::is_alphanumeric)
        {
            shown.push_str("[name]");
            before = ']';
            rest = &rest[length..];
            continue;
        }
        shown.push(first);
        before = first;
        rest = &rest[first.len_utf8()..];
    }
    shown
}

fn matched(text: &str, name: &str) -> Option<usize> {
    let mut length = 0;
    let mut chars = text.chars();
    for wanted in name.chars() {
        let found = chars.next()?;
        if !found.to_lowercase().eq(wanted.to_lowercase()) {
            return None;
        }
        length += found.len_utf8();
    }
    Some(length)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cleaned(text: &str) -> String {
        redact(text, &["Jonas".into(), "ŽVAIGŽDĖ".into()])
            .trim_end()
            .into()
    }

    #[test]
    fn hides_paths_with_spaces_and_keeps_the_reason() {
        for path in [
            r"C:\Users\Jonas Smith\My work\client.txt",
            "c:/work/client",
            r"\\server\share\client",
            r"D:\\work\\client",
            "/c/Users/Jonas/client",
            "/home/jonas/client",
            "/Users/jonas/client",
            "~/client",
            r"~\client",
        ] {
            assert_eq!(
                cleaned(&format!("[x] could not open {path}: Access denied")),
                "[x] could not open [path]: Access denied",
            );
        }
        assert_eq!(
            cleaned("at run (file:///C:/work/a.js:1:2)"),
            "at run (file:///[path]:1:2)"
        );
        assert_eq!(
            cleaned(r#"{"program":"D:\\a b\\c.exe","x":1}"#),
            r#"{"program":"[path]","x":1}"#
        );
    }

    #[test]
    fn keeps_what_only_looks_like_a_path() {
        for text in [
            "2026-12-22T18:59:26.404Z info [sidecar] ready, protocol 18",
            "at run (http://tauri.localhost/assets/index-a1.js:10:5)",
            "[app] thread main panicked at src\\sidecar.rs:10:5: no message",
            "layout: {\"a\":1} and/or b",
            "could not save 0b9c1f0e-7a52-4d0e-9d7c-0c8f3f6f2a11",
        ] {
            assert_eq!(cleaned(text), text);
        }
    }

    #[test]
    fn keeps_only_the_host_of_an_address() {
        assert_eq!(
            cleaned("GET https://me:pw@api.example.com/repos/me/private?token=1 failed"),
            "GET https://api.example.com/… failed"
        );
        assert_eq!(cleaned("(https://example.com)"), "(https://example.com)");
    }

    #[test]
    fn hides_secrets_by_shape_and_by_name() {
        assert_eq!(cleaned("used ghp_abc123"), "used [hidden]");
        assert_eq!(
            cleaned("Authorization: Basic abc=="),
            "Authorization: [hidden]"
        );
        assert_eq!(
            cleaned("GITHUB_TOKEN=abc, next"),
            "GITHUB_TOKEN=[hidden], next"
        );
        assert_eq!(
            cleaned(r#"{"password": "a b", "x": 1}"#),
            r#"{"password": "[hidden]", "x": 1}"#
        );
        assert_eq!(cleaned("password:"), "password:");
    }

    #[test]
    fn hides_who_and_where() {
        assert_eq!(
            cleaned("mail jo.nas+x@mail.example.com now"),
            "mail [email] now"
        );
        assert_eq!(cleaned("at @scope/name a@b"), "at @scope/name a@b");
        assert_eq!(
            cleaned("JONAS on Žvaigždė, not Jonaset"),
            "[name] on [name], not Jonaset"
        );
    }

    #[test]
    fn says_what_was_found() {
        let found = Readiness {
            claude: Tool {
                found: Found::Npm,
                version: None,
            },
            signed_in: None,
            git: Tool {
                found: Found::Yes,
                version: Some("2.47.1".into()),
            },
            git_bash: true,
        };
        let versions = versions("0.1.0", Some("10.0.26300"), None, &found);
        assert_eq!(
            report(&versions, "theme: dark\n", ""),
            "Versions\nTenhand: 0.1.0\nWindows: 10.0.26300\nWebView2: unknown\n\
             Claude Code: from npm\nSigned in: unknown\nGit: 2.47.1\nGit Bash: yes\n\n\
             Settings\ntheme: dark\n\nLog\nEmpty\n"
        );
    }
}
