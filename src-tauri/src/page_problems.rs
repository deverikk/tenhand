use std::collections::{HashMap, VecDeque};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;
use tauri::Url;

use crate::preview_sites::origin_of;

/// What a preview's page tells about itself over the DevTools protocol.
pub const EVENTS: [&str; 6] = [
    "Runtime.exceptionThrown",
    "Runtime.consoleAPICalled",
    "Log.entryAdded",
    "Network.requestWillBeSent",
    "Network.responseReceived",
    "Network.loadingFailed",
];

const LONGEST: usize = 500;
const MOST_FRAMES: usize = 5;
const MOST_WAITING: usize = 2000;
const MOST_ANSWERED: usize = 50;
/// A page that fails in a loop would otherwise keep the whole app busy.
const MOST_PER_SECOND: u32 = 50;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Level {
    Error,
    Warning,
    Request,
}

/// Something that went wrong on a page. Headers, bodies and what an address has after its `?`, where
/// typed text and sign-ins travel, never get this far.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    level: Level,
    message: String,
    address: Option<String>,
    line: Option<u64>,
    detail: Option<String>,
    stack: Vec<String>,
    /// The request was for a page itself, so it fails before that page starts.
    document: bool,
}

/// A request the page made, and how it went.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Answered {
    method: String,
    address: String,
    /// `None` when nothing came back.
    status: Option<u64>,
    #[serde(skip)]
    page: Option<String>,
}

struct Request {
    method: String,
    address: String,
    at: f64,
}

pub struct Watcher {
    waiting: HashMap<String, Request>,
    answered: VecDeque<Answered>,
    page: Option<String>,
    second: Instant,
    sent: u32,
}

impl Watcher {
    pub fn new() -> Self {
        Self {
            waiting: HashMap::new(),
            answered: VecDeque::new(),
            page: None,
            second: Instant::now(),
            sent: 0,
        }
    }

    /// The site whose page is open, which the requests that follow belong to.
    pub fn on(&mut self, page: Option<String>) {
        self.page = page;
    }

    /// The latest requests of one site's pages.
    pub fn requests(&self, origin: &str) -> Vec<Answered> {
        let own = |one: &&Answered| one.page.as_deref() == Some(origin);
        self.answered.iter().filter(own).cloned().collect()
    }

    fn note(&mut self, request: &Request, status: Option<u64>, params: &Value) {
        if self.answered.len() >= MOST_ANSWERED {
            self.answered.pop_front();
        }
        // A page arrives while the one before it is still open.
        let page = if params["type"] == "Document" {
            origin_of(&request.address)
        } else {
            self.page.clone()
        };
        self.answered.push_back(Answered {
            method: request.method.clone(),
            address: request.address.clone(),
            status,
            page,
        });
    }

    pub fn read(&mut self, event: &str, params: &Value) -> Option<Problem> {
        let problem = match event {
            "Runtime.exceptionThrown" => Some(exception(&params["exceptionDetails"])),
            "Runtime.consoleAPICalled" => console(params),
            "Log.entryAdded" => entry(&params["entry"]),
            "Network.requestWillBeSent" => {
                self.asked(params);
                None
            }
            "Network.responseReceived" => self.answered(params),
            "Network.loadingFailed" => self.failed(params),
            _ => None,
        }?;
        self.has_room().then_some(problem)
    }

    fn has_room(&mut self) -> bool {
        if self.second.elapsed() >= Duration::from_secs(1) {
            self.second = Instant::now();
            self.sent = 0;
        }
        self.sent += 1;
        self.sent <= MOST_PER_SECOND
    }

    fn asked(&mut self, params: &Value) {
        if self.waiting.len() >= MOST_WAITING {
            self.waiting.clear();
        }
        let request = Request {
            method: text(&params["request"]["method"]),
            address: address(&text(&params["request"]["url"])),
            at: params["timestamp"].as_f64().unwrap_or_default(),
        };
        self.waiting.insert(text(&params["requestId"]), request);
    }

    fn answered(&mut self, params: &Value) -> Option<Problem> {
        let request = self.waiting.remove(params["requestId"].as_str()?)?;
        let response = &params["response"];
        let status = response["status"].as_u64()?;
        self.note(&request, Some(status), params);
        let reason = text(&response["statusText"]);
        (status >= 400).then(|| request.problem(&status.to_string(), &reason, params))?
    }

    fn failed(&mut self, params: &Value) -> Option<Problem> {
        let request = self.waiting.remove(params["requestId"].as_str()?)?;
        self.note(&request, None, params);
        // The pane itself says when nothing answers at the page's address.
        if params["canceled"] == true || params["type"] == "Document" {
            return None;
        }
        let blocked = params["blockedReason"].as_str().or_else(|| {
            let cors = &params["corsErrorStatus"]["corsError"];
            cors.as_str()
        });
        let reason = blocked.map_or_else(
            || text(&params["errorText"]),
            |why| format!("Blocked: {why}"),
        );
        request.problem("failed", &reason, params)
    }
}

