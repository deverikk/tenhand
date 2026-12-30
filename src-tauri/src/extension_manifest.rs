//! What an extension says about itself in `tenhand-extension.json`.

use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{
    extension_theme::{self, Theme},
    skill_import::is_safe,
};

pub const FILE: &str = "tenhand-extension.json";
/// The API this Tenhand speaks. It only goes up when an extension made for the one before would break.
pub const API: u32 = 1;
const NETWORK: &str = "network:";
const PERMISSIONS: [&str; 12] = [
    "sessions.read",
    "sessions.start",
    "chats.read",
    "board.read",
    "board.write",
    "project.read",
    "files.read",
    "links.open",
    "notifications",
    "messageBox.read",
    "messageBox.write",
    "messageBox.draw",
];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub tenhand: u32,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub main: Option<String>,
    #[serde(default)]
    pub permissions: BTreeMap<String, String>,
    #[serde(default)]
    pub network: BTreeMap<String, String>,
    #[serde(default)]
    pub adds: Adds,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Adds {
    pub panes: Vec<Pane>,
    pub commands: Vec<Command>,
    pub menus: Menus,
    pub activity_bar: Option<ActivityBar>,
    pub sidebar: Vec<Section>,
    pub settings: Vec<Setting>,
    pub themes: Vec<Theme>,
    pub file_icons: Vec<FileIcons>,
    pub message_box: Option<MessageBox>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pane {
    pub id: String,
    pub title: String,
    pub page: String,
    #[serde(default)]
    pub place: Place,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Place {
    #[default]
    Right,
    Bottom,
    Center,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Command {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub shortcut: Option<String>,
    #[serde(default = "yes")]
    pub palette: bool,
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Menus {
    pub session: Vec<MenuItem>,
    pub chat: Vec<MenuItem>,
    pub card: Vec<MenuItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuItem {
    pub command: String,
    #[serde(default)]
    pub title: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityBar {
    pub title: String,
    #[serde(default)]
    pub pane: Option<String>,
    #[serde(default)]
    pub command: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    pub id: String,
    pub title: String,
    /// Drawn in place of rows, at the foot of the sidebar.
    #[serde(default)]
    pub page: Option<String>,
    #[serde(default)]
    pub command: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageBox {
    /// Drawn over the text, where it can't be clicked.
    #[serde(default)]
    pub page: Option<String>,
    /// Checks the spelling itself, so the browser stops doing it.
    #[serde(default)]
    pub spelling: bool,
}

/// Pictures for files and folders, by name or by how the name ends.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileIcons {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub file: Option<String>,
    #[serde(default)]
    pub folder: Option<String>,
    #[serde(default)]
    pub folder_open: Option<String>,
    #[serde(default)]
    pub names: BTreeMap<String, String>,
    #[serde(default)]
    pub extensions: BTreeMap<String, String>,
    #[serde(default)]
    pub folders: BTreeMap<String, String>,
}

impl FileIcons {
    fn pictures(&self) -> impl Iterator<Item = &String> {
        let plain = [&self.file, &self.folder, &self.folder_open];
        let named = [&self.names, &self.extensions, &self.folders];
        plain
            .into_iter()
            .flatten()
            .chain(named.into_iter().flat_map(BTreeMap::values))
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Setting {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(flatten)]
    pub kind: SettingKind,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum SettingKind {
    Text {
        #[serde(default)]
        default: String,
        #[serde(default)]
        placeholder: Option<String>,
    },
    Switch {
        #[serde(default)]
        default: bool,
    },
    Choice {
        options: Vec<String>,
        #[serde(default)]
        default: Option<String>,
    },
    /// Kept by Windows. The extension can send it to an allowed address, and never read it.
    Key,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Problem {
    NewerTenhand,
    Broken { message: String },
}

fn broken(message: impl Into<String>) -> Problem {
    Problem::Broken {
        message: message.into(),
    }
}

pub fn read(text: &[u8], has: impl Fn(&str) -> bool) -> Result<Manifest, Problem> {
    let text = std::str::from_utf8(text)
        .map_err(|_| broken("It isn't text."))?
        .trim_start_matches('\u{feff}');
    let wrong = |error: serde_json::Error| {
        let whole = error.to_string();
        let what = whole.split(" at line ").next().unwrap_or(&whole);
        broken(match error.line() {
            0 => what.to_owned(),
            line => format!("Line {line}: {what}"),
        })
    };
    // Asked first, as a later API may write the rest in a way this one can't read.
    let value: Value = serde_json::from_str(text).map_err(wrong)?;
    if value["tenhand"]
        .as_u64()
        .is_some_and(|api| api > API.into())
    {
        return Err(Problem::NewerTenhand);
    }
    let manifest: Manifest = serde_json::from_str(text).map_err(wrong)?;
    check(&manifest, has).map_err(broken)?;
    Ok(manifest)
}

pub fn is_id(id: &str) -> bool {
    id.len() <= 64
        && !id.is_empty()
        && is_safe(id)
        && id.split('.').all(|part| {
            !part.is_empty()
                && part
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        })
}

/// An address without a path, such as `https://jira.example.com`. Plain http only reaches this computer.
pub fn is_origin(origin: &str) -> bool {
    let Ok(url) = tauri::Url::parse(origin) else {
        return false;
    };
    let here = matches!(url.host_str(), Some("localhost" | "127.0.0.1"));
    let scheme = url.scheme() == "https" || (url.scheme() == "http" && here);
    scheme && !origin.contains('*') && url.origin().ascii_serialization() == origin
}

fn check(manifest: &Manifest, has: impl Fn(&str) -> bool) -> Result<(), String> {
    let Manifest { id, adds, .. } = manifest;
    if manifest.tenhand == 0 {
        return Err(format!("\"tenhand\" must be {API}."));
    }
    if !is_id(id) {
        return Err(format!(
            "\"{id}\" can't be an id. Use small letters, numbers, dashes and dots, such as acme.tickets."
        ));
    }
    for (what, text) in [("name", &manifest.name), ("version", &manifest.version)] {
        if text.trim().is_empty() || text.chars().count() > 60 {
            return Err(format!("\"{what}\" must have 1 to 60 letters."));
        }
    }
    for name in manifest.permissions.keys() {
        if !PERMISSIONS.contains(&name.as_str()) {
            return Err(format!("There is no permission \"{name}\"."));
        }
    }
    for origin in manifest.network.keys() {
        if !is_origin(origin) {
            return Err(format!(
                "\"{origin}\" must be an address without a path, such as https://jira.example.com."
            ));
        }
    }
    for (name, why) in manifest.permissions.iter().chain(&manifest.network) {
        if why.trim().is_empty() {
            return Err(format!("Say why it needs \"{name}\"."));
        }
    }
    let files = [&manifest.main, &manifest.icon].into_iter().flatten();
    let pages = adds.panes.iter().map(|pane| &pane.page);
    let drawn = adds.sidebar.iter().filter_map(|one| one.page.as_ref());
    let pictures = adds.file_icons.iter().flat_map(FileIcons::pictures);
    let over = adds.message_box.iter().filter_map(|one| one.page.as_ref());
    for file in files.chain(pages).chain(drawn).chain(over).chain(pictures) {
        if !is_safe(file) || !has(file) {
            return Err(format!("It has no file {file}."));
        }
    }
    let ids = [
        ("pane", adds.panes.iter().map(|one| &one.id).collect()),
        ("command", adds.commands.iter().map(|one| &one.id).collect()),
        ("section", adds.sidebar.iter().map(|one| &one.id).collect()),
        ("setting", adds.settings.iter().map(|one| &one.id).collect()),
        ("theme", adds.themes.iter().map(|one| &one.id).collect()),
        (
            "set of file icons",
            adds.file_icons.iter().map(|one| &one.id).collect(),
        ),
    ];
    for (kind, ids) in ids {
        let ids: Vec<&String> = ids;
        let mut seen = HashSet::new();
        for id in ids {
            let fine = !id.is_empty()
                && id
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
            if !fine {
                return Err(format!(
                    "\"{id}\" can't be the id of a {kind}. Use letters, numbers and dashes."
                ));
            }
            if !seen.insert(id) {
                return Err(format!("Two of its {kind}s have the id \"{id}\"."));
            }
        }
    }
    adds.themes.iter().try_for_each(extension_theme::check)?;
    let menus = [&adds.menus.session, &adds.menus.chat, &adds.menus.card];
    let used = menus
        .into_iter()
        .flatten()
        .map(|item| &item.command)
        .chain(
            adds.activity_bar
                .iter()
                .filter_map(|bar| bar.command.as_ref()),
        )
        .chain(adds.sidebar.iter().filter_map(|one| one.command.as_ref()));
    for command in used {
        if !adds.commands.iter().any(|one| one.id == *command) {
            return Err(format!("There is no command \"{command}\"."));
        }
    }
    if let Some(bar) = &adds.activity_bar {
        match (&bar.pane, &bar.command) {
            (Some(pane), None) if adds.panes.iter().any(|one| one.id == *pane) => {}
            (Some(pane), None) => return Err(format!("There is no pane \"{pane}\".")),
            (None, Some(_)) => {}
            _ => return Err("\"activityBar\" needs a pane or a command.".into()),
        }
    }
    let background = !adds.commands.is_empty() || !adds.sidebar.is_empty();
    if (background || adds.message_box.is_some()) && manifest.main.is_none() {
        return Err(
            "Commands, sidebar sections and the message box need a \"main\" script.".into(),
        );
    }
    let looks = !adds.themes.is_empty() || !adds.file_icons.is_empty();
    if manifest.main.is_none() && adds.panes.is_empty() && !looks {
        return Err(
            "It adds nothing: it needs a \"main\" script, a pane, a theme or file icons.".into(),
        );
    }
    Ok(())
}

impl Manifest {
    /// Whether it says it may ask for this. A web address is asked for as `network:https://…`.
    pub fn names(&self, permission: &str) -> bool {
        match permission.strip_prefix(NETWORK) {
            Some(origin) => self.network.contains_key(origin),
            None => self.permissions.contains_key(permission),
        }
    }

    pub fn has_key(&self, id: &str) -> bool {
        self.adds
            .settings
            .iter()
            .any(|one| one.id == id && one.kind == SettingKind::Key)
    }
}

pub fn network(origin: &str) -> String {
    format!("{NETWORK}{origin}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn tickets() -> Value {
        json!({
            "id": "acme.tickets",
            "name": "Tickets",
            "version": "1.0.0",
            "tenhand": 1,
            "main": "main.js",
            "permissions": { "sessions.start": "To start work on a ticket" },
            "network": { "https://jira.example.com": "To read your tickets" },
            "adds": {
                "panes": [{ "id": "list", "title": "Tickets", "page": "list.html" }],
                "commands": [{ "id": "refresh", "title": "Refresh tickets" }],
                "menus": { "session": [{ "command": "refresh" }] },
                "activityBar": { "title": "Tickets", "pane": "list" },
                "settings": [
                    { "id": "token", "label": "Token", "type": "key" },
                    { "id": "mine", "label": "Only mine", "type": "switch", "default": true }
                ]
            }
        })
    }

    fn parse(value: &Value) -> Result<Manifest, Problem> {
        let text = serde_json::to_vec_pretty(value).unwrap();
        read(&text, |file| ["main.js", "list.html"].contains(&file))
    }

    fn message(value: &Value) -> String {
        match parse(value) {
            Err(Problem::Broken { message }) => message,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn reads_what_an_extension_adds() {
        let manifest = parse(&tickets()).unwrap();
        assert_eq!(manifest.adds.panes[0].place, Place::Right);
        assert!(manifest.adds.commands[0].palette);
        assert!(manifest.names("network:https://jira.example.com"));
        assert!(!manifest.names("network:https://evil.example.com"));
        assert!(!manifest.names("chats.read"));
        assert!(manifest.has_key("token") && !manifest.has_key("mine"));
    }

    #[test]
    fn a_sidebar_section_can_have_a_page() {
        let mut value = tickets();
        value["adds"]["sidebar"] =
            json!([{ "id": "strip", "title": "Tickets", "page": "list.html" }]);
        let manifest = parse(&value).unwrap();
        assert_eq!(manifest.adds.sidebar[0].page.as_deref(), Some("list.html"));
        value["adds"]["sidebar"][0]["page"] = json!("gone.html");
        assert_eq!(message(&value), "It has no file gone.html.");
    }

    #[test]
    fn can_be_only_a_theme() {
        let mut value = json!({
            "id": "acme.midnight", "name": "Midnight", "version": "1.0.0", "tenhand": 1,
            "adds": { "themes": [{
                "id": "midnight", "title": "Midnight", "base": "dark",
                "colors": {
                    "background": "#0f1424", "surface": "#171e33", "text": "#e6eaf5",
                    "mutedText": "#9aa5c0", "accent": "#8fb4ff"
                }
            }] }
        });
        assert_eq!(parse(&value).unwrap().adds.themes[0].title, "Midnight");
        value["adds"]["themes"][0]["colors"]["text"] = json!("#171e33");
        assert!(message(&value).contains("hard to read"));
        value["adds"] = json!({});
        assert!(message(&value).contains("adds nothing"));
    }

    #[test]
    fn file_icons_need_their_pictures() {
        let mut value = json!({
            "id": "acme.icons", "name": "Icons", "version": "1.0.0", "tenhand": 1,
            "adds": { "fileIcons": [{
                "id": "quiet", "title": "Quiet", "file": "list.html", "extensions": { "ts": "main.js" }
            }] }
        });
        assert_eq!(parse(&value).unwrap().adds.file_icons[0].folder, None);
        value["adds"]["fileIcons"][0]["folders"] = json!({ "src": "../src.svg" });
        assert_eq!(message(&value), "It has no file ../src.svg.");
    }

    #[test]
    fn names_the_line_that_is_wrong() {
        let text = b"{\n  \"id\": \"a\",\n  \"name\": 5\n}";
        let Err(Problem::Broken { message }) = read(text, |_| true) else {
            panic!()
        };
        assert!(message.starts_with("Line 3: "), "{message}");
    }

    #[test]
    fn tells_a_newer_api_from_a_mistake() {
        let mut newer = tickets();
        newer["tenhand"] = json!(2);
        newer["adds"] = json!("something else by then");
        assert_eq!(parse(&newer), Err(Problem::NewerTenhand));
    }

    #[test]
    fn refuses_what_cannot_work() {
        let with = |path: &str, value: Value| {
            let mut changed = tickets();
            *changed.pointer_mut(path).unwrap() = value;
            message(&changed)
        };
        assert!(with("/id", json!("../up")).contains("can't be an id"));
        assert!(with("/id", json!("con")).contains("can't be an id"));
        assert!(with("/main", json!("gone.js")).contains("no file gone.js"));
        assert!(with("/main", json!("../main.js")).contains("no file"));
        assert!(with("/permissions", json!({ "shell": "x" })).contains("no permission"));
        assert!(with("/permissions", json!({ "chats.read": " " })).contains("Say why"));
        assert!(with("/adds/menus/session/0/command", json!("x")).contains("no command"));
        assert!(with("/adds/activityBar/pane", json!("x")).contains("no pane"));
        assert!(with("/main", Value::Null).contains("need a \"main\""));
        assert!(
            with("/adds", json!({ "messageBox": { "page": "x.html" } })).contains("no file x.html")
        );
    }

    #[test]
    fn only_takes_whole_addresses() {
        assert!(is_origin("https://jira.example.com"));
        assert!(is_origin("https://jira.example.com:8443"));
        assert!(is_origin("http://localhost:3000"));
        for wrong in [
            "http://jira.example.com",
            "https://jira.example.com/",
            "https://*.example.com",
            "https://user@example.com",
            "file:///C:/",
            "jira.example.com",
        ] {
            assert!(!is_origin(wrong), "{wrong}");
        }
    }
}
