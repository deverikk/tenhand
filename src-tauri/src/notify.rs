use std::{collections::HashMap, sync::Mutex};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

use crate::sidecar::{Command, PermissionDecision, Sidecar};

const OPEN_CHANNEL: &str = "notifications://open";
const TARGET_CHANNEL: &str = "notifications://target";
const ANSWER_CHANNEL: &str = "notifications://answer";
const APPROVE: &str = "approve";
const DENY: &str = "deny";
const OPEN: &str = "open";
const SEND: &str = "send";
const OPTION: &str = "option:";
const DISMISS: &str = "dismiss";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToastText {
    #[serde(default)]
    session_id: String,
    /// Where clicking goes when it isn't a session, such as a pull request.
    #[serde(default)]
    target: Option<String>,
    title: String,
    body: String,
    urgent: bool,
    sound: bool,
    request_id: Option<String>,
    #[serde(default)]
    approvable: bool,
    /// Buttons of a toast with a target; each opens its own target.
    #[serde(default)]
    actions: Vec<ToastAction>,
    /// A question that can be answered in the toast.
    #[serde(default)]
    reply: Option<ToastReply>,
    #[serde(default)]
    dismissible: bool,
}

#[derive(Deserialize)]
pub struct ToastReply {
    options: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Answer {
    session_id: String,
    request_id: String,
    option: Option<usize>,
    text: String,
}

#[derive(Deserialize)]
pub struct ToastAction {
    label: String,
    target: String,
}

impl ToastText {
    fn buttons(&self) -> Vec<(&str, String)> {
        let mut buttons: Vec<(&str, String)> = if self.target.is_some() {
            self.actions
                .iter()
                .map(|action| (action.label.as_str(), action.target.clone()))
                .collect()
        } else {
            self.answers()
        };
        if self.dismissible {
            buttons.push(("Dismiss", DISMISS.into()));
        }
        buttons
    }

