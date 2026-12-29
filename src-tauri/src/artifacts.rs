use serde::Serialize;
use std::collections::HashMap;
use std::hash::{BuildHasher, RandomState};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::http::{Request, Response as HttpResponse, StatusCode, header};
use tauri::ipc::Response;
use tauri::{AppHandle, Runtime, UriSchemeContext, UriSchemeResponder};

use crate::artifact_versions;

const FOLDER: &str = ".artifacts";
pub(crate) const MAX_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactFile {
    name: String,
    size: u64,
    modified: u64,
}

pub(crate) fn folder(cwd: &str) -> PathBuf {
    Path::new(cwd).join(FOLDER)
}

/// The file `name` in the artifacts folder, refusing anything that would reach outside it.
pub(crate) fn resolve(cwd: &str, name: &str) -> Result<PathBuf, String> {
    let plain = !name.is_empty()
        && !name.starts_with('.')
        && !name.contains(['/', '\\', ':'])
        && name != "..";
    if !plain {
        return Err(format!("{name} is not a file in {FOLDER}"));
    }
    let dir = folder(cwd).canonicalize().map_err(|e| e.to_string())?;
    let path = dir.join(name).canonicalize().map_err(|e| e.to_string())?;
    // A link inside the folder could still point elsewhere.
    if !path.starts_with(&dir) {
        return Err(format!("{name} points outside {FOLDER}"));
    }
    Ok(path)
}

/// The files in the session's `.artifacts` folder, newest first. No folder means no artifacts.
#[tauri::command]
pub async fn list_artifacts(cwd: String) -> Result<Vec<ArtifactFile>, String> {
    files_in(&cwd)
}

pub(crate) fn names(cwd: &str) -> Result<Vec<String>, String> {
    Ok(files_in(cwd)?.into_iter().map(|file| file.name).collect())
}

fn files_in(cwd: &str) -> Result<Vec<ArtifactFile>, String> {
    let entries = match std::fs::read_dir(folder(cwd)) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
    };
    let mut files: Vec<ArtifactFile> = entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let meta = entry.metadata().ok()?;
            if name.starts_with('.') || !meta.is_file() {
                return None;
            }
            let modified = meta
                .modified()
                .ok()?
                .duration_since(UNIX_EPOCH)
                .ok()?
                .as_millis() as u64;
            Some(ArtifactFile {
                name,
                size: meta.len(),
                modified,
            })
        })
        .collect();
    files.sort_by(|a, b| {
        b.modified
            .cmp(&a.modified)
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(files)
}

#[tauri::command]
pub async fn read_artifact(
    cwd: String,
    name: String,
    version: Option<i64>,
    app: AppHandle,
) -> Result<Response, String> {
    if let Some(version) = version {
        return artifact_versions::content(&app, &cwd, &name, version).map(Response::new);
    }
    let path = resolve(&cwd, &name)?;
    let size = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
    if size > MAX_BYTES {
        return Err(format!(
            "{name} is larger than {} MB",
            MAX_BYTES / 1024 / 1024
        ));
    }
    std::fs::read(&path)
        .map(Response::new)
        .map_err(|e| e.to_string())
}

/// The scheme HTML artifacts are served from, so each page gets an origin of its own.
pub const SCHEME: &str = "artifact";

/// Folders the app has asked to show pages from, by an unguessable token.
static FOLDERS: LazyLock<Mutex<HashMap<String, PathBuf>>> = LazyLock::new(Default::default);

pub(crate) fn token() -> String {
    let seed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let part = |n: u8| RandomState::new().hash_one((seed, n));
    format!("{:016x}{:016x}", part(0), part(1))
}

/// Lets the artifact protocol serve pages from this session's `.artifacts` folder.
#[tauri::command]
pub fn stage_artifacts(cwd: String) -> String {
    let mut folders = FOLDERS.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((token, _)) = folders
        .iter()
        .find(|(_, dir)| dir.as_os_str() == cwd.as_str())
    {
        return token.clone();
    }
    let token = token();
    folders.insert(token.clone(), PathBuf::from(cwd));
    token
}

pub(crate) fn decode(segment: &str) -> Option<String> {
    let bytes = segment.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

pub(crate) fn mime(name: &str) -> &'static str {
    let ext = name
        .rsplit_once('.')
        .map_or("", |(_, ext)| ext)
        .to_ascii_lowercase();
    match ext.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        _ => "text/plain; charset=utf-8",
    }
}

