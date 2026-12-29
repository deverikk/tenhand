use std::process::Command;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;

use crate::github_accounts;

/// Tenhand's GitHub OAuth App, with device flow enabled. Not a secret.
const CLIENT_ID: &str = "";
const SCOPES: &str = "repo read:org workflow";
const KEYRING_SERVICE: &str = "Tenhand";

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    /// Signed in through Tenhand, kept in Credential Manager.
    Tenhand,
    /// Borrowed from the gh command's own sign-in.
    Gh,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// Whether anyone is signed in.
    pub account: Option<String>,
    pub device_flow: bool,
    /// Why no account could be used, when a token was found but GitHub refused it.
    pub reason: Option<String>,
}

fn entry(login: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, &format!("github/{login}"))
        .map_err(|error| error.to_string())
}

pub fn stored_token(login: &str) -> Option<String> {
    entry(login).ok()?.get_password().ok()
}

pub fn store_token(login: &str, token: &str) -> Result<(), String> {
    entry(login)?
        .set_password(token)
        .map_err(|error| error.to_string())
}

pub fn forget_token(login: &str) -> Result<(), String> {
    match entry(login)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

fn gh(args: &[&str]) -> std::io::Result<std::process::Output> {
    let mut command = Command::new("gh");
    command.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command.output()
}

/// The sign-in gh keeps for an account, or for the one it uses when none is named.
pub fn gh_token(login: Option<&str>) -> Option<String> {
    let mut args = vec!["auth", "token", "--hostname", "github.com"];
    args.extend(login.into_iter().flat_map(|login| ["--user", login]));
    let output = gh(&args).ok()?;
    let token = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (output.status.success() && !token.is_empty()).then_some(token)
}

/// Signs an account out of gh, which the terminal uses too.
pub fn gh_sign_out(login: &str) -> Result<(), String> {
    let args = [
        "auth",
        "logout",
        "--hostname",
        "github.com",
        "--user",
        login,
    ];
    let output = gh(&args).map_err(|error| format!("Couldn't run gh: {error}"))?;
    if output.status.success() {
        return Ok(());
    }
    Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(20)))
        .build()
        .into()
}

pub fn whoami(token: &str) -> Result<(String, Option<String>), String> {
    let user: Value = agent()
        .get("https://api.github.com/user")
        .header("Authorization", &format!("Bearer {token}"))
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "Tenhand")
        .call()
        .map_err(|error| match error {
            ureq::Error::StatusCode(401) => "GitHub no longer accepts this sign-in.".to_string(),
            ureq::Error::StatusCode(code) => format!("GitHub answered {code}."),
            _ => "Couldn't reach GitHub.".to_string(),
        })?
        .body_mut()
        .read_json()
        .map_err(|error| error.to_string())?;
    let login = user["login"].as_str().ok_or("GitHub sent no login.")?;
    Ok((login.to_string(), user["name"].as_str().map(str::to_string)))
}