    fn answers(&self) -> Vec<(&str, String)> {
        if let Some(reply) = &self.reply {
            let mut buttons: Vec<(&str, String)> = reply
                .options
                .iter()
                .enumerate()
                .map(|(index, name)| (name.as_str(), format!("{OPTION}{index}")))
                .collect();
            buttons.push(("Send", SEND.into()));
            // Windows shows five at most; clicking the toast itself opens the session too.
            if buttons.len() < 5 {
                buttons.push(("Open", OPEN.into()));
            }
            return buttons;
        }
        match (&self.request_id, self.approvable) {
            (None, _) => vec![],
            (Some(_), false) => vec![("Open", OPEN.into())],
            (Some(_), true) => vec![
                ("Approve", APPROVE.into()),
                ("Deny", DENY.into()),
                ("Open", OPEN.into()),
            ],
        }
    }
}

#[derive(Default)]
pub struct Asking(Mutex<HashMap<String, String>>);

impl Asking {
    fn settle(&self, kind: &str, payload: &Value) -> Vec<String> {
        let mut asking = self.0.lock().unwrap();
        match (
            kind,
            payload["requestId"].as_str(),
            payload["sessionId"].as_str(),
        ) {
            ("permission.settled", Some(request_id), _) => asking
                .remove(request_id)
                .map(|_| request_id.to_string())
                .into_iter()
                .collect(),
            ("session.ended", _, Some(session_id)) => {
                let ended: Vec<String> = asking
                    .iter()
                    .filter(|(_, session)| *session == session_id)
                    .map(|(request, _)| request.clone())
                    .collect();
                for request in &ended {
                    asking.remove(request);
                }
                ended
            }
            ("sidecar.exited", _, _) => asking.drain().map(|(request, _)| request).collect(),
            _ => Vec::new(),
        }
    }
}

#[tauri::command]
pub fn show_toast(toast: ToastText, app: AppHandle) -> Result<(), String> {
    if let Some(request_id) = &toast.request_id {
        app.state::<Asking>()
            .0
            .lock()
            .unwrap()
            .insert(request_id.clone(), toast.session_id.clone());
    }
    show(&app, toast)
}

#[tauri::command]
pub fn remove_toast(request_id: String, app: AppHandle) {
    let shown = app.state::<Asking>().0.lock().unwrap().remove(&request_id);
    if shown.is_some() {
        remove(&app, &request_id);
    }
}

#[tauri::command]
pub fn play_sound() {
    #[cfg(windows)]
    sound::play();
}

pub fn observe(app: &AppHandle, kind: &str, payload: &Value) {
    for request_id in app.state::<Asking>().settle(kind, payload) {
        remove(app, &request_id);
    }
}

pub fn show_window(app: &AppHandle) {
    crate::autostart::stop_waiting(app);
    crate::own_windows::show_all(app);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn open_session(app: &AppHandle, session_id: &str) {
    show_window(app);
    if let Err(error) = app.emit(OPEN_CHANNEL, session_id) {
        log_error!("[notify] could not open session {session_id}: {error}");
    }
}

fn open_target(app: &AppHandle, target: &str) {
    show_window(app);
    if let Err(error) = app.emit(TARGET_CHANNEL, target) {
        log_error!("[notify] could not open {target}: {error}");
    }
}

fn answer(session_id: &str, request_id: &str, action: &str, text: String) -> Option<Answer> {
    let option = match action.strip_prefix(OPTION) {
        Some(index) => Some(index.parse().ok()?),
        None if action == SEND => None,
        None => return None,
    };
    Some(Answer {
        session_id: session_id.into(),
        request_id: request_id.into(),
        option,
        text,
    })
}

fn activated(
    app: &AppHandle,
    session_id: &str,
    request_id: Option<&str>,
    action: Option<&str>,
    text: String,
) {
    if let (Some(request_id), Some(action)) = (request_id, action)
        && let Some(answer) = answer(session_id, request_id, action, text)
    {
        if let Err(error) = app.emit(ANSWER_CHANNEL, answer) {
            log_error!("[notify] could not answer {request_id}: {error}");
        }
        return;
    }
    let decision = match action {
        Some(APPROVE) => PermissionDecision::Allow,
        Some(DENY) => PermissionDecision::Deny,
        _ => return open_session(app, session_id),
    };
    let still_asking =
        request_id.filter(|id| app.state::<Asking>().0.lock().unwrap().contains_key(*id));
    let Some(request_id) = still_asking else {
        return open_session(app, session_id);
    };
    if matches!(decision, PermissionDecision::Allow) {
        crate::approvals::allowed(app, request_id, None);
    }
    let sent = app.state::<Sidecar>().send(&Command::PermissionRespond {
        session_id: session_id.into(),
        request_id: request_id.into(),
        decision,
        input: None,
        always: false,
        folder: None,
        reason: None,
    });
    if let Err(error) = sent {
        log_error!("[notify] could not answer {request_id}: {error}");
        open_session(app, session_id);
    }
}

#[cfg(windows)]
fn app_id(app: &AppHandle) -> String {
    // Windows only shows toasts for an app ID it knows: the installer registers ours,
    // a dev build has none, so it borrows PowerShell's.
    if cfg!(debug_assertions) {
        r"{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe".into()
    } else {
        app.config().identifier.clone()
    }
}

#[cfg(windows)]
fn show(app: &AppHandle, text: ToastText) -> Result<(), String> {
    let handle = app.clone();
    let session_id = text.session_id.clone();
    let request_id = text.request_id.clone();
    let target = text.target.clone();
    toast::show(&app_id(app), &text, move |action, reply| match &target {
        Some(target) => open_target(&handle, action.as_deref().unwrap_or(target)),
        None => activated(
            &handle,
            &session_id,
            request_id.as_deref(),
            action.as_deref(),
            reply,
        ),
    })
    .map_err(|error| format!("Couldn't show the notification: {error}"))
}

#[cfg(windows)]
fn remove(app: &AppHandle, request_id: &str) {
    if let Err(error) = toast::remove(&app_id(app), request_id) {
        log_error!("[notify] could not take down the toast for {request_id}: {error}");
    }
}

#[cfg(not(windows))]
fn show(_app: &AppHandle, _text: ToastText) -> Result<(), String> {
    Ok(())
}

#[cfg(not(windows))]
fn remove(_app: &AppHandle, _request_id: &str) {}

#[cfg(windows)]
mod toast {
    use windows::{
        Data::Xml::Dom::{XmlDocument, XmlElement},
        Foundation::{IPropertyValue, TypedEventHandler},
        UI::Notifications::{ToastActivatedEventArgs, ToastNotification, ToastNotificationManager},
        core::{HSTRING, IInspectable, Interface, Result, h},
    };

    use super::{DISMISS, SEND, ToastText};

    const GROUP: &str = "permission";
    const REPLY: &str = "reply";

    pub fn show(
        app_id: &str,
        text: &ToastText,
        activated: impl Fn(Option<String>, String) + Send + 'static,
    ) -> Result<()> {
        let xml = XmlDocument::new()?;
        let toast = xml.CreateElement(h!("toast"))?;
        let buttons = text.buttons();
        if text.request_id.is_some() && !buttons.is_empty() {
            toast.SetAttribute(h!("scenario"), h!("reminder"))?;
        }
        toast.SetAttribute(
            h!("duration"),
            if text.urgent { h!("long") } else { h!("short") },
        )?;

        let visual = xml.CreateElement(h!("visual"))?;
        let binding = xml.CreateElement(h!("binding"))?;
        binding.SetAttribute(h!("template"), h!("ToastGeneric"))?;
        for line in [&text.title, &text.body] {
            let element = xml.CreateElement(h!("text"))?;
            element.SetInnerText(&HSTRING::from(line))?;
            binding.AppendChild(&element)?;
        }
        visual.AppendChild(&binding)?;
        toast.AppendChild(&visual)?;

        let audio = xml.CreateElement(h!("audio"))?;
        if text.sound {
            audio.SetAttribute(h!("src"), h!("ms-winsoundevent:Notification.Default"))?;
        } else {
            audio.SetAttribute(h!("silent"), h!("true"))?;
        }
        toast.AppendChild(&audio)?;

        if !buttons.is_empty() {
            let actions = xml.CreateElement(h!("actions"))?;
            if text.reply.is_some() {
                let input = xml.CreateElement(h!("input"))?;
                input.SetAttribute(h!("id"), &HSTRING::from(REPLY))?;
                input.SetAttribute(h!("type"), h!("text"))?;
                input.SetAttribute(h!("placeHolderContent"), h!("Type a reply"))?;
                actions.AppendChild(&input)?;
            }
            for (label, action) in &buttons {
                actions.AppendChild(&button(&xml, label, action)?)?;
            }
            toast.AppendChild(&actions)?;
        }
        xml.AppendChild(&toast)?;

        let notification = ToastNotification::CreateToastNotification(&xml)?;
        if let Some(request_id) = &text.request_id {
            notification.SetTag(&HSTRING::from(request_id))?;
            notification.SetGroup(&HSTRING::from(GROUP))?;
        }
        notification.Activated(&TypedEventHandler::<ToastNotification, IInspectable>::new(
            move |_, args| {
                let args = args
                    .as_ref()
                    .and_then(|args| args.cast::<ToastActivatedEventArgs>().ok());
                let reply = args.as_ref().and_then(|args| typed(args).ok());
                let action = args
                    .and_then(|args| args.Arguments().ok())
                    .map(|arguments| arguments.to_string())
                    .filter(|arguments| !arguments.is_empty());
                activated(action, reply.unwrap_or_default());
                Ok(())
            },
        ))?;
        ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app_id))?
            .Show(&notification)
    }

