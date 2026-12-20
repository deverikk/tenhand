use std::io::Read;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use crate::github_auth;

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ApiError {
    SignedOut,
    NoAccess,
    Offline,
    Failed { message: String },
}

impl ApiError {
    pub fn failed(message: impl Into<String>) -> Self {
        ApiError::Failed {
            message: message.into(),
        }
    }
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(30)))
        .build()
        .into()
}

fn bearer() -> Result<String, ApiError> {
    let (token, _) = github_auth::token().ok_or(ApiError::SignedOut)?;
    Ok(format!("Bearer {token}"))
}

fn reason(error: ureq::Error) -> ApiError {
    match error {
        ureq::Error::StatusCode(401) => ApiError::SignedOut,
        ureq::Error::StatusCode(403 | 404) => ApiError::NoAccess,
        ureq::Error::StatusCode(code) => ApiError::failed(format!("GitHub answered {code}.")),
        _ => ApiError::Offline,
    }
}

/// A REST path such as `repos/a/b/pulls/1`, read as JSON.
pub fn get(path: &str) -> Result<Value, ApiError> {
    agent()
        .get(&format!("https://api.github.com/{path}"))
        .header("Authorization", &bearer()?)
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "Tenhand")
        .call()
        .map_err(reason)?
        .body_mut()
        .read_json()
        .map_err(|error| ApiError::failed(error.to_string()))
}

/// A file's bytes, or None when GitHub has no file there. Stops reading past `limit`.
pub fn get_raw(path: &str, limit: usize) -> Result<Option<Vec<u8>>, ApiError> {
    let reply = agent()
        .get(&format!("https://api.github.com/{path}"))
        .header("Authorization", &bearer()?)
        .header("Accept", "application/vnd.github.raw")
        .header("User-Agent", "Tenhand")
        .call();
    let mut reply = match reply {
        Err(ureq::Error::StatusCode(404)) => return Ok(None),
        other => other.map_err(reason)?,
    };
    let mut bytes = Vec::new();
    reply
        .body_mut()
        .as_reader()
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| ApiError::failed(error.to_string()))?;
    Ok(Some(bytes))
}

/// A REST call that changes something and answers with no body worth reading.
pub fn post(path: &str) -> Result<(), ApiError> {
    agent()
        .post(&format!("https://api.github.com/{path}"))
        .header("Authorization", &bearer()?)
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "Tenhand")
        .send_empty()
        .map_err(reason)?;
    Ok(())
}

pub fn graphql(query: &str, variables: Value) -> Result<Value, ApiError> {
    agent()
        .post("https://api.github.com/graphql")
        .header("Authorization", &bearer()?)
        .header("User-Agent", "Tenhand")
        .send_json(serde_json::json!({ "query": query, "variables": variables }))
        .map_err(reason)?
        .body_mut()
        .read_json()
        .map_err(|error| ApiError::failed(error.to_string()))
}

pub async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, ApiError> + Send + 'static,
) -> Result<T, ApiError> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| ApiError::failed(error.to_string()))?
}
