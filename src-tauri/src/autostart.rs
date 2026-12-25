//! Opens Tenhand in the tray when Windows starts.

use std::sync::Mutex;

use tauri::{AppHandle, Manager, State, WebviewWindow};

const IN_TRAY: &str = "--tray";

/// The windows to maximize once shown, while Tenhand waits in the tray since Windows started.
pub struct Waiting(Mutex<Option<Vec<String>>>);

impl Default for Waiting {
    fn default() -> Self {
        Self(Mutex::new(asks_for_tray(std::env::args()).then(Vec::new)))
    }
}

pub fn asks_for_tray(mut args: impl Iterator<Item = String>) -> bool {
    args.any(|arg| arg == IN_TRAY)
}

/// Shows a window that has drawn itself, unless Tenhand waits in the tray.
#[tauri::command]
pub fn show_drawn(window: WebviewWindow, waiting: State<'_, Waiting>) -> Result<(), String> {
    if waiting.0.lock().unwrap().is_some() {
        return Ok(());
    }
    window.show().map_err(|error| error.to_string())
}

/// Maximizing flashes a hidden window, so it waits until the window is shown.
pub fn maximize(window: &WebviewWindow) {
    match window
        .app_handle()
        .state::<Waiting>()
        .0
        .lock()
        .unwrap()
        .as_mut()
    {
        Some(later) => later.push(window.label().to_owned()),
        None => drop(window.maximize()),
    }
}

pub fn stop_waiting(app: &AppHandle) {
    let later = app.state::<Waiting>().0.lock().unwrap().take();
    for label in later.unwrap_or_default() {
        if let Some(window) = app.get_webview_window(&label) {
            let _ = window.maximize();
        }
    }
}

fn command() -> Result<String, String> {
    if tauri::is_dev() {
        return Err("Only the installed app can start with Windows.".into());
    }
    let program = std::env::current_exe().map_err(|error| error.to_string())?;
    Ok(format!("\"{}\" {IN_TRAY}", program.display()))
}

#[tauri::command(async)]
pub fn starts_with_windows() -> bool {
    command().is_ok_and(|command| entry::starts(&entry::PLACE, &command))
}

#[tauri::command(async)]
pub fn set_start_with_windows(on: bool) -> Result<(), String> {
    entry::set(&entry::PLACE, on.then(command).transpose()?.as_deref())
        .map_err(|error| format!("Couldn't change what starts with Windows: {error}"))
}

/// Task Manager and Settings turn an entry off with an odd first byte, and leave the entry.
fn turned_off(approval: &[u8]) -> bool {
    approval.first().is_some_and(|first| first % 2 == 1)
}

#[cfg(windows)]
mod entry {
    use windows::{
        Win32::{
            Foundation::{ERROR_FILE_NOT_FOUND, WIN32_ERROR},
            System::Registry::{
                HKEY_CURRENT_USER, REG_SZ, RRF_RT_REG_BINARY, RRF_RT_REG_SZ, RegDeleteKeyValueW,
                RegGetValueW, RegSetKeyValueW,
            },
        },
        core::{HSTRING, PCWSTR, Result, w},
    };

    pub struct Place {
        pub run: PCWSTR,
        pub approved: PCWSTR,
    }

    pub const PLACE: Place = Place {
        run: w!(r"Software\Microsoft\Windows\CurrentVersion\Run"),
        approved: w!(r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"),
    };

    /// The uninstaller removes the entry with the name of the app.
    const NAME: PCWSTR = w!("Tenhand");

    pub fn starts(place: &Place, command: &str) -> bool {
        let mut text = [0u16; 1024];
        let mut bytes = size_of_val(&text) as u32;
        // SAFETY: the buffer outlives the call, which gets its true size.
        let read = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                place.run,
                NAME,
                RRF_RT_REG_SZ,
                None,
                Some(text.as_mut_ptr().cast()),
                Some(&mut bytes),
            )
        };
        let end = text.iter().position(|&c| c == 0).unwrap_or(text.len());
        read.is_ok()
            && String::from_utf16_lossy(&text[..end]).eq_ignore_ascii_case(command)
            && !super::turned_off(&approval(place))
    }

    fn approval(place: &Place) -> Vec<u8> {
        let mut value = [0u8; 64];
        let mut bytes = value.len() as u32;
        // SAFETY: the buffer outlives the call, which gets its true size.
        let read = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                place.approved,
                NAME,
                RRF_RT_REG_BINARY,
                None,
                Some(value.as_mut_ptr().cast()),
                Some(&mut bytes),
            )
        };
        let read = if read.is_ok() { bytes as usize } else { 0 };
        value[..read].to_vec()
    }

    pub fn set(place: &Place, command: Option<&str>) -> Result<()> {
        // SAFETY: the names are constants, and the text ends in a zero that its size counts.
        unsafe {
            gone(RegDeleteKeyValueW(HKEY_CURRENT_USER, place.approved, NAME))?;
            let Some(command) = command else {
                return gone(RegDeleteKeyValueW(HKEY_CURRENT_USER, place.run, NAME));
            };
            let text = HSTRING::from(command);
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                place.run,
                NAME,
                REG_SZ.0,
                Some(text.as_ptr().cast()),
                ((text.len() + 1) * size_of::<u16>()) as u32,
            )
            .ok()
        }
    }

    fn gone(deleted: WIN32_ERROR) -> Result<()> {
        if deleted == ERROR_FILE_NOT_FOUND {
            return Ok(());
        }
        deleted.ok()
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use windows::Win32::System::Registry::{REG_BINARY, RegDeleteTreeW};

        #[test]
        fn an_entry_counts_until_windows_turns_it_off_or_it_is_removed() {
            let place = Place {
                run: w!(r"Software\Tenhand test\Run"),
                approved: w!(r"Software\Tenhand test\Approved"),
            };
            let command = "\"C:\\Tenhand\\tenhand.exe\" --tray";
            set(&place, None).unwrap();
            assert!(!starts(&place, command));
            set(&place, Some(command)).unwrap();
            assert!(starts(&place, command));
            assert!(!starts(&place, "\"D:\\old\\tenhand.exe\" --tray"));

            let off = [3u8, 0, 0, 0];
            unsafe {
                RegSetKeyValueW(
                    HKEY_CURRENT_USER,
                    place.approved,
                    NAME,
                    REG_BINARY.0,
                    Some(off.as_ptr().cast()),
                    off.len() as u32,
                )
            }
            .ok()
            .unwrap();
            assert!(!starts(&place, command));
            set(&place, Some(command)).unwrap();
            assert!(starts(&place, command));
            set(&place, None).unwrap();
            assert!(!starts(&place, command));
            let _ = unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, w!(r"Software\Tenhand test")) };
        }
    }
}

#[cfg(not(windows))]
mod entry {
    pub struct Place;
    pub const PLACE: Place = Place;

    pub fn starts(_: &Place, _: &str) -> bool {
        false
    }

    pub fn set(_: &Place, _: Option<&str>) -> Result<(), String> {
        Err("this only works on Windows".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waits_in_the_tray_only_when_windows_started_it() {
        let args = |args: &[&str]| asks_for_tray(args.iter().map(ToString::to_string));
        assert!(args(&["tenhand.exe", "--tray"]));
        assert!(!args(&["tenhand.exe"]));
    }

    #[test]
    fn reads_what_windows_says_about_the_entry() {
        assert!(!turned_off(&[]));
        assert!(!turned_off(&[2, 0, 0]));
        assert!(turned_off(&[3, 0, 0]));
        assert!(!turned_off(&[6, 0, 0]));
    }
}
