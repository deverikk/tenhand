use serde::Serialize;
use serde_json::{Value, json};

use crate::github_api::{self, ApiError};

const QUERY: &str = r#"
query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      commits(last: 1) { nodes { commit {
        oid
        checkSuites(first: 50) { nodes {
          app { name slug }
          workflowRun { databaseId event workflow { name } }
          checkRuns(first: 100) { nodes {
            databaseId name status conclusion startedAt completedAt detailsUrl
            isRequired(pullRequestNumber: $number)
          } }
        } }
        status { contexts {
          context state targetUrl createdAt
          isRequired(pullRequestNumber: $number)
        } }
      } } }
    }
  }
}
"#;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    /// The Actions job id, when the check came from Actions.
    pub id: Option<u64>,
    pub name: String,
    pub state: &'static str,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
    pub url: Option<String>,
    pub required: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workflow {
    pub name: String,
    /// The Actions run, which is what GitHub re-runs.
    pub run_id: Option<u64>,
    pub event: Option<String>,
    pub jobs: Vec<Job>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullChecks {
    pub sha: String,
    pub workflows: Vec<Workflow>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub name: String,
    pub state: &'static str,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobDetail {
    pub attempt: u32,
    pub runner: Option<String>,
    pub steps: Vec<Step>,
    /// What GitHub attached to the job, such as why it never started.
    pub notes: Vec<String>,
}

/// One word for a check run's or step's status and conclusion, as GraphQL or REST spell them.
fn state_of(status: &Value, conclusion: &Value) -> &'static str {
    let status = status.as_str().unwrap_or("").to_ascii_uppercase();
    if status != "COMPLETED" {
        return if status == "IN_PROGRESS" {
            "running"
        } else {
            "queued"
        };
    }
    match conclusion
        .as_str()
        .unwrap_or("")
        .to_ascii_uppercase()
        .as_str()
    {
        "SUCCESS" => "passed",
        "NEUTRAL" => "neutral",
        "SKIPPED" | "STALE" => "skipped",
        "CANCELLED" => "cancelled",
        _ => "failed",
    }
}

fn status_state(state: &Value) -> &'static str {
    match state.as_str().unwrap_or("") {
        "SUCCESS" => "passed",
        "PENDING" | "EXPECTED" => "running",
        _ => "failed",
    }
}

fn text(value: &Value) -> Option<String> {
    value
        .as_str()
        .filter(|text| !text.is_empty())
        .map(str::to_string)
}

fn workflow_of(suite: &Value) -> Option<Workflow> {
    let runs = suite["checkRuns"]["nodes"].as_array()?;
    if runs.is_empty() {
        return None;
    }
    let from_actions = suite["app"]["slug"] == "github-actions";
    let jobs = runs
        .iter()
        .map(|run| Job {
            id: if from_actions {
                run["databaseId"].as_u64()
            } else {
                None
            },
            name: run["name"].as_str().unwrap_or("Check").to_string(),
            state: state_of(&run["status"], &run["conclusion"]),
            started_at: text(&run["startedAt"]),
            completed_at: text(&run["completedAt"]),
            url: text(&run["detailsUrl"]),
            required: run["isRequired"].as_bool().unwrap_or(false),
        })
        .collect();
    let name = text(&suite["workflowRun"]["workflow"]["name"])
        .or_else(|| text(&suite["app"]["name"]))
        .unwrap_or_else(|| "Checks".to_string());
    Some(Workflow {
        name,
        run_id: suite["workflowRun"]["databaseId"].as_u64(),
        event: text(&suite["workflowRun"]["event"]),
        jobs,
    })
}

fn statuses_of(contexts: &Value) -> Option<Workflow> {
    let contexts = contexts
        .as_array()
        .filter(|contexts| !contexts.is_empty())?;
    let jobs = contexts
        .iter()
        .map(|context| Job {
            id: None,
            name: context["context"].as_str().unwrap_or("Status").to_string(),
            state: status_state(&context["state"]),
            started_at: text(&context["createdAt"]),
            completed_at: None,
            url: text(&context["targetUrl"]),
            required: context["isRequired"].as_bool().unwrap_or(false),
        })
        .collect();
    Some(Workflow {
        name: "Statuses".to_string(),
        run_id: None,
        event: None,
        jobs,
    })
}

