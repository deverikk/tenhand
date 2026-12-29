//! Requests an extension makes. Tenhand sends them, so an extension reaches only the addresses you
//! allowed and never sees the keys you gave it.

use std::{collections::BTreeMap, io::Read, sync::LazyLock, time::Duration};

use base64::{Engine, engine::general_purpose::STANDARD};
use regex::{Captures, Regex};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Url};
use ureq::{
    http,
    tls::{RootCerts, TlsConfig},
};

use crate::{
    extension_manifest::network,
    extensions::{may, running},
};

const KEYRING_SERVICE: &str = "Tenhand extension";
const MAX_REPLY: u64 = 20 * 1024 * 1024;
const MAX_HOPS: usize = 5;
const OWN_HEADERS: [&str; 5] = [
    "host",
    "content-length",
    "transfer-encoding",
    "connection",
    "proxy-authorization",
];

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ask {
    url: String,
    #[serde(default)]
    method: Option<String>,
    #[serde(default)]
    headers: BTreeMap<String, String>,
    #[serde(default)]
    body: Option<String>,
    /// The body is base64.
    #[serde(default)]
    binary: bool,
    #[serde(default)]
    auth: Option<Auth>,
}

/// Signs a request with a key: as a password when there is a user, or as a token.
#[derive(Debug, Deserialize)]
pub struct Auth {
    key: String,
    #[serde(default)]
    user: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Reply {
    status: u16,
    headers: BTreeMap<String, String>,
    body: String,
    /// The body is base64, because it isn't text.
    binary: bool,
}

#[tauri::command(async)]
pub fn extension_fetch(id: String, ask: Ask, app: AppHandle) -> Result<Reply, String> {
    let (_, manifest) = running(&app, &id)?;
    let key = |name: &str| {
        if !manifest.has_key(name) {
            return Err(format!("It has no setting \"{name}\" of the type key."));
        }
        entry(&id, name)?
            .get_password()
            .map_err(|_| format!("The key \"{name}\" isn't set yet."))
    };
    send(&ask, |origin| may(&app, &id, &network(origin)), key)
}

fn send(
    ask: &Ask,
    may_reach: impl Fn(&str) -> Result<(), String>,
    key: impl Fn(&str) -> Result<String, String>,
) -> Result<Reply, String> {
    let mut url = Url::parse(&ask.url).map_err(|_| format!("{} isn't an address.", ask.url))?;
    let origin = url.origin().ascii_serialization();
    may_reach(&origin)?;
    let method = ask.method.as_deref().unwrap_or("GET").to_uppercase();
    let method = http::Method::from_bytes(method.as_bytes())
        .map_err(|_| format!("There is no method {method}."))?;
    let body = match &ask.body {
        Some(body) if ask.binary => STANDARD
            .decode(body)
            .map_err(|_| "The body isn't base64.".to_owned())?,
        Some(body) => with_keys(body, &key)?.into_bytes(),
        None => Vec::new(),
    };
    let mut headers = Vec::new();
    for (name, value) in &ask.headers {
        if OWN_HEADERS.contains(&name.to_lowercase().as_str()) {
            return Err(format!("The header {name} can't be set."));
        }
        headers.push((name.clone(), with_keys(value, &key)?));
    }
    if let Some(auth) = &ask.auth {
        let key = key(&auth.key)?;
        let value = match &auth.user {
            Some(user) => format!("Basic {}", STANDARD.encode(format!("{user}:{key}"))),
            None => format!("Bearer {key}"),
        };
        headers.push(("Authorization".into(), value));
    }
    if !ask
        .headers
        .keys()
        .any(|name| name.eq_ignore_ascii_case("user-agent"))
    {
        headers.push(("User-Agent".into(), "Tenhand".into()));
    }
    let follows = matches!(method, http::Method::GET | http::Method::HEAD);
    for _ in 0..MAX_HOPS {
        let mut request = http::Request::builder().method(&method).uri(url.as_str());
        for (name, value) in &headers {
            request = request.header(name, value);
        }
        let wrong = |error: http::Error| format!("The request can't be sent: {error}");
        let sent = if ask.body.is_some() {
            AGENT.run(request.body(body.as_slice()).map_err(wrong)?)
        } else {
            AGENT.run(request.body(()).map_err(wrong)?)
        };
        let host = url.host_str().unwrap_or_default().to_owned();
        let mut reply = sent.map_err(|error| format!("Couldn't reach {host}: {error}"))?;
        let status = reply.status().as_u16();
        let to = reply
            .headers()
            .get("location")
            .and_then(|to| to.to_str().ok())
            .and_then(|to| url.join(to).ok());
        if let (301..=308, Some(to), true) = (status, to, follows) {
            // The key was given for this address only.
            let next = to.origin().ascii_serialization();
            if next != origin {
                return Err(format!(
                    "{host} sent the request on to {next}. Ask that address instead."
                ));
            }
            url = to;
            continue;
        }
        let headers = reply
            .headers()
            .iter()
            .filter_map(|(name, value)| Some((name.to_string(), value.to_str().ok()?.to_owned())))
            .collect();
        let mut bytes = Vec::new();
        reply
            .body_mut()
            .as_reader()
            .take(MAX_REPLY + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| format!("The answer from {host} broke off: {error}"))?;
        if bytes.len() as u64 > MAX_REPLY {
            return Err(format!("The answer from {host} is larger than 20 MB."));
        }
        let (body, binary) = match String::from_utf8(bytes) {
            Ok(text) => (text, false),
            Err(error) => (STANDARD.encode(error.as_bytes()), true),
        };
        return Ok(Reply {
            status,
            headers,
            body,
            binary,
        });
    }
    Err("It was sent on too many times.".into())
}

static AGENT: LazyLock<ureq::Agent> = LazyLock::new(|| {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(60)))
        .http_status_as_error(false)
        .max_redirects(0)
        .max_redirects_will_error(false)
        .allow_non_standard_methods(true)
        // The addresses inside a company are often signed by a certificate only Windows knows.
        .tls_config(
            TlsConfig::builder()
                .root_certs(RootCerts::PlatformVerifier)
                .build(),
        )
        .build()
        .into()
});

