//! Looks for work before a session starts, so a loop with nothing to do costs nothing.

use std::{
    cell::RefCell,
    collections::{BTreeMap, HashSet, VecDeque},
    path::{Path, PathBuf},
    time::Duration,
};

use serde::Serialize;
use serde_json::{Map, Value};
use tauri::{AppHandle, Manager};

use crate::{
    connectors::project_of,
    db::Database,
    loops, project_settings,
    setup::powershell,
    shells,
    stoppable::{Commands, End, Pipe},
};

const LIMIT: Duration = Duration::from_secs(5 * 60);
const MOST_OUTPUT: usize = 1024 * 1024;
const MOST_WORK: usize = 100;
const LONGEST_ERROR: usize = 300;

#[derive(Debug, PartialEq, Serialize)]
pub struct Work {
    id: String,
    title: String,
    why: String,
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    work: Vec<Work>,
    /// In seconds.
    check_again_in: Option<i64>,
}

/// A loop without a check finds nothing here, but is still refused when it isn't allowed.
#[tauri::command(async)]
pub fn check_loop(folder: PathBuf, name: String, app: AppHandle) -> Result<Found, String> {
    let project = project_of(&folder);
    let check = loops::allowed_check(&app.state::<Database>().lock(), &project, &name)?;
    let Some(check) = check else {
        return Ok(Found::default());
    };
    run(
        &app.state::<Commands>(),
        &format!("loop-check {} {name}", project.display()),
        &project,
        &check,
        &project_settings::variables(&app, &project),
        LIMIT,
    )
}

fn run(
    commands: &Commands,
    id: &str,
    project: &Path,
    check: &str,
    variables: &BTreeMap<String, String>,
    limit: Duration,
) -> Result<Found, String> {
    let mut command = powershell(project);
    // Windows' own code page would lose letters in what the check answers.
    let line = format!(
        "[Console]::OutputEncoding = [Text.UTF8Encoding]::new()\n{}",
        shells::with_exit_code(check)
    );
    command.args(["-Command", &line]).envs(variables);
    let said = RefCell::new(Tail::default());
    let complaint = RefCell::new(String::new());
    let end = commands
        .run_with(id, command, Some(limit), None, |pipe, line| match pipe {
            Pipe::Output => said.borrow_mut().push(line),
            Pipe::Errors if line.trim().is_empty() => {}
            Pipe::Errors => {
                *complaint.borrow_mut() = line.trim().chars().take(LONGEST_ERROR).collect();
            }
        })
        .map_err(|error| format!("The check couldn't start: {error}"))?;
    let problem = match end {
        End::Exited { code: 0 } => match answer(&said.into_inner().text()) {
            Some(found) => return Ok(found),
            None => "The check didn't answer with a list of work.".into(),
        },
        End::Exited { code } => format!("The check failed with code {code}."),
        End::TimedOut => format!(
            "The check took longer than {} minutes.",
            limit.as_secs() / 60
        ),
        End::Stopped => "The check was stopped.".into(),
    };
    Err(format!("{problem} {}", complaint.into_inner())
        .trim_end()
        .to_owned())
}

/// The last of what was said, as the answer comes at the end.
#[derive(Default)]
struct Tail {
    lines: VecDeque<String>,
    size: usize,
}

impl Tail {
    fn push(&mut self, line: String) {
        self.size += line.len() + 1;
        self.lines.push_back(line);
        while self.size > MOST_OUTPUT {
            let Some(dropped) = self.lines.pop_front() else {
                break;
            };
            self.size -= dropped.len() + 1;
        }
    }

    fn text(self) -> String {
        Vec::from(self.lines).join("\n")
    }
}

fn answer(said: &str) -> Option<Found> {
    let mut last = None;
    let mut rest = said;
    while let Some(start) = rest.find('{') {
        rest = &rest[start..];
        let mut objects =
            serde_json::Deserializer::from_str(rest).into_iter::<Map<String, Value>>();
        match objects.next() {
            Some(Ok(object)) => {
                rest = &rest[objects.byte_offset()..];
                if object.get("work").is_some_and(Value::is_array) {
                    last = Some(object);
                }
            }
            _ => rest = &rest[1..],
        }
    }
    last.map(|object| Found {
        work: work_in(&object["work"]),
        check_again_in: object
            .get("checkAgainIn")
            .and_then(Value::as_f64)
            .map(|seconds| seconds.clamp(60.0, 86_400.0) as i64),
    })
}

