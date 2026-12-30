//! Right-clicks in the app's own windows. The page shows a menu of its own in place of the browser's.

use serde::{Deserialize, Serialize};
use tauri::{Webview, ipc::Channel};

/// What was clicked, frames included, which the page can't see into.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Clicked {
    /// In screen pixels from the window's top left corner.
    x: i32,
    y: i32,
    editable: bool,
    selected: Option<String>,
    link: Option<String>,
    /// Better spellings of the word that was clicked.
    spellings: Vec<String>,
    can_cut: bool,
    can_copy: bool,
    can_paste: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Edit {
    Cut,
    Copy,
    Paste,
    SelectAll,
    /// Puts this in place of what is selected.
    Replace(String),
}

/// Keeps the browser's menu from opening in this window, and says what was clicked instead.
#[tauri::command]
pub fn watch_page_menu(webview: Webview, on_click: Channel<Clicked>) -> Result<(), String> {
    #[cfg(windows)]
    {
        let label = webview.label().to_owned();
        webview
            .with_webview(move |platform| {
                if let Err(error) = native::watch(&platform, label, on_click) {
                    log_error!("[menu] could not replace the browser's menu: {error}");
                }
            })
            .map_err(|error| error.to_string())
    }
    #[cfg(not(windows))]
    {
        drop((webview, on_click));
        Ok(())
    }
}

/// Edits whatever has the focus, as its keyboard shortcut would. Pages aren't allowed to paste by themselves.
#[tauri::command]
pub fn edit_page(webview: Webview, edit: Edit) -> Result<(), String> {
    #[cfg(windows)]
    return webview
        .with_webview(move |platform| {
            if let Err(error) = native::edit(&platform, &edit) {
                log_error!("[menu] could not edit: {error}");
            }
        })
        .map_err(|error| error.to_string());
    #[cfg(not(windows))]
    {
        let _ = (webview, edit);
        Err("This needs Windows".into())
    }
}

#[cfg(windows)]
mod native {
    use std::{cell::RefCell, collections::HashMap};

    use tauri::{ipc::Channel, webview::PlatformWebview};
    use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
    use windows::{
        Win32::{
            Foundation::POINT,
            Globalization::{
                GetUserPreferredUILanguages, ISpellCheckerFactory, MUI_LANGUAGE_NAME,
                SpellCheckerFactory,
            },
            System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance},
        },
        core::{BOOL, HSTRING, Interface, PWSTR, Result},
    };

    use super::{Clicked, Edit};

    const MOST_SPELLINGS: usize = 4;

    thread_local! {
        /// One for each window, so a page that loads again doesn't leave its old one behind.
        static WATCHING: RefCell<HashMap<String, i64>> = RefCell::default();
    }

    pub fn watch(
        platform: &PlatformWebview,
        label: String,
        on_click: Channel<Clicked>,
    ) -> Result<()> {
        let webview: ICoreWebView2_11 = unsafe { platform.controller().CoreWebView2()? }.cast()?;
        let handler = ContextMenuRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            unsafe { args.SetHandled(true)? };
            let _ = on_click.send(clicked(&args)?);
            Ok(())
        }));
        let mut token = 0;
        WATCHING.with_borrow_mut(|watching| unsafe {
            if let Some(before) = watching.remove(&label) {
                let _ = webview.remove_ContextMenuRequested(before);
            }
            webview.add_ContextMenuRequested(&handler, &mut token)?;
            watching.insert(label, token);
            Ok(())
        })
    }

    fn yes(read: impl FnOnce(*mut BOOL) -> Result<()>) -> Result<bool> {
        let mut value = BOOL::default();
        read(&mut value)?;
        Ok(value.as_bool())
    }

    fn text(read: impl FnOnce(*mut PWSTR) -> Result<()>) -> Result<String> {
        let mut value = PWSTR::null();
        read(&mut value)?;
        Ok(take_pwstr(value))
    }

    fn clicked(args: &ICoreWebView2ContextMenuRequestedEventArgs) -> Result<Clicked> {
        unsafe {
            let target = args.ContextMenuTarget()?;
            let mut at = POINT::default();
            args.Location(&mut at)?;
            let mut clicked = Clicked {
                x: at.x,
                y: at.y,
                editable: yes(|value| target.IsEditable(value))?,
                ..Clicked::default()
            };
            if yes(|value| target.HasSelection(value))? {
                clicked.selected = Some(text(|value| target.SelectionText(value))?);
            }
            if yes(|value| target.HasLinkUri(value))? {
                clicked.link = Some(text(|value| target.LinkUri(value))?);
            }
            let items = args.MenuItems()?;
            let (mut count, mut misspelled) = (0, false);
            items.Count(&mut count)?;
            for index in 0..count {
                let item = items.GetValueAtIndex(index)?;
                let on = yes(|value| item.IsEnabled(value))?;
                let name = text(|value| item.Name(value))?;
                match name.as_str() {
                    "cut" => clicked.can_cut = on,
                    "copy" => clicked.can_copy = on,
                    "paste" => clicked.can_paste = on,
                    "spellcheck" => misspelled = true,
                    _ => {}
                }
            }
            // The browser selects a misspelled word that is clicked, but keeps its suggestions to itself.
            if let Some(word) = clicked.selected.as_deref().filter(|_| misspelled) {
                clicked.spellings = spellings(word).unwrap_or_default();
            }
            Ok(clicked)
        }
    }

    /// In the language of Windows, which is the one the browser checks in.
    fn spellings(word: &str) -> Result<Vec<String>> {
        unsafe {
            let factory: ISpellCheckerFactory =
                CoCreateInstance(&SpellCheckerFactory, None, CLSCTX_INPROC_SERVER)?;
            let words = factory
                .CreateSpellChecker(&HSTRING::from(windows_language()?))?
                .Suggest(&HSTRING::from(word))?;
            let mut found = Vec::new();
            while found.len() < MOST_SPELLINGS {
                let mut next = [PWSTR::null()];
                if words.Next(&mut next, None).is_err() || next[0].is_null() {
                    break;
                }
                found.push(take_pwstr(next[0]));
            }
            Ok(found)
        }
    }

    fn windows_language() -> Result<String> {
        let (mut count, mut length) = (0, 0);
        unsafe {
            GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, &mut count, None, &mut length)?;
            let mut names = vec![0; length as usize];
            let into = PWSTR(names.as_mut_ptr());
            GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, &mut count, Some(into), &mut length)?;
            // The names follow each other, each ended by a zero.
            let first = names.split(|unit| *unit == 0).next().unwrap_or_default();
            Ok(String::from_utf16_lossy(first))
        }
    }

    pub fn edit(platform: &PlatformWebview, edit: &Edit) -> Result<()> {
        let press = |command: &str| {
            let params = serde_json::json!({ "type": "rawKeyDown", "commands": [command] });
            ("Input.dispatchKeyEvent", params)
        };
        let (method, params) = match edit {
            Edit::Cut => press("cut"),
            Edit::Copy => press("copy"),
            Edit::Paste => press("paste"),
            Edit::SelectAll => press("selectAll"),
            Edit::Replace(text) => ("Input.insertText", serde_json::json!({ "text": text })),
        };
        let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
        unsafe {
            platform
                .controller()
                .CoreWebView2()?
                .CallDevToolsProtocolMethod(
                    &HSTRING::from(method),
                    &HSTRING::from(params.to_string()),
                    &handler,
                )
        }
    }
}
