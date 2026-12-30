use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, State, Url, WebviewUrl};

use crate::page_problems::{Answered, Problem, Watcher};
use crate::preview_sites::origin_of;

const PROFILE: &str = "preview-profile";
#[cfg_attr(not(windows), allow(dead_code))]
const MOVED: &str =
    "The page went to another site meanwhile. Use the preview again to see where it is.";

/// What follows each preview's page, by webview label.
#[derive(Default)]
pub struct Watchers(Mutex<HashMap<String, Arc<Mutex<Watcher>>>>);

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PreviewEvent {
    Loading {
        url: String,
    },
    Loaded {
        url: String,
    },
    Blocked {
        url: String,
    },
    /// The address shown changed, by a load or by the page's own script.
    History {
        url: String,
        back: bool,
        forward: bool,
    },
    /// Nothing answered at the address.
    Failed {
        url: String,
    },
    /// The page wanted a window of its own.
    Window {
        url: String,
    },
    /// The user clicked or typed in the page themselves.
    User,
    /// The user pointed at a part of the page, or left without. Any script on the page can send this too.
    Picked {
        payload: String,
    },
    Problem {
        problem: Problem,
    },
}

/// What Claude may do to a preview over the DevTools protocol: look, read, click and type.
const DRIVE_METHODS: [&str; 11] = [
    "Input.dispatchTouchEvent",
    "Page.captureScreenshot",
    "Runtime.evaluate",
    "Input.dispatchMouseEvent",
    "Input.dispatchKeyEvent",
    "Input.insertText",
    "Page.getFrameTree",
    "Page.createIsolatedWorld",
    "Runtime.callFunctionOn",
    "DOM.describeNode",
    "Emulation.setFocusEmulationEnabled",
];

/// Tells the app about the user's own clicks and keys; input Tenhand sends while driving is skipped.
const USER_INPUT_SCRIPT: &str = r#"(() => {
  if (window.__tenhandWatching) return;
  window.__tenhandWatching = true;
  const tell = (e) => {
    if (!e.isTrusted || window.__tenhandDriving) return;
    try { __tenhandUser(e.type); } catch {}
  };
  addEventListener("pointerdown", tell, true);
  addEventListener("keydown", tell, true);
})();"#;

const USER_BINDING: &str = "__tenhandUser";
const PICK_BINDING: &str = "__tenhandPick";
const MOST_PICKED: usize = 100_000;

/// What a script in the page told the app, from the event's parameters.
#[cfg_attr(not(windows), allow(dead_code))]
fn told(params: &str) -> Option<PreviewEvent> {
    let params: serde_json::Value = serde_json::from_str(params).ok()?;
    match params["name"].as_str()? {
        USER_BINDING => Some(PreviewEvent::User),
        PICK_BINDING => {
            let payload = params["payload"].as_str()?;
            (payload.len() <= MOST_PICKED).then(|| PreviewEvent::Picked {
                payload: payload.into(),
            })
        }
        _ => None,
    }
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
    let history_events = on_event.clone();
    let window_events = on_event.clone();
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
                let _ = window_events.send(PreviewEvent::Window {
                    url: url.to_string(),
                });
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
    let webview = window
        .add_child(
            builder,
            PhysicalPosition::new(bounds.x, bounds.y),
            PhysicalSize::new(bounds.width.max(1.0), bounds.height.max(1.0)),
        )
        .map_err(|e| e.to_string())?;
    let watcher = Arc::new(Mutex::new(Watcher::new()));
    let watchers = app.state::<Watchers>();
    watchers.0.lock().unwrap().insert(label, watcher.clone());
    #[cfg(windows)]
    webview
        .with_webview(move |platform| native::watch(&platform, history_events, watcher))
        .map_err(|e| e.to_string())?;
    #[cfg(not(windows))]
    drop((webview, history_events, watcher));
    Ok(())
}

