pub mod notes;
pub mod search;
pub mod settings;

use crate::error::AppResult;
use rusqlite::{Connection, OpenFlags};
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

const INITIALIZED_KEY: &str = "initialized";

pub struct Database {
    pub(crate) conn: Mutex<Connection>,
    pub(crate) read_conn: Option<Mutex<Connection>>,
    pub data_dir: PathBuf,
    pub attachments_dir: PathBuf,
}

impl Database {
    pub fn open(data_dir: PathBuf) -> AppResult<Self> {
        std::fs::create_dir_all(&data_dir)?;
        let attachments_dir = data_dir.join("attachments");
        std::fs::create_dir_all(&attachments_dir)?;

        let db_path = data_dir.join("fleeting.db");
        let conn = Connection::open(&db_path)?;
        let mut db = Self {
            conn: Mutex::new(conn),
            read_conn: None,
            data_dir,
            attachments_dir,
        };
        db.init_schema()?;
        let fresh_install = db.is_fresh_install()?;
        db.initialize_onboarding(fresh_install)?;
        db.refresh_writing_metadata()?;
        db.backfill_note_links()?;
        db.mark_initialized()?;

        let reader = Connection::open_with_flags(
            &db_path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        reader.execute_batch("PRAGMA busy_timeout = 5000; PRAGMA query_only = ON;")?;
        db.read_conn = Some(Mutex::new(reader));
        Ok(db)
    }

    pub(crate) fn read_conn(&self) -> MutexGuard<'_, Connection> {
        self.read_conn
            .as_ref()
            .unwrap_or(&self.conn)
            .lock()
            .unwrap()
    }

    #[cfg(test)]
    pub fn open_in_memory(temp_dir: PathBuf) -> AppResult<Self> {
        let attachments_dir = temp_dir.join("attachments");
        std::fs::create_dir_all(&attachments_dir)?;
        let conn = Connection::open_in_memory()?;
        let db = Self {
            conn: Mutex::new(conn),
            read_conn: None,
            data_dir: temp_dir,
            attachments_dir,
        };
        db.init_schema()?;
        db.initialize_onboarding(true)?;
        Ok(db)
    }

    fn init_schema(&self) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;
            PRAGMA synchronous = NORMAL;
            PRAGMA busy_timeout = 5000;

            CREATE TABLE IF NOT EXISTS notes (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL DEFAULT '',
                content_md TEXT NOT NULL DEFAULT '',
                plain_text TEXT NOT NULL DEFAULT '',
                excerpt TEXT NOT NULL DEFAULT '',
                is_pinned INTEGER NOT NULL DEFAULT 0,
                is_archived INTEGER NOT NULL DEFAULT 0,
                todo_total INTEGER NOT NULL DEFAULT 0,
                todo_done INTEGER NOT NULL DEFAULT 0,
                word_count INTEGER NOT NULL DEFAULT 0,
                has_image INTEGER NOT NULL DEFAULT 0,
                content_hash TEXT NOT NULL DEFAULT '',
                sync_version INTEGER NOT NULL DEFAULT 1,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                deleted_at INTEGER
            );