fn checks_of(commit: &Value) -> PullChecks {
    let suites = commit["checkSuites"]["nodes"].as_array();
    let mut workflows: Vec<Workflow> = suites
        .into_iter()
        .flatten()
        .filter_map(workflow_of)
        .collect();
    workflows.extend(statuses_of(&commit["status"]["contexts"]));
    PullChecks {
        sha: commit["oid"].as_str().unwrap_or("").to_string(),
        workflows,
    }
}

fn fetch(repo: &str, number: u64) -> Result<PullChecks, ApiError> {
    let (owner, name) = repo.split_once('/').ok_or(ApiError::NoAccess)?;
    let reply = github_api::graphql(
        QUERY,
        json!({ "owner": owner, "name": name, "number": number }),
    )?;
    let pull = &reply["data"]["repository"]["pullRequest"];
    if pull.is_null() {
        return Err(match reply["errors"][0]["message"].as_str() {
            Some(message) if reply["errors"][0]["type"] != "NOT_FOUND" => ApiError::failed(message),
            _ => ApiError::NoAccess,
        });
    }
    Ok(checks_of(&pull["commits"]["nodes"][0]["commit"]))
}

fn notes_of(annotations: &Value) -> Vec<String> {
    let annotations = annotations.as_array().into_iter().flatten();
    annotations
        .filter_map(|note| text(&note["message"]))
        .collect()
}

fn detail_of(job: &Value, notes: Vec<String>) -> JobDetail {
    let labels = job["labels"].as_array().into_iter().flatten();
    let steps = job["steps"].as_array().into_iter().flatten();
    JobDetail {
        attempt: job["run_attempt"].as_u64().unwrap_or(1) as u32,
        runner: labels.filter_map(Value::as_str).next().map(str::to_string),
        steps: steps
            .map(|step| Step {
                name: step["name"].as_str().unwrap_or("Step").to_string(),
                state: state_of(&step["status"], &step["conclusion"]),
                started_at: text(&step["started_at"]),
                completed_at: text(&step["completed_at"]),
            })
            .collect(),
        notes,
    }
}

fn job(repo: &str, id: u64) -> Result<JobDetail, ApiError> {
    let job = github_api::get(&format!("repos/{repo}/actions/jobs/{id}"))?;
    let notes = github_api::get(&format!(
        "repos/{repo}/check-runs/{id}/annotations?per_page=20"
    ))
    .map(|annotations| notes_of(&annotations))
    .unwrap_or_default();
    Ok(detail_of(&job, notes))
}

const LOG_LIMIT: usize = 16 * 1024 * 1024;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogLine {
    pub text: String,
    /// "err", "group", "dim" or "" for a plain line.
    pub kind: &'static str,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobLog {
    /// One list of lines per step, in the job's step order.
    pub steps: Vec<Vec<LogLine>>,
    /// The log was longer than we read.
    pub cut: bool,
}

