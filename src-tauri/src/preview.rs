use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, Url, WebviewUrl};
use tauri_plugin_opener::OpenerExt;

const PROFILE: &str = "preview-profile";

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PreviewEvent {
    Loading { url: String },
    Loaded { url: String },
    Blocked { url: String },
}

/// Where the pane is, in physical pixels of the window.
#[derive(Clone, Copy, Deserialize)]
pub struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

fn label(id: &str) -> String {
    let safe: String = id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    format!("preview-{safe}")
}

/// A preview may show any web page except Tenhand's own: a page on the app's origin would count as
/// the app and get its commands.
fn allowed(url: &Url, app_origin: Option<&Url>) -> bool {
    if url.as_str() == "about:blank" {
        return true;
    }
    if !matches!(url.scheme(), "http" | "https") {
        return false;
    }
    let host = url.host_str().unwrap_or_default();
    if host.ends_with(".localhost") {
        return false;
    }
    app_origin.is_none_or(|app| app.origin() != url.origin())
}

fn place(webview: &tauri::Webview, bounds: Bounds) -> tauri::Result<()> {
    webview.set_position(PhysicalPosition::new(bounds.x, bounds.y))?;
    webview.set_size(PhysicalSize::new(
        bounds.width.max(1.0),
        bounds.height.max(1.0),
    ))?;
    webview.show()
}

fn parse(url: &str) -> Result<Url, String> {
    Url::parse(url).map_err(|error| format!("{url} is not an address: {error}"))
}

// Async: creating a webview from a synchronous command deadlocks on Windows.
#[tauri::command]
pub async fn open_preview(
    app: AppHandle,
    id: String,
    url: String,
    bounds: Bounds,
    on_event: Channel<PreviewEvent>,
) -> Result<(), String> {
    let url = parse(&url)?;
    let app_origin = app.config().build.dev_url.clone();
    if !allowed(&url, app_origin.as_ref()) {
        let _ = on_event.send(PreviewEvent::Blocked {
            url: url.to_string(),
        });
        return Ok(());
    }
    let label = label(&id);
    if let Some(webview) = app.get_webview(&label) {
        webview.navigate(url).map_err(|e| e.to_string())?;
        return place(&webview, bounds).map_err(|e| e.to_string());
    }

    let window = app.get_window("main").ok_or("The main window is gone")?;
    let profile = app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join(PROFILE);
    let navigation_events = on_event.clone();
    let opener = app.clone();
    let builder = WebviewBuilder::new(&label, WebviewUrl::External(url))
        .data_directory(profile)
        .focused(false)
        .on_navigation(move |url| {
            let ok = allowed(url, app_origin.as_ref());
            if !ok {
                let _ = navigation_events.send(PreviewEvent::Blocked {
                    url: url.to_string(),
                });
            }
            ok
        })
        .on_new_window(move |url, _| {
            if matches!(url.scheme(), "http" | "https") {
                let _ = opener.opener().open_url(url.as_str(), None::<&str>);
            }
            NewWindowResponse::Deny
        })
        .on_page_load(move |_, payload| {
            let url = payload.url().to_string();
            let _ = on_event.send(match payload.event() {
                PageLoadEvent::Started => PreviewEvent::Loading { url },
                PageLoadEvent::Finished => PreviewEvent::Loaded { url },
            });
        });
    window
        .add_child(
            builder,
            PhysicalPosition::new(bounds.x, bounds.y),
            PhysicalSize::new(bounds.width.max(1.0), bounds.height.max(1.0)),
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Moves the preview over its pane, or hides it when `bounds` is `None`.
#[tauri::command]
pub fn place_preview(app: AppHandle, id: String, bounds: Option<Bounds>) -> Result<(), String> {
    let Some(webview) = app.get_webview(&label(&id)) else {
        return Ok(());
    };
    match bounds {
        Some(bounds) => place(&webview, bounds),
        None => webview.hide(),
    }
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn close_preview(app: AppHandle, id: String) -> Result<(), String> {
    match app.get_webview(&label(&id)) {
        Some(webview) => webview.close().map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    #[test]
    fn previews_web_pages_but_never_the_app() {
        let app = url("http://localhost:1420");
        assert!(allowed(&url("http://localhost:5174/board"), Some(&app)));
        assert!(allowed(&url("https://vite.dev/guide/"), Some(&app)));
        assert!(allowed(&url("about:blank"), Some(&app)));
        assert!(!allowed(&url("http://localhost:1420/"), Some(&app)));
        assert!(!allowed(&url("http://tauri.localhost/"), None));
        assert!(!allowed(&url("http://ipc.localhost/"), None));
        assert!(!allowed(&url("tauri://localhost/"), None));
        assert!(!allowed(&url("file:///C:/Windows/win.ini"), None));
    }

    #[test]
    fn labels_are_safe_for_tauri() {
        assert_eq!(label("3f2a-91/x y"), "preview-3f2a-91_x_y");
    }
}