    fn typed(args: &ToastActivatedEventArgs) -> Result<String> {
        let value = args.UserInput()?.Lookup(&HSTRING::from(REPLY))?;
        Ok(value.cast::<IPropertyValue>()?.GetString()?.to_string())
    }

    fn button(xml: &XmlDocument, label: &str, action: &str) -> Result<XmlElement> {
        let element = xml.CreateElement(h!("action"))?;
        element.SetAttribute(h!("content"), &HSTRING::from(label))?;
        element.SetAttribute(h!("arguments"), &HSTRING::from(action))?;
        match action {
            DISMISS => element.SetAttribute(h!("activationType"), h!("system"))?,
            SEND => element.SetAttribute(h!("hint-inputId"), &HSTRING::from(REPLY))?,
            _ => {}
        }
        Ok(element)
    }

    pub fn remove(app_id: &str, request_id: &str) -> Result<()> {
        ToastNotificationManager::History()?.RemoveGroupedTagWithId(
            &HSTRING::from(request_id),
            &HSTRING::from(GROUP),
            &HSTRING::from(app_id),
        )
    }
}

#[cfg(windows)]
mod sound {
    use windows::{
        Win32::Media::Audio::{PlaySoundW, SND_ALIAS, SND_ASYNC, SND_NODEFAULT},
        core::w,
    };

