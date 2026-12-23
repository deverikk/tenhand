use std::{
    any::Any,
    fmt::Display,
    fs::{self, OpenOptions},
    io::{self, Write},
    panic::{self, PanicHookInfo},
    path::{Path, PathBuf},
    sync::{
        LazyLock, Mutex,
        atomic::{AtomicU64, Ordering},
        mpsc::{Receiver, SyncSender, sync_channel},
    },
    thread,
    time::Duration,
};

use tauri::{AppHandle, Manager};

use crate::db;

macro_rules! log_info {
    ($($message:tt)*) => { $crate::logging::info(format_args!($($message)*)) };
}

macro_rules! log_error {
    ($($message:tt)*) => { $crate::logging::error(format_args!($($message)*)) };
}

const FOLDER: &str = "logs";
const MAX_BYTES: u64 = 1024 * 1024;
const KEPT: usize = 3;
const MAX_CHARS: usize = 2000;
const MAX_FRAMES: usize = 30;
const QUEUED: usize = 512;
const FLUSH_TIMEOUT: Duration = Duration::from_secs(1);
pub const HIDDEN: &str = "[hidden]";

enum Message {
    Entry(String),
    Flush(SyncSender<()>),
}

struct Queue {
    sender: SyncSender<Message>,
    // Taken by the writer. Until then entries wait here, so none from startup are lost.
    receiver: Mutex<Option<Receiver<Message>>>,
    dropped: AtomicU64,
}

static QUEUE: LazyLock<Queue> = LazyLock::new(|| {
    let (sender, receiver) = sync_channel(QUEUED);
    Queue {
        sender,
        receiver: Mutex::new(Some(receiver)),
        dropped: AtomicU64::new(0),
    }
});

pub fn init(app: &AppHandle) {
    let dir = match app.path().app_local_data_dir() {
        Ok(dir) => dir.join(FOLDER),
        Err(error) => return print(&format!("[log] no folder to write to: {error}")),
    };
    record_panics(dir.clone());
    if let Some(receiver) = QUEUE.receiver.lock().ok().and_then(|mut held| held.take()) {
        let spawned = thread::Builder::new()
            .name("log".into())
            .spawn(move || write_entries(&dir, &receiver));
        if let Err(error) = spawned {
            print(&format!("[log] could not start: {error}"));
        }
    }
    log_info!("[app] Tenhand {} started", app.package_info().version);
}

pub fn info(message: impl Display) {
    let message = message.to_string();
    print(&message);
    record("info", &message);
}

pub fn error(message: impl Display) {
    let message = message.to_string();
    print(&message);
    record("error", &message);
}

/// The bridge's stderr is free text, so only lines that look like an error or a stack frame are
/// kept. The console still gets every line.
pub fn sidecar_stderr(line: &str) {
    print(&format!("[sidecar:stderr] {line}"));
    if names_an_error(line) || is_frame(line) {
        record("error", &format!("[sidecar:stderr] {}", line.trim()));
    }
}

#[tauri::command]
pub fn log_interface_error(message: String) {
    record("error", &format!("[interface] {message}"));
}

/// Waits for what is queued to reach the file, but never for long.
pub fn flush() {
    let (done, finished) = sync_channel(1);
    if QUEUE.sender.try_send(Message::Flush(done)).is_ok() {
        let _ = finished.recv_timeout(FLUSH_TIMEOUT);
    }
}

/// The newest lines, also from the file before the current one when that is short.
pub fn recent(app: &AppHandle, lines: usize) -> Result<String, String> {
    flush();
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())?
        .join(FOLDER);
    newest(&dir, lines).map_err(|error| error.to_string())
}

fn newest(dir: &Path, lines: usize) -> io::Result<String> {
    let mut found: Vec<String> = Vec::new();
    for index in 0..=1 {
        let text = match fs::read(file(dir, index)) {
            Ok(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
            Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error),
        };
        let missing = lines - found.len();
        found.extend(text.lines().rev().take(missing).map(str::to_owned));
    }
    found.reverse();
    Ok(found.join("\n"))
}

// Unlike eprintln!, does not panic when the console is gone.
fn print(message: &str) {
    let _ = writeln!(io::stderr(), "{message}");
}

fn record(level: &str, message: &str) {
    let entry = Message::Entry(entry(level, message));
    if QUEUE.sender.try_send(entry).is_err() {
        QUEUE.dropped.fetch_add(1, Ordering::Relaxed);
    }
}

fn entry(level: &str, message: &str) -> String {
    format!("{} {level} {}\n", timestamp(db::now()), clean(message))
}

