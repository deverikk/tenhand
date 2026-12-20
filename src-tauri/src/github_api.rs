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

/// GitHub's own words for a refused change, such as "Pull Request is not mergeable".
fn refusal(status: u16, body: &Value) -> ApiError {
    match (status, body["message"].as_str()) {
        (401, _) => ApiError::SignedOut,
        (404, _) => ApiError::NoAccess,
        (_, Some(message)) => ApiError::failed(message),
        (403, None) => ApiError::NoAccess,
        _ => ApiError::failed(format!("GitHub answered {status}.")),
    }
}

/// A REST call that changes something, keeping GitHub's message when it refuses.
pub fn send(method: &str, path: &str, body: Option<Value>) -> Result<Value, ApiError> {
    let url = format!("https://api.github.com/{path}");
    let bearer = bearer()?;
    let headers = |builder: ureq::RequestBuilder<ureq::typestate::WithBody>| {
        builder
            .config()
            .http_status_as_error(false)
            .build()
            .header("Authorization", &bearer)
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "Tenhand")
    };
    let agent = agent();
    let mut reply = match method {
        "PUT" => headers(agent.put(&url)).send_json(body.unwrap_or(Value::Null)),
        "DELETE" => agent
            .delete(&url)
            .config()
            .http_status_as_error(false)
            .build()
            .header("Authorization", &bearer)
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "Tenhand")
            .call(),
        _ => headers(agent.post(&url)).send_json(body.unwrap_or(Value::Null)),
    }
    .map_err(reason)?;
    let status = reply.status().as_u16();
    let read: Value = reply.body_mut().read_json().unwrap_or(Value::Null);
    if status >= 400 {
        return Err(refusal(status, &read));
    }
    Ok(read)
}

/// GitHub's first GraphQL error, if it refused.
pub fn graphql_error(reply: &Value) -> Option<ApiError> {
    let first = &reply["errors"][0];
    if first.is_null() {
        return None;
    }
    Some(match (first["type"].as_str(), first["message"].as_str()) {
        (Some("NOT_FOUND" | "FORBIDDEN"), _) => ApiError::NoAccess,
        (_, Some(message)) => ApiError::failed(message),
        _ => ApiError::failed("GitHub refused."),
    })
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn refusals_keep_githubs_words() {
        let said = json!({ "message": "Pull Request is not mergeable" });
        assert_eq!(
            refusal(405, &said),
            ApiError::failed("Pull Request is not mergeable")
        );
        assert_eq!(refusal(401, &said), ApiError::SignedOut);
        assert_eq!(refusal(404, &said), ApiError::NoAccess);
        assert_eq!(refusal(403, &Value::Null), ApiError::NoAccess);
        assert_eq!(
            refusal(502, &Value::Null),
            ApiError::failed("GitHub answered 502.")
        );
    }
}
