use std::{collections::HashMap, sync::Mutex};

use serde_json::Value;
use tauri::{
    AppHandle, Manager,
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

use crate::{
    awake, closing,
    db::Database,
    notify, sessions,
    taskbar::{self, BRASS},
};

const TRAY: &str = "main";
const OPEN: &str = "tray.open";
const QUIT: &str = "tray.quit";
const SESSION: &str = "tray.session:";
const MAX_LISTED: usize = 8;
const MAX_TITLE: usize = 48;

struct Waiting {
    request_id: String,
    session_id: String,
}

#[derive(Default)]
pub struct Activity {
    running: Vec<String>,
    waiting: Vec<Waiting>,
}

#[derive(Debug, PartialEq)]
enum State {
    Running,
    NeedsYou,
}

impl Activity {
    fn apply(&mut self, kind: &str, payload: &Value) -> bool {
        let session_id = payload["sessionId"].as_str();
        let request_id = payload["requestId"].as_str();
        match (kind, session_id, request_id) {
            ("session.started", Some(id), _) => {
                if self.running.iter().any(|running| running == id) {
                    return false;
                }
                self.running.push(id.into());
                true
            }
            ("session.ended", Some(id), _) => {
                let before = (self.running.len(), self.waiting.len());
                self.running.retain(|running| running != id);
                self.waiting.retain(|waiting| waiting.session_id != id);
                before != (self.running.len(), self.waiting.len())
            }
            ("permission.requested", Some(session_id), Some(request_id)) => {
                self.waiting.push(Waiting {
                    request_id: request_id.into(),
                    session_id: session_id.into(),
                });
                true
            }
            ("permission.settled", _, Some(id)) => {
                let before = self.waiting.len();
                self.waiting.retain(|waiting| waiting.request_id != id);
                before != self.waiting.len()
            }
            ("sidecar.exited", _, _) => {
                let busy = !self.is_idle();
                *self = Self::default();
                busy
            }
            _ => false,
        }
    }

    fn is_idle(&self) -> bool {
        self.running.is_empty() && self.waiting.is_empty()
    }

    fn sessions(&self) -> Vec<(&str, State)> {
        let mut listed: Vec<(&str, State)> = Vec::new();
        for waiting in &self.waiting {
            if !listed.iter().any(|(id, _)| *id == waiting.session_id) {
                listed.push((&waiting.session_id, State::NeedsYou));
            }
        }
        for id in &self.running {
            if !listed.iter().any(|(listed, _)| listed == id) {
                listed.push((id, State::Running));
            }
        }
        listed
    }

    fn status(&self) -> String {
        let parts: Vec<String> = [(self.running(), "running"), (self.waiting(), "needs you")]
            .into_iter()
            .filter(|(count, _)| *count > 0)
            .map(|(count, label)| format!("{count} {label}"))
            .collect();
        if parts.is_empty() {
            "Idle".into()
        } else {
            parts.join(" · ")
        }
    }

    fn running(&self) -> usize {
        self.sessions().len() - self.waiting()
    }

    fn waiting(&self) -> usize {
        self.sessions()
            .iter()
            .filter(|(_, state)| *state == State::NeedsYou)
            .count()
    }
}

#[derive(Default)]
pub struct Tray {
    activity: Mutex<Activity>,
    titles: Mutex<HashMap<String, String>>,
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let menu = menu(app, &Activity::default(), &HashMap::new())?;
    TrayIconBuilder::with_id(TRAY)
        .icon(plain_icon())
        .tooltip(tooltip("Idle"))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                notify::show_window(tray.app_handle());
            }
        })
        .on_menu_event(|app, event| match event.id.as_ref() {
            OPEN => notify::show_window(app),
            QUIT => closing::request(app, "tray"),
            id => {
                if let Some(session_id) = id.strip_prefix(SESSION) {
                    notify::open_session(app, session_id);
                }
            }
        })
        .build(app)?;
    Ok(())
}