fn write_entries(dir: &Path, receiver: &Receiver<Message>) {
    for message in receiver {
        match message {
            Message::Entry(text) => {
                let dropped = QUEUE.dropped.swap(0, Ordering::Relaxed);
                if dropped > 0 {
                    let note = entry("error", &format!("[log] {dropped} entries were dropped"));
                    let _ = append(dir, &note, MAX_BYTES);
                }
                if let Err(error) = append(dir, &text, MAX_BYTES) {
                    print(&format!("[log] could not write: {error}"));
                }
            }
            Message::Flush(done) => {
                let _ = done.try_send(());
            }
        }
    }
}

fn record_panics(dir: PathBuf) {
    let previous = panic::take_hook();
    panic::set_hook(Box::new(move |info| {
        flush();
        // Written from here, as a release build aborts once the hook returns.
        let _ = append(&dir, &entry("panic", &describe_panic(info)), MAX_BYTES);
        previous(info);
    }));
}

fn describe_panic(info: &PanicHookInfo) -> String {
    let thread = thread::current();
    let place = info
        .location()
        .map_or_else(|| "an unknown place".into(), ToString::to_string);
    format!(
        "[app] thread {} panicked at {place}: {}",
        thread.name().unwrap_or("without a name"),
        panic_message(info.payload())
    )
}

fn panic_message(payload: &dyn Any) -> &str {
    let message = payload
        .downcast_ref::<&str>()
        .copied()
        .or_else(|| payload.downcast_ref::<String>().map(String::as_str))
        .unwrap_or("no message");
    // A failed string slice ends its message with the string itself, in backticks.
    [" of `", " slicing `"]
        .iter()
        .filter_map(|marker| message.find(marker))
        .min()
        .map_or(message, |end| &message[..end])
}

fn file(dir: &Path, index: usize) -> PathBuf {
    match index {
        0 => dir.join("tenhand.log"),
        _ => dir.join(format!("tenhand.{index}.log")),
    }
}

fn append(dir: &Path, entry: &str, max_bytes: u64) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    let current = file(dir, 0);
    let size = fs::metadata(&current).map_or(0, |found| found.len());
    if size > 0 && size + entry.len() as u64 > max_bytes {
        rotate(dir)?;
    }
    OpenOptions::new()
        .create(true)
        .append(true)
        .open(current)?
        .write_all(entry.as_bytes())
}

// Files only move up into a gap, so trying again after a failure doesn't push out older ones.
fn rotate(dir: &Path) -> io::Result<()> {
    let gap = (1..KEPT)
        .find(|index| !file(dir, *index).exists())
        .unwrap_or(KEPT);
    for index in (0..gap).rev() {
        fs::rename(file(dir, index), file(dir, index + 1))?;
    }
    Ok(())
}

/// Error messages can carry what the user or Claude wrote: quoted in the message, or on the lines
/// after the first. Quoted text and those lines are left out, except for stack frames.
fn clean(message: &str) -> String {
    let mut lines = message.lines();
    let first: String = lines
        .next()
        .unwrap_or_default()
        .chars()
        .take(MAX_CHARS)
        .collect();
    let mut cleaned = hide_secrets(&shorten_urls(&hide_quoted(&first)));
    for frame in lines.filter(|line| is_frame(line)).take(MAX_FRAMES) {
        cleaned.push_str("\n    ");
        cleaned.extend(hide_secrets(frame.trim()).chars().take(MAX_CHARS));
    }
    cleaned
}

fn names_an_error(line: &str) -> bool {
    let line = line.trim_start();
    let name = line.split([':', '(']).next().unwrap_or_default();
    name.len() < line.len()
        && !name.contains(char::is_whitespace)
        && (name.ends_with("Error") || ["error", "panic"].contains(&name))
}

// Like `at run (index.js:10:5)` or `at index.js:10:5`.
fn is_frame(line: &str) -> bool {
    let Some(place) = line.trim().strip_prefix("at ") else {
        return false;
    };
    let mut parts = place.trim_end_matches(')').rsplitn(3, ':');
    let is_number = |part: Option<&str>| {
        part.is_some_and(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
    };
    is_number(parts.next()) && is_number(parts.next()) && parts.next().is_some()
}

fn hide_quoted(text: &str) -> String {
    let mut shown = String::new();
    let mut rest = text;
    let mut before = ' ';
    while let Some(quote) = rest.chars().next() {
        let after = &rest[quote.len_utf8()..];
        let opens = matches!(quote, '"' | '`') || (quote == '\'' && !before.is_alphanumeric());
        if !opens {
            shown.push(quote);
            before = quote;
            rest = after;
            continue;
        }
        let end = closing_quote(after, quote);
        let quoted = &after[..end.unwrap_or(after.len())];
        shown.push(quote);
        // Error messages name code in single quotes and backticks, like (reading 'title').
        shown.push_str(if quote != '"' && end.is_some() && is_name(quoted) {
            quoted
        } else {
            HIDDEN
        });
        shown.push(quote);
        before = quote;
        rest = end.map_or("", |end| &after[end + 1..]);
    }
    shown
}

fn closing_quote(text: &str, quote: char) -> Option<usize> {
    let mut escaped = false;
    for (index, character) in text.char_indices() {
        let next = text[index + character.len_utf8()..].chars().next();
        // An apostrophe inside a word doesn't end a quote.
        let ends = quote != '\'' || !next.is_some_and(char::is_alphanumeric);
        if character == quote && !escaped && ends {
            return Some(index);
        }
        escaped = character == '\\' && !escaped;
    }
    None
}

fn is_name(text: &str) -> bool {
    text.len() <= 64
        && text
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "_$.:-()<>".contains(c))
}