impl Request {
    fn problem(self, outcome: &str, reason: &str, params: &Value) -> Option<Problem> {
        // Browsers ask for this one by themselves.
        if self.address.ends_with("/favicon.ico") {
            return None;
        }
        let path = Url::parse(&self.address)
            .map_or_else(|_| self.address.clone(), |url| url.path().to_owned());
        let took = (params["timestamp"].as_f64().unwrap_or(self.at) - self.at).max(0.0) * 1000.0;
        let detail = [format!("{took:.0} ms"), reason.to_owned()];
        Some(Problem {
            level: Level::Request,
            message: short(&format!("{} {path} · {outcome}", self.method)),
            address: Some(self.address),
            line: None,
            detail: Some(
                detail
                    .iter()
                    .filter(|part| !part.is_empty())
                    .map(String::as_str)
                    .collect::<Vec<_>>()
                    .join(" · "),
            ),
            stack: Vec::new(),
            document: params["type"] == "Document",
        })
    }
}

fn exception(details: &Value) -> Problem {
    let thrown = &details["exception"];
    let message = if thrown.is_object() {
        shown(thrown)
    } else {
        text(&details["text"])
    };
    let frames = &details["stackTrace"]["callFrames"];
    Problem {
        address: some_address(&details["url"]).or_else(|| some_address(&frames[0]["url"])),
        line: details["lineNumber"].as_u64().map(|line| line + 1),
        ..problem(Level::Error, &message, frames)
    }
}

fn console(params: &Value) -> Option<Problem> {
    let level = match params["type"].as_str()? {
        "error" | "assert" => Level::Error,
        "warning" => Level::Warning,
        _ => return None,
    };
    let args = params["args"].as_array()?;
    Some(problem(
        level,
        &joined(args),
        &params["stackTrace"]["callFrames"],
    ))
}

/// What the browser itself says about the page. A failed request comes from the network events too.
fn entry(entry: &Value) -> Option<Problem> {
    let level = match entry["level"].as_str()? {
        "error" => Level::Error,
        "warning" => Level::Warning,
        _ => return None,
    };
    if entry["networkRequestId"].is_string() {
        return None;
    }
    let frames = &entry["stackTrace"]["callFrames"];
    let found = problem(level, &text(&entry["text"]), frames);
    Some(Problem {
        address: some_address(&entry["url"]).or(found.address.clone()),
        line: entry["lineNumber"]
            .as_u64()
            .map(|line| line + 1)
            .or(found.line),
        ..found
    })
}

fn problem(level: Level, message: &str, frames: &Value) -> Problem {
    let frames = frames.as_array().map(Vec::as_slice).unwrap_or_default();
    let line = |frame: &Value| frame["lineNumber"].as_u64().map(|line| line + 1);
    let stack = frames.iter().take(MOST_FRAMES).map(|frame| {
        let name = Some(text(&frame["functionName"])).filter(|name| !name.is_empty());
        let place = format!(
            "{}:{}",
            address(&text(&frame["url"])),
            line(frame).unwrap_or_default()
        );
        short(&name.map_or(place.clone(), |name| format!("{name} ({place})")))
    });
    Problem {
        level,
        message: short(&without_queries(message)),
        address: frames.first().and_then(|frame| some_address(&frame["url"])),
        line: frames.first().and_then(line),
        detail: None,
        stack: stack.collect(),
        document: false,
    }
}

