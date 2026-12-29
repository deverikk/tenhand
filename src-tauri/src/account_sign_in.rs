//! Signing in and out of Claude accounts, all done by Claude Code. What it prints is never logged:
//! it names the account.

use std::{
    collections::HashMap,
    process::Command,
    sync::{
        Mutex, PoisonError,
        mpsc::{Sender, channel},
    },
    thread,
    time::Duration,
};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::{AppHandle, Manager, State, ipc::Channel};

use crate::{
    account_folder,
    accounts::{self, Account, MAIN},
    claude_settings,
    db::Database,
    readiness, sidecar,
    stoppable::{Commands, End, Input, Pipe},
};

const SIGN_IN_LIMIT: Duration = Duration::from_secs(15 * 60);
const SIGN_OUT_LIMIT: Duration = Duration::from_secs(30);

/// The sign-ins going on now, with where to send the code each may ask for.
#[derive(Default)]
pub struct SignIns(Mutex<HashMap<String, Sender<String>>>);

impl SignIns {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Sender<String>>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// What Claude Code last said about an account. Kept, as it says nothing once a sign-in has ended.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Details {
    email: Option<String>,
    name: Option<String>,
    org: Option<String>,
    org_id: Option<String>,
    role: Option<String>,
    plan: Option<String>,
    method: Option<String>,
    /// Signed in with a plan, but something else is used instead.
    overruled: bool,
    login_ends: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    id: String,
    in_use: bool,
    signed_in: Option<bool>,
    sessions: i64,
    folder: String,
    #[serde(flatten)]
    details: Details,
}

struct Row {
    id: String,
    in_use: bool,
    signed_in: Option<bool>,
    details: Details,
    sessions: i64,
}

fn rows(connection: &Connection) -> rusqlite::Result<Vec<Row>> {
    connection
        .prepare(
            "SELECT id, in_use, signed_in, details,
                    (SELECT count(*) FROM sessions WHERE coalesce(account, 'main') = accounts.id AND NOT imported)
             FROM accounts ORDER BY id <> 'main', added_at, rowid",
        )?
        .query_map([], |row| {
            let details: String = row.get(3)?;
            Ok(Row {
                id: row.get(0)?,
                in_use: row.get(1)?,
                signed_in: row.get(2)?,
                details: serde_json::from_str(&details).unwrap_or_default(),
                sessions: row.get(4)?,
            })
        })?
        .collect()
}

fn failed(error: impl std::fmt::Display) -> String {
    format!("Couldn't change your Claude accounts: {error}")
}

#[tauri::command(async)]
pub fn claude_accounts(app: AppHandle, database: State<'_, Database>) -> Result<Vec<View>, String> {
    let main = accounts::main_folder(&app)?.config;
    let root = accounts::root(&app)?;
    let rows = rows(&database.lock())
        .map_err(|error| format!("Couldn't read your Claude accounts: {error}"))?;
    let view = |row: Row| {
        let folder = if row.id == MAIN {
            main.clone()
        } else {
            root.join(&row.id)
        };
        View {
            id: row.id,
            in_use: row.in_use,
            signed_in: row.signed_in,
            sessions: row.sessions,
            folder: folder.display().to_string(),
            details: row.details,
        }
    };
    Ok(rows.into_iter().map(view).collect())
}

/// What `auth status` says, with the name and role from the account's state file.
fn details_in(said: &str, state: &Map<String, Value>) -> Option<(bool, Details)> {
    let said: Map<String, Value> = serde_json::from_str(said).ok()?;
    let signed_in = said.get("loggedIn")?.as_bool()?;
    let text = |from: Option<&Value>, key: &str| {
        let text = from?.get(key)?.as_str()?.trim();
        (!text.is_empty()).then(|| text.to_owned())
    };
    let status = Value::Object(said);
    let status = Some(&status);
    let about = state.get("oauthAccount");
    let method = text(status, "authMethod");
    let has_plan = status.and_then(|status| status["storedClaudeAiLogin"].as_bool());
    Some((
        signed_in,
        Details {
            email: text(status, "email"),
            name: text(about, "displayName").or_else(|| text(about, "fullName")),
            org: text(status, "orgName"),
            org_id: text(status, "orgId"),
            role: text(about, "organizationRole"),
            plan: text(status, "subscriptionType"),
            overruled: has_plan == Some(true) && method.as_deref() != Some("claude.ai"),
            method,
            login_ends: text(status, "loginExpiresAt"),
        },
    ))
}

