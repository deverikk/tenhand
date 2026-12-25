//! What a web page calls itself, for a link the user added.

use std::io::Read;
use std::time::Duration;

/// The title is near the top; the rest of a page isn't needed.
const MOST_READ: u64 = 512 * 1024;
const LONGEST: usize = 200;

#[tauri::command]
pub async fn page_title(url: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || read(&url))
        .await
        .map_err(|error| error.to_string())?
}

fn read(url: &str) -> Result<Option<String>, String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Only web addresses have a title.".into());
    }
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(10)))
        .build()
        .into();
    let mut reply = agent
        .get(url)
        .header("User-Agent", "Tenhand")
        .header("Accept", "text/html")
        .call()
        .map_err(|error| error.to_string())?;
    let mut bytes = Vec::new();
    reply
        .body_mut()
        .as_reader()
        .take(MOST_READ)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    Ok(title_in(&String::from_utf8_lossy(&bytes)))
}

fn title_in(page: &str) -> Option<String> {
    let lower = page.to_ascii_lowercase();
    let tag = lower.find("<title")?;
    let start = tag + lower[tag..].find('>')? + 1;
    let end = start + lower[start..].find("</title")?;
    let words = plain(&page[start..end]);
    let title = words.split_whitespace().collect::<Vec<_>>().join(" ");
    (!title.is_empty()).then(|| title.chars().take(LONGEST).collect())
}

fn plain(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let known = rest
            .find(';')
            .filter(|end| *end <= 10)
            .and_then(|end| Some((entity(&rest[1..end])?, end)));
        match known {
            Some((letter, end)) => {
                out.push(letter);
                rest = &rest[end + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out + rest
}

fn entity(name: &str) -> Option<char> {
    if let Some(number) = name.strip_prefix('#') {
        let code = match number.strip_prefix(['x', 'X']) {
            Some(hex) => u32::from_str_radix(hex, 16),
            None => number.parse(),
        };
        return char::from_u32(code.ok()?);
    }
    Some(match name {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        "nbsp" => ' ',
        "ndash" => '–',
        "mdash" => '—',
        "middot" => '·',
        "hellip" => '…',
        "rsquo" => '’',
        "lsquo" => '‘',
        "raquo" => '»',
        "laquo" => '«',
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_what_a_page_calls_itself() {
        let title = |page| title_in(page);
        assert_eq!(
            title(
                "<html><head><TITLE lang=en>\n Tax &amp; you&#39;re\n  done &#x2014; Docs</TITLE>"
            )
            .as_deref(),
            Some("Tax & you're done — Docs")
        );
        assert_eq!(
            title("<title>AT&T; &unknown;</title>").as_deref(),
            Some("AT&T; &unknown;")
        );
        assert_eq!(title("<title> </title>"), None);
        assert_eq!(title("%PDF-1.7"), None);
    }

    #[test]
    fn reads_only_web_pages() {
        assert!(read("file:///C:/secret.html").is_err());
    }
}