/// Puts keys in place of `{{key:name}}`.
fn with_keys(text: &str, key: impl Fn(&str) -> Result<String, String>) -> Result<String, String> {
    static PLACE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"\{\{key:([\w-]+)\}\}").expect("a valid pattern"));
    let mut missing = None;
    let filled = PLACE.replace_all(text, |found: &Captures| match key(&found[1]) {
        Ok(key) => key,
        Err(error) => {
            missing = Some(error);
            String::new()
        }
    });
    match missing {
        Some(error) => Err(error),
        None => Ok(filled.into_owned()),
    }
}

fn entry(id: &str, key: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, &format!("{id}|{key}")).map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn extension_keys(id: String, names: Vec<String>) -> Vec<String> {
    let set = |name: &String| entry(&id, name).is_ok_and(|entry| entry.get_password().is_ok());
    names.into_iter().filter(set).collect()
}

#[tauri::command(async)]
pub fn save_extension_key(id: String, name: String, value: Option<String>) -> Result<(), String> {
    let entry = entry(&id, &name)?;
    match value {
        Some(value) => entry
            .set_password(value.trim())
            .map_err(|error| match error {
                keyring::Error::TooLong(..) => "It's too long for Windows to keep.".to_owned(),
                error => format!("Windows couldn't keep it: {error}"),
            }),
        None => match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(format!("Windows couldn't remove it: {error}")),
        },
    }
}

pub fn forget_keys<'a>(id: &str, names: impl Iterator<Item = &'a String>) {
    for name in names {
        let _ = entry(id, name).map(|entry| entry.delete_credential());
    }
}

#[cfg(test)]
mod tests {
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
        thread,
    };

    use super::*;

    fn server(replies: Vec<String>) -> (String, thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let asked = thread::spawn(move || {
            let answer = |reply: String| {
                let (mut stream, _) = listener.accept().unwrap();
                let mut lines = BufReader::new(stream.try_clone().unwrap()).lines();
                let head: Vec<String> = lines
                    .by_ref()
                    .map(Result::unwrap)
                    .take_while(|line| !line.is_empty())
                    .collect();
                stream.write_all(reply.as_bytes()).unwrap();
                head.join("\n")
            };
            replies.into_iter().map(answer).collect()
        });
        (origin, asked)
    }

    fn ask(url: String) -> Ask {
        Ask {
            url,
            method: None,
            headers: BTreeMap::from([("X-Token".into(), "a {{key:token}} b".into())]),
            body: None,
            binary: false,
            auth: Some(Auth {
                key: "token".into(),
                user: Some("me".into()),
            }),
        }
    }

    fn key(name: &str) -> Result<String, String> {
        match name {
            "token" => Ok("s3cret".into()),
            _ => Err("missing".into()),
        }
    }

    const FOUND: &str = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nhi";

    #[test]
    fn puts_the_key_in_and_follows_within_an_address() {
        let on =
            "HTTP/1.1 302 Found\r\nLocation: /b\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        let (origin, asked) = server(vec![on.into(), FOUND.into()]);
        let reply = send(&ask(format!("{origin}/a")), |_| Ok(()), key).unwrap();
        assert_eq!((reply.status, reply.body.as_str()), (200, "hi"));
        let asked = asked.join().unwrap();
        assert!(asked[1].starts_with("GET /b "));
        for head in &asked {
            let head = head.to_lowercase();
            assert!(head.contains("x-token: a s3cret b"), "{head}");
            assert!(head.contains("authorization: basic bwu6cznjcmv0"), "{head}");
        }
    }

    #[test]
    fn a_key_never_goes_on_to_another_address() {
        let on = "HTTP/1.1 302 Found\r\nLocation: http://localhost:1/b\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        let (origin, asked) = server(vec![on.into()]);
        let error = send(&ask(origin), |_| Ok(()), key).unwrap_err();
        assert!(error.contains("http://localhost:1"), "{error}");
        asked.join().unwrap();
    }

    #[test]
    fn asks_nothing_of_an_address_that_isnt_allowed() {
        let refuse = |origin: &str| Err(format!("not {origin}"));
        let error = send(&ask("http://127.0.0.1:1/a".into()), refuse, key).unwrap_err();
        assert_eq!(error, "not http://127.0.0.1:1");
        // What stands before an @ is a name, not the address.
        let error = send(
            &ask("https://good.example@evil.example/".into()),
            refuse,
            key,
        );
        assert_eq!(error.unwrap_err(), "not https://evil.example");
    }

    #[test]
    fn a_missing_key_stops_the_request() {
        let mut wrong = ask("http://127.0.0.1:1/a".into());
        wrong.headers.insert("X".into(), "{{key:other}}".into());
        assert_eq!(send(&wrong, |_| Ok(()), key).unwrap_err(), "missing");
    }
}
