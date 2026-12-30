use std::{
    error::Error,
    fs, io,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use rusqlite::Connection;
use tauri::{AppHandle, Manager};

type Result<T> = std::result::Result<T, Box<dyn Error>>;

// Append only: a released migration never changes, its index is the schema version.
const MIGRATIONS: &[&str] = &[
    "
    CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        title TEXT,
        folder TEXT,
        model TEXT,
        effort TEXT,
        cost_usd REAL NOT NULL DEFAULT 0,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cache_read_tokens INTEGER NOT NULL DEFAULT 0,
        cache_write_tokens INTEGER NOT NULL DEFAULT 0,
        outcome TEXT CHECK (outcome IN ('completed', 'stopped', 'failed')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX sessions_by_update ON sessions (updated_at DESC);
",
    "ALTER TABLE sessions ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1));",
    // Sessions imported before this column existed have never run in Tenhand, so no outcome or cost.
    "
    ALTER TABLE sessions ADD COLUMN imported INTEGER NOT NULL DEFAULT 0 CHECK (imported IN (0, 1));
    UPDATE sessions SET imported = 1 WHERE outcome IS NULL AND cost_usd = 0;
",
    "
    ALTER TABLE sessions ADD COLUMN indexed_at INTEGER;
    CREATE VIRTUAL TABLE session_text USING fts5(
        session_id UNINDEXED,
        title,
        body,
        tokenize = 'unicode61 remove_diacritics 2'
    );
    CREATE TRIGGER session_text_title AFTER UPDATE OF title ON sessions BEGIN
        UPDATE session_text SET title = new.title WHERE session_id = new.id;
    END;
    CREATE TRIGGER session_text_delete AFTER DELETE ON sessions BEGIN
        DELETE FROM session_text WHERE session_id = old.id;
    END;
",
    "
    CREATE TABLE projects (
        key TEXT PRIMARY KEY,
        path TEXT NOT NULL,
        added_at INTEGER NOT NULL
    ) STRICT;
",
    "ALTER TABLE projects ADD COLUMN removed INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0, 1));",
    "CREATE TABLE deleted_sessions (id TEXT PRIMARY KEY) STRICT, WITHOUT ROWID;",
    "
    CREATE TABLE notifications (
        id INTEGER PRIMARY KEY,
        session_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('finished', 'failed')),
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        read INTEGER NOT NULL DEFAULT 0 CHECK (read IN (0, 1))
    ) STRICT;
    CREATE INDEX notifications_by_time ON notifications (created_at DESC);
    CREATE TRIGGER notifications_delete AFTER DELETE ON sessions BEGIN
        DELETE FROM notifications WHERE session_id = old.id;
    END;
",
    // Plan limit entries belong to the account, not to a session. SQLite can't change a CHECK in place.
    "
    DROP TRIGGER notifications_delete;
    CREATE TABLE notifications_new (
        id INTEGER PRIMARY KEY,
        session_id TEXT,
        kind TEXT NOT NULL CHECK (kind IN ('finished', 'failed', 'limitReached', 'limitReset')),
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        read INTEGER NOT NULL DEFAULT 0 CHECK (read IN (0, 1))
    ) STRICT;
    INSERT INTO notifications_new SELECT id, session_id, kind, title, body, created_at, read FROM notifications;
    DROP TABLE notifications;
    ALTER TABLE notifications_new RENAME TO notifications;
    CREATE INDEX notifications_by_time ON notifications (created_at DESC);
    CREATE TRIGGER notifications_delete AFTER DELETE ON sessions BEGIN
        DELETE FROM notifications WHERE session_id = old.id;
    END;
",
    "ALTER TABLE sessions ADD COLUMN worktree TEXT;",
    "ALTER TABLE sessions ADD COLUMN worktree_base TEXT;",
    "ALTER TABLE sessions ADD COLUMN port INTEGER;",
    "ALTER TABLE sessions ADD COLUMN worktree_branch TEXT;",
    "
    CREATE TABLE review_comments (
        id INTEGER PRIMARY KEY,
        session_id TEXT NOT NULL,
        file TEXT NOT NULL,
        side TEXT NOT NULL CHECK (side IN ('old', 'new')),
        line INTEGER NOT NULL,
        end_line INTEGER NOT NULL,
        snippet TEXT NOT NULL,
        body TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'addressed')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX review_comments_by_session ON review_comments (session_id, file, line);
    CREATE TRIGGER review_comments_delete AFTER DELETE ON sessions BEGIN
        DELETE FROM review_comments WHERE session_id = old.id;
    END;
",
    "ALTER TABLE review_comments ADD COLUMN reply TEXT;",
    "ALTER TABLE sessions ADD COLUMN resume_at TEXT;",
    // GitHub entries open a pull request rather than a session, so they carry where to go.
    "
    DROP TRIGGER notifications_delete;
    CREATE TABLE notifications_new (
        id INTEGER PRIMARY KEY,
        session_id TEXT,
        kind TEXT NOT NULL CHECK (kind IN ('finished', 'failed', 'limitReached', 'limitReset', 'github')),
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        read INTEGER NOT NULL DEFAULT 0 CHECK (read IN (0, 1)),
        target TEXT
    ) STRICT;
    INSERT INTO notifications_new (id, session_id, kind, title, body, created_at, read)
        SELECT id, session_id, kind, title, body, created_at, read FROM notifications;
    DROP TABLE notifications;
    ALTER TABLE notifications_new RENAME TO notifications;
    CREATE INDEX notifications_by_time ON notifications (created_at DESC);
    CREATE TRIGGER notifications_delete AFTER DELETE ON sessions BEGIN
        DELETE FROM notifications WHERE session_id = old.id;
    END;
",
    "
    CREATE TABLE cards (
        id INTEGER PRIMARY KEY,
        project_key TEXT NOT NULL,
        title TEXT NOT NULL CHECK (title <> ''),
        prompt TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'backlog'
            CHECK (status IN ('backlog', 'running', 'needs-you', 'review', 'done')),
        position REAL NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX cards_by_project ON cards (project_key, status, position);
",
    "
    ALTER TABLE cards ADD COLUMN session_id TEXT;
    ALTER TABLE cards ADD COLUMN branch TEXT;
",
    "
    ALTER TABLE cards ADD COLUMN worktree TEXT;
    ALTER TABLE cards ADD COLUMN base TEXT;
    ALTER TABLE cards ADD COLUMN cost_usd REAL NOT NULL DEFAULT 0;
    ALTER TABLE cards ADD COLUMN run_ms INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE cards ADD COLUMN running_since INTEGER;
    ALTER TABLE cards ADD COLUMN files_changed INTEGER;
    ALTER TABLE cards ADD COLUMN lines_added INTEGER;
    ALTER TABLE cards ADD COLUMN lines_removed INTEGER;
",
    "
    ALTER TABLE cards ADD COLUMN plan_first INTEGER NOT NULL DEFAULT 0 CHECK (plan_first IN (0, 1));
    ALTER TABLE cards ADD COLUMN plan TEXT;
",
    "
    ALTER TABLE cards ADD COLUMN checks TEXT;
",
    "
    ALTER TABLE cards ADD COLUMN waits_for INTEGER REFERENCES cards (id) ON DELETE SET NULL;
    ALTER TABLE cards ADD COLUMN auto_start INTEGER NOT NULL DEFAULT 0 CHECK (auto_start IN (0, 1));
",
    "
    ALTER TABLE cards ADD COLUMN pull_repo TEXT;
    ALTER TABLE cards ADD COLUMN pull_number INTEGER;
",
    "
    ALTER TABLE cards ADD COLUMN issue_number INTEGER;
",
    // The session this one was launched from. That one may be deleted or not imported yet.
    "ALTER TABLE sessions ADD COLUMN parent TEXT;",
    "
    CREATE TABLE queued_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        text TEXT NOT NULL CHECK (text <> ''),
        held INTEGER NOT NULL CHECK (held IN (0, 1))
    ) STRICT;
    CREATE INDEX queued_messages_by_session ON queued_messages (session_id, position);
    CREATE TRIGGER queued_messages_forget AFTER DELETE ON sessions BEGIN
        DELETE FROM queued_messages WHERE session_id = old.id;
    END;
",
    "
    ALTER TABLE cards ADD COLUMN start_failure TEXT;
    ALTER TABLE cards ADD COLUMN self_started_at INTEGER;
",
    // A message of attachments alone has no text.
    "
    DROP TRIGGER queued_messages_forget;
    DROP INDEX queued_messages_by_session;
    ALTER TABLE queued_messages RENAME TO queued_messages_old;
    CREATE TABLE queued_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        text TEXT NOT NULL,
        held INTEGER NOT NULL CHECK (held IN (0, 1)),
        attachments TEXT NOT NULL DEFAULT '[]',
        CHECK (text <> '' OR attachments <> '[]')
    ) STRICT;
    INSERT INTO queued_messages (id, session_id, position, text, held)
        SELECT id, session_id, position, text, held FROM queued_messages_old;
    DROP TABLE queued_messages_old;
    CREATE INDEX queued_messages_by_session ON queued_messages (session_id, position);
    CREATE TRIGGER queued_messages_forget AFTER DELETE ON sessions BEGIN
        DELETE FROM queued_messages WHERE session_id = old.id;
    END;
",
    "
    CREATE TABLE session_context (
        session_id TEXT PRIMARY KEY,
        reading TEXT,
        read_at INTEGER,
        off TEXT NOT NULL DEFAULT '[]'
    ) STRICT;
    CREATE TRIGGER session_context_forget AFTER DELETE ON sessions BEGIN
        DELETE FROM session_context WHERE session_id = old.id;
    END;
",
    "
    CREATE TABLE session_pulls (
        session_id TEXT NOT NULL,
        repo TEXT NOT NULL,
        number INTEGER NOT NULL,
        source TEXT NOT NULL CHECK (source IN ('branch', 'opened', 'added', 'removed')),
        PRIMARY KEY (session_id, repo, number)
    ) STRICT, WITHOUT ROWID;
    CREATE TRIGGER session_pulls_forget AFTER DELETE ON sessions BEGIN
        DELETE FROM session_pulls WHERE session_id = old.id;
    END;
    CREATE TABLE pull_marks (
        repo TEXT NOT NULL,
        number INTEGER NOT NULL,
        mark TEXT NOT NULL,
        checked_at INTEGER NOT NULL,
        PRIMARY KEY (repo, number)
    ) STRICT, WITHOUT ROWID;
",
    "
    CREATE TABLE skill_sources (
        folder TEXT PRIMARY KEY COLLATE NOCASE,
        place TEXT NOT NULL,
        source TEXT NOT NULL,
        files TEXT NOT NULL,
        added_at INTEGER NOT NULL,
        skipped TEXT
    ) STRICT;
",
    "
    CREATE TABLE drafts (
        session_id TEXT PRIMARY KEY,
        text TEXT NOT NULL,
        attachments TEXT NOT NULL,
        folder TEXT,
        unsaved INTEGER NOT NULL CHECK (unsaved IN (0, 1)),
        updated_at INTEGER NOT NULL
    ) STRICT;
    CREATE TRIGGER drafts_forget AFTER DELETE ON sessions BEGIN
        DELETE FROM drafts WHERE session_id = old.id;
    END;
",
    "ALTER TABLE sessions ADD COLUMN cut_off TEXT CHECK (cut_off IN ('helper', 'crash', 'quit'));",
    "ALTER TABLE sessions ADD COLUMN unread INTEGER NOT NULL DEFAULT 0 CHECK (unread IN (0, 1));",
    "
    ALTER TABLE sessions ADD COLUMN archived_at INTEGER;
    ALTER TABLE sessions ADD COLUMN picked_up_at INTEGER;
",
    "
    CREATE TABLE project_hooks (
        project TEXT NOT NULL,
        hook TEXT NOT NULL,
        allowed INTEGER NOT NULL CHECK (allowed IN (0, 1)),
        answered_at INTEGER NOT NULL,
        PRIMARY KEY (project, hook)
    ) STRICT;
",
    "
    ALTER TABLE cards ADD COLUMN queue_position REAL;
    ALTER TABLE cards ADD COLUMN start_choice TEXT;
",
    "
    ALTER TABLE cards ADD COLUMN model TEXT;
    ALTER TABLE cards ADD COLUMN effort TEXT;
    ALTER TABLE cards ADD COLUMN permission_mode TEXT;
",
    "
    ALTER TABLE cards ADD COLUMN notes TEXT;
",
    "
    CREATE TABLE allowed_commands (
        project TEXT NOT NULL,
        name TEXT NOT NULL,
        command TEXT NOT NULL,
        folder TEXT NOT NULL,
        allowed_at INTEGER NOT NULL,
        PRIMARY KEY (project, command, folder)
    ) STRICT;
",
    "
    CREATE TABLE session_options (
        session_id TEXT PRIMARY KEY,
        folders TEXT NOT NULL DEFAULT '[]',
        fallback_model TEXT,
        fast_mode INTEGER NOT NULL DEFAULT 0,
        spend_limit REAL
    ) STRICT;
    CREATE TRIGGER session_options_forget AFTER DELETE ON sessions BEGIN
        DELETE FROM session_options WHERE session_id = old.id;
    END;
",
    "
    CREATE TABLE project_settings (
        project TEXT PRIMARY KEY,
        defaults TEXT NOT NULL
    ) STRICT;
    CREATE TABLE project_variables (
        project TEXT NOT NULL,
        name TEXT NOT NULL COLLATE NOCASE,
        PRIMARY KEY (project, name)
    ) STRICT;
",
    "
    CREATE TABLE review_findings (
        id INTEGER PRIMARY KEY,
        session_id TEXT NOT NULL,
        file TEXT NOT NULL,
        side TEXT NOT NULL CHECK (side IN ('old', 'new')),
        line INTEGER NOT NULL,
        end_line INTEGER NOT NULL,
        snippet TEXT NOT NULL,
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        importance TEXT NOT NULL CHECK (importance IN ('high', 'medium', 'low')),
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'dismissed')),
        comment_id INTEGER,
        put_away INTEGER NOT NULL DEFAULT 0 CHECK (put_away IN (0, 1)),
        created_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX review_findings_by_session ON review_findings (session_id);
    CREATE TABLE review_outcomes (
        session_id TEXT PRIMARY KEY,
        outcome TEXT NOT NULL
    ) STRICT;
    CREATE TRIGGER review_findings_delete AFTER DELETE ON sessions BEGIN
        DELETE FROM review_findings WHERE session_id = old.id;
        DELETE FROM review_outcomes WHERE session_id = old.id;
    END;
