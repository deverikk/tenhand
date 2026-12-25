//! Opens the window where it was closed.

use std::{collections::HashMap, fs, path::PathBuf, sync::Mutex};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, PhysicalRect, WebviewWindow, Window};

/// A window this much on screen was put there on purpose.
const ENOUGH_SHOWN: f64 = 0.9;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
struct Bounds {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

impl Bounds {
    fn area(&self) -> f64 {
        f64::from(self.width) * f64::from(self.height)
    }

    fn overlap(&self, other: &Self) -> f64 {
        let across = (self.x + self.width).min(other.x + other.width) - self.x.max(other.x);
        let down = (self.y + self.height).min(other.y + other.height) - self.y.max(other.y);
        f64::from(across.max(0)) * f64::from(down.max(0))
    }

    fn moved_into(self, area: &Self) -> Self {
        let width = self.width.min(area.width);
        let height = self.height.min(area.height);
        Self {
            x: self.x.clamp(area.x, area.x + area.width - width),
            y: self.y.clamp(area.y, area.y + area.height - height),
            width,
            height,
        }
    }

    fn centered_in(self, area: &Self) -> Self {
        Self {
            x: area.x + (area.width - self.width) / 2,
            y: area.y + (area.height - self.height) / 2,
            ..self
        }
        .moved_into(area)
    }
}

impl From<&PhysicalRect<i32, u32>> for Bounds {
    fn from(rect: &PhysicalRect<i32, u32>) -> Self {
        Self {
            x: rect.position.x,
            y: rect.position.y,
            width: rect.size.width as i32,
            height: rect.size.height as i32,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
struct Place {
    bounds: Bounds,
    maximized: bool,
    scale: f64,
}

#[derive(Debug, Clone, Copy)]
struct Screen {
    work: Bounds,
    scale: f64,
}

/// `screens` starts with the main one.
fn fit(place: &Place, screens: &[Screen]) -> Option<Bounds> {
    let main = screens.first()?;
    if place.bounds.width <= 0 || place.bounds.height <= 0 || place.scale <= 0.0 {
        return None;
    }
    let shown = |screen: &Screen| place.bounds.overlap(&screen.work);
    let home = screens
        .iter()
        .filter(|screen| shown(screen) > 0.0)
        .max_by(|a, b| shown(a).total_cmp(&shown(b)));
    let scaled = |screen: &Screen| {
        let ratio = screen.scale / place.scale;
        let resize = |side: i32| (f64::from(side) * ratio).round() as i32;
        Bounds {
            width: resize(place.bounds.width),
            height: resize(place.bounds.height),
            ..place.bounds
        }
    };
    let Some(home) = home else {
        return Some(scaled(main).centered_in(&main.work));
    };
    let bounds = scaled(home);
    let on_screen: f64 = screens
        .iter()
        .map(|screen| bounds.overlap(&screen.work))
        .sum();
    if on_screen >= bounds.area() * ENOUGH_SHOWN {
        Some(bounds)
    } else {
        Some(bounds.moved_into(&home.work))
    }
}

#[derive(Default)]
pub struct Remembered(Mutex<HashMap<String, Place>>);

pub fn restore(window: &WebviewWindow) {
    let Some(place) = file(window.app_handle(), window.label())
        .and_then(|path| fs::read(path).ok())
        .and_then(|saved| serde_json::from_slice::<Place>(&saved).ok())
    else {
        return;
    };
    let put = screens(window).map(|screens| fit(&place, &screens));
    match put {
        Ok(Some(bounds)) => {
            if let Err(error) = native::put(window, bounds) {
                log_error!("[window] could not go back to its place: {error}");
            }
        }
        Ok(None) => {}
        Err(error) => log_error!("[window] could not list the screens: {error}"),
    }
    if place.maximized {
        crate::autostart::maximize(window);
    }
}

pub fn remember(window: &Window) {
    let app = window.app_handle();
    let place = match native::place(window) {
        Ok(Some(place)) => place,
        Ok(None) => return,
        Err(error) => return log_error!("[window] could not read its place: {error}"),
    };
    let remembered = app.state::<Remembered>();
    let mut last = remembered.0.lock().unwrap();
    if last.get(window.label()) == Some(&place) {
        return;
    }
    let Some(path) = file(app, window.label()) else {
        return;
    };
    let saved = serde_json::to_vec(&place)
        .map_err(std::io::Error::from)
        .and_then(|place| fs::write(path, place));
    match saved {
        Ok(()) => {
            last.insert(window.label().to_string(), place);
        }
        Err(error) => log_error!("[window] could not save its place: {error}"),
    }
}

fn file(app: &AppHandle, label: &str) -> Option<PathBuf> {
    let folder = app.path().app_local_data_dir().ok()?;
    let (folder, name) = match label {
        "main" => (folder, "window.json".to_string()),
        own => (folder.join("windows"), format!("{own}.json")),
    };
    fs::create_dir_all(&folder).ok()?;
    Some(folder.join(name))
}

fn screens(window: &WebviewWindow) -> tauri::Result<Vec<Screen>> {
    let main = window.primary_monitor()?;
    let others = window.available_monitors()?;
    Ok(main
        .iter()
        .chain(&others)
        .map(|monitor| Screen {
            work: monitor.work_area().into(),
            scale: monitor.scale_factor(),
        })
        .fold(Vec::new(), |mut screens: Vec<Screen>, screen| {
            if !screens.iter().any(|known| known.work == screen.work) {
                screens.push(screen);
            }
            screens
        }))
}

#[cfg(windows)]
mod native {
    use std::mem::size_of;

    use tauri::{WebviewWindow, Window};
    use windows::Win32::{
        Foundation::RECT,
        UI::WindowsAndMessaging::{
            GetWindowPlacement, GetWindowRect, IsIconic, IsZoomed, SWP_NOACTIVATE, SWP_NOZORDER,
            SetWindowPos, WINDOWPLACEMENT, WPF_RESTORETOMAXIMIZED,
        },
    };

    use super::{Bounds, Place};

    impl From<RECT> for Bounds {
        fn from(rect: RECT) -> Self {
            Self {
                x: rect.left,
                y: rect.top,
                width: rect.right - rect.left,
                height: rect.bottom - rect.top,
            }
        }
    }

    pub fn put(window: &WebviewWindow, bounds: Bounds) -> tauri::Result<()> {
        let hwnd = window.hwnd()?;
        // Crossing to a screen with another scale resizes the window, so the size is set again there.
        for _ in 0..2 {
            unsafe {
                SetWindowPos(
                    hwnd,
                    None,
                    bounds.x,
                    bounds.y,
                    bounds.width,
                    bounds.height,
                    SWP_NOZORDER | SWP_NOACTIVATE,
                )
            }
            .map_err(std::io::Error::from)?;
        }
        Ok(())
    }

    /// For a maximized or minimized window, the place it would be restored to.
    pub fn place(window: &Window) -> tauri::Result<Option<Place>> {
        let hwnd = window.hwnd()?;
        let Some(monitor) = window.current_monitor()? else {
            return Ok(None);
        };
        let mut placement = WINDOWPLACEMENT {
            length: size_of::<WINDOWPLACEMENT>() as u32,
            ..Default::default()
        };
        unsafe { GetWindowPlacement(hwnd, &mut placement) }.map_err(std::io::Error::from)?;
        let (zoomed, minimized) = unsafe { (IsZoomed(hwnd), IsIconic(hwnd)) };
        let maximized = zoomed.as_bool()
            || (minimized.as_bool() && placement.flags.contains(WPF_RESTORETOMAXIMIZED));
        let work = Bounds::from(monitor.work_area());
        let bounds = if zoomed.as_bool() || minimized.as_bool() {
            let mut normal = Bounds::from(placement.rcNormalPosition);
            // Windows counts these from the work area rather than from the edge of the screen.
            normal.x += work.x - monitor.position().x;
            normal.y += work.y - monitor.position().y;
            // It may have been maximized on another screen than the one it was last restored on.
            if zoomed.as_bool() && normal.overlap(&work) < normal.area() / 2.0 {
                normal = normal.moved_into(&work);
            }
            normal
        } else {
            let mut rect = RECT::default();
            unsafe { GetWindowRect(hwnd, &mut rect) }.map_err(std::io::Error::from)?;
            rect.into()
        };
        Ok(Some(Place {
            bounds,
            maximized,
            scale: monitor.scale_factor(),
        }))
    }
}

#[cfg(not(windows))]
mod native {
    use tauri::{WebviewWindow, Window};

    use super::{Bounds, Place};

    pub fn put(_window: &WebviewWindow, _bounds: Bounds) -> tauri::Result<()> {
        Ok(())
    }

    pub fn place(_window: &Window) -> tauri::Result<Option<Place>> {
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn bounds(x: i32, y: i32, width: i32, height: i32) -> Bounds {
        Bounds {
            x,
            y,
            width,
            height,
        }
    }

    const MAIN: Screen = Screen {
        work: bounds(0, 0, 1920, 1040),
        scale: 1.0,
    };
    const LEFT: Screen = Screen {
        work: bounds(-2560, 0, 2560, 1400),
        scale: 1.0,
    };

    fn place(bounds: Bounds) -> Place {
        Place {
            bounds,
            maximized: false,
            scale: 1.0,
        }
    }

    #[test]
    fn opens_in_the_same_place_on_the_same_screen() {
        for saved in [bounds(100, 50, 1280, 820), bounds(-2000, 300, 1400, 900)] {
            assert_eq!(fit(&place(saved), &[MAIN, LEFT]), Some(saved));
        }
    }

    #[test]
    fn keeps_a_window_across_two_screens_or_just_over_an_edge() {
        for saved in [bounds(-600, 100, 1280, 820), bounds(-7, 0, 974, 1047)] {
            assert_eq!(fit(&place(saved), &[MAIN, LEFT]), Some(saved));
        }
    }

    #[test]
    fn centers_on_the_main_screen_when_its_own_is_gone() {
        let saved = place(bounds(-2000, 300, 1400, 900));
        assert_eq!(fit(&saved, &[MAIN]), Some(bounds(260, 70, 1400, 900)));
    }

    #[test]
    fn shrinks_to_a_smaller_screen() {
        let saved = place(bounds(-2500, 0, 2500, 1300));
        assert_eq!(fit(&saved, &[MAIN]), Some(MAIN.work));
    }

    #[test]
    fn comes_back_in_when_the_screen_got_smaller() {
        let saved = place(bounds(1200, 400, 1280, 820));
        assert_eq!(fit(&saved, &[MAIN]), Some(bounds(640, 220, 1280, 820)));
    }

    #[test]
    fn keeps_its_apparent_size_when_the_scale_changed() {
        let screen = Screen {
            scale: 1.5,
            work: bounds(0, 0, 2880, 1560),
        };
        let saved = place(bounds(100, 50, 1000, 600));
        assert_eq!(fit(&saved, &[screen]), Some(bounds(100, 50, 1500, 900)));
    }

    #[test]
    fn ignores_damaged_values_and_missing_screens() {
        assert_eq!(fit(&place(bounds(0, 0, 0, 820)), &[MAIN]), None);
        assert_eq!(fit(&place(bounds(0, 0, 1280, 820)), &[]), None);
    }
}