/// Back, forward, reload, stop or devtools.
#[tauri::command]
pub fn preview_action(app: AppHandle, id: String, action: String) -> Result<(), String> {
    let webview = app
        .get_webview(&label(&id))
        .ok_or("The preview is closed")?;
    #[cfg(windows)]
    {
        let action =
            native::Action::parse(&action).ok_or(format!("Unknown preview action {action}"))?;
        webview
            .with_webview(move |platform| native::act(&platform, action))
            .map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = (webview, action);
        Err("The preview's controls need Windows".into())
    }
}

/// Zooms the page, and makes it look like a phone (user agent and touch) when `phone` is set.
#[tauri::command]
pub fn preview_emulate(app: AppHandle, id: String, zoom: f64, phone: bool) -> Result<(), String> {
    let webview = app
        .get_webview(&label(&id))
        .ok_or("The preview is closed")?;
    webview
        .set_zoom(zoom.clamp(0.1, 5.0))
        .map_err(|e| e.to_string())?;
    #[cfg(windows)]
    webview
        .with_webview(move |platform| native::emulate(&platform, phone))
        .map_err(|e| e.to_string())?;
    #[cfg(not(windows))]
    let _ = phone;
    Ok(())
}

/// How the page is shown, apart from its size.
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Look {
    colours: Colours,
    speed: Speed,
    less_motion: bool,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Colours {
    Windows,
    Light,
    Dark,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Speed {
    Full,
    Slow,
    VerySlow,
    Offline,
}

#[cfg_attr(not(windows), allow(dead_code))]
impl Look {
    fn media(self) -> serde_json::Value {
        let scheme = match self.colours {
            Colours::Windows => "",
            Colours::Light => "light",
            Colours::Dark => "dark",
        };
        let motion = if self.less_motion { "reduce" } else { "" };
        serde_json::json!({ "features": [
            { "name": "prefers-color-scheme", "value": scheme },
            { "name": "prefers-reduced-motion", "value": motion },
        ]})
    }

    /// The same speeds as the 3G presets in the browser's DevTools.
    fn network(self) -> serde_json::Value {
        let (latency, down, up) = match self.speed {
            Speed::Full | Speed::Offline => (0, -1, -1),
            Speed::Slow => (563, 180_000, 84_375),
            Speed::VerySlow => (2_000, 50_000, 50_000),
        };
        serde_json::json!({
            "offline": matches!(self.speed, Speed::Offline),
            "latency": latency,
            "downloadThroughput": down,
            "uploadThroughput": up,
        })
    }
}

/// Changes only this preview, not Windows or the other previews.
#[tauri::command]
pub fn preview_look(app: AppHandle, id: String, look: Look) -> Result<(), String> {
    with_native(&app, &id, move |platform| {
        #[cfg(windows)]
        native::look(platform, look);
        #[cfg(not(windows))]
        let _ = (platform, look);
    })
}

#[cfg(windows)]
mod native {
    use std::sync::{Arc, Mutex};

    use super::{MOVED, PreviewEvent, origin_of};
    use crate::page_problems::{EVENTS, Watcher};
    use tauri::ipc::Channel;
    use tauri::webview::PlatformWebview;
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::*;
    use windows::core::{BOOL, HSTRING, Interface, PWSTR};

    const PHONE_AGENT: &str = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

    #[derive(Clone, Copy)]
    pub enum Action {
        Back,
        Forward,
        Reload,
        Stop,
        DevTools,
    }

    impl Action {
        pub fn parse(text: &str) -> Option<Self> {
            Some(match text {
                "back" => Self::Back,
                "forward" => Self::Forward,
                "reload" => Self::Reload,
                "stop" => Self::Stop,
                "devtools" => Self::DevTools,
                _ => return None,
            })
        }
    }

    fn core(platform: &PlatformWebview) -> windows::core::Result<ICoreWebView2> {
        unsafe { platform.controller().CoreWebView2() }
    }

    fn source(webview: &ICoreWebView2) -> windows::core::Result<String> {
        let mut uri = PWSTR::null();
        unsafe { webview.Source(&mut uri)? };
        Ok(take_pwstr(uri))
    }

    fn origin(webview: &ICoreWebView2) -> Option<String> {
        origin_of(&source(webview).ok()?)
    }

    pub fn address(platform: &PlatformWebview) -> Option<String> {
        source(&core(platform).ok()?).ok()
    }

    fn history(webview: &ICoreWebView2) -> windows::core::Result<PreviewEvent> {
        let mut back = BOOL::default();
        let mut forward = BOOL::default();
        unsafe {
            webview.CanGoBack(&mut back)?;
            webview.CanGoForward(&mut forward)?;
        }
        Ok(PreviewEvent::History {
            url: source(webview)?,
            back: back.as_bool(),
            forward: forward.as_bool(),
        })
    }

    fn unreachable(status: COREWEBVIEW2_WEB_ERROR_STATUS) -> bool {
        [
            COREWEBVIEW2_WEB_ERROR_STATUS_CANNOT_CONNECT,
            COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED,
            COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_RESET,
            COREWEBVIEW2_WEB_ERROR_STATUS_DISCONNECTED,
            COREWEBVIEW2_WEB_ERROR_STATUS_HOST_NAME_NOT_RESOLVED,
            COREWEBVIEW2_WEB_ERROR_STATUS_SERVER_UNREACHABLE,
            COREWEBVIEW2_WEB_ERROR_STATUS_TIMEOUT,
        ]
        .contains(&status)
    }

    pub fn watch(
        platform: &PlatformWebview,
        events: Channel<PreviewEvent>,
        watcher: Arc<Mutex<Watcher>>,
    ) {
        let Ok(webview) = core(platform) else {
            return;
        };
        let mut token = Default::default();
        let on_history = |events: Channel<PreviewEvent>| {
            move |webview: Option<ICoreWebView2>| {
                if let Some(event) = webview.and_then(|webview| history(&webview).ok()) {
                    let _ = events.send(event);
                }
                Ok(())
            }
        };
        let user_events = events.clone();
        let told = move |_, args: Option<ICoreWebView2DevToolsProtocolEventReceivedEventArgs>| {
            let Some(args) = args else { return Ok(()) };
            let mut json = PWSTR::null();
            unsafe { args.ParameterObjectAsJson(&mut json)? };
            if let Some(event) = super::told(&take_pwstr(json)) {
                let _ = user_events.send(event);
            }
            Ok(())
        };
        let user = DevToolsProtocolEventReceivedEventHandler::create(Box::new(told));
        if let Ok(receiver) = unsafe {
            webview.GetDevToolsProtocolEventReceiver(&HSTRING::from("Runtime.bindingCalled"))
        } {
            let _ = unsafe { receiver.add_DevToolsProtocolEventReceived(&user, &mut token) };
        }
        tell_problems(&webview, &events, &watcher);
        for domain in ["Runtime", "Log", "Network"] {
            call(&webview, &format!("{domain}.enable"), serde_json::json!({}));
        }
        for name in [super::USER_BINDING, super::PICK_BINDING] {
            call(
                &webview,
                "Runtime.addBinding",
                serde_json::json!({ "name": name }),
            );
        }
        call(
            &webview,
            "Page.addScriptToEvaluateOnNewDocument",
            serde_json::json!({ "source": super::USER_INPUT_SCRIPT }),
        );
        call(
            &webview,
            "Runtime.evaluate",
            serde_json::json!({ "expression": super::USER_INPUT_SCRIPT }),
        );
        unsafe {
            // Only the preview gets DevTools; the app's own webview keeps them off in release builds.
            if let Ok(settings) = webview.Settings() {
                let _ = settings.SetAreDevToolsEnabled(true);
            }
            let changed = on_history(events.clone());
            let _ = webview.add_HistoryChanged(
                &HistoryChangedEventHandler::create(Box::new(move |webview, _| changed(webview))),
                &mut token,
            );
            let moved = on_history(events.clone());
            let _ = webview.add_SourceChanged(
                &SourceChangedEventHandler::create(Box::new(move |webview, _| moved(webview))),
                &mut token,
            );
            let _ = webview.add_NavigationCompleted(
                &NavigationCompletedEventHandler::create(Box::new(move |webview, args| {
                    let (Some(webview), Some(args)) = (webview, args) else {
                        return Ok(());
                    };
                    let mut success = BOOL::default();
                    let mut status = COREWEBVIEW2_WEB_ERROR_STATUS::default();
                    args.IsSuccess(&mut success)?;
                    args.WebErrorStatus(&mut status)?;
                    if !success.as_bool() && unreachable(status) {
                        let _ = events.send(PreviewEvent::Failed {
                            url: source(&webview)?,
                        });
                    }
                    Ok(())
                })),
                &mut token,
            );
        }
    }

    fn tell_problems(
        webview: &ICoreWebView2,
        events: &Channel<PreviewEvent>,
        watcher: &Arc<Mutex<Watcher>>,
    ) {
        for name in EVENTS {
            let (events, watcher) = (events.clone(), watcher.clone());
            let told =
                move |webview: Option<ICoreWebView2>,
                      args: Option<ICoreWebView2DevToolsProtocolEventReceivedEventArgs>| {
                    let Some(args) = args else { return Ok(()) };
                    let mut json = PWSTR::null();
                    unsafe { args.ParameterObjectAsJson(&mut json)? };
                    let params = serde_json::from_str(&take_pwstr(json)).unwrap_or_default();
                    let mut watcher = watcher.lock().unwrap();
                    watcher.on(webview.and_then(|webview| origin(&webview)));
                    if let Some(problem) = watcher.read(name, &params) {
                        let _ = events.send(PreviewEvent::Problem { problem });
                    }
                    Ok(())
                };
            let handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(told));
            let mut token = Default::default();
            let _ = unsafe {
                webview
                    .GetDevToolsProtocolEventReceiver(&HSTRING::from(name))
                    .and_then(|receiver| {
                        receiver.add_DevToolsProtocolEventReceived(&handler, &mut token)
                    })
            };
        }
    }

    pub fn act(platform: &PlatformWebview, action: Action) {
        let Ok(webview) = core(platform) else {
            return;
        };
        let _ = unsafe {
            match action {
                Action::Back => webview.GoBack(),
                Action::Forward => webview.GoForward(),
                Action::Reload => webview.Reload(),
                Action::Stop => webview.Stop(),
                Action::DevTools => webview.OpenDevToolsWindow(),
            }
        };
    }

    fn call(webview: &ICoreWebView2, method: &str, params: serde_json::Value) {
        let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
        let _ = unsafe {
            webview.CallDevToolsProtocolMethod(
                &HSTRING::from(method),
                &HSTRING::from(params.to_string()),
                &handler,
            )
        };
    }

    /// With `only`, just while the page is on that site: checked here, right before the call and
    /// again before the page's answer is passed on.
    pub fn cdp(
        platform: &PlatformWebview,
        method: &str,
        params: String,
        only: Option<String>,
        done: std::sync::mpsc::Sender<std::result::Result<String, String>>,
    ) {
        let webview = match core(platform) {
            Ok(webview) => webview,
            Err(error) => {
                let _ = done.send(Err(error.to_string()));
                return;
            }
        };
        let moved = {
            let webview = webview.clone();
            move || only.is_some() && origin(&webview) != only
        };
        if moved() {
            let _ = done.send(Err(MOVED.into()));
            return;
        }
        // A click that opens another site went through, and its answer says nothing about the page.
        let tells = !method.starts_with("Input.");
        let reply = done.clone();
        let handler =
            CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, json| {
                let answer = match result {
                    Ok(()) if tells && moved() => Err(MOVED.into()),
                    result => result.map(|_| json).map_err(|error| error.to_string()),
                };
                let _ = reply.send(answer);
                Ok(())
            }));
        if let Err(error) = unsafe {
            webview.CallDevToolsProtocolMethod(
                &HSTRING::from(method),
                &HSTRING::from(params),
                &handler,
            )
        } {
            let _ = done.send(Err(error.to_string()));
        }
    }

    /// Frees the hidden page's CPU and much of its memory; the page itself is kept.
    pub fn suspend(platform: &PlatformWebview) {
        let Ok(webview) = core(platform).and_then(|w| w.cast::<ICoreWebView2_3>()) else {
            return;
        };
        let handler = TrySuspendCompletedHandler::create(Box::new(|_, _| Ok(())));
        let _ = unsafe { webview.TrySuspend(&handler) };
    }

    pub fn resume(platform: &PlatformWebview) {
        if let Ok(webview) = core(platform).and_then(|w| w.cast::<ICoreWebView2_3>()) {
            let _ = unsafe { webview.Resume() };
        }
    }

    /// A still of what the page shows, as a data URL, for the pane to show while it wakes.
    pub fn snapshot(platform: &PlatformWebview, done: std::sync::mpsc::Sender<Option<String>>) {
        let Ok(webview) = core(platform) else {
            let _ = done.send(None);
            return;
        };
        let handler =
            CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, json| {
                let data = result
                    .ok()
                    .and_then(|_| serde_json::from_str::<serde_json::Value>(&json).ok())
                    .and_then(|value| {
                        value["data"]
                            .as_str()
                            .map(|d| format!("data:image/jpeg;base64,{d}"))
                    });
                let _ = done.send(data);
                Ok(())
            }));
        let params = serde_json::json!({ "format": "jpeg", "quality": 70 }).to_string();
        let _ = unsafe {
            webview.CallDevToolsProtocolMethod(
                &HSTRING::from("Page.captureScreenshot"),
                &HSTRING::from(params),
                &handler,
            )
        };
    }

    pub fn look(platform: &PlatformWebview, look: super::Look) {
        if let Ok(webview) = core(platform) {
            call(&webview, "Emulation.setEmulatedMedia", look.media());
            call(&webview, "Network.emulateNetworkConditions", look.network());
        }
    }

    pub fn emulate(platform: &PlatformWebview, phone: bool) {
        let Ok(webview) = core(platform) else {
            return;
        };
        // An empty override goes back to the webview's own user agent.
        let agent = if phone { PHONE_AGENT } else { "" };
        call(
            &webview,
            "Emulation.setUserAgentOverride",
            serde_json::json!({ "userAgent": agent }),
        );
        call(
            &webview,
            "Emulation.setTouchEmulationEnabled",
            serde_json::json!({ "enabled": phone, "maxTouchPoints": if phone { 5 } else { 1 } }),
        );
        call(
            &webview,
            "Emulation.setEmitTouchEventsForMouse",
            serde_json::json!({ "enabled": phone, "configuration": "mobile" }),
        );
    }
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