// Addresses can carry a login before the host and tokens in the query.
fn shorten_urls(text: &str) -> String {
    text.split(' ')
        .map(|word| {
            let Some((scheme, rest)) = word.split_once("://") else {
                return word.into();
            };
            let rest = rest.split(['?', '#']).next().unwrap_or_default();
            let host_end = rest.find('/').unwrap_or(rest.len());
            let host_start = rest[..host_end].rfind('@').map_or(0, |at| at + 1);
            format!("{scheme}://{}", &rest[host_start..])
        })
        .collect::<Vec<String>>()
        .join(" ")
}

pub fn hide_secrets(text: &str) -> String {
    let is_part = |c: char| c.is_ascii_alphanumeric() || "_-".contains(c);
    let mut shown = String::new();
    let mut rest = text;
    let mut after_bearer = false;
    while !rest.is_empty() {
        let end = rest.find(|c| !is_part(c)).unwrap_or(rest.len());
        let (word, tail) = rest.split_at(end);
        shown.push_str(if after_bearer && !word.is_empty() || is_secret(word) {
            HIDDEN
        } else {
            word
        });
        if !word.is_empty() {
            after_bearer = word.eq_ignore_ascii_case("bearer");
        }
        let gap = tail.find(is_part).unwrap_or(tail.len());
        shown.push_str(&tail[..gap]);
        rest = &tail[gap..];
    }
    shown
}

fn is_secret(word: &str) -> bool {
    const PREFIXES: [&str; 8] = [
        "gho_",
        "ghp_",
        "ghu_",
        "ghs_",
        "ghr_",
        "github_pat_",
        "sk-",
        "xox",
    ];
    // Session ids and commit hashes are long too, but never mix upper and lower case.
    let looks_random = word.len() >= 32
        && word.contains(|c: char| c.is_ascii_uppercase())
        && word.contains(|c: char| c.is_ascii_lowercase())
        && word.contains(|c: char| c.is_ascii_digit());
    PREFIXES.iter().any(|prefix| word.starts_with(prefix)) || looks_random
}