/// The page's own files load; nothing else does: no network, no frames, no forms, and only
/// Tenhand may embed it. The `sandbox` directive keeps it sandboxed even if opened directly.
pub(crate) fn policy(origin: &str, app: &[String]) -> String {
    let own = format!("'self' {origin} data: blob:");
    format!(
        "default-src 'none'; script-src {own} 'unsafe-inline' 'unsafe-eval'; \
         style-src {own} 'unsafe-inline'; img-src {own}; font-src {own}; media-src {own}; \
         worker-src blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; \
         form-action 'none'; base-uri 'none'; frame-ancestors {}; sandbox allow-scripts",
        app.join(" ")
    )
}

pub(crate) fn respond(
    status: StatusCode,
    mime: &str,
    csp: &str,
    body: Vec<u8>,
) -> HttpResponse<Vec<u8>> {
    HttpResponse::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_SECURITY_POLICY, csp)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::REFERRER_POLICY, "no-referrer")
        .header(header::CACHE_CONTROL, "no-store")
        .body(body)
        .unwrap_or_default()
}

/// What the pane adds to a page's address: the version to show, and whether it is being compared.
#[derive(Debug, Default, PartialEq)]
struct Wanted {
    version: Option<i64>,
    compare: bool,
}

fn wanted(query: &str) -> Wanted {
    let mut wanted = Wanted::default();
    for part in query.split('&') {
        match part.split_once('=') {
            Some(("version", id)) => wanted.version = id.parse().ok(),
            None if part == "compare" => wanted.compare = true,
            _ => {}
        }
    }
    wanted
}

/// Lets two pages side by side scroll together and show what is new.
const COMPARE: &str = include_str!("artifact_compare.js");

/// An empty page that runs the component the pane hands it, under the same policy as any other.
const REACT: &str = include_str!("artifact_react.html");

fn is_component(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    name.ends_with(".tsx") || name.ends_with(".jsx")
}

fn is_page(name: &str) -> bool {
    mime(name).starts_with("text/html")
}

fn serve(
    path: &str,
    query: &str,
    origin: &str,
    app: &[String],
    kept: impl Fn(&str, &str, i64) -> Option<Vec<u8>>,
) -> HttpResponse<Vec<u8>> {
    let csp = policy(origin, app);
    let missing = || respond(StatusCode::NOT_FOUND, "text/plain", &csp, Vec::new());
    let Some((token, name)) = path.trim_start_matches('/').split_once('/') else {
        return missing();
    };
    let cwd = FOLDERS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(token)
        .cloned();
    let (Some(cwd), Some(name)) = (cwd, decode(name)) else {
        return missing();
    };
    let cwd = cwd.to_string_lossy();
    if is_component(&name) {
        return respond(
            StatusCode::OK,
            "text/html; charset=utf-8",
            &csp,
            REACT.into(),
        );
    }
    let wanted = wanted(query);
    let body = match wanted.version {
        Some(version) => kept(&cwd, &name, version),
        None => resolve(&cwd, &name)
            .ok()
            .filter(|file| std::fs::metadata(file).is_ok_and(|meta| meta.len() <= MAX_BYTES))
            .and_then(|file| std::fs::read(file).ok()),
    };
    let Some(mut body) = body else {
        return missing();
    };
    if wanted.compare && is_page(&name) {
        body.extend_from_slice(format!("\n<script>{COMPARE}</script>").as_bytes());
    }
    respond(StatusCode::OK, mime(&name), &csp, body)
}

/// Where Tenhand's own pages come from, which alone may embed these.
pub(crate) fn app_origins<R: Runtime>(app: &AppHandle<R>) -> Vec<String> {
    let mut origins = vec![
        "http://tauri.localhost".to_string(),
        "https://tauri.localhost".to_string(),
        "tauri://localhost".to_string(),
    ];
    if let Some(dev) = &app.config().build.dev_url {
        origins.push(dev.origin().ascii_serialization());
    }
    origins
}

