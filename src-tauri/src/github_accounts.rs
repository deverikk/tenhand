use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{LazyLock, Mutex, MutexGuard, PoisonError};

use rusqlite::{Connection, params};
use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::db::Database;
use crate::github;
use crate::github_api::{self, ApiError};
use crate::github_auth::{self, Source};

/// The row that says which account new projects get, where the others have a repository.
const NEW_PROJECTS: &str = "";

#[derive(Default)]
struct Choices {
    /// Signed in through Tenhand; their tokens are in Credential Manager.
    signed_in: Vec<String>,
    repos: HashMap<String, String>,
}

static CHOICES: LazyLock<Mutex<Choices>> = LazyLock::new(Default::default);
/// What looking for each repository's account came to, since the start.
static LOOKED: LazyLock<Mutex<HashMap<String, Pick>>> = LazyLock::new(Default::default);
static DATABASE: Mutex<Option<AppHandle>> = Mutex::new(None);

thread_local! {
    static REPO: RefCell<Option<String>> = const { RefCell::new(None) };
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Everything asked of GitHub inside `work` is asked as the account this repository uses.
pub fn for_repo<T>(repo: &str, work: impl FnOnce() -> T) -> T {
    struct Before(Option<String>);
    impl Drop for Before {
        fn drop(&mut self) {
            REPO.set(self.0.take());
        }
    }
    let _before = Before(REPO.replace(Some(repo.to_lowercase())));
    work()
}

#[derive(Clone, Debug, PartialEq)]
struct Known {
    login: String,
    source: Source,
    /// The one gh uses when it isn't told.
    active: bool,
}

fn gh_hosts() -> Option<PathBuf> {
    let var = |name: &str| std::env::var_os(name).map(PathBuf::from);
    let folder = var("GH_CONFIG_DIR").or_else(|| {
        if cfg!(windows) {
            var("APPDATA").map(|folder| folder.join("GitHub CLI"))
        } else {
            var("XDG_CONFIG_HOME")
                .or_else(|| var("HOME").map(|home| home.join(".config")))
                .map(|folder| folder.join("gh"))
        }
    })?;
    Some(folder.join("hosts.yml"))
}

/// The accounts gh has for github.com, from its own list of who is signed in.
fn gh_logins(hosts: &str) -> (Vec<String>, Option<String>) {
    let (mut logins, mut active) = (Vec::new(), None);
    let (mut on_github, mut users_at, mut login_at) = (false, None, None);
    for line in hosts.lines() {
        let text = line.trim();
        if text.is_empty() || text.starts_with('#') {
            continue;
        }
        let depth = line.len() - line.trim_start().len();
        if depth == 0 {
            on_github = text.trim_end_matches(':') == "github.com";
            (users_at, login_at) = (None, None);
            continue;
        }
        if !on_github {
            continue;
        }
        if let Some(users) = users_at {
            if depth > users {
                let level = *login_at.get_or_insert(depth);
                if depth == level
                    && let Some((login, _)) = text.split_once(':')
                {
                    logins.push(login.trim_matches(['"', '\'']).to_string());
                }
                continue;
            }
            users_at = None;
        }
        if text == "users:" {
            users_at = Some(depth);
        } else if let Some(login) = text.strip_prefix("user:") {
            active = Some(login.trim().trim_matches(['"', '\'']).to_string());
        }
    }
    (logins, active)
}

fn known() -> Vec<Known> {
    let mut all: Vec<Known> = locked(&CHOICES)
        .signed_in
        .iter()
        .map(|login| Known {
            login: login.clone(),
            source: Source::Tenhand,
            active: false,
        })
        .collect();
    // gh uses nothing but this token while one is set.
    if ["GH_TOKEN", "GITHUB_TOKEN"]
        .iter()
        .any(|name| std::env::var_os(name).is_some_and(|value| !value.is_empty()))
    {
        return all;
    }
    let hosts = gh_hosts().and_then(|path| std::fs::read_to_string(path).ok());
    let (logins, active) = gh_logins(&hosts.unwrap_or_default());
    for login in logins {
        if !all.iter().any(|one| one.login.eq_ignore_ascii_case(&login)) {
            all.push(Known {
                active: active.as_deref() == Some(login.as_str()),
                login,
                source: Source::Gh,
            });
        }
    }
    all
}

fn token_of(account: &Known) -> Option<String> {
    match account.source {
        Source::Tenhand => github_auth::stored_token(&account.login),
        Source::Gh => github_auth::gh_token(Some(&account.login)),
    }
}

fn chosen<'a>(accounts: &'a [Known], repo: &str) -> Option<&'a Known> {
    let login = locked(&CHOICES).repos.get(repo).cloned()?;
    accounts.iter().find(|one| one.login == login)
}

