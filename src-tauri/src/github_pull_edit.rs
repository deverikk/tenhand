use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, State};

use crate::commit::cap;
use crate::github_api::{self, ApiError};
use crate::pull_open::{MAX_DIFF, MAX_EXAMPLE};
use crate::sidecar::{Command, Sidecar};
use crate::worktree::git;

/// How many of the pull request's files are looked up for who wrote them.
const FILES_ASKED: usize = 4;
const HISTORY: u64 = 40;

const PEOPLE: &str = r#"
query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    viewerPermission
    pullRequest(number: $number) {
      id isDraft viewerCanUpdate viewerDidAuthor
      latestReviews(first: 50) { nodes { state submittedAt author { login } } }
      reviewRequests(first: 50) {
        nodes { requestedReviewer { ... on User { login } ... on Bot { login } ... on Team { name slug } } }
      }
      timelineItems(last: 100, itemTypes: [REVIEW_REQUESTED_EVENT]) {
        nodes { ... on ReviewRequestedEvent {
          createdAt requestedReviewer { ... on User { login } ... on Bot { login } ... on Team { slug } }
        } }
      }
    }
  }
}"#;

const READY: &str = r#"
mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { clientMutationId } }"#;

const DRAFT: &str = r#"
mutation($id: ID!) { convertPullRequestToDraft(input: { pullRequestId: $id }) { clientMutationId } }"#;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reviewer {
    /// A login, or a team's slug.
    pub id: String,
    pub name: String,
    pub team: bool,
    /// asked, approved, changes, commented or dismissed.
    pub state: String,
    pub at: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct People {
    pub id: String,
    pub draft: bool,
    /// The author and people who can write to the repository.
    pub can_edit: bool,
    /// Asking for a review takes more: GitHub refuses an author without access to the repository.
    pub can_ask: bool,
    pub reviewers: Vec<Reviewer>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Choice {
    pub id: String,
    pub name: String,
    pub team: bool,
    pub why: Option<String>,
}

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Choices {
    pub suggested: Vec<Choice>,
    pub everyone: Vec<Choice>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Refused {
    pub id: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Written {
    pub title: String,
    pub body: String,
}

#[derive(Debug, Deserialize)]
pub struct Asked {
    pub id: String,
    pub team: bool,
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or("").to_string()
}

fn nodes(value: &Value) -> impl DoubleEndedIterator<Item = &Value> {
    value["nodes"].as_array().into_iter().flatten()
}

fn who(reviewer: &Value) -> Option<(String, bool)> {
    match reviewer["login"].as_str() {
        Some(login) => Some((login.into(), false)),
        None => reviewer["slug"].as_str().map(|slug| (slug.into(), true)),
    }
}

fn people_of(repo: &Value) -> People {
    let pull = &repo["pullRequest"];
    let asked_at = |id: &str, team: bool| {
        nodes(&pull["timelineItems"])
            .filter(|event| who(&event["requestedReviewer"]) == Some((id.to_string(), team)))
            .filter_map(|event| event["createdAt"].as_str())
            .next_back()
            .map(str::to_string)
    };
    let mut reviewers: Vec<Reviewer> = nodes(&pull["reviewRequests"])
        .filter_map(|request| {
            let found = &request["requestedReviewer"];
            let (id, team) = who(found)?;
            Some(Reviewer {
                name: found["name"].as_str().unwrap_or(&id).to_string(),
                at: asked_at(&id, team),
                state: "asked".into(),
                id,
                team,
            })
        })
        .collect();
    for review in nodes(&pull["latestReviews"]) {
        let Some(login) = review["author"]["login"].as_str() else {
            continue;
        };
        if reviewers.iter().any(|one| !one.team && one.id == login) {
            continue;
        }
        let state = match review["state"].as_str().unwrap_or("") {
            "APPROVED" => "approved",
            "CHANGES_REQUESTED" => "changes",
            "COMMENTED" => "commented",
            "DISMISSED" => "dismissed",
            _ => continue,
        };
        reviewers.push(Reviewer {
            id: login.into(),
            name: login.into(),
            team: false,
            state: state.into(),
            at: review["submittedAt"].as_str().map(str::to_string),
        });
    }
    let permission = repo["viewerPermission"].as_str().unwrap_or("");
    let writes = matches!(permission, "ADMIN" | "MAINTAIN" | "WRITE");
    People {
        id: text(&pull["id"]),
        draft: pull["isDraft"] == true,
        can_edit: pull["viewerCanUpdate"] == true && (writes || pull["viewerDidAuthor"] == true),
        can_ask: writes || permission == "TRIAGE",
        reviewers,
    }
}

fn split(repo: &str) -> Result<(&str, &str), ApiError> {
    repo.split_once('/').ok_or(ApiError::NoAccess)
}

fn people(repo: &str, number: u64) -> Result<People, ApiError> {
    let (owner, name) = split(repo)?;
    let reply = github_api::graphql(
        PEOPLE,
        json!({ "owner": owner, "name": name, "number": number }),
    )?;
    let found = &reply["data"]["repository"];
    if found["pullRequest"].is_null() {
        return Err(github_api::graphql_error(&reply).unwrap_or(ApiError::NoAccess));
    }
    Ok(people_of(found))
}

/// Who can be asked, who touched the files last, and whose reviews GitHub suggests, in one question.
fn choices_query(files: usize) -> String {
    let declared: String = (0..files).map(|i| format!(", $f{i}: String!")).collect();
    let histories: String = (0..files)
        .map(|i| {
            format!("f{i}: history(first: {HISTORY}, path: $f{i}) {{ nodes {{ author {{ user {{ login }} }} }} }} ")
        })
        .collect();
    let written = if files == 0 {
        String::new()
    } else {
        format!("baseRef {{ target {{ ... on Commit {{ {histories} }} }} }}")
    };
    format!(
        "query($owner: String!, $name: String!, $number: Int!{declared}) {{
          repository(owner: $owner, name: $name) {{
            assignableUsers(first: 100) {{ nodes {{ login }} }}
            pullRequest(number: $number) {{
              author {{ login }}
              suggestedReviewers {{ isAuthor isCommenter reviewer {{ login }} }}
              {written}
            }}
          }}
        }}"
    )
}

fn file_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn choices_of(repo: &Value, files: &[String], teams: Vec<Choice>) -> Choices {
    let pull = &repo["pullRequest"];
    let author = pull["author"]["login"].as_str().unwrap_or("");
    let able: Vec<&str> = nodes(&repo["assignableUsers"])
        .filter_map(|user| user["login"].as_str())
        .filter(|login| *login != author)
        .collect();
    let mut suggested: Vec<Choice> = Vec::new();
    let mut suggest = |login: &str, why: String| {
        if able.contains(&login) && !suggested.iter().any(|one| one.id == login) {
            suggested.push(Choice {
                id: login.into(),
                name: login.into(),
                team: false,
                why: Some(why),
            });
        }
    };
    for (index, file) in files.iter().enumerate() {
        let wrote: Vec<&str> = nodes(&pull["baseRef"]["target"][format!("f{index}")])
            .filter_map(|commit| commit["author"]["user"]["login"].as_str())
            .collect();
        let most = able
            .iter()
            .map(|login| (*login, wrote.iter().filter(|one| *one == login).count()))
            .filter(|(_, count)| *count > 0)
            .max_by_key(|(_, count)| *count);
        if let Some((login, count)) = most {
            let how = if count * 2 > wrote.len() {
                "Made most changes to"
            } else {
                "Worked on"
            };
            suggest(login, format!("{how} {}", file_name(file)));
        }
    }
    for one in pull["suggestedReviewers"].as_array().into_iter().flatten() {
        let why = if one["isCommenter"] == true {
            "Reviewed this code before"
        } else {
            "Worked on this code"
        };
        suggest(
            one["reviewer"]["login"].as_str().unwrap_or(""),
            why.to_string(),
        );
    }
    let mut everyone: Vec<Choice> = able
        .iter()
        .filter(|login| !suggested.iter().any(|one| one.id == **login))
        .map(|login| Choice {
            id: login.to_string(),
            name: login.to_string(),
            team: false,
            why: None,
        })
        .collect();
    everyone.sort_by_key(|one| one.name.to_lowercase());
    everyone.extend(teams);
    Choices {
        suggested,
        everyone,
    }
}

fn team_note(people: Option<u64>) -> String {
    match people {
        Some(1) => "Team, 1 person".into(),
        Some(count) => format!("Team, {count} people"),
        None => "Team".into(),
    }
}

/// A repository of a person has no teams, and not every account may list them, so nothing here is an error.
fn teams(repo: &str) -> Vec<Choice> {
    let Ok(listed) = github_api::get(&format!("repos/{repo}/teams?per_page=100")) else {
        return Vec::new();
    };
    let listed = listed.as_array().cloned().unwrap_or_default();
    if listed.is_empty() {
        return Vec::new();
    }
    let owner = repo.split('/').next().unwrap_or("");
    let sizes = github_api::graphql(
        "query($owner: String!) { organization(login: $owner) {
           teams(first: 100) { nodes { slug members { totalCount } } } } }",
        json!({ "owner": owner }),
    )
    .unwrap_or(Value::Null);
    let size = |slug: &str| {
        nodes(&sizes["data"]["organization"]["teams"])
            .find(|team| team["slug"] == slug)
            .and_then(|team| team["members"]["totalCount"].as_u64())
    };
    listed
        .iter()
        .filter_map(|team| {
            let slug = team["slug"].as_str()?;
            Some(Choice {
                id: slug.into(),
                name: team["name"].as_str().unwrap_or(slug).into(),
                team: true,
                why: Some(team_note(size(slug))),
            })
        })
        .collect()
}