",
    "ALTER TABLE sessions ADD COLUMN group_name TEXT;",
    "
    CREATE TABLE approved_commands (
        id INTEGER PRIMARY KEY,
        folder TEXT NOT NULL,
        tool TEXT NOT NULL,
        command TEXT NOT NULL,
        allowed_at INTEGER NOT NULL
    ) STRICT;
",
    "
    ALTER TABLE cards ADD COLUMN attachments TEXT;
    ALTER TABLE cards ADD COLUMN links TEXT;
",
    "
    CREATE TABLE artifact_versions (
        id INTEGER PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        folder TEXT NOT NULL,
        name TEXT NOT NULL COLLATE NOCASE,
        number INTEGER NOT NULL,
        hash TEXT NOT NULL,
        size INTEGER NOT NULL,
        modified INTEGER NOT NULL,
        message TEXT,
        restored INTEGER,
        added INTEGER,
        removed INTEGER,
        created_at INTEGER NOT NULL,
        UNIQUE (folder, name, number)
    ) STRICT;
    CREATE INDEX artifact_versions_session ON artifact_versions (session_id, hash);
",
    "
    CREATE TABLE github_logins (login TEXT PRIMARY KEY) STRICT;
    CREATE TABLE github_repos (
        repo TEXT PRIMARY KEY,
        login TEXT NOT NULL
    ) STRICT;