/// The arguments of a console call as one text, with `%s` and the like filled in.
fn joined(args: &[Value]) -> String {
    let mut rest = args.iter();
    let mut out = String::new();
    if let Some(format) = args.first().and_then(|first| first["value"].as_str()) {
        rest.next();
        let mut letters = format.chars().peekable();
        while let Some(letter) = letters.next() {
            match (letter, letters.peek()) {
                ('%', Some('%')) => {
                    letters.next();
                    out.push('%');
                }
                ('%', Some('c')) => {
                    letters.next();
                    rest.next();
                }
                ('%', Some('s' | 'd' | 'i' | 'f' | 'o' | 'O')) if rest.len() > 0 => {
                    letters.next();
                    out.push_str(&rest.next().map(shown).unwrap_or_default());
                }
                _ => out.push(letter),
            }
        }
    }
    let others = rest.map(shown);
    let parts = std::iter::once(out).chain(others);
    parts
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// A value the way the console shows it, without what an object holds or an error's stack.
fn shown(value: &Value) -> String {
    let whole = match (&value["value"], value["description"].as_str()) {
        (Value::String(text), _) => text.clone(),
        (_, Some(description)) => description.to_owned(),
        (Value::Null, None) if value["type"] == "undefined" => "undefined".into(),
        (other, None) => other.to_string(),
    };
    if value["subtype"] == "error" {
        let stack = whole.find("\n    at ").unwrap_or(whole.len());
        return whole[..stack].to_owned();
    }
    whole
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().to_owned()
}

fn some_address(value: &Value) -> Option<String> {
    value.as_str().filter(|url| !url.is_empty()).map(address)
}

fn address(url: &str) -> String {
    let Ok(mut parsed) = Url::parse(url) else {
        return without_queries(url);
    };
    if !matches!(parsed.scheme(), "http" | "https" | "ws" | "wss") {
        return format!("{}:", parsed.scheme());
    }
    parsed.set_query(None);
    parsed.set_fragment(None);
    let _ = parsed.set_username("");
    let _ = parsed.set_password(None);
    parsed.into()
}

/// Cuts every address in a text where its `?` or `#` starts.
fn without_queries(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let (mut in_address, mut cutting) = (false, false);
    for letter in text.chars() {
        if letter.is_whitespace() || matches!(letter, '"' | '\'' | '`' | ')' | '<' | '>') {
            (in_address, cutting) = (false, false);
        }
        cutting |= in_address && matches!(letter, '?' | '#');
        if !cutting {
            out.push(letter);
            in_address |= out.ends_with("://");
        }
    }
    out
}

fn short(text: &str) -> String {
    match text.char_indices().nth(LONGEST) {
        Some((at, _)) => format!("{}…", &text[..at]),
        None => text.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const FILE: &str = "http://127.0.0.1:5174/src/Table.tsx?t=17";

    fn read(event: &str, params: Value) -> Option<Problem> {
        Watcher::new().read(event, &params)
    }

    fn frames(line: u64) -> Value {
        json!({ "callFrames": [
            { "functionName": "draw", "url": FILE, "lineNumber": line, "columnNumber": 33 },
            { "functionName": "", "url": FILE, "lineNumber": 6, "columnNumber": 15 },
        ] })
    }

    fn said(kind: &str, args: Value) -> Option<Problem> {
        read(
            "Runtime.consoleAPICalled",
            json!({ "type": kind, "args": args, "stackTrace": frames(1) }),
        )
    }

    #[test]
    fn tells_an_exception_with_its_place() {
        let found = read(
            "Runtime.exceptionThrown",
            json!({ "exceptionDetails": {
                "text": "Uncaught", "lineNumber": 30, "url": FILE, "stackTrace": frames(30),
                "exception": { "type": "object", "subtype": "error",
                    "description": "TypeError: rows is undefined\n    at draw (http://127.0.0.1:5174/a)" },
            } }),
        )
        .unwrap();
        assert_eq!(found.level, Level::Error);
        assert_eq!(found.message, "TypeError: rows is undefined");
        assert_eq!(
            found.address.as_deref(),
            Some("http://127.0.0.1:5174/src/Table.tsx")
        );
        assert_eq!(found.line, Some(31));
        assert_eq!(
            found.stack,
            [
                "draw (http://127.0.0.1:5174/src/Table.tsx:31)",
                "http://127.0.0.1:5174/src/Table.tsx:7"
            ]
        );
        let thrown = json!({ "exceptionDetails": { "text": "Uncaught", "lineNumber": 8, "url": "",
            "exception": { "type": "string", "value": "plain text" } } });
        let found = read("Runtime.exceptionThrown", thrown).unwrap();
        assert_eq!(
            (found.message.as_str(), found.address),
            ("plain text", None)
        );
    }

    #[test]
    fn reads_console_errors_and_warnings_only() {
        let text = |value: &str| json!({ "type": "string", "value": value });
        assert_eq!(said("log", json!([text("fine")])), None);
        let warning = said(
            "warning",
            json!([text("Each %s needs a 100%% key"), text("child")]),
        );
        let warning = warning.unwrap();
        assert_eq!(warning.level, Level::Warning);
        assert_eq!(warning.message, "Each child needs a 100% key");
        let object = json!({ "type": "object", "description": "Object",
            "preview": { "properties": [{ "name": "token", "value": "abc" }] } });
        let error = json!({ "type": "object", "subtype": "error", "description": "Error: inner\n    at x" });
        let args = json!([text("%cBad"), text("color:red"), object, error,
            { "type": "number", "value": 3, "description": "3" },
            { "type": "object", "subtype": "null", "value": null }, { "type": "undefined" }]);
        assert_eq!(
            said("error", args).unwrap().message,
            "Bad Object Error: inner 3 null undefined"
        );
    }

    #[test]
    fn tells_a_failed_request_without_headers_or_query() {
        let mut watcher = Watcher::new();
        let mut ask = |url: &str, kind: &str, answer: (&str, Value)| {
            let request = json!({ "requestId": "1", "timestamp": 10.0, "request": {
                "url": url, "method": "GET", "headers": { "authorization": "Bearer abc" } } });
            assert_eq!(watcher.read("Network.requestWillBeSent", &request), None);
            let mut params = answer.1;
            params["requestId"] = "1".into();
            params["type"] = kind.into();
            params["timestamp"] = 10.212.into();
            watcher.read(answer.0, &params)
        };
        let response = |status: u64, reason: &str| {
            let headers = json!({ "set-cookie": "session=abc" });
            let response = json!({ "status": status, "statusText": reason, "headers": headers });
            ("Network.responseReceived", json!({ "response": response }))
        };
        let url = "http://sam:pw@localhost:5174/api/totals?q=typed#abc";
        let found = ask(url, "Fetch", response(500, "Internal Server Error")).unwrap();
        assert_eq!(found.message, "GET /api/totals · 500");
        assert_eq!(
            found.detail.as_deref(),
            Some("212 ms · Internal Server Error")
        );
        let whole = serde_json::to_string(&found).unwrap();
        for secret in ["abc", "typed", "pw"] {
            assert!(!whole.contains(secret), "{whole}");
        }
        assert_eq!(ask(url, "Fetch", response(204, "")), None);
        assert!(ask(url, "Document", response(500, "")).unwrap().document);
        assert_eq!(
            ask(
                "http://localhost:5174/favicon.ico",
                "Other",
                response(404, "")
            ),
            None
        );

        let failed = |params: Value| ("Network.loadingFailed", params);
        let refused = json!({ "errorText": "net::ERR_CONNECTION_REFUSED", "canceled": false });
        let found = ask(url, "Fetch", failed(refused.clone())).unwrap();
        assert_eq!(found.message, "GET /api/totals · failed");
        assert_eq!(ask(url, "Document", failed(refused)), None);
        let stopped = json!({ "errorText": "net::ERR_ABORTED", "canceled": true });
        assert_eq!(ask(url, "Fetch", failed(stopped)), None);
    }

    #[test]
    fn keeps_the_latest_requests_of_each_site_apart() {
        let mut watcher = Watcher::new();
        let mut ask = |page: &str, url: &str, kind: &str, status: Option<u64>| {
            watcher.on(origin_of(page));
            let request = json!({ "requestId": "1", "request": { "url": url, "method": "GET" } });
            watcher.read("Network.requestWillBeSent", &request);
            let answer =
                json!({ "requestId": "1", "type": kind, "response": { "status": status } });
            let event = match status {
                Some(_) => "Network.responseReceived",
                None => "Network.loadingFailed",
            };
            watcher.read(event, &answer);
        };
        let shop = "https://shop.test/orders";
        ask(shop, "https://shop.test/api?token=abc", "Fetch", Some(200));
        ask(shop, "https://cdn.test/logo.svg", "Image", None);
        ask(
            shop,
            "https://login.test/start?next=abc",
            "Document",
            Some(200),
        );
        let told = |origin: &str| {
            let requests = watcher.requests(origin).into_iter();
            requests
                .map(|one| (one.address, one.status))
                .collect::<Vec<_>>()
        };
        assert_eq!(
            told("https://shop.test"),
            [
                ("https://shop.test/api".into(), Some(200)),
                ("https://cdn.test/logo.svg".into(), None)
            ]
        );
        assert_eq!(
            told("https://login.test"),
            [("https://login.test/start".into(), Some(200))]
        );
        assert!(told("http://shop.test").is_empty());
    }

    #[test]
    fn leaves_out_what_the_network_events_already_told() {
        let entry = |more: Value| {
            let mut entry = json!({ "source": "security", "level": "error",
                "text": "Refused to load 'https://x.test/a?key=abc' here" });
            entry
                .as_object_mut()
                .unwrap()
                .extend(more.as_object().unwrap().clone());
            read("Log.entryAdded", json!({ "entry": entry }))
        };
        let told = entry(json!({})).unwrap();
        assert_eq!(told.message, "Refused to load 'https://x.test/a' here");
        assert_eq!(entry(json!({ "networkRequestId": "1" })), None);
        assert_eq!(entry(json!({ "level": "info" })), None);
    }

    #[test]
    fn a_page_that_fails_in_a_loop_is_held_back() {
        let mut watcher = Watcher::new();
        let params =
            json!({ "type": "error", "args": [{ "type": "string", "value": "x".repeat(900) }] });
        let told = (0..500)
            .filter_map(|_| watcher.read("Runtime.consoleAPICalled", &params))
            .collect::<Vec<_>>();
        assert!((1..=2 * MOST_PER_SECOND as usize).contains(&told.len()));
        assert_eq!(told[0].message.chars().count(), LONGEST + 1);
    }
}