fn ask(app: &AppHandle, account: &Account) -> Option<(bool, Details)> {
    let home = app.path().home_dir().ok()?;
    let said = readiness::auth_status(&app.state::<Commands>(), &home, account)?;
    let state = match &account.folder {
        Some(folder) => folder.join(".claude.json"),
        None => accounts::main_folder(app).ok()?.state,
    };
    details_in(&said, &claude_settings::read(&state).unwrap_or_default())
}

/// Gives back whether anything is different now.
fn keep(
    connection: &Connection,
    id: &str,
    signed_in: bool,
    details: &Details,
) -> rusqlite::Result<bool> {
    // Someone signed out keeps the name they had.
    let details =
        signed_in.then(|| serde_json::to_string(details).expect("details are plain text"));
    let changed = connection.execute(
        "UPDATE accounts SET signed_in = ?2, details = coalesce(?3, details)
         WHERE id = ?1 AND (signed_in IS NOT ?2 OR details <> coalesce(?3, details))",
        params![id, signed_in, details],
    )?;
    Ok(changed > 0)
}

/// Asks Claude Code about these accounts, or all of them. Gives back those it said nothing about.
#[tauri::command]
pub async fn check_claude_accounts(
    ids: Option<Vec<String>>,
    app: AppHandle,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let ids = match ids {
            Some(ids) => ids,
            None => accounts::known_ids(&app.state::<Database>().lock())
                .map_err(failed)?
                .into_iter()
                .collect(),
        };
        let answers: Vec<_> = thread::scope(|scope| {
            let asking: Vec<_> = ids
                .iter()
                .map(|id| scope.spawn(|| ask(&app, &accounts::ready(&app, id).ok()?)))
                .collect();
            asking
                .into_iter()
                .map(|one| one.join().ok().flatten())
                .collect()
        });
        let (mut silent, mut changed) = (Vec::new(), false);
        for (id, answer) in ids.into_iter().zip(answers) {
            match answer {
                Some((signed_in, details)) => {
                    let connection = app.state::<Database>();
                    changed |=
                        keep(&connection.lock(), &id, signed_in, &details).map_err(failed)?;
                }
                None => silent.push(id),
            }
        }
        if changed {
            sidecar::accounts_changed(&app);
        }
        Ok(silent)
    })
    .await
    .map_err(failed)?
}

/// New sessions start with it from here on.
#[tauri::command(async)]
pub fn use_claude_account(
    id: String,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<(), String> {
    switch(&database.lock(), &id)?;
    sidecar::accounts_changed(&app);
    Ok(())
}

fn switch(connection: &Connection, id: &str) -> Result<(), String> {
    let known = accounts::known_ids(connection).map_err(failed)?;
    if !known.contains(id) {
        return Err("This account isn't here anymore.".into());
    }
    connection
        .execute("UPDATE accounts SET in_use = id = ?1", [id])
        .map(drop)
        .map_err(failed)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignIn {
    /// Names this sign-in, for its code and for stopping it.
    id: String,
    /// Nothing for a new account.
    account: Option<String>,
    /// Pays for what it uses instead of having a plan.
    console: bool,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct SignedIn {
    account: String,
    /// It was here already, so nothing was added.
    known: bool,
}

/// Ends when you're done in the browser. The link comes first, in case it didn't open.
#[tauri::command]
pub async fn sign_in_claude(
    request: SignIn,
    on_link: Channel<String>,
    app: AppHandle,
) -> Result<SignedIn, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let id = match &request.account {
            Some(id) => id.clone(),
            None => app
                .state::<Database>()
                .lock()
                .query_row("SELECT lower(hex(randomblob(8)))", [], |row| row.get(0))
                .map_err(failed)?,
        };
        let account = accounts::ready(&app, &id)?;
        let done = sign_in(&app, &request, &account, |link| {
            let _ = on_link.send(link);
        })
        .and_then(|()| {
            ask(&app, &account)
                .filter(|(signed_in, _)| *signed_in)
                .ok_or_else(|| "Claude Code didn't say who signed in. Try again.".into())
        });
        let result = done.and_then(|(_, details)| {
            let is_new = request.account.is_none();
            settle(&app.state::<Database>().lock(), &id, is_new, &details).map_err(failed)
        });
        let added = result.as_ref().is_ok_and(|done| done.account == id);
        if request.account.is_none() && !added {
            if result.is_ok() {
                let _ = run_logout(&app, &account);
            }
            drop_folder(&account);
        }
        sidecar::accounts_changed(&app);
        result
    })
    .await
    .map_err(failed)?
}