",
    // Kept when a session is deleted: what it cost stays spent. Older costs go to the day a session was last used.
    "
    CREATE TABLE spending (
        session_id TEXT NOT NULL,
        folder TEXT,
        day TEXT NOT NULL,
        cost_usd REAL NOT NULL,
        tokens INTEGER NOT NULL,
        PRIMARY KEY (day, session_id)
    ) STRICT, WITHOUT ROWID;
    INSERT INTO spending (session_id, folder, day, cost_usd, tokens)
        SELECT id, folder, date(updated_at / 1000, 'unixepoch', 'localtime'), cost_usd,
               input_tokens + output_tokens + cache_read_tokens + cache_write_tokens
        FROM sessions WHERE cost_usd > 0;
    CREATE TRIGGER sessions_spend
    AFTER UPDATE OF cost_usd, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens ON sessions
    WHEN new.cost_usd > old.cost_usd
        OR new.input_tokens + new.output_tokens + new.cache_read_tokens + new.cache_write_tokens
            > old.input_tokens + old.output_tokens + old.cache_read_tokens + old.cache_write_tokens
    BEGIN
        INSERT INTO spending (session_id, folder, day, cost_usd, tokens) VALUES (
            new.id, new.folder, date('now', 'localtime'),
            max(0, new.cost_usd - old.cost_usd),
            max(0, new.input_tokens + new.output_tokens + new.cache_read_tokens + new.cache_write_tokens
                - old.input_tokens - old.output_tokens - old.cache_read_tokens - old.cache_write_tokens)
        )
        ON CONFLICT (day, session_id) DO UPDATE SET
            cost_usd = cost_usd + excluded.cost_usd,
            tokens = tokens + excluded.tokens;
    END;