    // The same sound Windows plays for a toast, so in-app ones sound alike.
    pub fn play() {
        unsafe {
            let _ = PlaySoundW(
                w!("Notification.Default"),
                None,
                SND_ALIAS | SND_ASYNC | SND_NODEFAULT,
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn asking(requests: &[(&str, &str)]) -> Asking {
        let asking = Asking::default();
        for (request, session) in requests {
            asking
                .0
                .lock()
                .unwrap()
                .insert(request.to_string(), session.to_string());
        }
        asking
    }

    fn sorted(mut requests: Vec<String>) -> Vec<String> {
        requests.sort();
        requests
    }

    #[test]
    fn takes_down_an_answered_request() {
        let asking = asking(&[("r1", "a"), ("r2", "a")]);
        let settled = asking.settle(
            "permission.settled",
            &json!({ "sessionId": "a", "requestId": "r1" }),
        );
        assert_eq!(settled, vec!["r1"]);
        assert!(
            asking
                .settle("permission.settled", &json!({ "requestId": "r1" }))
                .is_empty()
        );
    }

    #[test]
    fn takes_down_every_request_of_an_ended_run() {
        let asking = asking(&[("r1", "a"), ("r2", "a"), ("r3", "b")]);
        let ended = asking.settle(
            "session.ended",
            &json!({ "sessionId": "a", "reason": "stopped" }),
        );
        assert_eq!(sorted(ended), vec!["r1", "r2"]);
        assert_eq!(asking.settle("sidecar.exited", &json!({})), vec!["r3"]);
    }

    #[test]
    fn offers_approve_only_for_an_action_shown_in_full() {
        let toast = |request_id: Option<&str>, approvable| ToastText {
            session_id: "a".into(),
            target: None,
            title: String::new(),
            body: String::new(),
            urgent: true,
            sound: true,
            request_id: request_id.map(Into::into),
            approvable,
            actions: Vec::new(),
            reply: None,
            dismissible: false,
        };
        assert!(toast(None, false).buttons().is_empty());
        assert_eq!(
            toast(Some("r1"), false).buttons(),
            [("Open", OPEN.to_string())]
        );
        assert_eq!(
            toast(Some("r1"), true).buttons(),
            [
                ("Approve", APPROVE.to_string()),
                ("Deny", DENY.to_string()),
                ("Open", OPEN.to_string())
            ]
        );
    }

    #[test]
    fn a_question_offers_its_options_and_a_reply() {
        let labels = |options: &[&str]| {
            let toast: ToastText = serde_json::from_value(json!({
                "sessionId": "a", "requestId": "r1", "title": "", "body": "", "urgent": true, "sound": true,
                "reply": { "options": options }
            }))
            .unwrap();
            toast
                .buttons()
                .iter()
                .map(|(label, _)| label.to_string())
                .collect::<Vec<_>>()
        };
        assert_eq!(labels(&["Yes", "No"]), ["Yes", "No", "Send", "Open"]);
        assert_eq!(labels(&["A", "B", "C", "D"]), ["A", "B", "C", "D", "Send"]);
    }

    #[test]
    fn reads_the_answer_from_the_button() {
        let picked = answer("a", "r1", "option:1", String::new()).unwrap();
        assert_eq!(picked.option, Some(1));
        let typed = answer("a", "r1", SEND, "Use src".into()).unwrap();
        assert_eq!((typed.option, typed.text.as_str()), (None, "Use src"));
        assert!(answer("a", "r1", OPEN, String::new()).is_none());
    }

    #[test]
    fn a_toast_with_a_target_offers_its_own_buttons() {
        let toast: ToastText = serde_json::from_value(json!({
            "title": "Plan ready", "body": "Tray icon · 4 steps", "urgent": true, "sound": false,
            "target": "open",
            "actions": [{ "label": "Approve plan", "target": "approve" }, { "label": "Open", "target": "open" }]
        }))
        .unwrap();
        assert_eq!(
            toast.buttons(),
            [
                ("Approve plan", "approve".to_string()),
                ("Open", "open".to_string())
            ]
        );
    }

    #[test]
    fn reads_what_the_frontend_sends() {
        let toast: ToastText = serde_json::from_value(json!({
            "sessionId": "a",
            "title": "Login bug needs your OK",
            "body": "Run npm test",
            "urgent": true,
            "sound": true,
            "requestId": "r1",
            "approvable": true
        }))
        .unwrap();
        assert_eq!(toast.request_id.as_deref(), Some("r1"));
        assert!(toast.approvable);
        assert!(toast.sound);
        let finished: ToastText = serde_json::from_value(json!({
            "sessionId": "a", "title": "Done", "body": "", "urgent": false, "sound": false
        }))
        .unwrap();
        assert_eq!(finished.request_id, None);
        assert!(!finished.approvable);
    }
}