fn sign_in(
    app: &AppHandle,
    request: &SignIn,
    account: &Account,
    on_link: impl Fn(String),
) -> Result<(), String> {
    let email = request.account.as_ref().and_then(|id| {
        let details: String = app
            .state::<Database>()
            .lock()
            .query_row("SELECT details FROM accounts WHERE id = ?1", [id], |row| {
                row.get(0)
            })
            .ok()?;
        serde_json::from_str::<Details>(&details).ok()?.email
    });
    let mut command = claude(app, account)?;
    command.args(["auth", "login"]).arg(if request.console {
        "--console"
    } else {
        "--claudeai"
    });
    if let Some(email) = email {
        command.args(["--email", &email]);
    }
    let (code, codes) = channel();
    let logins = app.state::<SignIns>();
    logins.lock().insert(request.id.clone(), code);
    let said = Mutex::new(Vec::new());
    let linked = Mutex::new(false);
    let end = app.state::<Commands>().run_fed(
        &request.id,
        command,
        Some(SIGN_IN_LIMIT),
        Input::Lines(codes),
        |pipe, line| {
            let mut linked = linked.lock().unwrap();
            if pipe == Pipe::Errors {
                said.lock().unwrap().push(line);
            } else if !*linked && let Some(link) = link_in(&line) {
                *linked = true;
                on_link(link);
            }
        },
    );
    logins.lock().remove(&request.id);
    match end? {
        End::Exited { code: 0 } => Ok(()),
        End::Exited { .. } => Err(reason_in(&said.into_inner().unwrap())),
        End::Stopped => Err("canceled".into()),
        End::TimedOut => Err("Nobody signed in for 15 minutes, so it stopped.".into()),
    }
}

fn link_in(line: &str) -> Option<String> {
    let link = line.trim();
    (link.starts_with("https://") && !link.contains(char::is_whitespace)).then(|| link.to_owned())
}

fn reason_in(said: &[String]) -> String {
    let mut lines = said.iter().map(|line| line.trim());
    lines
        .rfind(|line| !line.is_empty())
        .map_or_else(|| "Signing in didn't work.".into(), str::to_owned)
}

/// For a link opened in another browser, whose page shows a code in place of coming back.
#[tauri::command]
pub fn send_sign_in_code(
    id: String,
    code: String,
    logins: State<'_, SignIns>,
) -> Result<(), String> {
    let code = code.trim();
    if code.is_empty() || code.contains(char::is_whitespace) {
        return Err("That isn't the whole code.".into());
    }
    let sent = logins
        .lock()
        .get(&id)
        .map(|codes| codes.send(format!("{code}\n")));
    match sent {
        Some(Ok(())) => Ok(()),
        _ => Err("This sign-in has ended. Start again.".into()),
    }
}

/// Saves who signed in, unless a new sign-in turns out to be an account that is here already.
fn settle(
    connection: &Connection,
    id: &str,
    is_new: bool,
    details: &Details,
) -> rusqlite::Result<SignedIn> {
    if !is_new {
        keep(connection, id, true, details)?;
        return Ok(SignedIn {
            account: id.into(),
            known: false,
        });
    }
    let same = rows(connection)?.into_iter().find(|row| {
        details.email.is_some()
            && row.details.email == details.email
            && row.details.org_id == details.org_id
    });
    match same {
        Some(row) if row.signed_in != Some(false) => {
            return Ok(SignedIn {
                account: row.id,
                known: true,
            });
        }
        // The new sign-in takes the place of the one that ended. The old folder goes at the next start.
        Some(row) if row.id != MAIN => {
            connection.execute("UPDATE accounts SET id = ?2 WHERE id = ?1", [&row.id, id])?;
            connection.execute(
                "UPDATE sessions SET account = ?2 WHERE account = ?1",
                [&row.id, id],
            )?;
        }
        _ => {
            connection.execute("INSERT INTO accounts (id) VALUES (?1)", [id])?;
        }
    }
    keep(connection, id, true, details)?;
    Ok(SignedIn {
        account: id.into(),
        known: false,
    })
}

fn claude(app: &AppHandle, account: &Account) -> Result<Command, String> {
    let home = app.path().home_dir().map_err(failed)?;
    let program = readiness::claude_program().ok_or("Claude Code isn't installed.")?;
    Ok(readiness::quiet_command(&program, &home, account))
}

fn run_logout(app: &AppHandle, account: &Account) -> Result<(), String> {
    let mut command = claude(app, account)?;
    command.args(["auth", "logout"]);
    let id = format!("sign-out-{}", account.id);
    let commands = app.state::<Commands>();
    match commands.run(&id, command, Some(SIGN_OUT_LIMIT), drop)? {
        End::Exited { code: 0 } => Ok(()),
        _ => Err("Claude Code couldn't sign out of this account.".into()),
    }
}