",
    // Reads every transcript again, for the pull requests it says the session opened.
    "
    UPDATE sessions SET indexed_at = NULL;
",
    "
    ALTER TABLE session_options ADD COLUMN output_style TEXT;
",
    "
    CREATE TABLE extensions (
        id TEXT PRIMARY KEY,
        folder TEXT NOT NULL,
        linked INTEGER NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        source TEXT NOT NULL,
        place TEXT,
        added_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE extension_grants (
        extension TEXT NOT NULL,
        permission TEXT NOT NULL,
        allowed INTEGER NOT NULL,
        PRIMARY KEY (extension, permission)
    );
    CREATE TABLE extension_data (
        extension TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY (extension, key)
    );
",
    // A session without an account is the main one's.
    "
    CREATE TABLE accounts (
        id TEXT PRIMARY KEY,
        in_use INTEGER NOT NULL DEFAULT 0,
        signed_in INTEGER,
        details TEXT NOT NULL DEFAULT '{}',
        added_at INTEGER NOT NULL DEFAULT (unixepoch())
    ) STRICT;
    INSERT INTO accounts (id, in_use) VALUES ('main', 1);
    ALTER TABLE sessions ADD COLUMN account TEXT;
",
    "
    CREATE TABLE wakeups (
        session_id TEXT NOT NULL,
        id TEXT NOT NULL,
        at INTEGER NOT NULL,
        prompt TEXT NOT NULL,
        reason TEXT NOT NULL,
        cron TEXT,
        ends INTEGER,
        mode TEXT,
        problem TEXT,
        PRIMARY KEY (session_id, id)
    ) STRICT;
    CREATE TRIGGER wakeups_forget AFTER DELETE ON sessions BEGIN
        DELETE FROM wakeups WHERE session_id = old.id;
    END;
    CREATE TRIGGER wakeups_archived AFTER UPDATE OF archived_at ON sessions WHEN new.archived_at IS NOT NULL BEGIN
        DELETE FROM wakeups WHERE session_id = new.id;
    END;
",
    "
    CREATE TABLE loops (
        id INTEGER PRIMARY KEY,
        project TEXT NOT NULL,
        path TEXT NOT NULL,
        key TEXT NOT NULL,
        name TEXT NOT NULL,
        allowed TEXT,
        turned_on INTEGER NOT NULL DEFAULT 0 CHECK (turned_on IN (0, 1)),
        next_at INTEGER,
        session_id TEXT,
        note TEXT,
        strikes INTEGER NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        UNIQUE (project, key)
    ) STRICT;
    CREATE TABLE loop_needs (
        loop_id INTEGER NOT NULL REFERENCES loops (id) ON DELETE CASCADE,
        need TEXT NOT NULL,
        renewed_at INTEGER NOT NULL,
        PRIMARY KEY (loop_id, need)
    ) STRICT;
    CREATE TABLE loop_passes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        loop_id INTEGER NOT NULL REFERENCES loops (id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('idle', 'work')),
        item_id TEXT,
        title TEXT NOT NULL DEFAULT '',
        summary TEXT NOT NULL DEFAULT '',
        session_id TEXT,
        outcome TEXT CHECK (outcome IN ('done', 'failed', 'stopped')),
        cost_usd REAL NOT NULL DEFAULT 0,
        at INTEGER NOT NULL,
        ended_at INTEGER
    ) STRICT;
    CREATE INDEX loop_passes_by_loop ON loop_passes (loop_id, id DESC);
    CREATE TABLE loop_changes (
        id INTEGER PRIMARY KEY,
        loop_id INTEGER NOT NULL REFERENCES loops (id) ON DELETE CASCADE,
        session_id TEXT,
        what TEXT NOT NULL,
        place TEXT NOT NULL,
        link TEXT,
        at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX loop_changes_by_loop ON loop_changes (loop_id, id DESC);
    CREATE TRIGGER loops_session_delete AFTER DELETE ON sessions BEGIN
        UPDATE loops SET session_id = NULL WHERE session_id = old.id;
    END;
",
    "
    CREATE TABLE preview_sites (
        project TEXT NOT NULL,
        origin TEXT NOT NULL,
        allowed_at INTEGER NOT NULL,
        PRIMARY KEY (project, origin)
    ) STRICT;
",
    // Where Claude Code started a session, when that isn't the folder it works in.
    "
    ALTER TABLE sessions ADD COLUMN start_folder TEXT;
",
    // Old passes are cleared away, but what a loop started may never start other sessions.
    "
    CREATE TABLE linked_sessions (
        session_id TEXT PRIMARY KEY,
        starter TEXT NOT NULL,
        title TEXT NOT NULL,
        prompt TEXT NOT NULL,
        branch TEXT,
        mode TEXT NOT NULL,
        waiting INTEGER NOT NULL DEFAULT 1 CHECK (waiting IN (0, 1)),
        owed INTEGER NOT NULL DEFAULT 1 CHECK (owed IN (0, 1)),
        created_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX linked_sessions_by_starter ON linked_sessions (starter);
    CREATE TRIGGER linked_sessions_delete AFTER DELETE ON sessions BEGIN
        DELETE FROM linked_sessions WHERE session_id = old.id OR (starter = old.id AND waiting = 1);
        UPDATE linked_sessions SET owed = 0 WHERE starter = old.id;
    END;
    CREATE TRIGGER linked_sessions_archive AFTER UPDATE OF archived_at ON sessions
    WHEN new.archived_at IS NOT NULL BEGIN
        DELETE FROM linked_sessions WHERE starter = new.id AND waiting = 1;
        UPDATE linked_sessions SET owed = 0 WHERE starter = new.id OR session_id = new.id;
    END;
    CREATE TABLE loop_sessions (session_id TEXT PRIMARY KEY) STRICT;
    INSERT OR IGNORE INTO loop_sessions
        SELECT session_id FROM loop_passes WHERE session_id IS NOT NULL;
    CREATE TRIGGER loop_sessions_add AFTER INSERT ON loop_passes WHEN new.session_id IS NOT NULL BEGIN
        INSERT OR IGNORE INTO loop_sessions VALUES (new.session_id);
    END;
",
];

const BACKUPS: &str = "backups";
const KEPT_BACKUPS: usize = 3;

pub struct Database(Mutex<Connection>);

impl Database {
    // A panic mid-statement leaves SQLite consistent, so a poisoned lock is still safe to use.
    pub fn lock(&self) -> MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as i64)
}

