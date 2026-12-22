use serde::Serialize;
use serde_json::Value;

use crate::github_api::ApiError;

/// How many rows "Show 50 more" and a search bring.
pub const PAGE: usize = 50;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page<T> {
    pub rows: Vec<T>,
    /// How many there are on GitHub, loaded or not.
    pub total: u32,
    /// GitHub's cursor for the next page, or None at the end.
    pub next: Option<String>,
}

pub fn page_of<T>(connection: &Value, row: impl Fn(&Value) -> T) -> Page<T> {
    let info = &connection["pageInfo"];
    Page {
        rows: rows_of(connection, row),
        total: connection["totalCount"].as_u64().unwrap_or(0) as u32,
        next: (info["hasNextPage"] == true)
            .then(|| info["endCursor"].as_str().map(str::to_string))
            .flatten(),
    }
}

pub fn rows_of<T>(connection: &Value, row: impl Fn(&Value) -> T) -> Vec<T> {
    connection["nodes"]
        .as_array()
        .into_iter()
        .flatten()
        .map(row)
        .collect()
}

/// Adds pages of at most `largest` rows to `page` until it has `count` rows or GitHub has no more.
pub fn read_up_to<T>(
    mut page: Page<T>,
    count: usize,
    largest: usize,
    mut read: impl FnMut(usize, &str) -> Result<Page<T>, ApiError>,
) -> Result<Page<T>, ApiError> {
    while page.rows.len() < count
        && let Some(after) = page.next.take()
    {
        let more = read(largest.min(count - page.rows.len()), &after)?;
        page.rows.extend(more.rows);
        page.total = more.total;
        page.next = more.next;
    }
    Ok(page)
}

/// What someone typed, as plain words for GitHub's search, so it can't add qualifiers such as `repo:`.
pub fn search_words(text: &str) -> String {
    text.split(|c: char| c.is_whitespace() || "\":()".contains(c))
        .map(|word| word.trim_start_matches(['-', '#']))
        .filter(|word| !word.is_empty())
        .map(|word| match word {
            "AND" | "OR" | "NOT" => word.to_lowercase(),
            _ => word.to_string(),
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// The number someone typed, with or without its `#`.
pub fn typed_number(text: &str) -> Option<i32> {
    text.trim()
        .trim_start_matches('#')
        .parse()
        .ok()
        .filter(|number| *number > 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn page(rows: std::ops::Range<u32>, next: Option<&str>) -> Page<u32> {
        Page {
            rows: rows.collect(),
            total: 130,
            next: next.map(str::to_string),
        }
    }

    #[test]
    fn reads_rows_total_and_cursor() {
        let connection = json!({
            "totalCount": 137, "pageInfo": { "hasNextPage": true, "endCursor": "abc" },
            "nodes": [{ "number": 2 }, { "number": 1 }]
        });
        let read = page_of(&connection, |node| node["number"].as_u64().unwrap());
        assert_eq!(
            (read.rows, read.total, read.next.as_deref()),
            (vec![2, 1], 137, Some("abc"))
        );
        let last = json!({ "pageInfo": { "hasNextPage": false, "endCursor": "abc" } });
        assert_eq!(page_of(&last, |_| ()).next, None);
    }

    #[test]
    fn follows_cursors_in_order_until_there_are_enough() {
        let mut asked = Vec::new();
        let read = read_up_to(page(0..50, Some("a")), 120, 50, |first, after| {
            asked.push((first, after.to_string()));
            Ok(match after {
                "a" => page(50..100, Some("b")),
                _ => page(100..120, Some("c")),
            })
        })
        .unwrap();
        assert_eq!(asked, [(50, "a".to_string()), (20, "b".to_string())]);
        assert_eq!(read, page(0..120, Some("c")));
    }

    #[test]
    fn stops_at_the_end_and_asks_for_nothing_extra() {
        let read = read_up_to(page(0..50, Some("a")), 150, 100, |_, _| {
            Ok(page(50..70, None))
        });
        assert_eq!(read.unwrap(), page(0..70, None));
        let enough = read_up_to(page(0..50, Some("a")), 50, 100, |_, _| unreachable!());
        assert_eq!(enough.unwrap(), page(0..50, Some("a")));
    }

    #[test]
    fn a_failed_page_fails_the_read() {
        let read = read_up_to(page(0..50, Some("a")), 100, 50, |_, _| {
            Err(ApiError::Offline)
        });
        assert_eq!(read, Err(ApiError::Offline));
    }

    #[test]
    fn typed_text_stays_plain_words() {
        assert_eq!(search_words("  dark   color "), "dark color");
        assert_eq!(
            search_words("repo:other/x \"a b\" -label:bug NOT #12"),
            "repo other/x a b label bug not 12"
        );
        assert_eq!(typed_number("#12"), Some(12));
        assert_eq!(typed_number("12 colors"), None);
        assert_eq!(typed_number("0"), None);
    }
}