fn choices(repo: &str, number: u64, files: Vec<String>) -> Result<Choices, ApiError> {
    let (owner, name) = split(repo)?;
    let files: Vec<String> = files.into_iter().take(FILES_ASKED).collect();
    let mut variables = json!({ "owner": owner, "name": name, "number": number });
    for (index, file) in files.iter().enumerate() {
        variables[format!("f{index}")] = json!(file);
    }
    let reply = github_api::graphql(&choices_query(files.len()), variables)?;
    let found = &reply["data"]["repository"];
    if found["pullRequest"].is_null() {
        return Err(github_api::graphql_error(&reply).unwrap_or(ApiError::NoAccess));
    }
    Ok(choices_of(found, &files, teams(repo)))
}

/// GitHub refuses the whole list when one name is wrong, so everyone is asked on their own.
fn change_reviewers(
    repo: &str,
    number: u64,
    ask: Vec<Asked>,
    take_back: Vec<Asked>,
) -> Vec<Refused> {
    let path = format!("repos/{repo}/pulls/{number}/requested_reviewers");
    let send = |method: &'static str, one: Asked| {
        let key = if one.team {
            "team_reviewers"
        } else {
            "reviewers"
        };
        let mut body = json!({ "reviewers": [] });
        body[key] = json!([one.id]);
        github_api::send(method, &path, Some(body))
            .err()
            .map(|error| Refused {
                id: one.id,
                message: why_refused(&error),
            })
    };
    ask.into_iter()
        .filter_map(|one| send("POST", one))
        .chain(take_back.into_iter().filter_map(|one| send("DELETE", one)))
        .collect()
}