pub fn observe(app: &AppHandle, kind: &str, payload: &Value) {
    let tray = app.state::<Tray>();
    let ids: Vec<String> = {
        let mut activity = tray.activity.lock().unwrap();
        let changed = activity.apply(kind, payload);
        if changed {
            awake::set_working(app, !activity.running.is_empty());
        }
        let renamed = kind == "sessions.changed" && !activity.is_idle();
        if !changed && !renamed {
            return;
        }
        activity
            .sessions()
            .into_iter()
            .map(|(id, _)| id.into())
            .collect()
    };
    // Titles are read here, off the main thread, so drawing the tray never waits on the database.
    let found = titles(app, &ids);
    tray.titles.lock().unwrap().extend(found);
    let handle = app.clone();
    if let Err(error) = app.run_on_main_thread(move || draw(&handle)) {
        log_error!("[tray] could not update: {error}");
    }
}

fn titles(app: &AppHandle, ids: &[String]) -> HashMap<String, String> {
    let database = app.state::<Database>();
    let connection = database.lock();
    ids.iter()
        .filter_map(|id| match sessions::title(&connection, id) {
            Ok(title) => Some((id.clone(), title?)),
            Err(error) => {
                log_error!("[tray] could not read the title of {id}: {error}");
                None
            }
        })
        .collect()
}

fn draw(app: &AppHandle) {
    let Some(icon) = app.tray_by_id(TRAY) else {
        return;
    };
    let tray = app.state::<Tray>();
    let activity = tray.activity.lock().unwrap();
    let mut titles = tray.titles.lock().unwrap();
    let sessions = activity.sessions();
    titles.retain(|id, _| sessions.iter().any(|(listed, _)| listed == id));
    let status = activity.status();
    let drawn = menu(app, &activity, &titles).and_then(|menu| {
        icon.set_menu(Some(menu))?;
        icon.set_tooltip(Some(tooltip(&status)))?;
        icon.set_icon(Some(if activity.waiting() > 0 {
            with_dot(&plain_icon(), BRASS)
        } else {
            plain_icon()
        }))
    });
    if let Err(error) = drawn {
        log_error!("[tray] could not draw: {error}");
    }
    taskbar::show(app, activity.running(), activity.waiting());
}

fn menu(
    app: &AppHandle,
    activity: &Activity,
    titles: &HashMap<String, String>,
) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::new(app)?;
    menu.append(&MenuItem::new(app, activity.status(), false, None::<&str>)?)?;
    for (id, state) in activity.sessions().into_iter().take(MAX_LISTED) {
        let title = titles.get(id).map_or("Untitled session", String::as_str);
        let state = match state {
            State::Running => "Running",
            State::NeedsYou => "Needs you",
        };
        let label = format!("{}\t{state}", menu_text(title));
        menu.append(&MenuItem::with_id(
            app,
            format!("{SESSION}{id}"),
            label,
            true,
            None::<&str>,
        )?)?;
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&MenuItem::with_id(
        app,
        OPEN,
        "Open Tenhand",
        true,
        None::<&str>,
    )?)?;
    let quit = if activity.is_idle() {
        "Quit Tenhand"
    } else {
        "Quit Tenhand…"
    };
    menu.append(&MenuItem::with_id(app, QUIT, quit, true, None::<&str>)?)?;
    Ok(menu)
}

fn tooltip(status: &str) -> String {
    format!("Tenhand · {status}")
}

// Windows reads `&` as a keyboard shortcut marker and `\t` as the start of the right column.
fn menu_text(title: &str) -> String {
    let title = title.replace('\t', " ");
    let short = if title.chars().count() > MAX_TITLE {
        format!("{}…", title.chars().take(MAX_TITLE).collect::<String>())
    } else {
        title
    };
    short.replace('&', "&&")
}

fn plain_icon() -> Image<'static> {
    tauri::include_image!("icons/32x32.png")
}