#[cfg(test)]
pub fn in_memory() -> Connection {
    let mut connection = Connection::open_in_memory().unwrap();
    crate::projects::add_functions(&connection).unwrap();
    migrate(&mut connection, MIGRATIONS).unwrap();
    connection
}

pub fn init(app: &AppHandle) -> Result<()> {
    let dir = app.path().app_data_dir()?;
    fs::create_dir_all(&dir)?;
    let connection = open(&dir.join("tenhand.db"), MIGRATIONS)?;
    app.manage(Database(Mutex::new(connection)));
    Ok(())
}

fn open(path: &Path, migrations: &[&str]) -> Result<Connection> {
    let mut connection = Connection::open(path)?;
    connection
        .pragma_update_and_check(None, "journal_mode", "WAL", |row| row.get::<_, String>(0))?;
    connection.pragma_update(None, "foreign_keys", true)?;
    connection.busy_timeout(Duration::from_secs(5))?;
    crate::projects::add_functions(&connection)?;
    let version = schema_version(&connection)?;
    if version > 0 && usize::try_from(version)? < migrations.len() {
        back_up(&connection, &path.with_file_name(BACKUPS), version).map_err(|error| {
            format!("could not back up the database, so it was not upgraded: {error}")
        })?;
    }
    migrate(&mut connection, migrations)?;
    Ok(connection)
}

