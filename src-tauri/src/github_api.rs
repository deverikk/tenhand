use std::collections::HashMap;
use std::io::Read;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;
use ureq::http::HeaderMap;

use crate::github_accounts::{self, Access};

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ApiError {
    SignedOut,
    NoAccess,
    Offline,
    /// GitHub asked us to wait until this time, in milliseconds since 1970.
    RateLimited {
        until: u64,
    },
    Failed {
        message: String,
    },
}

impl ApiError {
    pub fn failed(message: impl Into<String>) -> Self {
        ApiError::Failed {
            message: message.into(),
        }
    }
}

type Kept = HashMap<(String, String), (String, Value)>;

/// Answers kept by sign-in and URL with their ETag: GitHub doesn't count a "not modified" reply
/// against the limit.
static KEPT: LazyLock<Mutex<Kept>> = LazyLock::new(Default::default);
const KEEP_AT_MOST: usize = 256;

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(30)))
        .http_status_as_error(false)
        .build()
        .into()
}

fn bearer() -> Result<String, ApiError> {
    let (token, _) = github_accounts::token().ok_or(ApiError::SignedOut)?;
    Ok(format!("Bearer {token}"))
}

fn reason(_: ureq::Error) -> ApiError {
    ApiError::Offline
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as u64)
}

fn header<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|value| value.to_str().ok())
}

/// GitHub's "slow down": out of requests until the reset time, or told to retry after a while.
pub fn limited(status: u16, headers: &HeaderMap, now: u64) -> Option<ApiError> {
    if status != 403 && status != 429 {
        return None;
    }
    if let Some(seconds) =
        header(headers, "retry-after").and_then(|value| value.parse::<u64>().ok())
    {
        return Some(ApiError::RateLimited {
            until: now + seconds * 1000,
        });
    }
    if header(headers, "x-ratelimit-remaining") == Some("0") {
        let reset =
            header(headers, "x-ratelimit-reset").and_then(|value| value.parse::<u64>().ok());
        return Some(ApiError::RateLimited {
            until: reset.map_or(now + 60_000, |seconds| seconds * 1000),
        });
    }
    None
}

fn status_error(status: u16) -> ApiError {
    match status {
        401 => ApiError::SignedOut,
        403 | 404 => ApiError::NoAccess,
        _ => ApiError::failed(format!("GitHub answered {status}.")),
    }
}

/// A REST path such as `repos/a/b/pulls/1`, read as JSON.
pub fn get(path: &str) -> Result<Value, ApiError> {
    get_fresh(path).map(|(value, _)| value)
}

/// Like `get`, and also whether the answer changed since the copy kept from last time.
pub fn get_fresh(path: &str) -> Result<(Value, bool), ApiError> {
    let url = format!("https://api.github.com/{path}");
    let bearer = bearer()?;
    let key = (bearer.clone(), url.clone());
    let kept = KEPT.lock().unwrap().get(&key).cloned();
    let mut request = agent()
        .get(&url)
        .header("Authorization", &bearer)
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "Tenhand");
    if let Some((etag, _)) = &kept {
        request = request.header("If-None-Match", etag);
    }
    let mut reply = request.call().map_err(reason)?;
    let status = reply.status().as_u16();
    if status == 304
        && let Some((_, value)) = kept
    {
        return Ok((value, false));
    }
    if let Some(error) = limited(status, reply.headers(), now_ms()) {
        return Err(error);
    }
    if status >= 400 {
        return Err(status_error(status));
    }
    let etag = header(reply.headers(), "etag").map(str::to_owned);
    let value: Value = reply
        .body_mut()
        .read_json()
        .map_err(|error| ApiError::failed(error.to_string()))?;
    if let Some(etag) = etag {
        let mut kept = KEPT.lock().unwrap();
        if kept.len() >= KEEP_AT_MOST {
            kept.clear();
        }
        kept.insert(key, (etag, value.clone()));
    }
    Ok((value, true))
}