fn drop_folder(account: &Account) {
    if let Some(folder) = &account.folder
        && let Err(error) = account_folder::delete(folder)
    {
        // The next start tries again.
        log_error!("[accounts] could not delete a folder: {error}");
    }
}

fn refuse_while_working(connection: &Connection, id: &str) -> Result<(), String> {
    let working = connection
        .query_row(
            "SELECT 1 FROM sessions
             WHERE coalesce(account, 'main') = ?1 AND outcome IS NULL AND NOT imported",
            [id],
            |_| Ok(()),
        )
        .optional()
        .map_err(failed)?;
    match working {
        Some(()) => Err("A session is working with this account. Stop it first.".into()),
        None => Ok(()),
    }
}

#[tauri::command(async)]
pub fn sign_out_claude(
    id: String,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<(), String> {
    refuse_while_working(&database.lock(), &id)?;
    run_logout(&app, &accounts::ready(&app, &id)?)?;
    keep(&database.lock(), &id, false, &Details::default()).map_err(failed)?;
    sidecar::accounts_changed(&app);
    Ok(())
}

/// Its sessions go on with the account in use.
#[tauri::command(async)]
pub fn remove_claude_account(
    id: String,
    app: AppHandle,
    database: State<'_, Database>,
) -> Result<(), String> {
    if id == MAIN {
        return Err(
            "Claude Code uses this account by itself, so it can only be signed out.".into(),
        );
    }
    refuse_while_working(&database.lock(), &id)?;
    let account = accounts::ready(&app, &id)?;
    if let Err(error) = run_logout(&app, &account) {
        log_error!("[accounts] {error}");
    }
    forget(&mut database.lock(), &id).map_err(failed)?;
    drop_folder(&account);
    sidecar::accounts_changed(&app);
    sidecar::sessions_changed(&app);
    Ok(())
}

fn forget(connection: &mut Connection, id: &str) -> rusqlite::Result<()> {
    let change = connection.transaction()?;
    change.execute("DELETE FROM accounts WHERE id = ?1", [id])?;
    let next = accounts::in_use_id(&change)?;
    change.execute("UPDATE accounts SET in_use = id = ?1", [&next])?;
    change.execute(
        "UPDATE sessions SET account = ?2 WHERE account = ?1",
        [id, &next],
    )?;
    change.commit()
}

/// The account of every session that has run.
#[tauri::command(async)]
pub fn claude_session_accounts(
    database: State<'_, Database>,
) -> Result<HashMap<String, String>, String> {
    session_accounts(&database.lock())
        .map_err(|error| format!("Couldn't read your sessions' accounts: {error}"))
}

fn session_accounts(connection: &Connection) -> rusqlite::Result<HashMap<String, String>> {
    connection
        .prepare("SELECT id, coalesce(account, 'main') FROM sessions")?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect()
}

/// Counts from the session's next message on.
#[tauri::command(async)]
pub fn set_session_account(
    session_id: String,
    account: String,
    database: State<'_, Database>,
) -> Result<(), String> {
    move_session(&database.lock(), &session_id, &account)
}

fn move_session(connection: &Connection, session: &str, account: &str) -> Result<(), String> {
    let moved = connection
        .execute(
            "UPDATE sessions SET account = ?2
             WHERE id = ?1 AND (outcome IS NOT NULL OR imported)
               AND EXISTS (SELECT 1 FROM accounts WHERE id = ?2)",
            [session, account],
        )
        .map_err(failed)?;
    match moved {
        0 => Err("The account can only change while the session isn't working.".into()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use serde_json::json;

    fn details(email: &str, org: &str) -> Details {
        Details {
            email: Some(email.into()),
            org_id: Some(org.into()),
            ..Details::default()
        }
    }

    fn session(connection: &Connection, id: &str, account: Option<&str>, outcome: Option<&str>) {
        connection
            .execute(
                "INSERT INTO sessions (id, account, outcome, created_at, updated_at)
                 VALUES (?1, ?2, ?3, 0, 0)",
                params![id, account, outcome],
            )
            .unwrap();
    }

    fn account_of(connection: &Connection, session: &str) -> Option<String> {
        connection
            .query_row(
                "SELECT account FROM sessions WHERE id = ?1",
                [session],
                |row| row.get(0),
            )
            .unwrap()
    }

    #[test]
    fn reads_who_is_signed_in() {
        let said = json!({
            "loggedIn": true, "authMethod": "claude.ai", "email": "sam@example.com",
            "orgId": "o1", "orgName": "Acme", "subscriptionType": "team",
            "storedClaudeAiLogin": true, "loginExpiresAt": "2027-01-05T15:00:20.193Z",
        });
        let state =
            json!({ "oauthAccount": { "displayName": "Sam", "organizationRole": "admin" } });
        let state = state.as_object().unwrap();
        let (signed_in, details) = details_in(&said.to_string(), state).unwrap();
        assert!(signed_in && !details.overruled);
        assert_eq!(details.name.as_deref(), Some("Sam"));
        assert_eq!(details.plan.as_deref(), Some("team"));
        assert_eq!(
            details.login_ends.as_deref(),
            Some("2027-01-05T15:00:20.193Z")
        );

        let keyed =
            json!({ "loggedIn": true, "authMethod": "api_key", "storedClaudeAiLogin": true });
        assert!(
            details_in(&keyed.to_string(), state).unwrap().1.overruled,
            "a key is used in place of the plan"
        );
        assert_eq!(details_in("error: unknown command", state), None);
    }

    #[test]
    fn an_account_signed_out_keeps_its_name() {
        let connection = db::in_memory();
        let sam = details("sam@example.com", "o1");
        assert!(keep(&connection, MAIN, true, &sam).unwrap());
        assert!(!keep(&connection, MAIN, true, &sam).unwrap());
        assert!(keep(&connection, MAIN, false, &Details::default()).unwrap());
        let row = &rows(&connection).unwrap()[0];
        assert_eq!(row.signed_in, Some(false));
        assert_eq!(row.details, sam);
    }

    #[test]
    fn the_same_account_isnt_added_twice() {
        let connection = db::in_memory();
        keep(&connection, MAIN, true, &details("sam@example.com", "o1")).unwrap();
        let add =
            |id: &str, email, org| settle(&connection, id, true, &details(email, org)).unwrap();
        assert_eq!(
            add("a", "sam@example.com", "o1"),
            SignedIn {
                account: MAIN.into(),
                known: true
            }
        );
        // One person can have a plan in more than one organization.
        assert!(!add("b", "sam@example.com", "o2").known);
        assert_eq!(rows(&connection).unwrap().len(), 2);

        session(&connection, "of-b", Some("b"), Some("completed"));
        keep(&connection, "b", false, &Details::default()).unwrap();
        assert!(!add("c", "sam@example.com", "o2").known);
        assert_eq!(account_of(&connection, "of-b").as_deref(), Some("c"));
        assert_eq!(rows(&connection).unwrap().len(), 2);
    }

    #[test]
    fn removing_an_account_hands_its_sessions_to_the_one_in_use() {
        let mut connection = db::in_memory();
        for id in ["a", "b"] {
            settle(&connection, id, true, &details(id, "o")).unwrap();
        }
        session(&connection, "of-a", Some("a"), Some("completed"));
        session(&connection, "of-b", Some("b"), Some("completed"));
        switch(&connection, "b").unwrap();
        forget(&mut connection, "a").unwrap();
        assert_eq!(account_of(&connection, "of-a").as_deref(), Some("b"));

        forget(&mut connection, "b").unwrap();
        assert_eq!(account_of(&connection, "of-b").as_deref(), Some(MAIN));
        assert_eq!(accounts::in_use_id(&connection).unwrap(), MAIN);
        assert!(switch(&connection, "a").is_err());
    }

    #[test]
    fn a_working_session_holds_on_to_its_account() {
        let connection = db::in_memory();
        settle(&connection, "a", true, &details("a", "o")).unwrap();
        session(&connection, "works", None, None);
        session(&connection, "done", None, Some("completed"));
        assert!(refuse_while_working(&connection, MAIN).is_err());
        assert!(refuse_while_working(&connection, "a").is_ok());
        assert!(move_session(&connection, "works", "a").is_err());
        assert!(move_session(&connection, "done", "gone").is_err());
        move_session(&connection, "done", "a").unwrap();
        assert_eq!(account_of(&connection, "done").as_deref(), Some("a"));
    }

    #[test]
    fn finds_the_link_and_the_reason() {
        assert_eq!(
            link_in("https://claude.ai/oauth?x=1").as_deref(),
            Some("https://claude.ai/oauth?x=1")
        );
        assert_eq!(link_in("If the browser didn't open, visit:"), None);
        assert_eq!(
            reason_in(&["a".into(), "Couldn't log in".into(), " ".into()]),
            "Couldn't log in"
        );
        assert_eq!(reason_in(&[]), "Signing in didn't work.");
    }
}