fn schema_version(connection: &Connection) -> rusqlite::Result<u32> {
    connection.pragma_query_value(None, "user_version", |row| row.get(0))
}

fn back_up(connection: &Connection, dir: &Path, version: u32) -> Result<()> {
    fs::create_dir_all(dir)?;
    let backup = dir.join(format!("tenhand-v{version}.db"));
    let unfinished = backup.with_extension("partial");
    if unfinished.exists() {
        fs::remove_file(&unfinished)?;
    }
    let target = unfinished
        .to_str()
        .ok_or("the path to the backup is not valid Unicode")?;
    connection.execute("VACUUM INTO ?1", [target])?;
    // SQLite leaves the copy in the system's cache, which a power cut during the upgrade loses.
    fs::OpenOptions::new()
        .write(true)
        .open(&unfinished)?
        .sync_all()?;
    fs::rename(&unfinished, &backup)?;
    log_info!("[db] backed up schema version {version}");
    if let Err(error) = prune_backups(dir, &backup) {
        log_error!("[db] could not remove old backups: {error}");
    }
    Ok(())
}

fn prune_backups(dir: &Path, newest: &Path) -> io::Result<()> {
    let mut older: Vec<(SystemTime, PathBuf)> = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if path != newest && is_backup(&path) {
            older.push((entry.metadata()?.modified()?, path));
        }
    }
    older.sort();
    let extra = (older.len() + 1).saturating_sub(KEPT_BACKUPS);
    for (_, path) in older.into_iter().take(extra) {
        fs::remove_file(path)?;
    }
    Ok(())
}

fn is_backup(path: &Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_prefix("tenhand-v")?.strip_suffix(".db"))
        .is_some_and(|version| version.parse::<u32>().is_ok())
}