fn with_dot(base: &Image, color: [u8; 3]) -> Image<'static> {
    let (width, height) = (base.width(), base.height());
    let size = width.min(height) as f32;
    let radius = size * 0.2;
    let gap = size * 0.07;
    let (cx, cy) = (width as f32 - radius, height as f32 - radius);
    let coverage = |edge: f32| (edge + 0.5).clamp(0.0, 1.0);
    let mut rgba = base.rgba().to_vec();
    for y in 0..height {
        for x in 0..width {
            let distance = (x as f32 + 0.5 - cx).hypot(y as f32 + 0.5 - cy);
            let dot = coverage(radius - distance);
            let cut = coverage(radius + gap - distance);
            if cut == 0.0 {
                continue;
            }
            let pixel = &mut rgba[((y * width + x) * 4) as usize..][..4];
            let below = pixel[3] as f32 / 255.0 * (1.0 - cut);
            let alpha = dot + below * (1.0 - dot);
            for channel in 0..3 {
                let mixed =
                    color[channel] as f32 * dot + pixel[channel] as f32 * below * (1.0 - dot);
                pixel[channel] = if alpha > 0.0 {
                    (mixed / alpha).round() as u8
                } else {
                    0
                };
            }
            pixel[3] = (alpha * 255.0).round() as u8;
        }
    }
    Image::new_owned(rgba, width, height)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn activity(events: &[(&str, Value)]) -> Activity {
        let mut activity = Activity::default();
        for (kind, payload) in events {
            activity.apply(kind, payload);
        }
        activity
    }

    fn started(id: &str) -> (&'static str, Value) {
        ("session.started", json!({ "sessionId": id }))
    }

    fn asked(session: &str, request: &str) -> (&'static str, Value) {
        (
            "permission.requested",
            json!({ "sessionId": session, "requestId": request }),
        )
    }

    #[test]
    fn is_idle_with_nothing_running() {
        let activity = Activity::default();
        assert_eq!(activity.status(), "Idle");
        assert_eq!(activity.waiting(), 0);
    }

    #[test]
    fn counts_a_waiting_session_as_needing_you_not_running() {
        let activity = activity(&[
            started("a"),
            started("b"),
            started("c"),
            asked("b", "r1"),
            asked("b", "r2"),
        ]);
        assert_eq!(activity.status(), "2 running · 1 needs you");
        assert_eq!(activity.waiting(), 1);
        assert_eq!(
            activity.sessions(),
            vec![
                ("b", State::NeedsYou),
                ("a", State::Running),
                ("c", State::Running)
            ]
        );
    }

    #[test]
    fn runs_again_once_every_request_is_answered() {
        let mut activity = activity(&[started("a"), asked("a", "r1"), asked("a", "r2")]);
        assert!(activity.apply(
            "permission.settled",
            &json!({ "sessionId": "a", "requestId": "r1" })
        ));
        assert_eq!(activity.status(), "1 needs you");
        assert!(activity.apply(
            "permission.settled",
            &json!({ "sessionId": "a", "requestId": "r2" })
        ));
        assert_eq!(activity.status(), "1 running");
    }

    #[test]
    fn an_ended_run_takes_its_requests_with_it() {
        let mut activity = activity(&[started("a"), asked("a", "r1"), started("b")]);
        assert!(activity.apply(
            "session.ended",
            &json!({ "sessionId": "a", "reason": "stopped" })
        ));
        assert_eq!(activity.status(), "1 running");
        assert_eq!(activity.waiting(), 0);
    }

    #[test]
    fn a_lost_sidecar_ends_everything() {
        let mut activity = activity(&[started("a"), asked("a", "r1")]);
        assert!(activity.apply("sidecar.exited", &json!({ "code": 1 })));
        assert!(activity.is_idle());
        assert!(!activity.apply("sidecar.exited", &json!({ "code": 1 })));
    }

    #[test]
    fn ignores_events_that_change_nothing() {
        let mut activity = activity(&[started("a")]);
        assert!(!activity.apply("session.started", &json!({ "sessionId": "a" })));
        assert!(!activity.apply("session.ended", &json!({ "sessionId": "x" })));
        assert!(!activity.apply("session.message", &json!({ "sessionId": "a" })));
    }

    #[test]
    fn keeps_titles_readable_in_a_menu() {
        assert_eq!(menu_text("Tom & Jerry\tcleanup"), "Tom && Jerry cleanup");
        let long = menu_text(&"x".repeat(60));
        assert_eq!(long, format!("{}…", "x".repeat(MAX_TITLE)));
    }

    #[test]
    fn draws_the_dot_in_the_corner_only() {
        let base = Image::new_owned(vec![10; 32 * 32 * 4], 32, 32);
        let dotted = with_dot(&base, BRASS);
        let pixel = |x: u32, y: u32| dotted.rgba()[((y * 32 + x) * 4) as usize..][..4].to_vec();
        assert_eq!(pixel(25, 25), vec![BRASS[0], BRASS[1], BRASS[2], 255]);
        assert_eq!(pixel(2, 2), vec![10, 10, 10, 10]);
        assert_eq!(pixel(20, 20)[3], 0);
    }
}
