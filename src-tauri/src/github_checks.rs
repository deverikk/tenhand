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
          workflowRun { event workflow { name } }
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

#[tauri::command]
pub async fn github_pull_checks(repo: String, number: u64) -> Result<PullChecks, ApiError> {
    github_api::blocking(move || fetch(&repo, number)).await
}

#[tauri::command]
pub async fn github_job(repo: String, id: u64) -> Result<JobDetail, ApiError> {
    github_api::blocking(move || job(&repo, id)).await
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
                    "workflowRun": { "event": "push", "workflow": { "name": "CI" } },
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
        assert_eq!(ci.event.as_deref(), Some("push"));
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
}
