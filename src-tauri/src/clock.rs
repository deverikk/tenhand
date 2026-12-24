/// Whether Windows shows the time with 24 hours. None when that can't be read.
#[tauri::command]
pub fn clock_24h() -> Option<bool> {
    read()
}

#[cfg(windows)]
fn read() -> Option<bool> {
    use windows::Win32::System::Registry::{HKEY_CURRENT_USER, RRF_RT_REG_SZ, RegGetValueW};
    use windows::core::w;

    let mut format = [0u16; 128];
    let mut bytes = size_of_val(&format) as u32;
    // SAFETY: the buffer outlives the call, which gets its true size.
    let read = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            w!(r"Control Panel\International"),
            w!("sShortTime"),
            RRF_RT_REG_SZ,
            None,
            Some(format.as_mut_ptr().cast()),
            Some(&mut bytes),
        )
    };
    read.is_ok().then(|| {
        let end = format.iter().position(|&c| c == 0).unwrap_or(format.len());
        is_24h(&String::from_utf16_lossy(&format[..end]))
    })
}

#[cfg(not(windows))]
fn read() -> Option<bool> {
    None
}

/// In a format such as `h:mm tt` or `HH:mm`, a capital H counts to 24. Words are in quotes.
fn is_24h(format: &str) -> bool {
    format.split('\'').step_by(2).any(|part| part.contains('H'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_the_clock_formats_apart() {
        assert!(is_24h("HH:mm"));
        assert!(is_24h("H.mm"));
        assert!(!is_24h("h:mm tt"));
        assert!(is_24h("H 'h' mm"));
        assert!(!is_24h("h 'Hours' mm tt"));
    }
}
