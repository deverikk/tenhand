use tauri::{
    AppHandle, Manager,
    window::{ProgressBarState, ProgressBarStatus},
};

pub const BRASS: [u8; 3] = [0xC8, 0xA9, 0x7A];
const INK: [u8; 3] = [0x1D, 0x1D, 0x1F];
const WAITING_PROGRESS: u64 = 50;

pub fn show(app: &AppHandle, running: usize, waiting: usize) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if let Err(error) = window.set_progress_bar(progress(running, waiting)) {
        log_error!("[taskbar] could not show progress: {error}");
    }
    #[cfg(windows)]
    if let Err(error) = window
        .hwnd()
        .map_err(|e| e.to_string())
        .and_then(|hwnd| overlay::set(hwnd, waiting).map_err(|e| e.to_string()))
    {
        log_error!("[taskbar] could not show the waiting count: {error}");
    }
}

fn progress(running: usize, waiting: usize) -> ProgressBarState {
    let (status, progress) = match (running, waiting) {
        (_, 1..) => (ProgressBarStatus::Paused, Some(WAITING_PROGRESS)),
        (1.., 0) => (ProgressBarStatus::Indeterminate, None),
        _ => (ProgressBarStatus::None, None),
    };
    ProgressBarState {
        status: Some(status),
        progress,
    }
}

fn label(count: usize) -> String {
    if count > 9 {
        "9+".into()
    } else {
        count.to_string()
    }
}

fn description(count: usize) -> String {
    match count {
        1 => "1 session needs you".into(),
        count => format!("{count} sessions need you"),
    }
}

// Centred by its ink: DrawText's line box sits digits low.
fn badge(coverage: &[u8], size: u32) -> Vec<u8> {
    let side = size as usize;
    let inked = |pick: fn(usize, usize) -> usize| {
        let lines: Vec<usize> = (0..side * side)
            .filter(|&i| coverage[i] > 0)
            .map(|i| pick(i % side, i / side))
            .collect();
        match (lines.iter().min(), lines.iter().max()) {
            (Some(&first), Some(&last)) => (side as isize - 1 - (first + last) as isize) / 2,
            _ => 0,
        }
    };
    let (dx, dy) = (inked(|x, _| x), inked(|_, y| y));
    let radius = size as f32 / 2.0;
    let mut rgba = vec![0; side * side * 4];
    for y in 0..side {
        for x in 0..side {
            let distance = (x as f32 + 0.5 - radius).hypot(y as f32 + 0.5 - radius);
            let disc = (radius - distance + 0.5).clamp(0.0, 1.0);
            let (sx, sy) = (x as isize - dx, y as isize - dy);
            let ink = if (0..side as isize).contains(&sx) && (0..side as isize).contains(&sy) {
                coverage[sy as usize * side + sx as usize] as f32 / 255.0
            } else {
                0.0
            };
            let pixel = &mut rgba[(y * side + x) * 4..][..4];
            for channel in 0..3 {
                pixel[channel] =
                    (BRASS[channel] as f32 * (1.0 - ink) + INK[channel] as f32 * ink).round() as u8;
            }
            pixel[3] = (disc * 255.0).round() as u8;
        }
    }
    rgba
}

#[cfg(windows)]
mod overlay {
    use std::{ffi::c_void, mem::size_of, ptr::null_mut, slice};

