pub mod notes;
pub mod search;
pub mod settings;

use crate::error::AppResult;
use rusqlite::Connection;
use std::path::PathBuf;
use std::sync::Mutex;

pub struct Database {
    pub(crate) conn: Mutex<Connection>,
    pub data_dir: PathBuf,
    pub attachments_dir: PathBuf,
}

impl Database {
    pub fn open(data_dir: PathBuf) -> AppResult<Self> {
        std::fs::create_dir_all(&data_dir)?;
        let attachments_dir = data_dir.join("attachments");
        std::fs::create_dir_all(&attachments_dir)?;

        let db_path = data_dir.join("fleeting.db");
        let conn = Connection::open(db_path)?;
        let db = Self {
            conn: Mutex::new(conn),
            data_dir,
            attachments_dir,
        };
        db.init_schema()?;
        db.seed_welcome_note_if_needed()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn open_in_memory(temp_dir: PathBuf) -> AppResult<Self> {
        let attachments_dir = temp_dir.join("attachments");
        std::fs::create_dir_all(&attachments_dir)?;
        let conn = Connection::open_in_memory()?;
        let db = Self {
            conn: Mutex::new(conn),
            data_dir: temp_dir,
            attachments_dir,
        };
        db.init_schema()?;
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

            CREATE INDEX IF NOT EXISTS idx_notes_updated ON notes(updated_at DESC);
            CREATE INDEX IF NOT EXISTS idx_notes_deleted ON notes(deleted_at);
            CREATE INDEX IF NOT EXISTS idx_notes_pinned ON notes(is_pinned DESC, updated_at DESC);
            CREATE INDEX IF NOT EXISTS idx_revisions_note ON note_revisions(note_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_note_tags_tag ON note_tags(tag_id);
            "#,
        )?;
        Ok(())
    }

    fn seed_welcome_note_if_needed(&self) -> AppResult<()> {
        let already_init: bool = {
            let conn = self.conn.lock().unwrap();
            conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM app_settings WHERE key = 'initialized')",
                [],
                |row| row.get(0),
            )?
        };
        if already_init {
            return Ok(());
        }

        let welcome_md = r#"# 欢迎使用 Fleeting（闪念）

把一闪而过的想法，温柔而迅速地留下来。

## 核心快捷方式
- **全局唤出 / 隐藏悬浮速记窗**：macOS `⌃⌥N` / Windows `Ctrl+Alt+N`
- **全局唤出 / 隐藏主窗口**：macOS `⌃⌥M` / Windows `Ctrl+Alt+M`
- **展开 / 折叠左栏与右栏**：`⌘B` / `⌥⌘B`（Windows `Ctrl+B` / `Ctrl+Alt+B`）
- **专注写作模式**：`⌘\`（Windows `Ctrl+\`）
- **命令面板全局秒搜**：`⌘K`（Windows `Ctrl+K`）
- **快捷键速查卡片**：`⌘/`（Windows `Ctrl+/`）

## 试试这些顺手能力
- [x] 按下全局快捷键体验 0.5 秒悬浮速记
- [ ] 输入 `#` 自动创建多级标签，比如 #入门/指南 #灵感
- [ ] 直接 `Cmd/Ctrl + V` 粘贴一张截图进笔记
- [ ] 点击右上角 📌 把一条待办「钉在桌面」

> 所有数据完全存储在你本地的 SQLite 数据库中，随时可一键导出标准 Markdown。

#入门/指南 #闪念
"#;
        let note = self.create_note(welcome_md)?;
        self.toggle_pin_note(&note.id, Some(true))?;

        let conn = self.conn.lock().unwrap();
        let now = chrono::Utc::now().timestamp_millis();
        conn.execute(
            "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('initialized', 'true', ?1)",
            rusqlite::params![now],
        )?;
        Ok(())
    }
}
