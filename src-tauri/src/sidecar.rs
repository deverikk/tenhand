use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, AtomicI64, Ordering},
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_shell::{
    ShellExt,
    process::{CommandChild, CommandEvent},
};

use rusqlite::Connection;

use crate::{
    accounts::{self, Account},
    artifact_versions,
    attachments::{self, Attachment},
    db::{self, Database},
    notify, search, session_options,
    sessions::{self, CutOff, Setting},
    start_folder, tray,
};

const SIDECAR: &str = "tenhand-sidecar";
const EVENT_CHANNEL: &str = "sidecar://event";
const TRIAL_CHANNEL: &str = "sidecar://trial";
// Must match PROTOCOL_VERSION in sidecar/src/protocol.ts.
const PROTOCOL_VERSION: u64 = 42;
const MAX_RESTARTS: u32 = 5;
// A run this long counts as healthy, so the restart backoff starts over.
const STABLE_RUN: Duration = Duration::from_secs(60);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexTarget {
    session_id: String,
    cwd: String,
}

/// A run that isn't kept as a session.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Trial {
    pub without_user_settings: bool,
}

/// A turn that fixes a pull request by itself: it may spend this much, and can't push or use GitHub.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Fixing {
    budget: f64,
}

#[derive(Debug, Serialize)]
#[serde(tag = "type")]
pub enum Command {
    #[serde(rename = "session.start", rename_all = "camelCase")]
    SessionStart {
        session_id: String,
        cwd: String,
        /// Where the code to change is, when the session doesn't start there.
        #[serde(skip_serializing_if = "Option::is_none")]
        work_folder: Option<String>,
        prompt: String,
        #[serde(skip_serializing_if = "Vec::is_empty")]
        attachments: Vec<Attachment>,
        #[serde(skip_serializing_if = "Option::is_none")]
        attachments_folder: Option<PathBuf>,
        resume: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        permission_mode: Option<SessionMode>,
        #[serde(skip_serializing_if = "Option::is_none")]
        model: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        effort: Option<EffortLevel>,
        #[serde(skip_serializing_if = "Option::is_none")]
        port: Option<u16>,
        #[serde(skip_serializing_if = "Option::is_none")]
        resume_at: Option<String>,
        #[serde(skip_serializing_if = "Vec::is_empty")]
        without_connectors: Vec<String>,
        /// What the project's connectors need, by the name their file has for it.
        #[serde(skip_serializing_if = "BTreeMap::is_empty")]
        keys: BTreeMap<String, String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        fixing: Option<Fixing>,
        /// Every hook, as Claude Code can't leave out only the project's.
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        without_hooks: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        options: Option<session_options::Options>,
        /// What the session has cost before this run, in US dollars.
        #[serde(skip_serializing_if = "Option::is_none")]
        spent: Option<f64>,
        /// Ask for a suggested next message after each reply, which uses tokens.
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        suggest: bool,
        /// A loop started the session, so it can report back to it.
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        r#loop: bool,
        /// The user started the session, so it may start others.
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        starts_sessions: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        trial: Option<Trial>,
    },
    #[serde(rename = "context.read", rename_all = "camelCase")]
    ContextRead {
        session_id: String,
        cwd: String,
        resume: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        resume_at: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        model: Option<String>,
        #[serde(skip_serializing_if = "Vec::is_empty")]
        without_connectors: Vec<String>,
        /// What the project's connectors need, by the name their file has for it.
        #[serde(skip_serializing_if = "BTreeMap::is_empty")]
        keys: BTreeMap<String, String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        reconnect: Option<String>,
    },
    #[serde(rename = "session.stop", rename_all = "camelCase")]
    SessionStop { session_id: String },
    #[serde(rename = "session.stopTask", rename_all = "camelCase")]
    SessionStopTask { session_id: String, task_id: String },
    #[serde(rename = "task.output", rename_all = "camelCase")]
    TaskOutput {
        session_id: String,
        task_id: String,
        most: u32,
        #[serde(skip_serializing_if = "Option::is_none")]
        known: Option<u64>,
    },
    #[serde(rename = "session.queue", rename_all = "camelCase")]
    SessionQueue {
        session_id: String,
        messages: Vec<crate::queue::Waiting>,
    },
    #[serde(rename = "session.history", rename_all = "camelCase")]
    SessionHistory {
        session_id: String,
        cwd: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        limit: Option<u32>,
        #[serde(skip_serializing_if = "Option::is_none")]
        before: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        until: Option<String>,
    },
    #[serde(rename = "session.rename", rename_all = "camelCase")]
    SessionRename { session_id: String, title: String },
    #[serde(rename = "session.delete", rename_all = "camelCase")]
    SessionDelete { session_id: String },
    #[serde(rename = "session.setMode", rename_all = "camelCase")]
    SessionSetMode {
        session_id: String,
        mode: SessionMode,
    },
    #[serde(rename = "session.setModel", rename_all = "camelCase")]
    SessionSetModel { session_id: String, model: String },
    #[serde(rename = "session.setEffort", rename_all = "camelCase")]
    SessionSetEffort {
        session_id: String,
        effort: Option<EffortLevel>,
    },
    #[serde(rename = "session.setOptions", rename_all = "camelCase")]
    SessionSetOptions {
        session_id: String,
        options: session_options::Options,
    },
    #[serde(rename = "sessions.list")]
    SessionsList,
    #[serde(rename = "sessions.index")]
    SessionsIndex { sessions: Vec<IndexTarget> },
    #[serde(rename = "models.list")]
    ModelsList,
    #[serde(rename = "commands.list")]
    CommandsList { cwd: String },
    #[serde(rename = "plan.usage")]
    PlanUsage,
    #[serde(rename = "handoff.draft", rename_all = "camelCase")]
    HandoffDraft {
        request_id: String,
        session_id: String,
        cwd: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        model: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        resume_at: Option<String>,
        #[serde(skip_serializing_if = "BTreeMap::is_empty")]
        keys: BTreeMap<String, String>,
        spent: f64,
    },
    #[serde(rename = "handoff.stop", rename_all = "camelCase")]
    HandoffStop { request_id: String },
    #[serde(rename = "commit.draft", rename_all = "camelCase")]
    CommitDraft {
        request_id: String,
        cwd: String,
        diff: String,
        recent: Vec<String>,
    },
    #[serde(rename = "review.start", rename_all = "camelCase")]
    ReviewStart {
        session_id: String,
        cwd: String,
        files: Vec<crate::claude_review::Patch>,
        known: Vec<crate::claude_review::Known>,
        #[serde(skip_serializing_if = "Option::is_none")]
        look_for: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        model: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        about: Option<crate::pull_review::About>,
    },
    #[serde(rename = "review.stop", rename_all = "camelCase")]
    ReviewStop { session_id: String },
    #[serde(rename = "connectors", rename_all = "camelCase")]
    Connectors {
        request_id: String,
        cwd: String,
        #[serde(skip_serializing_if = "Vec::is_empty")]
        without_connectors: Vec<String>,
        #[serde(skip_serializing_if = "BTreeMap::is_empty")]
        keys: BTreeMap<String, String>,
        ask: crate::connectors::Ask,
    },
    #[serde(rename = "skill.draft", rename_all = "camelCase")]
    SkillDraft {
        request_id: String,
        cwd: String,
        /// A skill or an agent.
        kind: String,
        need: String,
    },
    #[serde(rename = "pull.draft", rename_all = "camelCase")]
    PullDraft {
        request_id: String,
        cwd: String,
        title: String,
        task: String,
        log: String,
        diff: String,
        examples: Vec<String>,
        /// The repository's own template, to fill in instead of following the examples.
        #[serde(skip_serializing_if = "Option::is_none")]
        template: Option<String>,
        /// The description it has now, to bring up to date.
        #[serde(skip_serializing_if = "Option::is_none")]
        current: Option<String>,
    },
    #[serde(rename = "permission.respond", rename_all = "camelCase")]
    PermissionRespond {
        session_id: String,
        request_id: String,
        decision: PermissionDecision,
        #[serde(skip_serializing_if = "Option::is_none")]
        input: Option<Map<String, Value>>,
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        always: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        folder: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    #[serde(rename = "terminal.respond", rename_all = "camelCase")]
    TerminalRespond {
        request_id: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        text: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        ask: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    #[serde(rename = "command.respond", rename_all = "camelCase")]
    SavedCommandRespond {
        request_id: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        text: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        ask: Option<Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        read: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    #[serde(rename = "sessions.respond", rename_all = "camelCase")]
    SessionsRespond {
        request_id: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        text: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        ask: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    #[serde(rename = "artifacts.kept", rename_all = "camelCase")]
    ArtifactsKept { request_id: String },
    #[serde(rename = "preview.respond", rename_all = "camelCase")]
    PreviewRespond {
        request_id: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        text: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        image: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        ask: Option<PreviewAsk>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
}

/// What the user has to allow before Claude may go on in the preview.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PreviewAsk {
    kind: PreviewAskKind,
    origin: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    what: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PreviewAskKind {
    Site,
    Act,
    Script,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PermissionDecision {
    Allow,
    Deny,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SessionMode {
    Default,
    AcceptEdits,
    Plan,
    Auto,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EffortLevel {
    Low,
    Medium,
    High,
    XHigh,
    Max,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartRequest {
    session_id: String,
    cwd: Option<String>,
    worktree: Option<String>,
    worktree_base: Option<String>,
    worktree_branch: Option<String>,
    port: Option<u16>,
    prompt: String,
    #[serde(default)]
    attachments: Vec<Attachment>,
    resume: bool,
    permission_mode: Option<SessionMode>,
    model: Option<String>,
    effort: Option<EffortLevel>,
    fixing: Option<Fixing>,
    #[serde(default)]
    suggest: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Event {
    #[serde(rename = "type")]
    pub kind: String,
    pub v: u64,
    pub ts: u64,
    pub payload: Value,
}

#[derive(Default)]
pub struct Sidecar {
    child: Mutex<Option<CommandChild>>,
    supervised: AtomicBool,
    shutting_down: AtomicBool,
    last_import: AtomicI64,
}

#[derive(Serialize)]
struct As<'a> {
    account: &'a Account,
    #[serde(flatten)]
    command: &'a Command,
}

impl Sidecar {
    pub fn send(&self, command: &Command) -> Result<(), String> {
        self.write(command)
    }

    /// For what starts Claude Code, which then is signed in as this account.
    pub fn send_as(&self, account: &Account, command: &Command) -> Result<(), String> {
        self.write(&As { account, command })
    }

    fn write(&self, command: &impl Serialize) -> Result<(), String> {
        let mut line = serde_json::to_vec(command).map_err(|e| e.to_string())?;
        line.push(b'\n');
        let mut child = self.child.lock().unwrap();
        let child = child
            .as_mut()
            .ok_or("Not connected to Claude Code yet. Try again in a moment.")?;
        child.write(&line).map_err(|e| e.to_string())
    }

    fn status(&self) -> &'static str {
        if self.child.lock().unwrap().is_some() {
            "running"
        } else if self.supervised.load(Ordering::SeqCst) {
            "restarting"
        } else {
            "stopped"
        }
    }
}

pub fn start(app: &AppHandle) {
    if app
        .state::<Sidecar>()
        .supervised
        .swap(true, Ordering::SeqCst)
    {
        return;
    }
    let app = app.clone();
    thread::spawn(move || {
        supervise(&app);
        app.state::<Sidecar>()
            .supervised
            .store(false, Ordering::SeqCst);
    });
}

fn supervise(app: &AppHandle) {
    let mut failures = 0;
    loop {
        let started = Instant::now();
        let outcome = run(app);
        if app.state::<Sidecar>().shutting_down.load(Ordering::SeqCst) {
            return;
        }
        interrupt_runs(app, CutOff::Helper);
        failures = if started.elapsed() >= STABLE_RUN {
            1
        } else {
            failures + 1
        };
        let (code, error, retry) = match outcome {
            Outcome::Exited(code) => (code, None, true),
            Outcome::Failed(error) => (None, Some(error), true),
            Outcome::Incompatible(error) => (None, Some(error), false),
        };
        let restarting = retry && failures <= MAX_RESTARTS;
        log_error!(
            "[sidecar] exited (code {code:?}, error {}), restarting: {restarting}",
            error.as_deref().unwrap_or("none")
        );
        forward(app, &exited_event(code, error, restarting));
        if !restarting {
            return;
        }
        thread::sleep(Duration::from_millis(500 << (failures - 1)));
    }
}

enum Outcome {
    Exited(Option<i32>),
    Failed(String),
    // Restarting the same build would fail the same way.
    Incompatible(String),
}

fn run(app: &AppHandle) -> Outcome {
    let spawned = app
        .shell()
        .sidecar(SIDECAR)
        .and_then(|command| command.spawn());
    let (mut events, child) = match spawned {
        Ok(spawned) => spawned,
        Err(error) => return Outcome::Failed(error.to_string()),
    };

    log_info!("[sidecar] spawned pid {}", child.pid());
    *app.state::<Sidecar>().child.lock().unwrap() = Some(child);

    let mut code = None;
    while let Some(event) = events.blocking_recv() {
        match event {
            CommandEvent::Stdout(line) => match serde_json::from_slice::<Event>(&line) {
                Ok(event) => {
                    if let Err(error) = check_ready(&event) {
                        log_error!("[sidecar] {error}");
                        if let Some(child) = app.state::<Sidecar>().child.lock().unwrap().take() {
                            let _ = child.kill();
                        }
                        return Outcome::Incompatible(error);
                    }
                    if crate::trials::is_trial(&event.payload) {
                        if let Err(error) = app.emit(TRIAL_CHANNEL, &event) {
                            log_error!("[sidecar] could not forward {}: {error}", event.kind);
                        }
                        continue;
                    }
                    if event.kind == "artifacts.written" {
                        artifact_versions::written(app, &event.payload);
                        continue;
                    }
                    artifact_versions::observe(app, &event.kind, &event.payload);
                    // The window can start the next run as soon as it hears this one ended, so
                    // the ending has to be saved by then.
                    let ended = event.kind == "session.ended";
                    // The window reads a review again as soon as it hears of news in it.
                    crate::claude_review::record(app, &event.kind, &event.payload);
                    if ended {
                        record(app, &event);
                    }
                    // Transcript text only feeds the search index.
                    if event.kind != "session.text" {
                        forward(app, &event);
                    }
                    if !ended {
                        record(app, &event);
                    }
                }
                Err(error) => log_error!(
                    "[sidecar] unreadable event of {} bytes ({:?} error at column {})",
                    line.len(),
                    error.classify(),
                    error.column()
                ),
            },
            CommandEvent::Stderr(line) => {
                crate::logging::sidecar_stderr(&String::from_utf8_lossy(&line));
            }
            CommandEvent::Error(error) => log_error!("[sidecar:error] {error}"),
            CommandEvent::Terminated(status) => {
                code = status.code;
                break;
            }
            _ => {}
        }
    }
    app.state::<Sidecar>().child.lock().unwrap().take();
    Outcome::Exited(code)
}

fn check_ready(event: &Event) -> Result<(), String> {
    if event.kind != "sidecar.ready" {
        return Ok(());
    }
    log_info!("[sidecar] ready, protocol {}", event.payload["protocol"]);
    match event.payload["protocol"].as_u64() {
        Some(PROTOCOL_VERSION) => Ok(()),
        found => Err(format!(
            "The Claude Code bridge speaks protocol {} but this app needs {PROTOCOL_VERSION}. Reinstall Tenhand.",
            found.map_or("(unknown)".into(), |v| v.to_string())
        )),
    }
}

fn forward(app: &AppHandle, event: &Event) {
    tray::observe(app, &event.kind, &event.payload);
    notify::observe(app, &event.kind, &event.payload);
    crate::approvals::observe(app, &event.kind, &event.payload);
    if let Err(error) = app.emit(EVENT_CHANNEL, event) {
        log_error!("[sidecar] could not forward {}: {error}", event.kind);
    }
}

fn exited_event(code: Option<i32>, error: Option<String>, restarting: bool) -> Event {
    host_event(
        "sidecar.exited",
        json!({ "code": code, "error": error, "restarting": restarting }),
    )
}

fn host_event(kind: &str, payload: Value) -> Event {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as u64);
    Event {
        kind: kind.into(),
        v: PROTOCOL_VERSION,
        ts,
        payload,
    }
}

pub fn accounts_changed(app: &AppHandle) {
    forward(app, &host_event("accounts.changed", json!({})));
}

pub fn sessions_changed(app: &AppHandle) {
    forward(app, &host_event("sessions.changed", json!({})));
}

#[tauri::command(async)]
pub fn start_session(
    request: StartRequest,
    app: AppHandle,
    sidecar: State<'_, Sidecar>,
    database: State<'_, Database>,
    reserved: State<'_, crate::ports::Reserved>,
) -> Result<(), String> {
    let StartRequest {
        session_id,
        cwd,
        worktree,
        worktree_base,
        worktree_branch,
        port,
        prompt,
        attachments,
        resume,
        permission_mode,
        model,
        effort,
        fixing,
        suggest,
    } = request;
    let label = attachments::label(&prompt, &attachments);
    let folder = cwd.clone();
    let earlier = sessions::saved(&database.lock(), &session_id)
        .ok()
        .flatten();
    let resume_at = earlier
        .as_ref()
        .and_then(|saved| saved.resume_at.clone())
        .filter(|_| resume);
    let started_in = earlier
        .as_ref()
        .and_then(|saved| saved.start_folder.clone());
    let (worktree, port) = match worktree {
        Some(worktree) => (Some(worktree), port),
        None => earlier.map_or((None, None), |saved| (saved.worktree, saved.port)),
    };
    if let Some(port) = port {
        reserved.release(port);
    }
    let cwd = match worktree.clone().or(cwd) {
        Some(cwd) if !Path::new(&cwd).is_dir() => {
            return Err(format!("The folder {cwd} doesn't exist anymore."));
        }
        Some(cwd) => cwd,
        None => crate::folders::scratch_folder(&app, &session_id)?,
    };
    let start_folder = start_folder::still_there(match (resume, &folder) {
        (true, _) => started_in,
        (false, Some(folder)) => start_folder::of_project(&database.lock(), Path::new(folder))
            .map_err(|error| format!("Couldn't read this project's settings: {error}"))?,
        (false, None) => None,
    })?;
    let (options, spent) = {
        let connection = database.lock();
        session_options::saved(&connection, &session_id)
            .and_then(|options| Ok((options, session_options::cost(&connection, &session_id)?)))
            .map_err(|error| format!("Couldn't read this session's settings: {error}"))?
    };
    if options.limit.is_some_and(|limit| spent >= limit) {
        return Err("This session has reached its spending limit.".into());
    }
    // Saved before sending, or a run that fails at once could end before its row exists.
    let saved_effort = effort.map(wire_name);
    let settings = sessions::Settings {
        model: model.as_deref(),
        effort: saved_effort.as_deref(),
    };
    let saved = remember(&database, &session_id, |connection| {
        record_start(
            connection,
            &Record {
                session_id: &session_id,
                folder: folder.as_deref(),
                prompt: &label,
                settings: &settings,
                worktree: worktree.as_deref(),
                worktree_base: worktree_base.as_deref(),
                worktree_branch: worktree_branch.as_deref(),
                port,
                start_folder: start_folder.as_deref(),
            },
        )
    });
    crate::checkpoints::take(&app, &session_id, &cwd, &label);
    artifact_versions::starting(&app, &session_id, &cwd, &label);
    let starts_in = start_folder.as_ref().unwrap_or(&cwd);
    let mut without_connectors = crate::context::connectors_off(&database.lock(), &session_id);
    without_connectors.extend(crate::connectors::held_back(&app, Path::new(starts_in)));
    let keys = crate::project_settings::for_session(&app, Path::new(&cwd), Path::new(starts_in));
    let without_hooks =
        crate::project_hooks::hold(&app, Path::new(starts_in), Some(Path::new(&cwd)));
    let account = accounts::of_session(&app, &session_id)?;
    let from_loop = crate::loops::started(&database.lock(), &session_id);
    let starts_sessions =
        fixing.is_none() && crate::linked::may_start(&database.lock(), &session_id);
    let sent = sidecar.send_as(
        &account,
        &Command::SessionStart {
            session_id: session_id.clone(),
            cwd: starts_in.clone(),
            work_folder: start_folder.is_some().then_some(cwd),
            prompt,
            attachments,
            attachments_folder: attachments::session_folder(&app, &session_id).ok(),
            resume,
            permission_mode,
            model,
            effort,
            port,
            resume_at: resume_at.clone(),
            without_connectors,
            keys,
            fixing,
            without_hooks,
            spent: options.limit.map(|_| spent),
            options: Some(options),
            suggest,
            r#loop: from_loop,
            starts_sessions,
            trial: None,
        },
    );
    if sent.is_ok() && resume_at.is_some() {
        remember(&database, &session_id, |connection| {
            sessions::set_resume_at(connection, &session_id, None)
        });
    }
    if sent.is_err() && saved {
        remember(&database, &session_id, |connection| {
            sessions::ended(connection, &session_id, Some("failed"), db::now()).map(drop)
        });
    }
    if saved {
        sessions_changed(&app);
    }
    sent
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedSession {
    folder: Option<String>,
    cwd: String,
    worktree: Option<String>,
    worktree_base: Option<String>,
    worktree_gone: bool,
    worktree_branch: Option<String>,
    port: Option<u16>,
    model: Option<String>,
    effort: Option<String>,
    outcome: Option<String>,
    imported: bool,
    resume_at: Option<String>,
    cut_off: Option<String>,
    options: session_options::Options,
    cost_usd: f64,
    /// Where Claude Code starts it, when that isn't `cwd`.
    start_folder: Option<String>,
}

#[tauri::command(async)]
pub fn rewind_conversation(
    session_id: String,
    resume_at: Option<String>,
    database: State<'_, Database>,
) -> Result<(), String> {
    sessions::set_resume_at(&database.lock(), &session_id, resume_at.as_deref())
        .map_err(|error| format!("Couldn't rewind the conversation: {error}"))
}

#[tauri::command(async)]
pub fn open_session(
    session_id: String,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<OpenedSession, String> {
    let (saved, options, cost_usd) = {
        let connection = database.lock();
        sessions::saved(&connection, &session_id)
            .and_then(|saved| {
                let options = session_options::saved(&connection, &session_id)?;
                let cost = session_options::cost(&connection, &session_id)?;
                Ok(saved.map(|saved| (saved, options, cost)))
            })
            .map_err(|error| format!("Couldn't open this session: {error}"))?
            .ok_or("This session isn't saved anymore.")?
    };
    let cwd = match saved.worktree.as_ref().or(saved.folder.as_ref()) {
        Some(folder) => folder.clone(),
        None => crate::folders::scratch_folder(&app, &session_id)?,
    };
    Ok(OpenedSession {
        folder: saved.folder,
        cwd,
        worktree_gone: saved
            .worktree
            .as_ref()
            .is_some_and(|path| !std::path::Path::new(path).is_dir()),
        worktree: saved.worktree,
        worktree_base: saved.worktree_base,
        port: saved.port,
        worktree_branch: saved.worktree_branch,
        model: saved.model,
        effort: saved.effort,
        outcome: saved.outcome,
        imported: saved.imported,
        resume_at: saved.resume_at,
        cut_off: saved.cut_off,
        options,
        cost_usd,
        start_folder: saved.start_folder,
    })
}

// The transcript can be large, so it comes back later as a session.history event.
#[tauri::command(async)]
pub fn load_history(
    session_id: String,
    cwd: String,
    limit: Option<u32>,
    before: Option<String>,
    until: Option<String>,
    app: AppHandle,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    let cwd = start_folder::for_session(&app, &session_id, cwd)?;
    sidecar.send(&Command::SessionHistory {
        session_id,
        cwd,
        limit,
        before,
        until,
    })
}

// Claude Code's transcript gets the name too, so its own session list matches.
#[tauri::command(async)]
pub fn rename_session(
    session_id: String,
    title: String,
    app: AppHandle,
    sidecar: State<'_, Sidecar>,
    database: State<'_, Database>,
) -> Result<(), String> {
    let title = sessions::name_from(&title).ok_or("A session needs a name.")?;
    let renamed = sessions::rename(&database.lock(), &session_id, &title)
        .map_err(|error| format!("Couldn't rename this session: {error}"))?;
    if !renamed {
        return Err("This session isn't saved anymore.".into());
    }
    sessions_changed(&app);
    sidecar.send(&Command::SessionRename { session_id, title })
}

#[tauri::command(async)]
pub fn pin_session(
    session_id: String,
    pinned: bool,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<(), String> {
    sessions::pin(&database.lock(), &session_id, pinned)
        .map_err(|error| format!("Couldn't pin this session: {error}"))?;
    sessions_changed(&app);
    Ok(())
}

// Deletes Claude Code's transcript and the scratch folder too, so nothing brings it back.
// A scratch folder can be large, so it is deleted on a blocking thread.
#[tauri::command]
pub async fn delete_session(session_id: String, app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || remove_session(&app, &session_id))
        .await
        .map_err(|error| error.to_string())?
}

fn remove_session(app: &AppHandle, session_id: &str) -> Result<(), String> {
    let saved = {
        let database = app.state::<Database>();
        let connection = database.lock();
        sessions::saved(&connection, session_id)
            .and_then(|saved| sessions::delete(&connection, session_id).map(|_| saved))
            .map_err(|error| format!("Couldn't delete this session: {error}"))?
    };
    if saved.is_some() {
        sessions_changed(app);
    }
    if let Some(folder) = saved
        .as_ref()
        .and_then(|row| row.worktree.as_ref().or(row.folder.as_ref()))
    {
        crate::checkpoints::forget(app, session_id, folder);
    }
    let _ = app.state::<Sidecar>().send(&Command::ReviewStop {
        session_id: session_id.into(),
    });
    let transcript = app.state::<Sidecar>().send(&Command::SessionDelete {
        session_id: session_id.into(),
    });
    let scratch = match saved {
        Some(sessions::Saved { folder: None, .. }) => {
            crate::folders::remove_scratch_folder(app, session_id)
        }
        _ => Ok(()),
    };
    let attachments = attachments::forget(app, session_id);
    let artifacts = artifact_versions::forget(app, session_id);
    transcript
        .map_err(|error| format!("Couldn't delete Claude Code's transcript: {error}"))
        .and(scratch)
        .and(attachments)
        .and(artifacts)
}

#[tauri::command(async)]
pub fn stop_session(session_id: String, sidecar: State<'_, Sidecar>) -> Result<(), String> {
    sidecar.send(&Command::SessionStop { session_id })
}

#[tauri::command(async)]
pub fn set_permission_mode(
    session_id: String,
    mode: SessionMode,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    sidecar.send(&Command::SessionSetMode { session_id, mode })
}

#[tauri::command(async)]
pub fn stop_task(
    session_id: String,
    task_id: String,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    sidecar.send(&Command::SessionStopTask {
        session_id,
        task_id,
    })
}

#[tauri::command(async)]
pub fn read_task_output(
    session_id: String,
    task_id: String,
    most: u32,
    known: Option<u64>,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    sidecar.send(&Command::TaskOutput {
        session_id,
        task_id,
        most,
        known,
    })
}

#[tauri::command(async)]
pub fn set_model(
    session_id: String,
    model: String,
    sidecar: State<'_, Sidecar>,
    database: State<'_, Database>,
) -> Result<(), String> {
    sidecar.send(&Command::SessionSetModel {
        session_id: session_id.clone(),
        model: model.clone(),
    })?;
    remember(&database, &session_id, |connection| {
        sessions::changed(connection, &session_id, Setting::Model, Some(&model))
    });
    Ok(())
}

#[tauri::command(async)]
pub fn set_effort(
    session_id: String,
    effort: Option<EffortLevel>,
    sidecar: State<'_, Sidecar>,
    database: State<'_, Database>,
) -> Result<(), String> {
    sidecar.send(&Command::SessionSetEffort {
        session_id: session_id.clone(),
        effort,
    })?;
    let level = effort.map(wire_name);
    remember(&database, &session_id, |connection| {
        sessions::changed(connection, &session_id, Setting::Effort, level.as_deref())
    });
    Ok(())
}

// The command has reached Claude Code either way; a lost history entry isn't worth failing it for.
struct Record<'a> {
    session_id: &'a str,
    folder: Option<&'a str>,
    prompt: &'a str,
    settings: &'a sessions::Settings<'a>,
    worktree: Option<&'a str>,
    worktree_base: Option<&'a str>,
    worktree_branch: Option<&'a str>,
    port: Option<u16>,
    start_folder: Option<&'a str>,
}

fn record_start(connection: &Connection, record: &Record) -> rusqlite::Result<()> {
    if let Some(folder) = record.folder {
        crate::projects::restore(connection, folder)?;
    }
    sessions::started(
        connection,
        record.session_id,
        record.folder,
        record.prompt,
        record.settings,
        db::now(),
    )?;
    sessions::set_start_folder(connection, record.session_id, record.start_folder)?;
    match record.worktree {
        Some(worktree) => sessions::set_worktree(
            connection,
            record.session_id,
            worktree,
            record.worktree_base,
            record.worktree_branch,
            record.port,
        ),
        None => Ok(()),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeSession {
    session_id: String,
    folder: Option<String>,
    worktree: String,
    worktree_base: Option<String>,
    worktree_branch: Option<String>,
    port: Option<u16>,
    prompt: String,
    #[serde(default)]
    attachments: Vec<Attachment>,
    model: Option<String>,
    effort: Option<EffortLevel>,
}

// Saved during worktree setup, so the session is listed and can be reopened before it starts.
#[tauri::command(async)]
pub fn save_worktree_session(
    request: WorktreeSession,
    app: AppHandle,
    database: State<'_, Database>,
    reserved: State<'_, crate::ports::Reserved>,
) -> Result<(), String> {
    let effort = request.effort.map(wire_name);
    let settings = sessions::Settings {
        model: request.model.as_deref(),
        effort: effort.as_deref(),
    };
    let connection = database.lock();
    let start_folder = request
        .folder
        .as_deref()
        .map_or(Ok(None), |folder| {
            start_folder::of_project(&connection, Path::new(folder))
        })
        .map_err(|error| format!("Couldn't read this project's settings: {error}"))?;
    let result = record_start(
        &connection,
        &Record {
            session_id: &request.session_id,
            folder: request.folder.as_deref(),
            prompt: &attachments::label(&request.prompt, &request.attachments),
            settings: &settings,
            worktree: Some(&request.worktree),
            worktree_base: request.worktree_base.as_deref(),
            worktree_branch: request.worktree_branch.as_deref(),
            port: request.port,
            start_folder: start_folder.as_deref(),
        },
    );
    drop(connection);
    if let Some(port) = request.port {
        reserved.release(port);
    }
    result.map_err(|error| format!("Couldn't save this session: {error}"))?;
    sessions_changed(&app);
    Ok(())
}

fn remember(
    database: &Database,
    session_id: &str,
    write: impl FnOnce(&Connection) -> rusqlite::Result<()>,
) -> bool {
    let result = write(&database.lock());
    if let Err(error) = &result {
        log_error!("[sessions] could not save {session_id}: {error}");
    }
    result.is_ok()
}

// Claude Code's sessions are imported when the bridge starts, and again when the window
// comes back into focus, to pick up sessions started in a terminal meanwhile.
const IMPORT_INTERVAL_MS: i64 = 60_000;

pub fn import_sessions(app: &AppHandle) {
    let last = &app.state::<Sidecar>().last_import;
    let now = db::now();
    if now - last.load(Ordering::SeqCst) < IMPORT_INTERVAL_MS {
        return;
    }
    if app.state::<Sidecar>().send(&Command::SessionsList).is_ok() {
        last.store(now, Ordering::SeqCst);
    }
}

fn imported(app: &AppHandle, payload: &Value) {
    let result = serde_json::from_value::<Vec<sessions::Found>>(payload["sessions"].clone())
        .map_err(|error| error.to_string())
        .and_then(|found| {
            let scratch = crate::folders::scratch_root(app)?;
            let database = app.state::<Database>();
            let mut connection = database.lock();
            let changed = sessions::import(&mut connection, &found, &scratch)
                .map_err(|error| error.to_string())?;
            let stale = search::stale(&connection, &found).map_err(|error| error.to_string())?;
            Ok((changed, stale))
        });
    match result {
        Ok((changed, stale)) => {
            if changed {
                sessions_changed(app);
            }
            index(app, stale);
        }
        Err(error) => log_error!("[sessions] could not import Claude Code's sessions: {error}"),
    }
}

// A finished run added to the transcript, so its text is read again.
fn reindex(app: &AppHandle, id: &str) {
    let saved = sessions::saved(&app.state::<Database>().lock(), id);
    if let Ok(Some(saved)) = saved {
        index(
            app,
            vec![search::Stale {
                id: id.into(),
                folder: saved.start_folder.or(saved.worktree).or(saved.folder),
            }],
        );
    }
}

fn index(app: &AppHandle, stale: Vec<search::Stale>) {
    let sessions: Vec<IndexTarget> = stale
        .into_iter()
        .filter_map(|session| {
            let cwd = match session.folder {
                Some(folder) => folder,
                None => crate::folders::scratch_path(app, &session.id)
                    .ok()?
                    .display()
                    .to_string(),
            };
            Some(IndexTarget {
                session_id: session.id,
                cwd,
            })
        })
        .collect();
    if sessions.is_empty() {
        return;
    }
    if let Err(error) = app
        .state::<Sidecar>()
        .send(&Command::SessionsIndex { sessions })
    {
        log_error!("[search] could not ask for transcripts: {error}");
    }
}

fn stored(app: &AppHandle, payload: &Value) {
    let (Some(id), Some(text)) = (payload["sessionId"].as_str(), payload["text"].as_str()) else {
        return;
    };
    let database = app.state::<Database>();
    if let Err(error) = search::store(&database.lock(), id, text, db::now()) {
        log_error!("[search] could not index {id}: {error}");
    }
}

// A waiting message that opens a turn gets its checkpoint like one that was sent. Claude has only
// just read it, so its first change is still seconds away.
fn checkpoint_turn(app: &AppHandle, payload: &Value) {
    let (Some(true), Some(id), Some(text)) = (
        payload["ownTurn"].as_bool(),
        payload["sessionId"].as_str(),
        payload["text"].as_str(),
    ) else {
        return;
    };
    let saved = sessions::saved(&app.state::<Database>().lock(), id);
    let Some(cwd) = saved
        .ok()
        .flatten()
        .and_then(|saved| saved.worktree.or(saved.folder))
    else {
        return;
    };
    let attachments: Vec<Attachment> =
        serde_json::from_value(payload["attachments"].clone()).unwrap_or_default();
    let text = attachments::label(text, &attachments);
    let (app, id) = (app.clone(), id.to_string());
    thread::spawn(move || crate::checkpoints::take(&app, &id, &cwd, &text));
}

fn record(app: &AppHandle, event: &Event) {
    match event.kind.as_str() {
        "sidecar.ready" => {
            app.state::<Sidecar>()
                .last_import
                .store(0, Ordering::SeqCst);
            return import_sessions(app);
        }
        "sessions.listed" => return imported(app, &event.payload),
        "sessions.pulls" => return crate::session_pulls::found(app, &event.payload),
        "session.text" => return stored(app, &event.payload),
        "session.context" => return crate::context::record(app, &event.payload),
        "session.messagesRead" => return checkpoint_turn(app, &event.payload),
        "session.message" => crate::session_pulls::note_opened(app, &event.payload),
        _ => {}
    }
    let Some(update) = sessions::update_for(&event.kind, &event.payload) else {
        return;
    };
    let database = app.state::<Database>();
    let applied = sessions::apply(&database.lock(), &update, db::now());
    match applied {
        Ok(true) => sessions_changed(app),
        Ok(false) => {}
        Err(error) => log_error!("[sessions] could not record {}: {error}", event.kind),
    }
    if let sessions::Update::Ended { id, .. } = update {
        reindex(app, id);
    }
}

pub fn wire_name(value: impl Serialize) -> String {
    match serde_json::to_value(value) {
        Ok(Value::String(name)) => name,
        other => unreachable!("settings serialize to strings, got {other:?}"),
    }
}

#[tauri::command(async)]
pub fn list_models(app: AppHandle, sidecar: State<'_, Sidecar>) -> Result<(), String> {
    sidecar.send_as(&accounts::in_use(&app)?, &Command::ModelsList)
}

#[tauri::command(async)]
pub fn list_commands(
    cwd: String,
    app: AppHandle,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    sidecar.send_as(&accounts::in_use(&app)?, &Command::CommandsList { cwd })
}

#[tauri::command(async)]
pub fn read_plan_usage(
    account: Option<String>,
    app: AppHandle,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    let account = match account {
        Some(id) => accounts::ready(&app, &id)?,
        None => accounts::in_use(&app)?,
    };
    sidecar.send_as(&account, &Command::PlanUsage)
}

#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn respond_permission(
    session_id: String,
    request_id: String,
    decision: PermissionDecision,
    input: Option<Map<String, Value>>,
    always: Option<bool>,
    folder: Option<String>,
    reason: Option<String>,
    app: AppHandle,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    if matches!(decision, PermissionDecision::Allow) {
        crate::approvals::allowed(&app, &request_id, input.as_ref());
    }
    sidecar.send(&Command::PermissionRespond {
        session_id,
        request_id,
        decision,
        input,
        always: always.unwrap_or(false),
        folder,
        reason,
    })
}

/// Answers Claude's request to use the preview: text, a PNG screenshot as base64, something to ask the user, or an error.
#[tauri::command(async)]
pub fn respond_preview(
    request_id: String,
    text: Option<String>,
    image: Option<String>,
    ask: Option<PreviewAsk>,
    error: Option<String>,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    sidecar.send(&Command::PreviewRespond {
        request_id,
        text,
        image,
        ask,
        error,
    })
}

/// Answers Claude's request for the user's terminals.
#[tauri::command(async)]
pub fn respond_terminal(
    request_id: String,
    text: Option<String>,
    ask: Option<String>,
    error: Option<String>,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    sidecar.send(&Command::TerminalRespond {
        request_id,
        text,
        ask,
        error,
    })
}

/// Answers Claude's request for the project's saved commands.
#[tauri::command(async)]
pub fn respond_command(
    request_id: String,
    text: Option<String>,
    ask: Option<Value>,
    read: Option<String>,
    error: Option<String>,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    sidecar.send(&Command::SavedCommandRespond {
        request_id,
        text,
        ask,
        read,
        error,
    })
}

/// Answers Claude's request about the other sessions of its project.
#[tauri::command(async)]
pub fn respond_sessions(
    request_id: String,
    text: Option<String>,
    ask: Option<String>,
    error: Option<String>,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    sidecar.send(&Command::SessionsRespond {
        request_id,
        text,
        ask,
        error,
    })
}

#[tauri::command(async)]
pub fn restart_sidecar(app: AppHandle) {
    start(&app);
}

#[tauri::command(async)]
pub fn sidecar_status(sidecar: State<'_, Sidecar>) -> &'static str {
    sidecar.status()
}

pub fn kill(app: &AppHandle) {
    let sidecar = app.state::<Sidecar>();
    sidecar.shutting_down.store(true, Ordering::SeqCst);
    if let Some(child) = sidecar.child.lock().unwrap().take() {
        let _ = child.kill();
    }
    interrupt_runs(app, CutOff::Quit);
}

pub fn interrupt_runs(app: &AppHandle, by: CutOff) -> Vec<String> {
    crate::claude_review::cut_off(app);
    // Apart from the match, which would hold the lock while the tray reads titles through it.
    let marked = sessions::interrupted(&app.state::<Database>().lock(), by);
    match marked {
        Ok(ids) => {
            if !ids.is_empty() {
                sessions_changed(app);
            }
            ids
        }
        Err(error) => {
            log_error!("[sessions] could not mark runs cut off by {by:?}: {error}");
            Vec::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(kind: &str, payload: Value) -> Event {
        Event {
            kind: kind.into(),
            v: PROTOCOL_VERSION,
            ts: 0,
            payload,
        }
    }

    #[test]
    fn accepts_a_sidecar_with_the_same_protocol() {
        let ready = event(
            "sidecar.ready",
            json!({ "protocol": PROTOCOL_VERSION, "pid": 1 }),
        );
        assert!(check_ready(&ready).is_ok());
    }

    #[test]
    fn refuses_a_sidecar_with_another_protocol() {
        let old = event("sidecar.ready", json!({ "protocol": 0, "pid": 1 }));
        let error = check_ready(&old).unwrap_err();
        assert!(error.contains("protocol 0"), "{error}");

        let unknown = event("sidecar.ready", json!({ "pid": 1 }));
        assert!(check_ready(&unknown).unwrap_err().contains("(unknown)"));
    }

    #[test]
    fn only_checks_the_ready_event() {
        assert!(check_ready(&event("session.started", json!({ "sessionId": "s1" }))).is_ok());
    }

    #[test]
    fn sends_commands_in_the_shape_the_sidecar_parses() {
        let start = Command::SessionStart {
            session_id: "s1".into(),
            cwd: r"C:\work".into(),
            work_folder: None,
            prompt: "hi".into(),
            attachments: Vec::new(),
            attachments_folder: None,
            resume: false,
            permission_mode: None,
            model: None,
            effort: None,
            port: None,
            resume_at: None,
            without_connectors: Vec::new(),
            keys: BTreeMap::new(),
            fixing: None,
            without_hooks: false,
            options: None,
            spent: None,
            suggest: false,
            r#loop: false,
            starts_sessions: false,
            trial: None,
        };
        assert_eq!(
            serde_json::to_value(&start).unwrap(),
            json!({ "type": "session.start", "sessionId": "s1", "cwd": r"C:\work", "prompt": "hi", "resume": false })
        );

        let queue = Command::SessionQueue {
            session_id: "s1".into(),
            messages: vec![crate::queue::Waiting {
                id: "m1".into(),
                text: "And the date".into(),
                attachments: Vec::new(),
            }],
        };
        assert_eq!(
            serde_json::to_value(&queue).unwrap(),
            json!({ "type": "session.queue", "sessionId": "s1", "messages": [{ "id": "m1", "text": "And the date" }] })
        );

        let planned = Command::SessionStart {
            session_id: "s1".into(),
            cwd: "studio".into(),
            work_folder: Some("work".into()),
            prompt: "hi".into(),
            attachments: vec![Attachment {
                kind: attachments::Kind::Image,
                name: "a.png".into(),
                path: "p".into(),
                about: None,
            }],
            attachments_folder: Some("kept".into()),
            resume: true,
            permission_mode: Some(SessionMode::AcceptEdits),
            model: Some("sonnet".into()),
            effort: Some(EffortLevel::XHigh),
            port: Some(5174),
            resume_at: Some("u7".into()),
            without_connectors: vec!["Linear".into()],
            keys: BTreeMap::new(),
            fixing: Some(Fixing { budget: 2.5 }),
            without_hooks: true,
            options: Some(session_options::Options {
                folders: vec![r"D:\lib".into()],
                limit: Some(5.0),
                ..Default::default()
            }),
            spent: Some(1.5),
            suggest: true,
            r#loop: true,
            starts_sessions: true,
            trial: None,
        };
        let planned = serde_json::to_value(&planned).unwrap();
        assert_eq!(planned["port"], json!(5174));
        assert_eq!(planned["cwd"], json!("studio"));
        assert_eq!(planned["workFolder"], json!("work"));
        assert_eq!(planned["withoutHooks"], json!(true));
        assert_eq!(planned["suggest"], json!(true));
        assert_eq!(planned["loop"], json!(true));
        assert_eq!(planned["startsSessions"], json!(true));
        assert_eq!(planned["fixing"], json!({ "budget": 2.5 }));
        assert_eq!(
            planned["options"],
            json!({ "folders": [r"D:\lib"], "fallbackModel": null, "fastMode": false, "limit": 5.0, "outputStyle": null })
        );
        assert_eq!(planned["spent"], json!(1.5));
        assert_eq!(planned["attachmentsFolder"], json!("kept"));
        assert_eq!(
            planned["attachments"],
            json!([{ "kind": "image", "name": "a.png", "path": "p" }])
        );
        assert_eq!(planned["resumeAt"], json!("u7"));
        assert_eq!(planned["withoutConnectors"], json!(["Linear"]));
        assert_eq!(planned["permissionMode"], json!("acceptEdits"));
        assert_eq!(planned["model"], json!("sonnet"));
        assert_eq!(planned["effort"], json!("xhigh"));

        let back_to_default = Command::SessionSetEffort {
            session_id: "s1".into(),
            effort: None,
        };
        assert_eq!(
            serde_json::to_value(&back_to_default).unwrap(),
            json!({ "type": "session.setEffort", "sessionId": "s1", "effort": null })
        );

        let switch_model = Command::SessionSetModel {
            session_id: "s1".into(),
            model: "opus".into(),
        };
        assert_eq!(
            serde_json::to_value(&switch_model).unwrap(),
            json!({ "type": "session.setModel", "sessionId": "s1", "model": "opus" })
        );
        assert_eq!(
            serde_json::to_value(&Command::ModelsList).unwrap(),
            json!({ "type": "models.list" })
        );
        assert_eq!(
            serde_json::to_value(&Command::CommandsList { cwd: "C:/x".into() }).unwrap(),
            json!({ "type": "commands.list", "cwd": "C:/x" })
        );
        assert_eq!(
            serde_json::to_value(&Command::PlanUsage).unwrap(),
            json!({ "type": "plan.usage" })
        );

        let switch = Command::SessionSetMode {
            session_id: "s1".into(),
            mode: SessionMode::Auto,
        };
        assert_eq!(
            serde_json::to_value(&switch).unwrap(),
            json!({ "type": "session.setMode", "sessionId": "s1", "mode": "auto" })
        );

        let review = Command::ReviewStart {
            session_id: "s1".into(),
            cwd: "work".into(),
            files: Vec::new(),
            known: Vec::new(),
            look_for: Some("speed".into()),
            model: None,
            about: None,
        };
        assert_eq!(
            serde_json::to_value(&review).unwrap(),
            json!({ "type": "review.start", "sessionId": "s1", "cwd": "work", "files": [], "known": [], "lookFor": "speed" })
        );

        let stop_task = Command::SessionStopTask {
            session_id: "s1".into(),
            task_id: "a1".into(),
        };
        assert_eq!(
            serde_json::to_value(&stop_task).unwrap(),
            json!({ "type": "session.stopTask", "sessionId": "s1", "taskId": "a1" })
        );

        let output = Command::TaskOutput {
            session_id: "s1".into(),
            task_id: "b1".into(),
            most: 4096,
            known: None,
        };
        assert_eq!(
            serde_json::to_value(&output).unwrap(),
            json!({ "type": "task.output", "sessionId": "s1", "taskId": "b1", "most": 4096 })
        );

        let stop = Command::SessionStop {
            session_id: "s1".into(),
        };
        assert_eq!(
            serde_json::to_value(&stop).unwrap(),
            json!({ "type": "session.stop", "sessionId": "s1" })
        );

        let allow = Command::PermissionRespond {
            session_id: "s1".into(),
            request_id: "t1".into(),
            decision: PermissionDecision::Allow,
            input: None,
            always: false,
            folder: None,
            reason: None,
        };
        assert_eq!(
            serde_json::to_value(&allow).unwrap(),
            json!({ "type": "permission.respond", "sessionId": "s1", "requestId": "t1", "decision": "allow" })
        );

        let mut input = Map::new();
        input.insert("command".into(), json!("npm test"));
        let edited = Command::PermissionRespond {
            session_id: "s1".into(),
            request_id: "t1".into(),
            decision: PermissionDecision::Allow,
            input: Some(input),
            always: false,
            folder: None,
            reason: None,
        };
        assert_eq!(
            serde_json::to_value(&edited).unwrap()["input"],
            json!({ "command": "npm test" })
        );

        let always = Command::PermissionRespond {
            session_id: "s1".into(),
            request_id: "t1".into(),
            decision: PermissionDecision::Allow,
            input: None,
            always: true,
            folder: None,
            reason: None,
        };
        assert_eq!(
            serde_json::to_value(&always).unwrap()["always"],
            json!(true)
        );

        let deny = Command::PermissionRespond {
            session_id: "s1".into(),
            request_id: "t1".into(),
            decision: PermissionDecision::Deny,
            input: None,
            always: false,
            folder: None,
            reason: Some("Use padStart".into()),
        };
        assert_eq!(
            serde_json::to_value(&deny).unwrap()["reason"],
            json!("Use padStart")
        );
    }

    #[test]
    fn passes_on_what_the_preview_has_to_ask() {
        let asks = json!({ "kind": "act", "origin": "https://shop.test", "what": "Save" });
        let answer = Command::PreviewRespond {
            request_id: "r1".into(),
            text: None,
            image: None,
            ask: serde_json::from_value(asks.clone()).unwrap(),
            error: None,
        };
        assert_eq!(
            serde_json::to_value(&answer).unwrap(),
            json!({ "type": "preview.respond", "requestId": "r1", "ask": asks })
        );
    }

    #[test]
    fn asks_for_a_history_in_the_shape_the_sidecar_parses() {
        let history = |limit, before| {
            let command = Command::SessionHistory {
                session_id: "s1".into(),
                cwd: r"C:\work".into(),
                limit,
                before,
                until: None,
            };
            serde_json::to_value(&command).unwrap()
        };
        assert_eq!(
            history(None, None),
            json!({ "type": "session.history", "sessionId": "s1", "cwd": r"C:\work" })
        );
        assert_eq!(
            history(Some(300), Some("u9".into())),
            json!({
                "type": "session.history", "sessionId": "s1", "cwd": r"C:\work", "limit": 300, "before": "u9"
            })
        );
    }

    #[test]
    fn asks_to_rename_and_delete_in_the_shape_the_sidecar_parses() {
        let rename = Command::SessionRename {
            session_id: "s1".into(),
            title: "Login bug".into(),
        };
        assert_eq!(
            serde_json::to_value(&rename).unwrap(),
            json!({ "type": "session.rename", "sessionId": "s1", "title": "Login bug" })
        );
        let delete = Command::SessionDelete {
            session_id: "s1".into(),
        };
        assert_eq!(
            serde_json::to_value(&delete).unwrap(),
            json!({ "type": "session.delete", "sessionId": "s1" })
        );
    }

    #[test]
    fn asks_for_transcripts_in_the_shape_the_sidecar_parses() {
        let index = Command::SessionsIndex {
            sessions: vec![IndexTarget {
                session_id: "s1".into(),
                cwd: r"C:\work".into(),
            }],
        };
        assert_eq!(
            serde_json::to_value(&index).unwrap(),
            json!({ "type": "sessions.index", "sessions": [{ "sessionId": "s1", "cwd": r"C:\work" }] })
        );
    }

    #[test]
    fn saves_settings_under_the_names_the_sidecar_uses() {
        assert_eq!(wire_name(EffortLevel::XHigh), "xhigh");
    }

    #[test]
    fn reads_the_decision_the_frontend_sends() {
        let deny: PermissionDecision = serde_json::from_value(json!("deny")).unwrap();
        assert!(matches!(deny, PermissionDecision::Deny));
        assert!(serde_json::from_value::<PermissionDecision>(json!("Allow")).is_err());
    }

    #[test]
    fn reads_the_start_request_the_frontend_sends() {
        let request: StartRequest = serde_json::from_value(json!({
            "sessionId": "s1", "cwd": null, "prompt": "hi", "resume": false,
            "permissionMode": "plan", "model": "haiku", "effort": "max"
        }))
        .unwrap();
        assert!(matches!(request.effort, Some(EffortLevel::Max)));
        assert!(request.cwd.is_none());
        assert!(matches!(request.permission_mode, Some(SessionMode::Plan)));
        assert_eq!(request.model.as_deref(), Some("haiku"));

        let plain: StartRequest =
            serde_json::from_value(json!({ "sessionId": "s1", "prompt": "hi", "resume": true }))
                .unwrap();
        assert!(plain.permission_mode.is_none() && plain.model.is_none());
    }

    #[test]
    fn describes_an_exit_for_the_frontend() {
        let exited = exited_event(Some(1), Some("crashed".into()), true);
        assert_eq!(exited.kind, "sidecar.exited");
        assert_eq!(exited.v, PROTOCOL_VERSION);
        assert_eq!(
            exited.payload,
            json!({ "code": 1, "error": "crashed", "restarting": true })
        );
    }
}