fn work_in(list: &Value) -> Vec<Work> {
    let text = |value: &Value| match value {
        Value::String(text) => text.trim().to_owned(),
        Value::Number(number) => number.to_string(),
        _ => String::new(),
    };
    let mut seen = HashSet::new();
    list.as_array()
        .into_iter()
        .flatten()
        .filter_map(|one| {
            let id = text(&one["id"]);
            if id.is_empty() || !seen.insert(id.clone()) {
                return None;
            }
            let title = Some(text(&one["title"])).filter(|title| !title.is_empty());
            Some(Work {
                title: title.unwrap_or_else(|| id.clone()),
                why: text(&one["why"]),
                id,
            })
        })
        .take(MOST_WORK)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn work(id: &str, title: &str, why: &str) -> Work {
        Work {
            id: id.into(),
            title: title.into(),
            why: why.into(),
        }
    }

    #[test]
    fn takes_the_last_answer_among_other_lines() {
        let found = answer(
            "looking {at 3}\n{\"work\":[{\"id\":1}]}\n{\"work\":[\n {\"id\":7,\"title\":\"Fix it\",\"why\":\"red\"},\n \
             {\"id\":\"7\"},{\"title\":\"no id\"},{\"id\":\" b \",\"work\":[]}, 5\n],\"checkAgainIn\":5}\n{\"done\":true}\nbye",
        )
        .unwrap();
        assert_eq!(found.work, [work("7", "Fix it", "red"), work("b", "b", "")]);
        assert_eq!(found.check_again_in, Some(60));

        let again = |seconds: &str| {
            answer(&format!(r#"{{"work":[],"checkAgainIn":{seconds}}}"#))
                .unwrap()
                .check_again_in
        };
        assert_eq!(again("90.5"), Some(90));
        assert_eq!(again("1e9"), Some(86_400));
        assert_eq!(again("null"), None);
        for unreadable in ["", "[]", "{\"work\":3}", "{\"work\":[", "{\"other\":[]}"] {
            assert_eq!(answer(unreadable), None, "{unreadable}");
        }
    }

    #[test]
    fn takes_at_most_a_hundred() {
        let list: Vec<Value> = (0..150).map(|id| serde_json::json!({ "id": id })).collect();
        let found = answer(&serde_json::json!({ "work": list }).to_string()).unwrap();
        assert_eq!(found.work.len(), MOST_WORK);
    }

    #[test]
    fn keeps_only_the_end_of_a_long_output() {
        let mut tail = Tail::default();
        for _ in 0..30 {
            tail.push("x".repeat(100_000));
        }
        tail.push(r#"{"work":[]}"#.into());
        let text = tail.text();
        assert!(text.len() <= MOST_OUTPUT);
        assert!(answer(&text).is_some());
    }

    #[cfg(windows)]
    #[test]
    fn runs_the_check_in_the_project_and_says_why_it_failed() {
        let root = std::env::temp_dir().join(format!("tenhand-loop-check-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let variables = BTreeMap::from([("WHO".to_owned(), "Žilvinas".to_owned())]);
        let look = |check: &str, seconds: u64| {
            let limit = Duration::from_secs(seconds);
            run(&Commands::default(), "a", &root, check, &variables, limit)
        };
        let found = look(
            "'{\"work\":[{\"id\":\"' + (Split-Path -Leaf (Get-Location)) + '\",\"title\":\"' + $env:WHO + '\"}]}'",
            60,
        )
        .unwrap();
        let folder = root.file_name().unwrap().to_string_lossy();
        assert_eq!(found.work, [work(&folder, "Žilvinas", "")]);

        assert_eq!(
            look(
                "[Console]::Error.WriteLine('not signed in'); cmd /c exit 3",
                60
            ),
            Err("The check failed with code 3. not signed in".into())
        );
        assert_eq!(
            look("'hi'", 60),
            Err("The check didn't answer with a list of work.".into())
        );
        let late = look("Start-Sleep 60", 2).unwrap_err();
        assert!(late.starts_with("The check took longer"), "{late}");
        std::fs::remove_dir_all(&root).ok();
    }
}
