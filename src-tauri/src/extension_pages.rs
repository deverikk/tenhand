//! Serves an extension's own files to the frames it runs in, each under an unguessable address.

use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{LazyLock, Mutex, PoisonError},
};

use tauri::{
    AppHandle, Runtime, UriSchemeContext, UriSchemeResponder,
    http::{HeaderValue, Request, Response, StatusCode, header},
};

use crate::{
    artifacts::{MAX_BYTES, app_origins, decode, mime, policy, respond, token},
    extensions::running,
    skill_import::is_safe,
};

pub const SCHEME: &str = "extension";
const RUNTIME: &str = include_str!("extension_runtime.js");
const STYLE: &str = include_str!("extension_style.css");
/// Where Tenhand's own files are, next to those of the extension.
const OWN: &str = "~/";

struct Staged {
    id: String,
    folder: PathBuf,
    main: Option<String>,
}

static STAGED: LazyLock<Mutex<HashMap<String, Staged>>> = LazyLock::new(Default::default);

/// The address of a running extension's files. An earlier one stops working.
#[tauri::command(async)]
pub fn stage_extension(id: String, app: AppHandle) -> Result<String, String> {
    let (folder, manifest) = running(&app, &id)?;
    Ok(stage(id, folder, manifest.main))
}

fn stage(id: String, folder: PathBuf, main: Option<String>) -> String {
    let token = token();
    let mut all = STAGED.lock().unwrap_or_else(PoisonError::into_inner);
    all.retain(|_, staged| staged.id != id);
    all.insert(token.clone(), Staged { id, folder, main });
    token
}

/// Tenhand's script and style come first, so a page can use the one and change the other.
fn with_runtime(token: &str, page: &str) -> String {
    let own = format!(
        "<link rel=\"stylesheet\" href=\"/{token}/{OWN}tenhand.css\">\
         <script src=\"/{token}/{OWN}tenhand.js\"></script>"
    );
    let start = page.trim_start_matches('\u{feff}').trim_start();
    let after = match start.get(..9) {
        Some(doctype) if doctype.eq_ignore_ascii_case("<!doctype") => {
            start.find('>').map_or(0, |end| end + 1)
        }
        _ => 0,
    };
    format!("<!doctype html>{own}{}", &start[after..])
}

fn serve(path: &str, origin: &str, app: &[String]) -> Response<Vec<u8>> {
    let csp = policy(origin, app);
    let found = find(path);
    let mut reply = match found {
        Some((mime, body)) => respond(StatusCode::OK, mime, &csp, body),
        None => respond(StatusCode::NOT_FOUND, "text/plain", &csp, Vec::new()),
    };
    // A sandboxed page has no origin of its own, and modules and fonts ask for one.
    reply.headers_mut().insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    reply
}

fn find(path: &str) -> Option<(&'static str, Vec<u8>)> {
    let (token, name) = path.trim_start_matches('/').split_once('/')?;
    let name = decode(name)?;
    let (folder, main) = {
        let all = STAGED.lock().unwrap_or_else(PoisonError::into_inner);
        let staged = all.get(token)?;
        (staged.folder.clone(), staged.main.clone())
    };
    if let Some(own) = name.strip_prefix(OWN) {
        return match own {
            "tenhand.js" => Some((mime(own), RUNTIME.into())),
            "tenhand.css" => Some((mime(own), STYLE.into())),
            "main" => {
                let script = format!(
                    "<script type=\"module\" src=\"/{token}/{}\"></script>\
                     <script type=\"module\">dispatchEvent(new Event(\"tenhand-started\"))</script>",
                    main?
                );
                Some((mime("main.html"), with_runtime(token, &script).into()))
            }
            _ => None,
        };
    }
    if !is_safe(&name) {
        return None;
    }
    let folder = folder.canonicalize().ok()?;
    let file = folder.join(&name).canonicalize().ok()?;
    // A link inside the folder could still point elsewhere.
    if !file.starts_with(&folder) || std::fs::metadata(&file).ok()?.len() > MAX_BYTES {
        return None;
    }
    let body = std::fs::read(file).ok()?;
    let kind = mime(&name);
    if kind.starts_with("text/html") {
        let page = String::from_utf8_lossy(&body);
        return Some((kind, with_runtime(token, &page).into()));
    }
    Some((kind, body))
}

pub fn protocol<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    if ctx.webview_label() != "main" {
        responder.respond(respond(StatusCode::FORBIDDEN, "text/plain", "", Vec::new()));
        return;
    }
    let uri = request.uri();
    let origin = format!(
        "{}://{}",
        uri.scheme_str().unwrap_or(SCHEME),
        uri.authority().map_or("localhost", |a| a.as_str())
    );
    let path = uri.path().to_string();
    let app = app_origins(ctx.app_handle());
    tauri::async_runtime::spawn_blocking(move || responder.respond(serve(&path, &origin, &app)));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn serves_only_an_extensions_own_files() {
        let folder =
            std::env::temp_dir().join(format!("tenhand-extension-pages-{}", std::process::id()));
        fs::create_dir_all(folder.join("own/js")).unwrap();
        fs::write(folder.join("secret.txt"), "no").unwrap();
        fs::write(folder.join("own/list.html"), "<!DOCTYPE html>\n<html><p>hi").unwrap();
        fs::write(folder.join("own/js/a.js"), "1").unwrap();
        let token = stage(
            "acme.tickets".into(),
            folder.join("own"),
            Some("js/a.js".into()),
        );
        let app = ["http://tauri.localhost".to_string()];
        let get = |path: &str| serve(path, "http://extension.localhost", &app);
        let text = |path: &str| String::from_utf8(get(path).into_body()).unwrap();

        let page = text(&format!("/{token}/list.html"));
        assert!(page.starts_with("<!doctype html><link "), "{page}");
        assert!(page.ends_with("</script>\n<html><p>hi"), "{page}");
        assert!(text(&format!("/{token}/~/main")).contains(&format!("src=\"/{token}/js/a.js\"")));
        assert_eq!(text(&format!("/{token}/js/a.js")), "1");
        let csp = get(&format!("/{token}/js/a.js")).headers()[header::CONTENT_SECURITY_POLICY]
            .to_str()
            .unwrap()
            .to_owned();
        assert!(csp.contains("connect-src 'none'") && csp.contains("sandbox allow-scripts"));
        for path in [
            format!("/{token}/..%2Fsecret.txt"),
            format!("/{token}/js/..%2F..%2Fsecret.txt"),
            format!("/{token}/~/other"),
            "/nope/list.html".into(),
        ] {
            assert_eq!(get(&path).status(), StatusCode::NOT_FOUND, "{path}");
        }

        let next = stage("acme.tickets".into(), folder.join("own"), None);
        assert_eq!(
            get(&format!("/{token}/list.html")).status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(get(&format!("/{next}/list.html")).status(), StatusCode::OK);
        fs::remove_dir_all(folder).unwrap();
    }
}