fn with_native(
    app: &AppHandle,
    id: &str,
    #[cfg_attr(not(windows), allow(unused_variables))] run: impl FnOnce(
        &tauri::webview::PlatformWebview,
    ) + Send
    + 'static,
) -> Result<(), String> {
    let Some(webview) = app.get_webview(&label(id)) else {
        return Ok(());
    };
    #[cfg(windows)]
    return webview
        .with_webview(move |platform| run(&platform))
        .map_err(|e| e.to_string());
    #[cfg(not(windows))]
    Ok(drop(webview))
}

/// Gives the keyboard to the page, or back to the app when there is no `id`.
#[tauri::command]
pub fn focus_preview(app: AppHandle, id: Option<String>) -> Result<(), String> {
    let label = id.map_or("main".into(), |id| label(&id));
    match app.get_webview(&label) {
        Some(webview) => webview.set_focus().map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

/// Puts a hidden preview to sleep. It wakes with `resume_preview`.
#[tauri::command]
pub fn suspend_preview(app: AppHandle, id: String) -> Result<(), String> {
    with_native(&app, &id, |platform| {
        #[cfg(windows)]
        native::suspend(platform);
    })
}

#[tauri::command]
pub fn resume_preview(app: AppHandle, id: String) -> Result<(), String> {
    with_native(&app, &id, |platform| {
        #[cfg(windows)]
        native::resume(platform);
    })
}

/// The address of the page that is open, as the browser knows it.
#[tauri::command]
pub async fn preview_address(app: AppHandle, id: String) -> Result<Option<String>, String> {
    if app.get_webview(&label(&id)).is_none() {
        return Ok(None);
    }
    let (done, address) = std::sync::mpsc::channel();
    with_native(&app, &id, move |platform| {
        #[cfg(windows)]
        let _ = done.send(native::address(platform));
        #[cfg(not(windows))]
        drop((platform, done));
    })?;
    tauri::async_runtime::spawn_blocking(move || {
        address
            .recv_timeout(std::time::Duration::from_secs(5))
            .map_err(|_| "The preview didn't answer in time".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The latest requests of the pages of one site, without what an address has after its `?`.
#[tauri::command]
pub fn preview_requests(
    id: String,
    origin: String,
    watchers: State<'_, Watchers>,
) -> Vec<Answered> {
    let watcher = watchers.0.lock().unwrap().get(&label(&id)).cloned();
    watcher.map_or_else(Vec::new, |one| one.lock().unwrap().requests(&origin))
}

/// Runs one DevTools protocol method on the preview, for Claude driving it. With `origin`, only while
/// the page is on that site.
#[tauri::command]
pub async fn preview_cdp(
    app: AppHandle,
    id: String,
    method: String,
    params: serde_json::Value,
    origin: Option<String>,
) -> Result<serde_json::Value, String> {
    if !DRIVE_METHODS.contains(&method.as_str()) {
        return Err(format!("{method} isn't allowed on the preview"));
    }
    if app.get_webview(&label(&id)).is_none() {
        return Err("The preview isn't open".into());
    }
    let (done, reply) = std::sync::mpsc::channel();
    with_native(&app, &id, move |platform| {
        #[cfg(windows)]
        native::cdp(platform, &method, params.to_string(), origin, done);
        #[cfg(not(windows))]
        drop((platform, method, params, origin, done));
    })?;
    let json = tauri::async_runtime::spawn_blocking(move || {
        reply
            .recv_timeout(std::time::Duration::from_secs(15))
            .unwrap_or_else(|_| Err("The page didn't answer in time".to_string()))
    })
    .await
    .map_err(|e| e.to_string())??;
    serde_json::from_str(&json).map_err(|e| e.to_string())
}

/// A still of the preview, or `None` if the page didn't give one in time.
#[tauri::command]
pub async fn snapshot_preview(app: AppHandle, id: String) -> Result<Option<String>, String> {
    let (done, shot) = std::sync::mpsc::channel();
    with_native(&app, &id, move |platform| {
        #[cfg(windows)]
        native::snapshot(platform, done);
        #[cfg(not(windows))]
        drop((platform, done));
    })?;
    tauri::async_runtime::spawn_blocking(move || {
        shot.recv_timeout(std::time::Duration::from_millis(300))
            .ok()
            .flatten()
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn close_preview(
    app: AppHandle,
    id: String,
    watchers: State<'_, Watchers>,
) -> Result<(), String> {
    watchers.0.lock().unwrap().remove(&label(&id));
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
    fn reads_what_the_page_says() {
        let said = |name: &str, payload: &str| {
            told(&serde_json::json!({ "name": name, "payload": payload }).to_string())
        };
        assert!(matches!(
            said(USER_BINDING, "click"),
            Some(PreviewEvent::User)
        ));
        assert!(matches!(
            said(PICK_BINDING, "{}"),
            Some(PreviewEvent::Picked { payload }) if payload == "{}"
        ));
        assert!(said(PICK_BINDING, &"x".repeat(MOST_PICKED + 1)).is_none());
        assert!(said("somethingElse", "").is_none());
        assert!(told("not json").is_none());
    }

    #[test]
    fn labels_are_safe_for_tauri() {
        assert_eq!(label("3f2a-91/x y"), "preview-3f2a-91_x_y");
    }

    #[test]
    fn a_look_only_changes_what_was_chosen() {
        let look: Look = serde_json::from_value(serde_json::json!({
            "colours": "dark", "speed": "verySlow", "lessMotion": false
        }))
        .unwrap();
        assert_eq!(look.media()["features"][0]["value"], "dark");
        assert_eq!(look.media()["features"][1]["value"], "");
        assert_eq!(look.network()["latency"], 2_000);
        assert_eq!(look.network()["offline"], false);
    }
}