fn why_refused(error: &ApiError) -> String {
    match error {
        ApiError::Offline => "GitHub can't be reached".into(),
        ApiError::SignedOut => "Sign in to GitHub in Settings › Account".into(),
        ApiError::NoAccess => "Your account can't ask for reviews here".into(),
        ApiError::RateLimited { .. } => {
            "GitHub asked us to slow down. Try again in a minute".into()
        }
        ApiError::Failed { message } if message.contains("collaborators") => {
            "They don't have access to this repository".into()
        }
        ApiError::Failed { message } => message.clone(),
    }
}

/// GitHub's own editor saves Windows line breaks.
fn unix(text: &str) -> String {
    text.replace("\r\n", "\n")
}

fn same(a: &Written, b: &Written) -> bool {
    a.title.trim() == b.title.trim() && unix(&a.body).trim_end() == unix(&b.body).trim_end()
}

/// Saves the title and description, unless someone changed them since `before` was read: then nothing is
/// saved and what is on GitHub now comes back.
fn save(
    repo: &str,
    number: u64,
    before: Written,
    after: Written,
) -> Result<Option<Written>, ApiError> {
    let path = format!("repos/{repo}/pulls/{number}");
    let pull = github_api::get(&path)?;
    let now = Written {
        title: text(&pull["title"]),
        body: unix(&text(&pull["body"])),
    };
    if same(&now, &after) {
        return Ok(None);
    }
    if !same(&now, &before) {
        return Ok(Some(now));
    }
    github_api::send(
        "PATCH",
        &path,
        Some(json!({ "title": after.title.trim(), "body": after.body })),
    )?;
    Ok(None)
}