fn status() -> Status {
    let device_flow = !CLIENT_ID.is_empty();
    let Some((token, _)) = github_accounts::token() else {
        return Status {
            account: None,
            device_flow,
            reason: None,
        };
    };
    match whoami(&token) {
        Ok((login, _)) => Status {
            account: Some(login),
            device_flow,
            reason: None,
        },
        Err(reason) => Status {
            account: None,
            device_flow,
            reason: Some(reason),
        },
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCode {
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
}

struct Pending {
    device_code: String,
    interval: u64,
    expires_at: Instant,
}

#[derive(Default)]
pub struct DeviceFlow {
    pending: Mutex<Option<Pending>>,
    cancelled: AtomicBool,
}

fn post_form(url: &str, form: &[(&str, &str)]) -> Result<Value, String> {
    agent()
        .post(url)
        .header("Accept", "application/json")
        .header("User-Agent", "Tenhand")
        .send_form(form.iter().copied())
        .map_err(|_| "Couldn't reach GitHub.".to_string())?
        .body_mut()
        .read_json()
        .map_err(|error| error.to_string())
}

fn start(flow: &DeviceFlow) -> Result<DeviceCode, String> {
    if CLIENT_ID.is_empty() {
        return Err("Signing in from Tenhand isn't set up in this build. Sign in with gh auth login instead.".into());
    }
    let reply = post_form(
        "https://github.com/login/device/code",
        &[("client_id", CLIENT_ID), ("scope", SCOPES)],
    )?;
    let field = |name: &str| reply[name].as_str().map(str::to_string);
    let (Some(device_code), Some(user_code), Some(verification_uri)) = (
        field("device_code"),
        field("user_code"),
        field("verification_uri"),
    ) else {
        return Err(describe(&reply));
    };
    let expires_in = reply["expires_in"].as_u64().unwrap_or(900);
    flow.cancelled.store(false, Ordering::SeqCst);
    *flow.pending.lock().unwrap() = Some(Pending {
        device_code,
        interval: reply["interval"].as_u64().unwrap_or(5),
        expires_at: Instant::now() + Duration::from_secs(expires_in),
    });
    Ok(DeviceCode {
        user_code,
        verification_uri,
        expires_in,
    })
}

fn describe(reply: &Value) -> String {
    match reply["error"].as_str() {
        Some("expired_token") => "The code expired. Start again for a new one.".into(),
        Some("access_denied") => "Sign-in was cancelled on GitHub.".into(),
        _ => reply["error_description"]
            .as_str()
            .unwrap_or("GitHub didn't accept the sign-in.")
            .to_string(),
    }
}

enum Poll {
    Done(String),
    Wait { slower: bool },
    Failed(String),
}

fn poll_reply(reply: &Value) -> Poll {
    if let Some(token) = reply["access_token"].as_str() {
        return Poll::Done(token.to_string());
    }
    match reply["error"].as_str() {
        Some("authorization_pending") => Poll::Wait { slower: false },
        Some("slow_down") => Poll::Wait { slower: true },
        _ => Poll::Failed(describe(reply)),
    }
}

fn wait(flow: &DeviceFlow) -> Result<Status, String> {
    let Some(Pending {
        device_code,
        mut interval,
        expires_at,
    }) = flow.pending.lock().unwrap().take()
    else {
        return Err("No sign-in is waiting.".into());
    };
    loop {
        // Sleep in short slices so a cancel is noticed quickly.
        let until = Instant::now() + Duration::from_secs(interval);
        while Instant::now() < until {
            if flow.cancelled.load(Ordering::SeqCst) {
                return Err("cancelled".into());
            }
            std::thread::sleep(Duration::from_millis(200));
        }
        if Instant::now() > expires_at {
            return Err(describe(&serde_json::json!({ "error": "expired_token" })));
        }
        let reply = post_form(
            "https://github.com/login/oauth/access_token",
            &[
                ("client_id", CLIENT_ID),
                ("device_code", &device_code),
                ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
            ],
        )?;
        match poll_reply(&reply) {
            Poll::Done(token) => {
                let (login, _) = whoami(&token)?;
                github_accounts::add(&login, &token)?;
                return Ok(status());
            }
            Poll::Wait { slower } => interval += if slower { 5 } else { 0 },
            Poll::Failed(reason) => return Err(reason),
        }
    }
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn github_status() -> Result<Status, String> {
    blocking(status).await
}

#[tauri::command]
pub async fn github_device_start(app: tauri::AppHandle) -> Result<DeviceCode, String> {
    use tauri::Manager;
    blocking(move || start(&app.state::<DeviceFlow>())).await?
}

#[tauri::command]
pub async fn github_device_wait(app: tauri::AppHandle) -> Result<Status, String> {
    use tauri::Manager;
    blocking(move || wait(&app.state::<DeviceFlow>())).await?
}

#[tauri::command]
pub fn github_device_cancel(flow: tauri::State<DeviceFlow>) {
    flow.cancelled.store(true, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_each_poll_reply() {
        assert!(
            matches!(poll_reply(&json!({ "access_token": "gho_x" })), Poll::Done(t) if t == "gho_x")
        );
        assert!(matches!(
            poll_reply(&json!({ "error": "authorization_pending" })),
            Poll::Wait { slower: false }
        ));
        assert!(matches!(
            poll_reply(&json!({ "error": "slow_down" })),
            Poll::Wait { slower: true }
        ));
        assert!(matches!(
            poll_reply(&json!({ "error": "access_denied" })),
            Poll::Failed(reason) if reason == "Sign-in was cancelled on GitHub."
        ));
    }

    #[test]
    fn explains_unknown_errors_with_githubs_words() {
        assert_eq!(
            describe(
                &json!({ "error": "unsupported_grant_type", "error_description": "Bad grant." })
            ),
            "Bad grant."
        );
        assert_eq!(describe(&json!({})), "GitHub didn't accept the sign-in.");
    }
}