fn strip_ansi(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.next() == Some('[') {
                for code in chars.by_ref() {
                    if ('@'..='~').contains(&code) {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(c);
    }
    out
}

/// Splits off the timestamp GitHub puts before every log line, cut to whole seconds.
fn split_stamp(line: &str) -> (Option<&str>, &str) {
    match line.split_once(' ') {
        Some((stamp, rest))
            if stamp.len() >= 20 && stamp.ends_with('Z') && stamp.as_bytes()[10] == b'T' =>
        {
            (stamp.get(..19), rest)
        }
        _ => (None, line),
    }
}

fn line_of(text: &str) -> Option<LogLine> {
    let line = |text: &str, kind| {
        Some(LogLine {
            text: text.to_string(),
            kind,
        })
    };
    if let Some((tag, body)) = text
        .strip_prefix("##[")
        .and_then(|rest| rest.split_once(']'))
    {
        return match tag {
            "endgroup" => None,
            "group" | "command" | "warning" => line(body, "group"),
            "error" => line(body, "err"),
            "debug" => line(body, "dim"),
            _ => line(body, ""),
        };
    }
    let start = text.trim_start();
    let failed = ["×", "✗", "FAIL ", "Error:", "error:", "error["]
        .iter()
        .any(|mark| start.starts_with(mark))
        || start.contains("AssertionError");
    let kind = if failed {
        "err"
    } else if start.starts_with('✓') {
        "dim"
    } else {
        ""
    };
    line(text, kind)
}

/// The runner's own first line for steps that have no group named after them.
fn opens_step(line: &str, name: &str) -> bool {
    match line {
        "Post job cleanup." => name.starts_with("Post "),
        "Cleaning up orphan processes" => name == "Complete job",
        _ => false,
    }
}

pub struct StepStart {
    pub name: String,
    /// Whole seconds, as GitHub reports them; None for a step that never ran.
    pub started_at: Option<String>,
}

/// A step begins at the group named after it, or at the runner's marker. Step times are only
/// whole seconds, so a timestamp moves a line on only once a full second has passed.
fn log_of(text: &str, steps: &[StepStart]) -> Vec<Vec<LogLine>> {
    let mut lines: Vec<Vec<LogLine>> = (0..steps.len().max(1)).map(|_| Vec::new()).collect();
    let mut at = 0;
    for raw in text.trim_start_matches('\u{feff}').lines() {
        let (stamp, body) = split_stamp(raw);
        let body = strip_ansi(body);
        let group = body.strip_prefix("##[group]");
        let named = (at + 1..steps.len()).find(|&next| {
            group == Some(steps[next].name.as_str()) || opens_step(&body, &steps[next].name)
        });
        if let Some(next) = named {
            at = next;
        } else if let Some(stamp) = stamp {
            while let Some(next) =
                (at + 1..steps.len()).find(|&next| steps[next].started_at.is_some())
            {
                let start = steps[next].started_at.as_deref().unwrap_or_default();
                if start.get(..19).unwrap_or(start) >= stamp {
                    break;
                }
                at = next;
            }
        }
        lines[at].extend(line_of(&body));
    }
    lines
}

fn job_log(repo: &str, id: u64) -> Result<Option<JobLog>, ApiError> {
    let job = github_api::get(&format!("repos/{repo}/actions/jobs/{id}"))?;
    let steps: Vec<StepStart> = job["steps"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|step| StepStart {
            name: step["name"].as_str().unwrap_or("").to_string(),
            started_at: (step["conclusion"] != "skipped")
                .then(|| text(&step["started_at"]))
                .flatten(),
        })
        .collect();
    let Some(bytes) =
        github_api::get_raw(&format!("repos/{repo}/actions/jobs/{id}/logs"), LOG_LIMIT)?
    else {
        return Ok(None);
    };
    let cut = bytes.len() > LOG_LIMIT;
    let text = String::from_utf8_lossy(&bytes[..bytes.len().min(LOG_LIMIT)]);
    Ok(Some(JobLog {
        steps: log_of(&text, &steps),
        cut,
    }))
}

#[tauri::command]
pub async fn github_job_log(repo: String, id: u64) -> Result<Option<JobLog>, ApiError> {
    github_api::blocking(repo.clone(), move || job_log(&repo, id)).await
}

#[tauri::command]
pub async fn github_rerun_failed(repo: String, runs: Vec<u64>) -> Result<(), ApiError> {
    github_api::blocking(repo.clone(), move || {
        for run in runs {
            github_api::post(&format!(
                "repos/{repo}/actions/runs/{run}/rerun-failed-jobs"
            ))?;
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn github_pull_checks(repo: String, number: u64) -> Result<PullChecks, ApiError> {
    github_api::blocking(repo.clone(), move || fetch(&repo, number)).await
}

#[tauri::command]
pub async fn github_job(repo: String, id: u64) -> Result<JobDetail, ApiError> {
    github_api::blocking(repo.clone(), move || job(&repo, id)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_each_state() {
        let state = |status: &str, conclusion: Value| state_of(&json!(status), &conclusion);
        assert_eq!(state("QUEUED", Value::Null), "queued");
        assert_eq!(state("in_progress", Value::Null), "running");
        assert_eq!(state("COMPLETED", json!("SUCCESS")), "passed");
        assert_eq!(state("completed", json!("failure")), "failed");
        assert_eq!(state("COMPLETED", json!("TIMED_OUT")), "failed");
        assert_eq!(state("COMPLETED", json!("SKIPPED")), "skipped");
        assert_eq!(state("COMPLETED", json!("CANCELLED")), "cancelled");
    }

    #[test]
    fn groups_jobs_by_workflow() {
        let commit = json!({
            "oid": "a3f9c21",
            "checkSuites": { "nodes": [
                {
                    "app": { "name": "GitHub Actions", "slug": "github-actions" },
                    "workflowRun": { "databaseId": 41, "event": "push", "workflow": { "name": "CI" } },
                    "checkRuns": { "nodes": [
                        { "databaseId": 7, "name": "lint", "status": "COMPLETED", "conclusion": "SUCCESS",
                          "startedAt": "2026-12-20T10:00:00Z", "completedAt": "2026-12-20T10:00:38Z",
                          "detailsUrl": "https://github.com/a/b/actions/runs/1/job/7", "isRequired": true }
                    ] }
                },
                { "app": { "name": "Dependabot", "slug": "dependabot" }, "workflowRun": null, "checkRuns": { "nodes": [] } },
                {
                    "app": { "name": "Vercel", "slug": "vercel" }, "workflowRun": null,
                    "checkRuns": { "nodes": [
                        { "databaseId": 9, "name": "deploy", "status": "IN_PROGRESS", "conclusion": null,
                          "startedAt": "2026-12-20T10:01:00Z", "completedAt": null, "detailsUrl": "", "isRequired": false }
                    ] }
                }
            ] },
            "status": { "contexts": [
                { "context": "ci/legacy", "state": "ERROR", "targetUrl": null, "createdAt": "2026-12-20T10:00:00Z", "isRequired": false }
            ] }
        });
        let checks = checks_of(&commit);
        assert_eq!(checks.sha, "a3f9c21");
        let names: Vec<_> = checks.workflows.iter().map(|w| w.name.as_str()).collect();
        assert_eq!(names, ["CI", "Vercel", "Statuses"]);
        let ci = &checks.workflows[0];
        assert_eq!((ci.event.as_deref(), ci.run_id), (Some("push"), Some(41)));
        assert_eq!(checks.workflows[1].run_id, None);
        assert_eq!(
            ci.jobs[0],
            Job {
                id: Some(7),
                name: "lint".into(),
                state: "passed",
                started_at: Some("2026-12-20T10:00:00Z".into()),
                completed_at: Some("2026-12-20T10:00:38Z".into()),
                url: Some("https://github.com/a/b/actions/runs/1/job/7".into()),
                required: true,
            }
        );
        let deploy = &checks.workflows[1].jobs[0];
        assert_eq!(
            (deploy.id, deploy.state, deploy.url.as_deref()),
            (None, "running", None)
        );
        assert_eq!(checks.workflows[2].jobs[0].state, "failed");
    }

    #[test]
    fn a_commit_without_checks_has_no_workflows() {
        let checks =
            checks_of(&json!({ "oid": "abc", "checkSuites": { "nodes": [] }, "status": null }));
        assert!(checks.workflows.is_empty());
    }

    #[test]
    fn keeps_annotation_messages() {
        let notes =
            notes_of(&json!([{ "message": "The job was not started" }, { "message": "" }, {}]));
        assert_eq!(notes, ["The job was not started"]);
    }

    #[test]
    fn reads_a_job_detail() {
        let job = json!({
            "run_attempt": 2, "labels": ["windows-latest"],
            "steps": [
                { "name": "Set up job", "status": "completed", "conclusion": "success",
                  "started_at": "2026-12-20T10:00:00Z", "completed_at": "2026-12-20T10:00:04Z" },
                { "name": "Run npm test", "status": "in_progress", "conclusion": null,
                  "started_at": "2026-12-20T10:00:04Z", "completed_at": null }
            ]
        });
        let detail = detail_of(&job, vec!["Not started".into()]);
        assert_eq!(detail.attempt, 2);
        assert_eq!(detail.runner.as_deref(), Some("windows-latest"));
        assert_eq!(detail.steps.len(), 2);
        assert_eq!(
            (detail.steps[0].state, detail.steps[1].state),
            ("passed", "running")
        );
        assert_eq!(detail.notes, ["Not started"]);
    }

    #[test]
    fn strips_colour_codes() {
        assert_eq!(
            strip_ansi("\u{1b}[31m× failed\u{1b}[0m done"),
            "× failed done"
        );
    }

    #[test]
    fn styles_markers_and_results() {
        let kind = |text: &str| line_of(text).map(|line| (line.text, line.kind));
        assert_eq!(
            kind("##[group]Run npm test"),
            Some(("Run npm test".into(), "group"))
        );
        assert_eq!(
            kind("##[error]Process completed with exit code 1."),
            Some(("Process completed with exit code 1.".into(), "err"))
        );
        assert_eq!(kind("##[endgroup]"), None);
        assert_eq!(
            kind("   × folds accents"),
            Some(("   × folds accents".into(), "err"))
        );
        assert_eq!(
            kind(" ✓ index.test.ts (9 tests)"),
            Some((" ✓ index.test.ts (9 tests)".into(), "dim"))
        );
        assert_eq!(kind("plain"), Some(("plain".into(), "")));
    }

    fn step(name: &str, started_at: Option<&str>) -> StepStart {
        StepStart {
            name: name.to_string(),
            started_at: started_at.map(str::to_string),
        }
    }

    fn texts(steps: &[Vec<LogLine>], n: usize) -> Vec<&str> {
        steps[n].iter().map(|line| line.text.as_str()).collect()
    }

    #[test]
    fn splits_at_the_groups_named_after_steps() {
        let log = "\u{feff}2026-12-20T10:00:00.1000000Z Current runner version\n\
                   2026-12-20T10:00:04.2000000Z still setting up\n\
                   2026-12-20T10:00:04.5000000Z ##[group]Run npm test\n\
                   continued line\n\
                   2026-12-20T10:00:06.1000000Z  ✓ index.test.ts\n\
                   2026-12-20T10:00:06.2000000Z ##[error]exit code 1\n\
                   2026-12-20T10:00:06.3000000Z Post job cleanup.\n\
                   2026-12-20T10:00:06.4000000Z Cleaning up orphan processes\n";
        let steps = [
            step("Set up job", Some("2026-12-20T10:00:00Z")),
            step("Lint", None),
            step("Run npm test", Some("2026-12-20T10:00:04Z")),
            step("Post Run actions/checkout@v7", Some("2026-12-20T10:00:06Z")),
            step("Complete job", Some("2026-12-20T10:00:06Z")),
        ];
        let lines = log_of(log, &steps);
        assert_eq!(
            texts(&lines, 0),
            ["Current runner version", "still setting up"]
        );
        assert!(texts(&lines, 1).is_empty());
        assert_eq!(
            texts(&lines, 2),
            [
                "Run npm test",
                "continued line",
                " ✓ index.test.ts",
                "exit code 1"
            ]
        );
        assert_eq!((lines[2][2].kind, lines[2][3].kind), ("dim", "err"));
        assert_eq!(texts(&lines, 3), ["Post job cleanup."]);
        assert_eq!(texts(&lines, 4), ["Cleaning up orphan processes"]);
    }

    #[test]
    fn moves_on_by_time_once_a_second_has_passed() {
        let log = "2026-12-20T10:00:04.9000000Z last of setup\n\
                   2026-12-20T10:00:05.1000000Z npm notice\n";
        let steps = [
            step("Set up job", Some("2026-12-20T10:00:00Z")),
            step("Install dependencies", Some("2026-12-20T10:00:04Z")),
        ];
        let lines = log_of(log, &steps);
        assert_eq!(texts(&lines, 0), ["last of setup"]);
        assert_eq!(texts(&lines, 1), ["npm notice"]);
    }

    #[test]
    fn a_job_without_steps_keeps_its_log() {
        let steps = log_of("2026-12-20T10:00:00.0000000Z hello\n", &[]);
        assert_eq!(steps.len(), 1);
        assert_eq!(steps[0][0].text, "hello");
    }
}