#[tauri::command]
pub async fn github_pull_people(repo: String, number: u64) -> Result<People, ApiError> {
    github_api::blocking(repo.clone(), move || people(&repo, number)).await
}

#[tauri::command]
pub async fn github_reviewer_choices(
    repo: String,
    number: u64,
    files: Vec<String>,
) -> Result<Choices, ApiError> {
    github_api::blocking(repo.clone(), move || choices(&repo, number, files)).await
}

#[tauri::command]
pub async fn github_change_reviewers(
    repo: String,
    number: u64,
    ask: Vec<Asked>,
    take_back: Vec<Asked>,
) -> Result<Vec<Refused>, ApiError> {
    github_api::blocking(repo.clone(), move || {
        Ok(change_reviewers(&repo, number, ask, take_back))
    })
    .await
}

#[tauri::command]
pub async fn github_save_pull(
    repo: String,
    number: u64,
    before: Written,
    after: Written,
) -> Result<Option<Written>, ApiError> {
    github_api::blocking(repo.clone(), move || save(&repo, number, before, after)).await
}

#[tauri::command]
pub async fn github_set_draft(repo: String, id: String, draft: bool) -> Result<(), ApiError> {
    github_api::blocking(repo, move || {
        let reply = github_api::graphql(if draft { DRAFT } else { READY }, json!({ "id": id }))?;
        github_api::graphql_error(&reply).map_or(Ok(()), Err)
    })
    .await
}

#[tauri::command]
pub async fn github_close_pull(repo: String, number: u64) -> Result<(), ApiError> {
    github_api::blocking(repo.clone(), move || {
        let path = format!("repos/{repo}/pulls/{number}");
        github_api::send("PATCH", &path, Some(json!({ "state": "closed" }))).map(drop)
    })
    .await
}

#[tauri::command]
pub async fn github_change_base(repo: String, number: u64, base: String) -> Result<(), ApiError> {
    github_api::blocking(repo.clone(), move || {
        let path = format!("repos/{repo}/pulls/{number}");
        github_api::send("PATCH", &path, Some(json!({ "base": base }))).map(drop)
    })
    .await
}

/// The branches on GitHub that match what was typed, up to a hundred.
#[tauri::command]
pub async fn github_branch_names(repo: String, typed: String) -> Result<Vec<String>, ApiError> {
    github_api::blocking(repo.clone(), move || {
        let (owner, name) = split(&repo)?;
        let reply = github_api::graphql(
            r#"query($owner: String!, $name: String!, $typed: String!) {
              repository(owner: $owner, name: $name) {
                refs(refPrefix: "refs/heads/", first: 100, query: $typed) { nodes { name } }
              }
            }"#,
            json!({ "owner": owner, "name": name, "typed": typed }),
        )?;
        if let Some(error) = github_api::graphql_error(&reply) {
            return Err(error);
        }
        Ok(nodes(&reply["data"]["repository"]["refs"])
            .filter_map(|branch| branch["name"].as_str().map(str::to_string))
            .collect())
    })
    .await
}