    use windows::{
        Win32::{
            Foundation::{COLORREF, HWND, RECT},
            Graphics::Gdi::{
                ANTIALIASED_QUALITY, BI_RGB, BITMAPINFO, BITMAPINFOHEADER, CLIP_DEFAULT_PRECIS,
                CreateCompatibleDC, CreateDIBSection, CreateFontW, DEFAULT_CHARSET, DIB_RGB_COLORS,
                DT_CENTER, DT_NOPREFIX, DT_SINGLELINE, DT_VCENTER, DeleteDC, DeleteObject,
                DrawTextW, FF_SWISS, FW_BOLD, GdiFlush, OUT_DEFAULT_PRECIS, SelectObject,
                SetBkMode, SetTextColor, TRANSPARENT, VARIABLE_PITCH,
            },
            System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance},
            UI::{
                Shell::{ITaskbarList3, TaskbarList},
                WindowsAndMessaging::{
                    CreateIcon, DestroyIcon, GetSystemMetrics, HICON, SM_CXSMICON,
                },
            },
        },
        core::{HSTRING, PCWSTR, Result, w},
    };

    pub fn set(hwnd: HWND, count: usize) -> Result<()> {
        let taskbar: ITaskbarList3 =
            unsafe { CoCreateInstance(&TaskbarList, None, CLSCTX_INPROC_SERVER)? };
        unsafe { taskbar.HrInit()? };
        if count == 0 {
            return unsafe { taskbar.SetOverlayIcon(hwnd, HICON::default(), PCWSTR::null()) };
        }
        let size = unsafe { GetSystemMetrics(SM_CXSMICON) }.max(16) as u32;
        let rgba = super::badge(&text(&super::label(count), size)?, size);
        let icon = icon(&rgba, size)?;
        let description = HSTRING::from(super::description(count));
        let shown = unsafe { taskbar.SetOverlayIcon(hwnd, icon, &description) };
        unsafe { DestroyIcon(icon)? };
        shown
    }

    // GDI leaves alpha unset, so white text is drawn on black and its brightness read as coverage.
    fn text(text: &str, size: u32) -> Result<Vec<u8>> {
        let side = size as i32;
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: side,
                biHeight: -side,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let height = if text.chars().count() > 1 {
            side * 3 / 5
        } else {
            side * 3 / 4
        };
        unsafe {
            let dc = CreateCompatibleDC(None);
            let mut bits: *mut c_void = null_mut();
            let bitmap = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0);
            let bitmap = match bitmap {
                Ok(bitmap) => bitmap,
                Err(error) => {
                    let _ = DeleteDC(dc);
                    return Err(error);
                }
            };
            let font = CreateFontW(
                -height,
                0,
                0,
                0,
                FW_BOLD.0 as i32,
                0,
                0,
                0,
                DEFAULT_CHARSET,
                OUT_DEFAULT_PRECIS,
                CLIP_DEFAULT_PRECIS,
                ANTIALIASED_QUALITY,
                (VARIABLE_PITCH.0 | FF_SWISS.0) as u32,
                w!("Segoe UI"),
            );
            let old_bitmap = SelectObject(dc, bitmap.into());
            let old_font = SelectObject(dc, font.into());
            SetTextColor(dc, COLORREF(0x00FF_FFFF));
            SetBkMode(dc, TRANSPARENT);
            let mut wide: Vec<u16> = text.encode_utf16().collect();
            let mut rect = RECT {
                left: 0,
                top: 0,
                right: side,
                bottom: side,
            };
            DrawTextW(
                dc,
                &mut wide,
                &mut rect,
                DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX,
            );
            let _ = GdiFlush();
            let pixels = slice::from_raw_parts(bits as *const u8, (size * size * 4) as usize);
            let coverage = pixels
                .as_chunks::<4>()
                .0
                .iter()
                .map(|pixel| pixel[1])
                .collect();
            SelectObject(dc, old_font);
            SelectObject(dc, old_bitmap);
            let _ = DeleteObject(font.into());
            let _ = DeleteObject(bitmap.into());
            let _ = DeleteDC(dc);
            Ok(coverage)
        }
    }

    fn icon(rgba: &[u8], size: u32) -> Result<HICON> {
        let bgra: Vec<u8> = rgba
            .as_chunks::<4>()
            .0
            .iter()
            .flat_map(|p| [p[2], p[1], p[0], p[3]])
            .collect();
        let and_mask = vec![0u8; (size * size) as usize];
        unsafe {
            CreateIcon(
                None,
                size as i32,
                size as i32,
                1,
                32,
                and_mask.as_ptr(),
                bgra.as_ptr(),
            )
        }
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn draws_the_count_with_segoe_ui() {
            let coverage = super::text("7", 28).unwrap();
            assert_eq!(coverage.len(), 28 * 28);
            assert!(coverage.iter().filter(|&&c| c > 128).count() > 20);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shows_activity_while_running_and_pauses_while_waiting() {
        assert!(matches!(
            progress(0, 0),
            ProgressBarState {
                status: Some(ProgressBarStatus::None),
                progress: None
            }
        ));
        assert!(matches!(
            progress(2, 0),
            ProgressBarState {
                status: Some(ProgressBarStatus::Indeterminate),
                progress: None
            }
        ));
        assert!(matches!(
            progress(2, 1),
            ProgressBarState {
                status: Some(ProgressBarStatus::Paused),
                progress: Some(WAITING_PROGRESS)
            }
        ));
        assert!(matches!(
            progress(0, 1),
            ProgressBarState {
                status: Some(ProgressBarStatus::Paused),
                progress: Some(WAITING_PROGRESS)
            }
        ));
    }

    #[test]
    fn caps_the_count_at_nine() {
        assert_eq!(label(3), "3");
        assert_eq!(label(9), "9");
        assert_eq!(label(12), "9+");
    }

    #[test]
    fn tells_screen_readers_what_the_number_means() {
        assert_eq!(description(1), "1 session needs you");
        assert_eq!(description(2), "2 sessions need you");
    }

    #[test]
    fn centres_the_text_on_a_brass_disc() {
        let size = 16;
        let mut text = vec![0; 16 * 16];
        text[2 * 16 + 2] = 255;
        let rgba = badge(&text, size);
        let pixel = |x: usize, y: usize| rgba[(y * 16 + x) * 4..][..4].to_vec();
        assert_eq!(pixel(7, 7), vec![INK[0], INK[1], INK[2], 255]);
        assert_eq!(pixel(8, 3), vec![BRASS[0], BRASS[1], BRASS[2], 255]);
        assert_eq!(pixel(0, 0)[3], 0);
    }
}