/// Serves staged artifact pages to the app's own webview only; the preview never gets them.
pub fn protocol<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let uri = request.uri();
    let origin = format!(
        "{}://{}",
        uri.scheme_str().unwrap_or(SCHEME),
        uri.authority().map_or("localhost", |a| a.as_str())
    );
    let path = uri.path().to_string();
    let query = uri.query().unwrap_or_default().to_string();
    if ctx.webview_label() != "main" && !crate::own_windows::is_own(ctx.webview_label()) {
        responder.respond(respond(StatusCode::FORBIDDEN, "text/plain", "", Vec::new()));
        return;
    }
    let app = app_origins(ctx.app_handle());
    let handle = ctx.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let kept = |cwd: &str, name: &str, version: i64| {
            artifact_versions::content(&handle, cwd, name, version).ok()
        };
        responder.respond(serve(&path, &query, &origin, &app, kept));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(test: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("tenhand-artifacts-{test}-{}", std::process::id()));
        std::fs::create_dir_all(dir.join(FOLDER)).unwrap();
        std::fs::write(dir.join(FOLDER).join("notes.md"), "# hi").unwrap();
        std::fs::write(dir.join("secret.txt"), "no").unwrap();
        dir
    }

    #[test]
    fn reads_only_files_inside_the_folder() {
        let dir = scratch("read");
        let cwd = dir.to_string_lossy().to_string();
        assert!(resolve(&cwd, "notes.md").is_ok());
        for name in [
            "../secret.txt",
            "..",
            "",
            ".hidden",
            "sub/notes.md",
            "C:\\Windows\\win.ini",
        ] {
            assert!(resolve(&cwd, name).is_err(), "{name} should be refused");
        }
        let listed = tauri::async_runtime::block_on(list_artifacts(cwd)).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].name, "notes.md");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn serves_staged_pages_with_a_strict_policy() {
        let dir = scratch("serve");
        std::fs::write(dir.join(FOLDER).join("my page.html"), "<p>hi</p>").unwrap();
        let token = stage_artifacts(dir.to_string_lossy().to_string());
        assert_eq!(token, stage_artifacts(dir.to_string_lossy().to_string()));
        let app = ["http://tauri.localhost".to_string()];
        let kept = |_: &str, name: &str, version: i64| {
            (name == "my page.html" && version == 7).then(|| b"<p>old</p>".to_vec())
        };
        let get =
            |path: &str, query: &str| serve(path, query, "http://artifact.localhost", &app, kept);
        let path = format!("/{token}/my%20page.html");
        let page = get(&path, "v=12-0");
        assert_eq!(page.status(), StatusCode::OK);
        assert_eq!(page.body(), b"<p>hi</p>");
        assert_eq!(get(&path, "version=7&v=1").body(), b"<p>old</p>");
        assert_eq!(get(&path, "version=8").status(), StatusCode::NOT_FOUND);
        let compared = get(&path, "version=7&compare");
        assert!(compared.body().starts_with(b"<p>old</p>\n<script>"));
        assert_eq!(
            compared.headers()[header::CONTENT_SECURITY_POLICY],
            page.headers()[header::CONTENT_SECURITY_POLICY]
        );
        let component = get(&format!("/{token}/Usage.tsx"), "v=1");
        assert_eq!(component.body(), REACT.as_bytes());
        assert_eq!(
            component.headers()[header::CONTENT_SECURITY_POLICY],
            page.headers()[header::CONTENT_SECURITY_POLICY]
        );
        let csp = page.headers()[header::CONTENT_SECURITY_POLICY]
            .to_str()
            .unwrap();
        for part in [
            "connect-src 'none'",
            "frame-ancestors http://tauri.localhost",
            "sandbox allow-scripts",
        ] {
            assert!(csp.contains(part), "{csp} lacks {part}");
        }
        for path in [
            format!("/{token}/..%2Fsecret.txt"),
            format!("/{token}/missing.html"),
            "/not-a-token/my%20page.html".to_string(),
            format!("/{token}"),
        ] {
            assert_eq!(get(&path, "").status(), StatusCode::NOT_FOUND, "{path}");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn no_folder_is_no_artifacts() {
        let missing = std::env::temp_dir().join("tenhand-artifacts-missing-folder");
        assert!(
            tauri::async_runtime::block_on(list_artifacts(missing.to_string_lossy().to_string()))
                .unwrap()
                .is_empty()
        );
    }
}