fn usual(accounts: &[Known]) -> Option<&Known> {
    chosen(accounts, NEW_PROJECTS)
        .or_else(|| accounts.iter().find(|one| one.active))
        .or_else(|| accounts.first())
}

fn account_for<'a>(accounts: &'a [Known], repo: &str) -> Option<&'a Known> {
    let named = |login: &str| accounts.iter().find(|one| one.login == login);
    if let Some(account) = chosen(accounts, repo) {
        return Some(account);
    }
    let usual = usual(accounts);
    match look(accounts, repo) {
        Pick::One(login) => named(&login).or(usual),
        Pick::Ask(logins)
            if !logins
                .iter()
                .any(|one| Some(one) == usual.map(|u| &u.login)) =>
        {
            named(&logins[0]).or(usual)
        }
        _ => usual,
    }
}

/// The sign-in to ask GitHub with, for the repository at hand.
pub fn token() -> Option<(String, Source)> {
    let accounts = known();
    if accounts.len() < 2 {
        let own = accounts
            .first()
            .and_then(|one| Some((token_of(one)?, one.source)));
        return own.or_else(|| github_auth::gh_token(None).map(|token| (token, Source::Gh)));
    }
    let repo = REPO.with_borrow(Clone::clone);
    let account = match &repo {
        Some(repo) => account_for(&accounts, repo),
        None => usual(&accounts),
    }?;
    token_of(account).map(|token| (token, account.source))
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Access {
    None,
    Read,
    Write,
}

#[derive(Clone, Debug, PartialEq)]
enum Pick {
    One(String),
    Ask(Vec<String>),
    /// Nobody can write there, so it doesn't matter who reads.
    Usual,
}

fn pick(seen: &[(String, Access)]) -> Pick {
    let with = |access| {
        let found = seen.iter().filter(|(_, one)| *one == access);
        found.map(|(login, _)| login.clone()).collect::<Vec<_>>()
    };
    let (mut writers, mut readers) = (with(Access::Write), with(Access::Read));
    match (writers.len(), readers.len()) {
        (1, _) => Pick::One(writers.remove(0)),
        (0, 1) => Pick::One(readers.remove(0)),
        (0, _) => Pick::Usual,
        _ => Pick::Ask(writers),
    }
}

/// Finds out which account a repository needs, once. It's saved only when all of them could be asked.
fn look(accounts: &[Known], repo: &str) -> Pick {
    let mut looked = locked(&LOOKED);
    if let Some(found) = looked.get(repo) {
        return found.clone();
    }
    if repo.split('/').count() != 2 {
        return Pick::Usual;
    }
    let seen = access(accounts, repo);
    let everyone = seen.iter().all(|(_, access)| access.is_ok());
    let settled = seen
        .iter()
        .all(|(_, access)| matches!(access, Ok(_) | Err(ApiError::SignedOut)));
    let answers: Vec<_> = seen
        .into_iter()
        .filter_map(|(login, access)| Some((login, access.ok()?)))
        .collect();
    let found = pick(&answers);
    if !settled {
        return found;
    }
    if everyone
        && let Pick::One(login) = &found
        && let Err(error) = choose(repo, login)
    {
        log_error!("[github] could not keep the account for a project: {error}");
    }
    looked.insert(repo.to_string(), found.clone());
    found
}

fn access(accounts: &[Known], repo: &str) -> Vec<(String, Result<Access, ApiError>)> {
    std::thread::scope(|scope| {
        let asked: Vec<_> = accounts
            .iter()
            .map(|account| {
                let ask = move || {
                    let token = token_of(account).ok_or(ApiError::SignedOut)?;
                    github_api::access(&token, repo)
                };
                (account.login.clone(), scope.spawn(ask))
            })
            .collect();
        asked
            .into_iter()
            .map(|(login, asked)| (login, asked.join().unwrap_or(Err(ApiError::Offline))))
            .collect()
    })
}

pub fn load(app: &AppHandle) {
    *locked(&DATABASE) = Some(app.clone());
    match read(&app.state::<Database>().lock()) {
        Ok(choices) => *locked(&CHOICES) = choices,
        Err(error) => log_error!("[github] could not read the accounts: {error}"),
    }
}

fn read(connection: &Connection) -> rusqlite::Result<Choices> {
    let signed_in = connection
        .prepare("SELECT login FROM github_logins ORDER BY rowid")?
        .query_map([], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    let repos = connection
        .prepare("SELECT repo, login FROM github_repos")?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(Choices { signed_in, repos })
}

fn save(work: impl FnOnce(&Connection) -> rusqlite::Result<usize>) -> Result<(), String> {
    let Some(app) = locked(&DATABASE).clone() else {
        return Ok(());
    };
    let database = app.state::<Database>();
    let connection = database.lock();
    let saved = work(&connection);
    saved.map(drop).map_err(|error| error.to_string())
}

fn choose(repo: &str, login: &str) -> Result<(), String> {
    save(|connection| {
        connection.execute(
            "INSERT OR REPLACE INTO github_repos (repo, login) VALUES (?1, ?2)",
            params![repo, login],
        )
    })?;
    let mut choices = locked(&CHOICES);
    choices.repos.insert(repo.to_string(), login.to_string());
    Ok(())
}

/// Keeps a sign-in made in Tenhand.
pub fn add(login: &str, token: &str) -> Result<(), String> {
    github_auth::store_token(login, token)?;
    save(|connection| {
        let add = "INSERT OR IGNORE INTO github_logins (login) VALUES (?1)";
        connection.execute(add, [login])
    })?;
    let mut choices = locked(&CHOICES);
    if !choices.signed_in.iter().any(|one| one == login) {
        choices.signed_in.push(login.to_string());
    }
    drop(choices);
    locked(&LOOKED).clear();
    Ok(())
}

/// Lets git use the project's account for github.com. A remote over SSH goes by its key instead.
pub fn sign_in_git(command: &mut Command, folder: &Path, args: &[&str]) {
    let Some(("fetch" | "push", rest)) = args.split_first().map(|(verb, rest)| (*verb, rest))
    else {
        return;
    };
    if known().len() < 2 {
        return;
    }
    let remote = rest.iter().find(|arg| !arg.starts_with('-'));
    let remote = remote.copied().unwrap_or("origin");
    let Ok(url) = crate::worktree::git(folder, &["remote", "get-url", remote]) else {
        return;
    };
    let Some(repo) = url
        .starts_with("https://github.com/")
        .then(|| github::parse_remote(&url))
        .flatten()
    else {
        return;
    };
    let Some((token, _)) = for_repo(&repo, token) else {
        return;
    };
    const HELPER: &str = "credential.https://github.com.helper";
    const ANSWER: &str = "!f() { test \"$1\" = get && echo username=x-access-token && echo \"password=$TENHAND_GITHUB_TOKEN\"; }; f";
    command
        .env("TENHAND_GITHUB_TOKEN", token)
        .env("GIT_CONFIG_COUNT", "2")
        .env("GIT_CONFIG_KEY_0", HELPER)
        .env("GIT_CONFIG_VALUE_0", "")
        .env("GIT_CONFIG_KEY_1", HELPER)
        .env("GIT_CONFIG_VALUE_1", ANSWER);
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    login: String,
    name: Option<String>,
    source: Source,
    /// Why GitHub doesn't take its sign-in, or why it couldn't be asked.
    trouble: Option<String>,
    new_projects: bool,
    repos: Vec<String>,
}

fn list(app: &AppHandle) -> Vec<Account> {
    let accounts = known();
    let folders: Vec<String> = {
        let database = app.state::<Database>();
        let connection = database.lock();
        folders(&connection).unwrap_or_default()
    };
    let mut repos: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut slugs: Vec<_> = folders
        .iter()
        .filter_map(|path| github::origin(path))
        .collect();
    slugs.sort_unstable();
    slugs.dedup();
    let usual = usual(&accounts).map(|one| one.login.clone());
    look_again();
    for slug in slugs {
        let account = chosen(&accounts, &slug.to_lowercase()).map(|one| one.login.clone());
        if let Some(login) = account.or_else(|| usual.clone()) {
            repos.entry(login).or_default().push(slug);
        }
    }
    std::thread::scope(|scope| {
        let asked: Vec<_> = accounts
            .iter()
            .map(|account| {
                scope.spawn(move || {
                    let token = token_of(account).ok_or("Its sign-in is gone.")?;
                    github_auth::whoami(&token)
                })
            })
            .collect();
        accounts
            .iter()
            .zip(asked)
            .map(|(account, asked)| {
                let answer = asked.join().unwrap_or(Err("Couldn't reach GitHub.".into()));
                let (name, trouble) = match answer {
                    Ok((_, name)) => (name, None),
                    Err(reason) => (None, Some(reason)),
                };
                Account {
                    login: account.login.clone(),
                    name,
                    source: account.source,
                    trouble,
                    new_projects: usual.as_ref() == Some(&account.login),
                    repos: repos.remove(&account.login).unwrap_or_default(),
                }
            })
            .collect()
    })
}

fn folders(connection: &Connection) -> rusqlite::Result<Vec<String>> {
    connection
        .prepare(
            "SELECT path FROM projects UNION SELECT folder FROM sessions WHERE folder IS NOT NULL",
        )?
        .query_map([], |row| row.get(0))?
        .collect()
}

#[tauri::command(async)]
pub fn github_accounts(app: AppHandle) -> Vec<Account> {
    list(&app)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoAccount {
    login: Option<String>,
    accounts: Vec<String>,
    /// Those that could each be the one, when only the person can say.
    ask: Vec<String>,
}

/// Which account a repository uses. Its name isn't given when there is only one to use.
#[tauri::command(async)]
pub fn github_repo_account(repo: String) -> RepoAccount {
    let repo = repo.to_lowercase();
    let accounts = known();
    if accounts.len() < 2 {
        return RepoAccount {
            login: None,
            accounts: Vec::new(),
            ask: Vec::new(),
        };
    }
    let login = account_for(&accounts, &repo).map(|one| one.login.clone());
    let ask = match locked(&LOOKED).get(&repo) {
        Some(Pick::Ask(logins)) if chosen(&accounts, &repo).is_none() => logins.clone(),
        _ => Vec::new(),
    };
    RepoAccount {
        login,
        accounts: accounts.into_iter().map(|one| one.login).collect(),
        ask,
    }
}

/// The accounts that can open a repository, for when the one it uses can't.
#[tauri::command(async)]
pub fn github_who_can(repo: String) -> Vec<String> {
    let accounts = known();
    if accounts.len() < 2 {
        return Vec::new();
    }
    access(&accounts, &repo)
        .into_iter()
        .filter(|(_, access)| matches!(access, Ok(Access::Read | Access::Write)))
        .map(|(login, _)| login)
        .collect()
}

/// Has a repository use this account, or new projects when no repository is given.
#[tauri::command(async)]
pub fn github_use_account(repo: Option<String>, login: String) -> Result<(), String> {
    if !known().iter().any(|one| one.login == login) {
        return Err(format!("{login} isn't signed in anymore."));
    }
    let repo = repo.map_or(NEW_PROJECTS.to_string(), |repo| repo.to_lowercase());
    choose(&repo, &login).map_err(|error| format!("Couldn't save the account: {error}"))
}

#[tauri::command(async)]
pub fn github_sign_out(login: String) -> Result<(), String> {
    let Some(account) = known().into_iter().find(|one| one.login == login) else {
        return Ok(());
    };
    match account.source {
        Source::Gh => github_auth::gh_sign_out(&login)?,
        Source::Tenhand => {
            github_auth::forget_token(&login)?;
            save(|connection| {
                connection.execute("DELETE FROM github_logins WHERE login = ?1", [&login])
            })?;
            locked(&CHOICES).signed_in.retain(|one| *one != login);
        }
    }
    save(|connection| connection.execute("DELETE FROM github_repos WHERE login = ?1", [&login]))?;
    locked(&CHOICES).repos.retain(|_, one| *one != login);
    locked(&LOOKED).clear();
    Ok(())
}

/// Forgets what was found out, so a new sign-in is taken into account.
pub fn look_again() {
    locked(&LOOKED).clear();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_who_gh_has_signed_in() {
        let hosts = "ghe.acme.example:\n    users:\n        elsewhere:\n    user: elsewhere\ngithub.com:\n    git_protocol: ssh\n    users:\n        deverikk:\n            oauth_token: x\n        sam-acme:\n    user: deverikk\n";
        assert_eq!(
            gh_logins(hosts),
            (
                vec!["deverikk".to_string(), "sam-acme".to_string()],
                Some("deverikk".to_string())
            )
        );
        let older = "github.com:\n    oauth_token: x\n    user: deverikk\n";
        assert_eq!(gh_logins(older), (vec![], Some("deverikk".to_string())));
        assert_eq!(gh_logins(""), (vec![], None));
    }

    #[test]
    fn picks_the_account_that_can_write() {
        let seen = |list: &[(&str, Access)]| {
            let list = list.iter().map(|(login, one)| (login.to_string(), *one));
            pick(&list.collect::<Vec<_>>())
        };
        use Access::{None, Read, Write};
        assert_eq!(seen(&[("a", None), ("b", Read)]), Pick::One("b".into()));
        assert_eq!(seen(&[("a", Read), ("b", Write)]), Pick::One("b".into()));
        assert_eq!(seen(&[("a", Read), ("b", Read)]), Pick::Usual);
        assert_eq!(seen(&[("a", None), ("b", None)]), Pick::Usual);
        assert_eq!(
            seen(&[("a", Write), ("b", Write)]),
            Pick::Ask(vec!["a".into(), "b".into()])
        );
    }

    #[test]
    fn remembers_the_repository_only_while_it_is_asked_about() {
        let now = || REPO.with_borrow(Clone::clone);
        for_repo("Acme/API", || {
            assert_eq!(now().as_deref(), Some("acme/api"));
            for_repo("me/x", || assert_eq!(now().as_deref(), Some("me/x")));
            assert_eq!(now().as_deref(), Some("acme/api"));
        });
        assert_eq!(now(), None);
    }

    #[test]
    fn reads_what_was_kept() {
        let connection = crate::db::in_memory();
        connection
            .execute_batch(
                "INSERT INTO github_logins VALUES ('octo');
                 INSERT INTO github_repos VALUES ('', 'octo'), ('acme/api', 'sam');",
            )
            .unwrap();
        let choices = read(&connection).unwrap();
        assert_eq!(choices.signed_in, ["octo"]);
        assert_eq!(choices.repos["acme/api"], "sam");
        assert!(folders(&connection).unwrap().is_empty());
    }
}