            CREATE TABLE IF NOT EXISTS tags (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS note_tags (
                note_id TEXT NOT NULL,
                tag_id INTEGER NOT NULL,
                PRIMARY KEY (note_id, tag_id),
                FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE,
                FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS note_revisions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                note_id TEXT NOT NULL,
                content_md TEXT NOT NULL,
                content_hash TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS attachments (
                id TEXT PRIMARY KEY,
                filename TEXT NOT NULL UNIQUE,
                mime_type TEXT NOT NULL,
                byte_size INTEGER NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS note_attachments (
                note_id TEXT NOT NULL,
                attachment_id TEXT NOT NULL,
                PRIMARY KEY (note_id, attachment_id),
                FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE,
                FOREIGN KEY (attachment_id) REFERENCES attachments(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS note_links (
                source_id TEXT NOT NULL,
                target_id TEXT NOT NULL,
                PRIMARY KEY (source_id, target_id),
                FOREIGN KEY (source_id) REFERENCES notes(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS daily_notes (
                day TEXT PRIMARY KEY,
                note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS quick_commits (
                request_id TEXT PRIMARY KEY,
                note_id TEXT NOT NULL,
                content_hash TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
                note_id UNINDEXED,
                title_tokens,
                body_tokens,
                tags_tokens,
                tokenize='unicode61'
            );

            CREATE INDEX IF NOT EXISTS idx_active_order ON notes(is_pinned DESC, updated_at DESC, id DESC) WHERE deleted_at IS NULL;
            CREATE INDEX IF NOT EXISTS idx_notes_updated ON notes(updated_at DESC);
            CREATE INDEX IF NOT EXISTS idx_notes_deleted ON notes(deleted_at);
            CREATE INDEX IF NOT EXISTS idx_notes_pinned ON notes(is_pinned DESC, updated_at DESC);
            CREATE INDEX IF NOT EXISTS idx_revisions_note ON note_revisions(note_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_note_tags_tag ON note_tags(tag_id);
            CREATE INDEX IF NOT EXISTS idx_note_links_target ON note_links(target_id);
            "#,
        )?;
        Ok(())
    }

    fn mark_initialized(&self) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().timestamp_millis();
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, 'true', ?2)
             ON CONFLICT(key) DO NOTHING",
            rusqlite::params![INITIALIZED_KEY, now],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::AppSettings;
    use std::path::Path;
    use tempfile::tempdir;

    fn legacy_database(data_dir: &Path) -> Database {
        let db = Database {
            conn: Mutex::new(Connection::open(data_dir.join("fleeting.db")).unwrap()),
            read_conn: None,
            data_dir: data_dir.to_path_buf(),
            attachments_dir: data_dir.join("attachments"),
        };
        db.init_schema().unwrap();
        db
    }

    #[test]
    fn onboarding_fresh_install_stays_pending_until_cleared() {
        let dir = tempdir().unwrap();
        let open = || Database::open(dir.path().to_path_buf()).unwrap();

        let db = open();
        assert!(db.needs_onboarding().unwrap());
        assert_eq!(db.get_sidebar_counts().unwrap().all, 0);
        drop(db);

        let db = open();
        assert!(db.needs_onboarding().unwrap());
        db.set_onboarding_pending(false).unwrap();
        drop(db);

        let db = open();
        assert!(!db.needs_onboarding().unwrap());
        assert_eq!(db.get_sidebar_counts().unwrap().all, 0);
    }

    #[test]
    fn onboarding_existing_install_defaults_to_skipped() {
        for (evidence, sql, trash_count) in [
            (
                "initialized marker without settings",
                "INSERT INTO app_settings VALUES ('initialized', 'true', 0)",
                0,
            ),
            (
                "trashed note without settings",
                "INSERT INTO notes (id, created_at, updated_at, deleted_at) VALUES ('legacy', 0, 0, 0)",
                1,
            ),
            (
                "settings alone",
                "INSERT INTO app_settings VALUES ('app_settings_json', '{}', 0)",
                0,
            ),
            (
                "draft alone",
                "INSERT INTO app_settings VALUES ('quick_capture_draft', 'draft', 0)",
                0,
            ),
        ] {
            let dir = tempdir().unwrap();
            let db = legacy_database(dir.path());
            db.conn.lock().unwrap().execute_batch(sql).unwrap();
            drop(db);

            let db = Database::open(dir.path().to_path_buf()).unwrap();
            assert!(!db.needs_onboarding().unwrap(), "{evidence}");
            let counts = db.get_sidebar_counts().unwrap();
            assert_eq!(counts.all, 0, "{evidence} must not seed a welcome note");
            assert_eq!(counts.trash, trash_count, "{evidence}");
        }
    }

    #[test]
    fn onboarding_legacy_install_stays_skipped_after_removing_its_only_note() {
        let dir = tempdir().unwrap();
        let db = legacy_database(dir.path());
        let note = db.create_note("# Existing note").unwrap();
        drop(db);

        let db = Database::open(dir.path().to_path_buf()).unwrap();
        assert!(!db.needs_onboarding().unwrap());
        db.soft_delete_note(&note.id).unwrap();
        db.permanent_delete_note(&note.id).unwrap();
        drop(db);

        let db = Database::open(dir.path().to_path_buf()).unwrap();
        assert!(!db.needs_onboarding().unwrap());
        assert_eq!(db.get_sidebar_counts().unwrap().all, 0);
    }

    #[test]
    fn onboarding_replay_preserves_existing_data() {
        let dir = tempdir().unwrap();
        let db = legacy_database(dir.path());
        let note = db.create_note("# Existing note").unwrap();
        let settings = AppSettings {
            theme: "dark".into(),
            language: "en-US".into(),
            ..AppSettings::default()
        };
        db.update_settings(&settings).unwrap();
        db.save_draft("Unfinished thought").unwrap();
        drop(db);

        let db = Database::open(dir.path().to_path_buf()).unwrap();
        assert!(!db.needs_onboarding().unwrap());
        db.set_onboarding_pending(true).unwrap();
        drop(db);

        let db = Database::open(dir.path().to_path_buf()).unwrap();
        assert!(db.needs_onboarding().unwrap());
        assert_eq!(db.get_sidebar_counts().unwrap().all, 1);
        assert_eq!(
            serde_json::to_value(db.get_note(&note.id).unwrap()).unwrap(),
            serde_json::to_value(note).unwrap()
        );
        assert_eq!(
            serde_json::to_value(db.get_settings().unwrap()).unwrap(),
            serde_json::to_value(settings).unwrap()
        );
        assert_eq!(db.get_draft().unwrap(), "Unfinished thought");
    }
}
