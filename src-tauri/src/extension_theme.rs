//! The color themes an extension can add.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

const NEEDED: [&str; 5] = ["background", "surface", "text", "mutedText", "accent"];
const OTHERS: [&str; 31] = [
    "sunken",
    "codeBackground",
    "faintText",
    "button",
    "buttonText",
    "danger",
    "added",
    "merged",
    "syntaxKeyword",
    "syntaxString",
    "syntaxNumber",
    "syntaxTitle",
    "syntaxType",
    "syntaxAttribute",
    "syntaxComment",
    "terminalBlack",
    "terminalRed",
    "terminalGreen",
    "terminalYellow",
    "terminalBlue",
    "terminalMagenta",
    "terminalCyan",
    "terminalWhite",
    "terminalBrightBlack",
    "terminalBrightRed",
    "terminalBrightGreen",
    "terminalBrightYellow",
    "terminalBrightBlue",
    "terminalBrightMagenta",
    "terminalBrightCyan",
    "terminalBrightWhite",
];
const READABLE: f64 = 4.5;
const VISIBLE: f64 = 3.0;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Theme {
    pub id: String,
    pub title: String,
    pub base: Base,
    pub colors: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Base {
    Light,
    Dark,
}

/// Written as `#rgb` or `#rrggbb`: nothing else gets into Tenhand's styles.
fn channels(color: &str) -> Option<[u8; 3]> {
    let hex = color.strip_prefix('#')?;
    if !hex.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    let one = |at: usize| match hex.len() {
        3 => u8::from_str_radix(&hex[at..=at].repeat(2), 16).ok(),
        6 => u8::from_str_radix(&hex[at * 2..at * 2 + 2], 16).ok(),
        _ => None,
    };
    Some([one(0)?, one(1)?, one(2)?])
}

/// The contrast of two colors as WCAG measures it, from 1 to 21.
fn contrast(a: [u8; 3], b: [u8; 3]) -> f64 {
    let light = |color: [u8; 3]| {
        let [red, green, blue] = color.map(|part| {
            let part = f64::from(part) / 255.0;
            if part <= 0.040_45 {
                part / 12.92
            } else {
                ((part + 0.055) / 1.055).powf(2.4)
            }
        });
        0.2126 * red + 0.7152 * green + 0.0722 * blue
    };
    let (a, b) = (light(a), light(b));
    (a.max(b) + 0.05) / (a.min(b) + 0.05)
}

pub fn check(theme: &Theme) -> Result<(), String> {
    let Theme { title, colors, .. } = theme;
    if title.trim().is_empty() || title.chars().count() > 40 {
        return Err("The title of a theme must have 1 to 40 letters.".into());
    }
    for (name, color) in colors {
        if !NEEDED.contains(&name.as_str()) && !OTHERS.contains(&name.as_str()) {
            return Err(format!("The theme {title} has no color \"{name}\" to set."));
        }
        if channels(color).is_none() {
            return Err(format!(
                "\"{color}\" in the theme {title} must be a color such as #1a2b3c."
            ));
        }
    }
    if let Some(name) = NEEDED.iter().find(|name| !colors.contains_key(**name)) {
        return Err(format!("The theme {title} needs the color \"{name}\"."));
    }
    let color = |name: &str| colors.get(name).and_then(|color| channels(color));
    let pairs = [
        ("text", "surface", READABLE),
        ("text", "background", READABLE),
        ("text", "sunken", READABLE),
        ("text", "codeBackground", READABLE),
        ("mutedText", "surface", VISIBLE),
        ("mutedText", "background", VISIBLE),
        ("accent", "surface", VISIBLE),
        ("danger", "surface", VISIBLE),
    ];
    let button = (
        color("buttonText").or(color("surface")),
        color("button").or(color("text")),
    );
    let measured = pairs
        .into_iter()
        .map(|(over, under, least)| (over, under, least, color(over), color(under)))
        .chain([("buttonText", "button", READABLE, button.0, button.1)]);
    for (over, under, least, a, b) in measured {
        if let (Some(a), Some(b)) = (a, b)
            && contrast(a, b) < least
        {
            return Err(format!(
                "The theme {title} is hard to read: \"{over}\" is too close to \"{under}\"."
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn midnight(changes: &[(&str, &str)]) -> Theme {
        let mut colors: BTreeMap<String, String> = [
            ("background", "#0f1424"),
            ("surface", "#171e33"),
            ("text", "#e6eaf5"),
            ("mutedText", "#9aa5c0"),
            ("accent", "#8fb4ff"),
        ]
        .map(|(name, color)| (name.into(), color.into()))
        .into();
        for (name, color) in changes {
            colors.insert((*name).into(), (*color).into());
        }
        Theme {
            id: "midnight".into(),
            title: "Midnight".into(),
            base: Base::Dark,
            colors,
        }
    }

    #[test]
    fn measures_contrast() {
        let of = |a, b| contrast(channels(a).unwrap(), channels(b).unwrap());
        assert!((of("#000", "#ffffff") - 21.0).abs() < 0.01);
        assert!((of("#767676", "#fff") - 4.54).abs() < 0.01);
    }

    #[test]
    fn takes_only_colors_one_can_read() {
        assert_eq!(check(&midnight(&[("terminalRed", "#f66")])), Ok(()));
        let wrong = |name, color| check(&midnight(&[(name, color)])).unwrap_err();
        assert!(wrong("text", "#223").contains("\"text\" is too close"));
        assert!(wrong("button", "#171e34").contains("\"buttonText\" is too close"));
        assert!(wrong("glow", "#fff").contains("no color \"glow\""));
        for color in ["red", "url(x)", "#12345", "#ffffff80", "#é1"] {
            assert!(
                wrong("accent", color).contains("such as #1a2b3c"),
                "{color}"
            );
        }
        let mut bare = midnight(&[]);
        bare.colors.remove("accent");
        assert!(check(&bare).unwrap_err().contains("needs the color"));
    }
}