/// A file's bytes, or None when GitHub has no file there. Stops reading past `limit`.
pub fn get_raw(path: &str, limit: usize) -> Result<Option<Vec<u8>>, ApiError> {
    let mut reply = agent()
        .get(&format!("https://api.github.com/{path}"))
        .header("Authorization", &bearer()?)
        .header("Accept", "application/vnd.github.raw")
        .header("User-Agent", "Tenhand")
        .call()
        .map_err(reason)?;
    let status = reply.status().as_u16();
    if status == 404 {
        return Ok(None);
    }
    if let Some(error) = limited(status, reply.headers(), now_ms()) {
        return Err(error);
    }
    if status >= 400 {
        return Err(status_error(status));
    }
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
    let reply = agent()
        .post(&format!("https://api.github.com/{path}"))
        .header("Authorization", &bearer()?)
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "Tenhand")
        .send_empty()
        .map_err(reason)?;
    let status = reply.status().as_u16();
    if let Some(error) = limited(status, reply.headers(), now_ms()) {
        return Err(error);
    }
    if status >= 400 {
        return Err(status_error(status));
    }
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
    let agent = agent();
    let mut reply = match method {
        "PUT" => agent
            .put(&url)
            .header("Authorization", &bearer)
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "Tenhand")
            .send_json(body.unwrap_or(Value::Null)),
        "PATCH" => agent
            .patch(&url)
            .header("Authorization", &bearer)
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "Tenhand")
            .send_json(body.unwrap_or(Value::Null)),
        "DELETE" => {
            let request = agent
                .delete(&url)
                .header("Authorization", &bearer)
                .header("Accept", "application/vnd.github+json")
                .header("User-Agent", "Tenhand");
            match body {
                Some(body) => request.force_send_body().send_json(body),
                None => request.call(),
            }
        }
        _ => agent
            .post(&url)
            .header("Authorization", &bearer)
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "Tenhand")
            .send_json(body.unwrap_or(Value::Null)),
    }
    .map_err(reason)?;
    let status = reply.status().as_u16();
    if let Some(error) = limited(status, reply.headers(), now_ms()) {
        return Err(error);
    }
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
    let mut reply = agent()
        .post("https://api.github.com/graphql")
        .header("Authorization", &bearer()?)
        .header("User-Agent", "Tenhand")
        .send_json(serde_json::json!({ "query": query, "variables": variables }))
        .map_err(reason)?;
    let status = reply.status().as_u16();
    let now = now_ms();
    if let Some(error) = limited(status, reply.headers(), now) {
        return Err(error);
    }
    if status >= 400 {
        return Err(status_error(status));
    }
    let reset =
        header(reply.headers(), "x-ratelimit-reset").and_then(|value| value.parse::<u64>().ok());
    let read: Value = reply
        .body_mut()
        .read_json()
        .map_err(|error| ApiError::failed(error.to_string()))?;
    if read["errors"][0]["type"] == "RATE_LIMITED" {
        return Err(ApiError::RateLimited {
            until: reset.map_or(now + 60_000, |seconds| seconds * 1000),
        });
    }
    Ok(read)
}

/// What an account may do with a repository.
pub fn access(token: &str, repo: &str) -> Result<Access, ApiError> {
    let mut reply = agent()
        .get(&format!("https://api.github.com/repos/{repo}"))
        .header("Authorization", &format!("Bearer {token}"))
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "Tenhand")
        .call()
        .map_err(reason)?;
    let status = reply.status().as_u16();
    if let Some(error) = limited(status, reply.headers(), now_ms()) {
        return Err(error);
    }
    match status {
        403 | 404 => Ok(Access::None),
        400.. => Err(status_error(status)),
        _ => {
            let found: Value = reply
                .body_mut()
                .read_json()
                .map_err(|error| ApiError::failed(error.to_string()))?;
            let write = found["permissions"]["push"] == true;
            Ok(if write { Access::Write } else { Access::Read })
        }
    }
}

/// Runs calls to GitHub off the main thread, as the account this repository uses.
pub async fn blocking<T: Send + 'static>(
    repo: String,
    work: impl FnOnce() -> Result<T, ApiError> + Send + 'static,
) -> Result<T, ApiError> {
    tauri::async_runtime::spawn_blocking(move || github_accounts::for_repo(&repo, work))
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

    #[test]
    fn reads_githubs_slow_down() {
        let headers = |pairs: &[(&'static str, &'static str)]| {
            let mut map = HeaderMap::new();
            for (name, value) in pairs {
                map.insert(*name, value.parse().unwrap());
            }
            map
        };
        let out = headers(&[
            ("x-ratelimit-remaining", "0"),
            ("x-ratelimit-reset", "1800000000"),
        ]);
        assert_eq!(
            limited(403, &out, 5),
            Some(ApiError::RateLimited {
                until: 1_800_000_000_000
            })
        );
        assert_eq!(
            limited(429, &headers(&[("retry-after", "30")]), 1_000),
            Some(ApiError::RateLimited { until: 31_000 })
        );
        assert_eq!(
            limited(403, &headers(&[("x-ratelimit-remaining", "12")]), 5),
            None
        );
        assert_eq!(limited(200, &out, 5), None);
        assert_eq!(
            serde_json::to_value(ApiError::RateLimited { until: 9 }).unwrap(),
            json!({ "kind": "rateLimited", "until": 9 })
        );
    }
}