fn migrate(connection: &mut Connection, migrations: &[&str]) -> Result<()> {
    let version = schema_version(connection)?;
    let applied = usize::try_from(version)?;
    if applied > migrations.len() {
        return Err(format!(
            "the database is at schema version {version}, newer than this build of Tenhand knows ({})",
            migrations.len()
        )
        .into());
    }
    for (index, sql) in migrations.iter().enumerate().skip(applied) {
        let transaction = connection.transaction()?;
        transaction.execute_batch(sql)?;
        transaction.pragma_update(None, "user_version", u32::try_from(index + 1)?)?;
        transaction.commit()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOTES: &str = "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL);";
    const TAGS: &str =
        "CREATE TABLE tags (note_id INTEGER NOT NULL REFERENCES notes(id), tag TEXT NOT NULL);";

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("tenhand-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        fn database(&self) -> PathBuf {
            self.0.join("tenhand.db")
        }

        fn backup(&self, version: u32) -> PathBuf {
            self.0.join(BACKUPS).join(format!("tenhand-v{version}.db"))
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn version(connection: &Connection) -> u32 {
        schema_version(connection).unwrap()
    }

    fn has_table(connection: &Connection, name: &str) -> bool {
        connection
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
                [name],
                |row| row.get::<_, i64>(0),
            )
            .unwrap()
            == 1
    }

    #[test]
    fn applies_migrations_in_order() {
        let mut connection = Connection::open_in_memory().unwrap();
        migrate(&mut connection, &[NOTES, TAGS]).unwrap();
        assert_eq!(version(&connection), 2);
        assert!(has_table(&connection, "notes"));
        assert!(has_table(&connection, "tags"));
    }

    #[test]
    fn applies_only_new_migrations() {
        let mut connection = Connection::open_in_memory().unwrap();
        migrate(&mut connection, &[NOTES]).unwrap();
        migrate(&mut connection, &[NOTES, TAGS]).unwrap();
        migrate(&mut connection, &[NOTES, TAGS]).unwrap();
        assert_eq!(version(&connection), 2);
    }

    #[test]
    fn rolls_back_a_failed_migration() {
        let mut connection = Connection::open_in_memory().unwrap();
        let broken = "CREATE TABLE tags (tag TEXT); INSERT INTO missing VALUES (1);";
        assert!(migrate(&mut connection, &[NOTES, broken]).is_err());
        assert_eq!(version(&connection), 1);
        assert!(!has_table(&connection, "tags"));
    }

    #[test]
    fn keeps_notifications_when_their_table_is_rebuilt() {
        let mut connection = Connection::open_in_memory().unwrap();
        crate::projects::add_functions(&connection).unwrap();
        let rebuild = MIGRATIONS.len() - 1;
        migrate(&mut connection, &MIGRATIONS[..rebuild]).unwrap();
        connection
            .execute_batch(
                "INSERT INTO sessions (id, created_at, updated_at) VALUES ('a', 0, 0);
                 INSERT INTO notifications (session_id, kind, title, body, created_at)
                 VALUES ('a', 'failed', 'a failed', '', 1);",
            )
            .unwrap();
        migrate(&mut connection, MIGRATIONS).unwrap();
        let kept: (String, String) = connection
            .query_row("SELECT session_id, kind FROM notifications", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .unwrap();
        assert_eq!(kept, ("a".into(), "failed".into()));
        connection
            .execute("DELETE FROM sessions WHERE id = 'a'", [])
            .unwrap();
        let left: i64 = connection
            .query_row("SELECT count(*) FROM notifications", [], |row| row.get(0))
            .unwrap();
        assert_eq!(left, 0);
    }

    #[test]
    fn puts_older_costs_on_the_day_a_session_was_last_used() {
        let mut connection = Connection::open_in_memory().unwrap();
        crate::projects::add_functions(&connection).unwrap();
        let before = MIGRATIONS
            .iter()
            .position(|sql| sql.contains("CREATE TABLE spending"))
            .unwrap();
        migrate(&mut connection, &MIGRATIONS[..before]).unwrap();
        connection
            .execute_batch(
                "INSERT INTO sessions (id, cost_usd, input_tokens, output_tokens, created_at, updated_at)
                 VALUES ('ran', 2.5, 10, 5, 0, 1798459200000), ('free', 0, 0, 0, 0, 0);",
            )
            .unwrap();
        migrate(&mut connection, MIGRATIONS).unwrap();
        let spent: Vec<(String, String, f64, i64)> = connection
            .prepare("SELECT session_id, day, cost_usd, tokens FROM spending")
            .unwrap()
            .query_map([], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
            })
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert_eq!(spent, [("ran".into(), "2026-12-28".into(), 2.5, 15)]);
    }

    #[test]
    fn refuses_a_database_from_a_newer_build() {
        let mut connection = Connection::open_in_memory().unwrap();
        migrate(&mut connection, &[NOTES, TAGS]).unwrap();
        let error = migrate(&mut connection, &[NOTES]).unwrap_err();
        assert!(error.to_string().contains("schema version 2"));
    }

    #[test]
    fn marks_sessions_imported_before_the_flag_existed() {
        let mut connection = Connection::open_in_memory().unwrap();
        migrate(&mut connection, &MIGRATIONS[..2]).unwrap();
        connection
            .execute_batch(
                "INSERT INTO sessions (id, created_at, updated_at) VALUES ('found', 1, 1);
                 INSERT INTO sessions (id, outcome, created_at, updated_at)
                 VALUES ('ran', 'completed', 1, 1);",
            )
            .unwrap();
        migrate(&mut connection, MIGRATIONS).unwrap();
        let imported: Vec<String> = connection
            .prepare("SELECT id FROM sessions WHERE imported = 1")
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert_eq!(imported, ["found"]);
    }

    #[test]
    fn opens_a_file_with_wal_and_foreign_keys() {
        let dir = std::env::temp_dir().join(format!("tenhand-db-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let connection = open(&dir.join("tenhand.db"), &[NOTES, TAGS]).unwrap();
        let mode: String = connection
            .pragma_query_value(None, "journal_mode", |row| row.get(0))
            .unwrap();
        let foreign_keys: bool = connection
            .pragma_query_value(None, "foreign_keys", |row| row.get(0))
            .unwrap();
        let orphan = connection.execute("INSERT INTO tags VALUES (1, 'x')", []);
        drop(connection);
        fs::remove_dir_all(&dir).unwrap();

        assert_eq!(mode, "wal");
        assert!(foreign_keys);
        assert!(orphan.is_err());
    }

    #[test]
    fn backs_up_an_existing_database_before_upgrading_it() {
        let dir = TempDir::new("db-backup");
        let connection = open(&dir.database(), &[NOTES]).unwrap();
        connection
            .execute("INSERT INTO notes (body) VALUES ('kept')", [])
            .unwrap();
        // Still open, so the note is only in the write-ahead log.
        let upgraded = open(&dir.database(), &[NOTES, TAGS]).unwrap();
        assert_eq!(version(&upgraded), 2);

        let backup = Connection::open(dir.backup(1)).unwrap();
        let body: String = backup
            .query_row("SELECT body FROM notes", [], |row| row.get(0))
            .unwrap();
        assert_eq!(body, "kept");
        assert_eq!(version(&backup), 1);
        assert!(!has_table(&backup, "tags"));
    }

    #[test]
    fn backs_up_the_real_schema() {
        let dir = TempDir::new("db-backup-schema");
        let previous = MIGRATIONS.len() - 1;
        drop(open(&dir.database(), &MIGRATIONS[..previous]).unwrap());
        open(&dir.database(), MIGRATIONS).unwrap();
        let backup = Connection::open(dir.backup(previous as u32)).unwrap();
        assert!(has_table(&backup, "session_text"));
    }

    #[test]
    fn makes_no_backup_when_nothing_changes() {
        let dir = TempDir::new("db-no-backup");
        for _ in 0..2 {
            open(&dir.database(), &[NOTES, TAGS]).unwrap();
        }
        assert!(open(&dir.database(), &[NOTES]).is_err());
        assert!(!dir.0.join(BACKUPS).exists());
    }

    #[test]
    fn does_not_upgrade_when_the_backup_fails() {
        let dir = TempDir::new("db-backup-fails");
        drop(open(&dir.database(), &[NOTES]).unwrap());
        fs::write(dir.0.join(BACKUPS), "a file, not a folder").unwrap();
        let error = open(&dir.database(), &[NOTES, TAGS]).unwrap_err();
        assert!(error.to_string().contains("could not back up the database"));

        let untouched = Connection::open(dir.database()).unwrap();
        assert_eq!(version(&untouched), 1);
        assert!(!has_table(&untouched, "tags"));
    }

    #[test]
    fn replaces_a_backup_that_was_cut_short() {
        let dir = TempDir::new("db-backup-partial");
        drop(open(&dir.database(), &[NOTES]).unwrap());
        fs::create_dir_all(dir.0.join(BACKUPS)).unwrap();
        let unfinished = dir.backup(1).with_extension("partial");
        fs::write(&unfinished, "half a copy").unwrap();
        open(&dir.database(), &[NOTES, TAGS]).unwrap();
        assert!(dir.backup(1).exists());
        assert!(!unfinished.exists());
    }

    #[test]
    fn keeps_only_the_latest_backups() {
        let dir = TempDir::new("db-prune");
        let folder = dir.0.join(BACKUPS);
        fs::create_dir_all(&folder).unwrap();
        for (version, age) in [(4, 30), (5, 20), (6, 10)] {
            let file = fs::File::create(dir.backup(version)).unwrap();
            file.set_modified(SystemTime::now() - Duration::from_secs(age))
                .unwrap();
        }
        let copied_by_hand = folder.join("tenhand-v1 copy.db");
        fs::write(&copied_by_hand, "").unwrap();

        drop(open(&dir.database(), &[NOTES]).unwrap());
        open(&dir.database(), &[NOTES, TAGS]).unwrap();
        let kept = [1, 4, 5, 6].map(|version| dir.backup(version).exists());
        assert_eq!(kept, [true, false, true, true]);
        assert!(copied_by_hand.exists());
    }
}