// Days to a calendar date, after https://howardhinnant.github.io/date_algorithms.html
fn timestamp(ms: i64) -> String {
    let (days, ms) = (ms.div_euclid(86_400_000), ms.rem_euclid(86_400_000));
    let shifted = days + 719_468;
    let era = shifted.div_euclid(146_097);
    let day_of_era = shifted.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
    let month = (shifted_month + 2) % 12 + 1;
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        ms / 3_600_000,
        ms / 60_000 % 60,
        ms / 1000 % 60,
        ms % 1000
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("tenhand-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            Self(dir)
        }

        fn read(&self, index: usize) -> String {
            fs::read_to_string(file(&self.0, index)).unwrap_or_default()
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn starts_a_new_file_when_the_current_one_is_full() {
        let dir = TempDir::new("log-rotates");
        append(&dir.0, "first\n", 10).unwrap();
        append(&dir.0, "abc\n", 10).unwrap();
        append(&dir.0, "second\n", 10).unwrap();
        assert_eq!(dir.read(0), "second\n");
        assert_eq!(dir.read(1), "first\nabc\n");
    }

    #[test]
    fn keeps_only_the_newest_files() {
        let dir = TempDir::new("log-prunes");
        for index in 0..10 {
            append(&dir.0, &format!("entry {index}\n"), 8).unwrap();
        }
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), KEPT + 1);
        assert_eq!(dir.read(0), "entry 9\n");
        assert_eq!(dir.read(KEPT), "entry 6\n");
    }

    #[test]
    fn a_failed_rotation_does_not_push_out_older_files() {
        let dir = TempDir::new("log-rotation-fails");
        for index in 0..4 {
            append(&dir.0, &format!("entry {index}\n"), 8).unwrap();
        }
        fs::remove_file(file(&dir.0, 0)).unwrap();
        for _ in 0..5 {
            assert!(rotate(&dir.0).is_err());
        }
        assert_eq!(dir.read(2), "entry 2\n");
        assert_eq!(dir.read(3), "entry 1\n");
    }

    #[test]
    fn reads_the_newest_lines_across_two_files() {
        let dir = TempDir::new("newest");
        assert_eq!(newest(&dir.0, 5).unwrap(), "");
        append(&dir.0, "one\ntwo\n", 10).unwrap();
        append(&dir.0, "three\nfour\n", 10).unwrap();
        assert_eq!(newest(&dir.0, 3).unwrap(), "two\nthree\nfour");
        assert_eq!(newest(&dir.0, 1).unwrap(), "four");
        assert_eq!(newest(&dir.0, 9).unwrap(), "one\ntwo\nthree\nfour");
    }

    #[test]
    fn reports_a_folder_it_cannot_write_to() {
        let dir = TempDir::new("log-blocked");
        fs::write(&dir.0, "a file, not a folder").unwrap();
        assert!(append(&dir.0, "entry\n", MAX_BYTES).is_err());
        fs::remove_file(&dir.0).unwrap();
    }

    #[test]
    fn never_waits_for_the_writer() {
        for index in 0..QUEUED * 2 {
            record("error", &format!("entry {index}"));
        }
        assert!(QUEUE.dropped.load(Ordering::Relaxed) > 0);
    }

    #[test]
    fn hides_quoted_text() {
        assert_eq!(
            clean(r#"invalid type: string "fix \"my\" login", expected u64"#),
            r#"invalid type: string "[hidden]", expected u64"#
        );
        assert_eq!(
            clean("no match for 'fix my login' or `and don't stop`"),
            "no match for '[hidden]' or `[hidden]`"
        );
        assert_eq!(clean("near \"never closed"), "near \"[hidden]\"");
    }

    #[test]
    fn keeps_names_and_apostrophes() {
        let message =
            "Couldn't read it: Cannot read properties of undefined (reading 'title') in `run`";
        assert_eq!(clean(message), message);
    }

    #[test]
    fn keeps_only_stack_frames_after_the_first_line() {
        assert_eq!(
            clean(
                "Error: could not commit\nconst password = 1;\n    at run (index.js:10:5)\nat noon"
            ),
            "Error: could not commit\n    at run (index.js:10:5)"
        );
    }

    #[test]
    fn hides_tokens() {
        assert_eq!(
            clean("denied for gho_abc123, sk-ant-api03-xyz and Authorization: Bearer abc.def"),
            "denied for [hidden], [hidden] and Authorization: Bearer [hidden].def"
        );
        assert_eq!(
            clean("denied for aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dE"),
            "denied for [hidden]"
        );
        assert_eq!(
            clean("fatal: https://me:secret@github.com/a/b?token=secret failed"),
            "fatal: https://github.com/a/b failed"
        );
    }

    #[test]
    fn keeps_session_ids_and_commits() {
        let message = "could not save 1b4e28ba-2fa1-41d2-883f-0016d3cca427 at 9a0e1f2b3c4d5e6f708192a3b4c5d6e7f8091a2b";
        assert_eq!(clean(message), message);
    }

    #[test]
    fn shortens_long_messages() {
        assert_eq!(clean(&"é".repeat(MAX_CHARS * 2)).chars().count(), MAX_CHARS);
    }

    #[test]
    fn a_panic_never_shows_the_string_that_was_sliced() {
        let prompt = String::from("naïve `private` prompt");
        for end in [3, 100] {
            let payload = panic::catch_unwind(|| prompt[..end].len()).unwrap_err();
            let message = clean(panic_message(payload.as_ref()));
            assert!(!message.contains("private"), "{message}");
            assert!(!message.contains("prompt"), "{message}");
            assert!(message.contains("byte index"), "{message}");
        }
    }

    #[test]
    fn keeps_errors_from_stderr_but_not_free_text() {
        assert!(names_an_error("TypeError: undefined is not a function"));
        assert!(names_an_error("error: could not start"));
        assert!(names_an_error("panic(main thread): Segmentation fault"));
        assert!(is_frame("      at start (/$bunfs/root/main.js:12:34)"));
        assert!(!names_an_error("please fix the error: it fails"));
        assert!(!names_an_error("Error"));
        assert!(!is_frame("at 10:30 we ship"));
    }

    #[test]
    fn writes_utc_timestamps() {
        assert_eq!(timestamp(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(timestamp(951_782_400_000), "2000-02-29T00:00:00.000Z");
        assert_eq!(timestamp(1_798_761_599_999), "2026-12-31T23:59:59.999Z");
    }
}