/// Asks Claude to write the description again from what the pull request holds now.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn redraft_pull_description(
    project: String,
    number: u64,
    base: String,
    head_sha: String,
    title: String,
    current: String,
    request_id: String,
    app: AppHandle,
    sidecar: State<'_, Sidecar>,
) -> Result<(), String> {
    let dir = Path::new(&project);
    let (log, diff) = changes_of(dir, number, &base, &head_sha)?;
    sidecar.send_as(
        &crate::accounts::in_use(&app)?,
        &Command::PullDraft {
            request_id,
            cwd: project,
            title,
            task: String::new(),
            log,
            diff: cap(diff, MAX_DIFF),
            examples: Vec::new(),
            template: None,
            current: Some(cap(current, MAX_EXAMPLE * 4)),
        },
    )
}

fn changes_of(
    dir: &Path,
    number: u64,
    base: &str,
    head_sha: &str,
) -> Result<(String, String), String> {
    if head_sha.len() < 7 || !head_sha.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("That isn't a commit id.".into());
    }
    git(dir, &["check-ref-format", "--branch", base])
        .map_err(|_| format!("{base} isn't a branch name."))?;
    let tracking = format!("refs/remotes/origin/{base}");
    let fetched = git(
        dir,
        &[
            "fetch",
            "--no-tags",
            "--quiet",
            "origin",
            &format!("+refs/heads/{base}:{tracking}"),
            &format!("refs/pull/{number}/head"),
        ],
    );
    fetched.map_err(|error| format!("Couldn't fetch the pull request: {error}"))?;
    let log = git(
        dir,
        &[
            "log",
            "--reverse",
            "--format=%s%n%b",
            &format!("{tracking}..{head_sha}"),
        ],
    )
    .unwrap_or_default();
    let diff = git(
        dir,
        &[
            "diff",
            "--no-color",
            "--no-ext-diff",
            "--stat",
            "--patch",
            &format!("{tracking}...{head_sha}"),
        ],
    )?;
    if diff.trim().is_empty() {
        return Err(format!("This pull request changes nothing beyond {base}."));
    }
    Ok((log, diff))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn person(login: &str) -> Value {
        json!({ "author": { "user": { "login": login } } })
    }

    #[test]
    fn lists_who_was_asked_before_who_reviewed() {
        let found = people_of(&json!({
            "viewerPermission": "WRITE",
            "pullRequest": {
                "id": "PR_1", "isDraft": true, "viewerCanUpdate": true, "viewerDidAuthor": false,
                "latestReviews": { "nodes": [
                    { "state": "APPROVED", "submittedAt": "2026-12-20T10:00:00Z", "author": { "login": "jonas" } },
                    { "state": "CHANGES_REQUESTED", "submittedAt": "2026-12-19T10:00:00Z", "author": { "login": "mira" } },
                    { "state": "PENDING", "author": { "login": "me" } }
                ] },
                "reviewRequests": { "nodes": [
                    { "requestedReviewer": { "login": "mira" } },
                    { "requestedReviewer": { "name": "Core team", "slug": "core-team" } },
                    { "requestedReviewer": null }
                ] },
                "timelineItems": { "nodes": [
                    { "createdAt": "2026-12-18T10:00:00Z", "requestedReviewer": { "login": "mira" } },
                    { "createdAt": "2026-12-21T10:00:00Z", "requestedReviewer": { "login": "mira" } }
                ] }
            }
        }));
        assert!(found.can_edit && found.can_ask && found.draft);
        let shown: Vec<_> = found
            .reviewers
            .iter()
            .map(|one| (one.name.as_str(), one.state.as_str(), one.at.as_deref()))
            .collect();
        assert_eq!(
            shown,
            [
                ("mira", "asked", Some("2026-12-21T10:00:00Z")),
                ("Core team", "asked", None),
                ("jonas", "approved", Some("2026-12-20T10:00:00Z")),
            ]
        );
    }

    #[test]
    fn an_author_without_access_can_edit_but_not_ask() {
        let with = |permission: &str, author: bool, update: bool| {
            let found = people_of(&json!({ "viewerPermission": permission,
                "pullRequest": { "viewerCanUpdate": update, "viewerDidAuthor": author } }));
            (found.can_edit, found.can_ask)
        };
        assert_eq!(with("READ", true, true), (true, false));
        assert_eq!(with("READ", false, false), (false, false));
        assert_eq!(with("TRIAGE", false, false), (false, true));
        assert_eq!(with("ADMIN", false, true), (true, true));
    }

    #[test]
    fn suggests_people_who_know_the_files_first() {
        let repo = json!({
            "assignableUsers": { "nodes": [
                { "login": "me" }, { "login": "zoe" }, { "login": "mira" }, { "login": "Ana" }, { "login": "jonas" }
            ] },
            "pullRequest": {
                "author": { "login": "me" },
                "suggestedReviewers": [
                    { "isAuthor": true, "isCommenter": false, "reviewer": { "login": "mira" } },
                    { "isAuthor": false, "isCommenter": true, "reviewer": { "login": "jonas" } },
                    { "isAuthor": true, "isCommenter": false, "reviewer": { "login": "gone" } }
                ],
                "baseRef": { "target": {
                    "f0": { "nodes": [person("me"), person("mira"), person("mira"), person("mira")] },
                    "f1": { "nodes": [person("me"), person("me"), { "author": { "user": null } }] }
                } }
            }
        });
        let team = Choice {
            id: "core".into(),
            name: "core".into(),
            team: true,
            why: Some(team_note(Some(4))),
        };
        let found = choices_of(
            &repo,
            &["src/palette/index.ts".into(), "b.ts".into()],
            vec![team],
        );
        let suggested: Vec<_> = found
            .suggested
            .iter()
            .map(|one| (one.id.as_str(), one.why.as_deref().unwrap()))
            .collect();
        assert_eq!(
            suggested,
            [
                ("mira", "Made most changes to index.ts"),
                ("jonas", "Reviewed this code before")
            ]
        );
        let everyone: Vec<_> = found.everyone.iter().map(|one| one.id.as_str()).collect();
        assert_eq!(everyone, ["Ana", "zoe", "core"]);
        assert_eq!(found.everyone[2].why.as_deref(), Some("Team, 4 people"));
    }

    #[test]
    fn passes_file_names_as_variables() {
        let query = choices_query(2);
        assert!(query.contains("$f0: String!, $f1: String!"));
        assert!(query.contains("f1: history(first: 40, path: $f1)"));
        assert!(!choices_query(0).contains("baseRef"));
    }

    #[test]
    fn line_breaks_alone_are_not_an_edit() {
        let written = |title: &str, body: &str| Written {
            title: title.into(),
            body: body.into(),
        };
        assert!(same(&written("A", "x\r\ny\r\n"), &written("A ", "x\ny")));
        assert!(!same(&written("A", "x"), &written("A", "x!")));
        assert!(!same(&written("A", "x"), &written("B", "x")));
    }

    #[test]
    fn says_why_someone_cannot_be_asked() {
        let error = ApiError::failed(
            "Reviews may only be requested from collaborators. One or more of the users or teams you specified is not a collaborator of the a/b repository.",
        );
        assert_eq!(
            why_refused(&error),
            "They don't have access to this repository"
        );
        assert_eq!(why_refused(&ApiError::Offline), "GitHub can't be reached");
    }
}
