use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{Note, NoteRevision, SidebarCounts, TagCount};
use crate::parser::{
    compute_content_hash, note_links, parse_markdown, rename_tag_in_markdown, toggle_open_task_at,
    tokenize_for_fts,
};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use uuid::Uuid;

#[derive(Debug, serde::Deserialize, serde::Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CaptureTarget {
    Daily,
    Append { id: String, hash: String },
}

const REVISION_MIN_INTERVAL_MS: i64 = 5 * 60 * 1000;
const REVISION_MIN_CHAR_DIFF: isize = 36;
const MAX_REVISIONS_PER_NOTE: i64 = 30;

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub(super) fn fetch_note_tags(conn: &Connection, note_id: &str) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare_cached(
        "SELECT t.name FROM tags t
         INNER JOIN note_tags nt ON nt.tag_id = t.id
         WHERE nt.note_id = ?1
         ORDER BY t.name ASC",
    )?;
    let rows = stmt
        .query_map(params![note_id], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn sync_note_tags(conn: &Connection, note_id: &str, tags: &[String], now: i64) -> AppResult<()> {
    let mut expected: Vec<String> = tags.to_vec();
    expected.sort();
    expected.dedup();
    if fetch_note_tags(conn, note_id)? == expected {
        return Ok(());
    }
    conn.execute("DELETE FROM note_tags WHERE note_id = ?1", params![note_id])?;
    for tag in &expected {
        conn.execute(
            "INSERT OR IGNORE INTO tags (name, created_at) VALUES (?1, ?2)",
            params![tag, now],
        )?;
        let tag_id: i64 =
            conn.query_row("SELECT id FROM tags WHERE name = ?1", params![tag], |row| {
                row.get(0)
            })?;
        conn.execute(
            "INSERT OR IGNORE INTO note_tags (note_id, tag_id) VALUES (?1, ?2)",
            params![note_id, tag_id],
        )?;
    }
    // Remove unused tags that no longer belong to any note
    conn.execute(
        "DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM note_tags)",
        [],
    )?;
    Ok(())
}

fn sync_note_attachments(conn: &Connection, note_id: &str, filenames: &[String]) -> AppResult<()> {
    let mut expected: Vec<String> = filenames.to_vec();
    expected.sort();
    expected.dedup();
    let existing: Vec<String> = {
        let mut stmt = conn.prepare_cached(
            "SELECT a.filename FROM note_attachments na
             INNER JOIN attachments a ON a.id = na.attachment_id
             WHERE na.note_id = ?1
             ORDER BY a.filename ASC",
        )?;
        let rows = stmt.query_map(params![note_id], |row| row.get::<_, String>(0))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    if existing == expected {
        return Ok(());
    }
    conn.execute(
        "DELETE FROM note_attachments WHERE note_id = ?1",
        params![note_id],
    )?;
    for filename in &expected {
        if let Some(att_id) = conn
            .query_row(
                "SELECT id FROM attachments WHERE filename = ?1",
                params![filename],
                |row| row.get::<_, String>(0),
            )
            .optional()?
        {
            conn.execute(
                "INSERT OR IGNORE INTO note_attachments (note_id, attachment_id) VALUES (?1, ?2)",
                params![note_id, att_id],
            )?;
        }
    }
    Ok(())
}

fn sync_note_links(conn: &Connection, note_id: &str, content_md: &str) -> AppResult<()> {
    let mut expected: Vec<String> = if content_md.contains("](./note-") {
        note_links(content_md)
            .into_iter()
            .map(|r| content_md[r].to_string())
            .filter(|id| id != note_id)
            .collect()
    } else {
        Vec::new()
    };
    expected.sort();
    expected.dedup();

    let existing: Vec<String> = {
        let mut stmt = conn.prepare_cached(
            "SELECT target_id FROM note_links WHERE source_id = ?1 ORDER BY target_id ASC",
        )?;
        let rows = stmt.query_map(params![note_id], |row| row.get::<_, String>(0))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    if existing == expected {
        return Ok(());
    }
    conn.execute(
        "DELETE FROM note_links WHERE source_id = ?1",
        params![note_id],
    )?;
    for target_id in &expected {
        conn.execute(
            "INSERT OR IGNORE INTO note_links (source_id, target_id) VALUES (?1, ?2)",
            params![note_id, target_id],
        )?;
    }
    Ok(())
}

fn upsert_fts(
    conn: &Connection,
    note_id: &str,
    title: &str,
    plain_text: &str,
    tags: &[String],
) -> AppResult<()> {
    conn.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![note_id])?;
    let title_tokens = tokenize_for_fts(title);
    let body_tokens = tokenize_for_fts(plain_text);
    let tags_tokens = tokenize_for_fts(&tags.join(" "));
    conn.execute(
        "INSERT INTO notes_fts (note_id, title_tokens, body_tokens, tags_tokens) VALUES (?1, ?2, ?3, ?4)",
        params![note_id, title_tokens, body_tokens, tags_tokens],
    )?;
    Ok(())
}

fn maybe_insert_revision(
    conn: &Connection,
    note_id: &str,
    content_md: &str,
    content_hash: &str,
    now: i64,
    force: bool,
) -> AppResult<()> {
    if !force && content_md.trim().is_empty() {
        return Ok(());
    }

    let last: Option<(String, String, i64)> = conn
        .query_row(
            "SELECT content_md, content_hash, created_at
             FROM note_revisions
             WHERE note_id = ?1
             ORDER BY created_at DESC, id DESC
             LIMIT 1",
            params![note_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?;

    let should_save = match last {
        None => true,
        Some((prev_md, prev_hash, prev_ts)) => {
            if prev_hash == content_hash {
                false
            } else if force {
                true
            } else {
                let elapsed = now - prev_ts;
                let char_diff =
                    (content_md.chars().count() as isize - prev_md.chars().count() as isize).abs();
                elapsed >= REVISION_MIN_INTERVAL_MS || char_diff >= REVISION_MIN_CHAR_DIFF
            }
        }
    };

    if should_save {
        conn.execute(
            "INSERT INTO note_revisions (note_id, content_md, content_hash, created_at)
             VALUES (?1, ?2, ?3, ?4)",
            params![note_id, content_md, content_hash, now],
        )?;
        // Prune older revisions beyond MAX_REVISIONS_PER_NOTE
        conn.execute(
            "DELETE FROM note_revisions
             WHERE note_id = ?1 AND id NOT IN (
                SELECT id FROM note_revisions
                WHERE note_id = ?1
                ORDER BY created_at DESC, id DESC
                LIMIT ?2
             )",
            params![note_id, MAX_REVISIONS_PER_NOTE],
        )?;
    }

    Ok(())
}

fn read_note_inner(conn: &Connection, note_id: &str) -> AppResult<Note> {
    let note = conn
        .query_row(
            "SELECT id, title, content_md, plain_text, excerpt, is_pinned, is_archived,
                    todo_total, todo_done, word_count, has_image, content_hash,
                    sync_version, created_at, updated_at, deleted_at
             FROM notes WHERE id = ?1",
            params![note_id],
            |row| {
                Ok(Note {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    content_md: row.get(2)?,
                    plain_text: row.get(3)?,
                    excerpt: row.get(4)?,
                    is_pinned: row.get::<_, i64>(5)? != 0,
                    is_archived: row.get::<_, i64>(6)? != 0,
                    todo_total: row.get(7)?,
                    todo_done: row.get(8)?,
                    word_count: row.get(9)?,
                    has_image: row.get::<_, i64>(10)? != 0,
                    tags: Vec::new(),
                    content_hash: row.get(11)?,
                    sync_version: row.get(12)?,
                    created_at: row.get(13)?,
                    updated_at: row.get(14)?,
                    deleted_at: row.get(15)?,
                })
            },
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("Note {}", note_id)))?;

    let tags = fetch_note_tags(conn, &note.id)?;
    Ok(Note { tags, ..note })
}

fn read_note_for_edit(
    tx: &Transaction<'_>,
    note_id: &str,
    expected_content_hash: Option<&str>,
) -> AppResult<Note> {
    let note = match read_note_inner(tx, note_id) {
        Err(AppError::NotFound(_)) if expected_content_hash.is_some() => {
            return Err(AppError::NoteEditConflict);
        }
        result => result?,
    };
    if expected_content_hash
        .is_some_and(|hash| note.deleted_at.is_some() || note.content_hash != hash)
    {
        return Err(AppError::NoteEditConflict);
    }
    Ok(note)
}

impl Database {
    // Only derived values change. A parser upgrade must never look like a user
    // edit, create a revision, or reorder the library.
    pub(super) fn refresh_writing_metadata(&self) -> AppResult<()> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        let key = "writing_metadata_v2";
        if tx
            .prepare("SELECT 1 FROM app_settings WHERE key=?1")?
            .exists([key])?
        {
            return Ok(());
        }
        let mut stmt = tx.prepare("SELECT id,content_md FROM notes WHERE instr(content_md,'>') OR instr(content_md,'![') OR instr(content_md,'````') OR instr(content_md,'~~~~')")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            let md: String = row.get(1)?;
            let parsed = parse_markdown(&md);
            tx.execute("UPDATE notes SET title=?1, plain_text=?2, excerpt=?3, todo_total=?4, todo_done=?5, word_count=?6, has_image=?7 WHERE id=?8",
                params![parsed.title,parsed.plain_text,parsed.excerpt,parsed.todo_total,parsed.todo_done,parsed.word_count,parsed.has_image,id])?;
            let mut expected = parsed.tags.clone();
            expected.sort();
            if fetch_note_tags(&tx, &id)? != expected {
                sync_note_tags(&tx, &id, &parsed.tags, now_ms())?;
            }
            sync_note_attachments(&tx, &id, &parsed.attachment_filenames)?;
            upsert_fts(&tx, &id, &parsed.title, &parsed.plain_text, &parsed.tags)?;
        }
        drop(rows);
        drop(stmt);
        tx.execute(
            "INSERT INTO app_settings(key,value,updated_at) VALUES(?1,'true',?2)",
            params![key, now_ms()],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub(super) fn backfill_note_links(&self) -> AppResult<()> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        let key = "note_links_v1";
        if tx
            .prepare("SELECT 1 FROM app_settings WHERE key=?1")?
            .exists([key])?
        {
            return Ok(());
        }
        let rows: Vec<(String, String)> = {
            let mut stmt = tx
                .prepare("SELECT id, content_md FROM notes WHERE instr(content_md, '](./note-') > 0")?;
            let mapped = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
            mapped.collect::<Result<Vec<_>, _>>()?
        };
        for (id, md) in rows {
            sync_note_links(&tx, &id, &md)?;
        }
        tx.execute(
            "INSERT INTO app_settings(key,value,updated_at) VALUES(?1,'true',?2)",
            params![key, now_ms()],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn create_note(&self, content_md: &str) -> AppResult<Note> {
        self.create_note_with_timestamps(content_md, None, None)
    }

    pub fn create_note_with_timestamps(
        &self,
        content_md: &str,
        created_at_override: Option<i64>,
        updated_at_override: Option<i64>,
    ) -> AppResult<Note> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        let note = Self::insert_note(
            &tx,
            Uuid::now_v7(),
            content_md,
            created_at_override,
            updated_at_override,
        )?;
        tx.commit()?;
        Ok(note)
    }

    pub(crate) fn insert_note(
        tx: &Transaction<'_>,
        id: Uuid,
        content_md: &str,
        created_at_override: Option<i64>,
        updated_at_override: Option<i64>,
    ) -> AppResult<Note> {
        let now = now_ms();
        let created_at = created_at_override.unwrap_or(now);
        let updated_at = updated_at_override.unwrap_or(created_at);
        let id = id.to_string();
        let parsed = parse_markdown(content_md);
        let hash = compute_content_hash(content_md);

        tx.execute(
            "INSERT INTO notes (
                id, title, content_md, plain_text, excerpt, is_pinned, is_archived,
                todo_total, todo_done, word_count, has_image, content_hash,
                sync_version, created_at, updated_at, deleted_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, 0, 0, ?6, ?7, ?8, ?9, ?10, 1, ?11, ?12, NULL)",
            params![
                id,
                parsed.title,
                content_md,
                parsed.plain_text,
                parsed.excerpt,
                parsed.todo_total,
                parsed.todo_done,
                parsed.word_count,
                if parsed.has_image { 1 } else { 0 },
                hash,
                created_at,
                updated_at,
            ],
        )?;

        sync_note_tags(tx, &id, &parsed.tags, now)?;
        sync_note_attachments(tx, &id, &parsed.attachment_filenames)?;
        sync_note_links(tx, &id, content_md)?;
        upsert_fts(tx, &id, &parsed.title, &parsed.plain_text, &parsed.tags)?;
        maybe_insert_revision(tx, &id, content_md, &hash, now, false)?;

        read_note_inner(tx, &id)
    }

    #[cfg(test)]
    pub fn commit_quick_capture(&self, request_id: &str, content: &str) -> AppResult<String> {
        self.capture(request_id, content, None)
    }

    pub fn capture(
        &self,
        request_id: &str,
        content: &str,
        target: Option<CaptureTarget>,
    ) -> AppResult<String> {
        if content.trim().is_empty() || Uuid::parse_str(request_id).is_err() {
            return Err(AppError::InvalidInput("Invalid capture".into()));
        }
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        // Retrying after a lost reply must never recreate the note or clear a newer draft.
        let fingerprint = match &target {
            None => compute_content_hash(content),
            Some(dest) => compute_content_hash(&serde_json::to_string(&(dest, content))?),
        };
        let receipt: Option<(String, String)> = tx
            .query_row(
                "SELECT note_id,content_hash FROM quick_commits WHERE request_id=?1",
                [request_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        if let Some((id, hash)) = receipt {
            if hash != fingerprint {
                return Err(AppError::NoteEditConflict);
            }
            return Ok(id);
        }
        let cleared = tx.execute(
            "DELETE FROM app_settings WHERE key=?1 AND value=?2",
            params![super::settings::DRAFT_KEY, content],
        )?;
        if cleared != 1 {
            return Err(AppError::NoteEditConflict);
        }
        let local = chrono::Local::now();
        let day = local.format("%Y-%m-%d").to_string();
        let destination = match &target {
            None => None,
            Some(CaptureTarget::Append { id, hash }) => {
                Some(read_note_for_edit(&tx, id, Some(hash))?)
            }
            Some(CaptureTarget::Daily) => {
                let id: Option<String> = tx.query_row(
                    "SELECT n.id FROM daily_notes d JOIN notes n ON n.id=d.note_id WHERE d.day=?1 AND n.deleted_at IS NULL",
                    [&day], |r| r.get(0)).optional()?;
                id.map(|id| read_note_inner(&tx, &id)).transpose()?
            }
        };
        let chunk = if matches!(target, Some(CaptureTarget::Daily)) {
            format!("### {}\n\n{content}", local.format("%H:%M"))
        } else {
            content.to_owned()
        };
        let id = if let Some(note) = destination {
            let now = now_ms();
            let md = format!("{}\n\n{}", note.content_md, chunk);
            maybe_insert_revision(
                &tx,
                &note.id,
                &note.content_md,
                &note.content_hash,
                now,
                true,
            )?;
            let hash = compute_content_hash(&md);
            Self::persist_note_content(&tx, &note.id, &md, &hash, now)?;
            maybe_insert_revision(&tx, &note.id, &md, &hash, now, true)?;
            note.id
        } else if matches!(target, Some(CaptureTarget::Daily)) {
            let note = Self::insert_note(
                &tx,
                Uuid::now_v7(),
                &format!("# {day}\n\n{chunk}"),
                None,
                None,
            )?;
            tx.execute("INSERT INTO daily_notes(day,note_id) VALUES(?1,?2) ON CONFLICT(day) DO UPDATE SET note_id=excluded.note_id",params![day,note.id])?;
            note.id
        } else {
            Self::insert_note(&tx, Uuid::now_v7(), content, None, None)?.id
        };
        tx.execute(
            "INSERT INTO quick_commits(request_id,note_id,content_hash) VALUES (?1,?2,?3)",
            params![request_id, id, fingerprint],
        )?;
        tx.commit()?;
        Ok(id)
    }

    pub fn get_note(&self, note_id: &str) -> AppResult<Note> {
        let conn = self.read_conn();
        read_note_inner(&conn, note_id)
    }

    pub fn toggle_open_task(
        &self,
        note_id: &str,
        ordinal: usize,
        expected_open_count: usize,
        expected_content_hash: &str,
    ) -> AppResult<Note> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let current = read_note_for_edit(&tx, note_id, Some(expected_content_hash))?;
        let updated_md = toggle_open_task_at(&current.content_md, ordinal, expected_open_count)
            .ok_or(AppError::NoteEditConflict)?;
        let new_hash = compute_content_hash(&updated_md);
        let now = now_ms();
        Self::persist_note_content(&tx, note_id, &updated_md, &new_hash, now)?;
        maybe_insert_revision(&tx, note_id, &updated_md, &new_hash, now, false)?;
        let note = read_note_inner(&tx, note_id)?;
        tx.commit()?;
        Ok(note)
    }

    pub fn check_note_links(
        &self,
        note_ids: &[String],
    ) -> AppResult<std::collections::HashMap<String, String>> {
        use rusqlite::params_from_iter;
        let mut statuses = std::collections::HashMap::new();
        if note_ids.is_empty() {
            return Ok(statuses);
        }
        let mut unique: Vec<String> = note_ids.to_vec();
        unique.sort();
        unique.dedup();
        for id in &unique {
            statuses.insert(id.clone(), "missing".to_string());
        }
        let conn = self.read_conn();
        for chunk in unique.chunks(400) {
            let slots = vec!["?"; chunk.len()].join(",");
            let mut stmt = conn.prepare(&format!(
                "SELECT id, deleted_at IS NOT NULL FROM notes WHERE id IN ({slots})"
            ))?;
            let mut rows = stmt.query(params_from_iter(chunk))?;
            while let Some(row) = rows.next()? {
                let id: String = row.get(0)?;
                let trashed: bool = row.get(1)?;
                statuses.insert(id, if trashed { "trashed" } else { "active" }.to_string());
            }
        }
        Ok(statuses)
    }

    #[cfg(test)]
    pub fn update_note(&self, note_id: &str, content_md: &str) -> AppResult<Note> {
        self.update_note_inner(note_id, content_md, None)
    }

    pub fn update_note_if_current(
        &self,
        note_id: &str,
        content_md: &str,
        expected_content_hash: &str,
    ) -> AppResult<Note> {
        self.update_note_inner(note_id, content_md, Some(expected_content_hash))
    }

    fn update_note_inner(
        &self,
        note_id: &str,
        content_md: &str,
        expected_content_hash: Option<&str>,
    ) -> AppResult<Note> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let current = read_note_for_edit(&tx, note_id, expected_content_hash)?;
        let new_hash = compute_content_hash(content_md);
        let note = if current.content_hash == new_hash {
            current
        } else {
            let now = now_ms();
            Self::persist_note_content(&tx, note_id, content_md, &new_hash, now)?;
            maybe_insert_revision(&tx, note_id, content_md, &new_hash, now, false)?;
            read_note_inner(&tx, note_id)?
        };
        tx.commit()?;
        Ok(note)
    }

    fn persist_note_content(
        tx: &Transaction<'_>,
        note_id: &str,
        content_md: &str,
        new_hash: &str,
        now: i64,
    ) -> AppResult<()> {
        let parsed = parse_markdown(content_md);

        tx.execute(
            "UPDATE notes SET
                title = ?1,
                content_md = ?2,
                plain_text = ?3,
                excerpt = ?4,
                todo_total = ?5,
                todo_done = ?6,
                word_count = ?7,
                has_image = ?8,
                content_hash = ?9,
                sync_version = sync_version + 1,
                updated_at = ?10
             WHERE id = ?11",
            params![
                parsed.title,
                content_md,
                parsed.plain_text,
                parsed.excerpt,
                parsed.todo_total,
                parsed.todo_done,
                parsed.word_count,
                if parsed.has_image { 1 } else { 0 },
                new_hash,
                now,
                note_id,
            ],
        )?;

        sync_note_tags(tx, note_id, &parsed.tags, now)?;
        sync_note_attachments(tx, note_id, &parsed.attachment_filenames)?;
        sync_note_links(tx, note_id, content_md)?;
        upsert_fts(tx, note_id, &parsed.title, &parsed.plain_text, &parsed.tags)?;
        Ok(())
    }

    pub fn get_sidebar_counts(&self) -> AppResult<SidebarCounts> {
        let conn = self.read_conn();
        Ok(conn.query_row(
            "SELECT count(*) FILTER (WHERE deleted_at IS NULL),
                    count(*) FILTER (WHERE deleted_at IS NULL AND is_pinned=1),
                    count(*) FILTER (WHERE deleted_at IS NULL AND todo_done < todo_total),
                    count(*) FILTER (WHERE deleted_at IS NOT NULL),
                    count(*) FILTER (WHERE deleted_at IS NULL AND NOT EXISTS
                        (SELECT 1 FROM note_tags WHERE note_id=notes.id))
             FROM notes",
            [],
            |r| {
                Ok(SidebarCounts {
                    all: r.get(0)?,
                    pinned: r.get(1)?,
                    todos: r.get(2)?,
                    trash: r.get(3)?,
                    untagged: r.get(4)?,
                })
            },
        )?)
    }

    pub fn toggle_pin_note(&self, note_id: &str, force_pinned: Option<bool>) -> AppResult<Note> {
        let conn = self.conn.lock().unwrap();
        let current: i64 = conn
            .query_row(
                "SELECT is_pinned FROM notes WHERE id = ?1",
                params![note_id],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(|| AppError::NotFound(format!("Note {}", note_id)))?;
        let next = match force_pinned {
            Some(v) => {
                if v {
                    1
                } else {
                    0
                }
            }
            None => {
                if current == 0 {
                    1
                } else {
                    0
                }
            }
        };
        conn.execute(
            "UPDATE notes SET is_pinned = ?1, sync_version = sync_version + 1 WHERE id = ?2",
            params![next, note_id],
        )?;
        read_note_inner(&conn, note_id)
    }

    pub fn soft_delete_note(&self, note_id: &str) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        let now = now_ms();
        let affected = conn.execute(
            "UPDATE notes SET deleted_at = ?1, is_pinned = 0, sync_version = sync_version + 1 WHERE id = ?2",
            params![now, note_id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("Note {}", note_id)));
        }
        Ok(())
    }

    pub fn restore_note(&self, note_id: &str) -> AppResult<Note> {
        let conn = self.conn.lock().unwrap();
        let affected = conn.execute(
            "UPDATE notes SET deleted_at = NULL, sync_version = sync_version + 1 WHERE id = ?1",
            params![note_id],
        )?;
        if affected == 0 {
            return Err(AppError::NotFound(format!("Note {}", note_id)));
        }
        read_note_inner(&conn, note_id)
    }

    pub fn permanent_delete_note(&self, note_id: &str) -> AppResult<()> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let affected = tx.execute(
            "DELETE FROM notes WHERE id = ?1 AND deleted_at IS NOT NULL",
            params![note_id],
        )?;
        if affected == 0 {
            let exists: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM notes WHERE id = ?1)",
                params![note_id],
                |row| row.get(0),
            )?;
            return Err(if exists {
                AppError::InvalidInput("Only notes in the trash can be permanently deleted".into())
            } else {
                AppError::NotFound(format!("Note {}", note_id))
            });
        }
        tx.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![note_id])?;
        tx.execute(
            "DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM note_tags)",
            [],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn empty_trash(&self) -> AppResult<usize> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        let ids: Vec<String> = {
            let mut stmt = tx.prepare("SELECT id FROM notes WHERE deleted_at IS NOT NULL")?;
            let rows = stmt
                .query_map([], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };
        for id in &ids {
            tx.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![id])?;
            tx.execute("DELETE FROM notes WHERE id = ?1", params![id])?;
        }
        tx.execute(
            "DELETE FROM tags WHERE id NOT IN (SELECT DISTINCT tag_id FROM note_tags)",
            [],
        )?;
        tx.commit()?;
        Ok(ids.len())
    }

    pub fn list_tags_with_counts(&self) -> AppResult<Vec<TagCount>> {
        let conn = self.read_conn();
        // Resolve each tag's ancestor paths once, even when thousands of notes share it.
        let mut paths = std::collections::HashMap::<i64, Vec<usize>>::new();
        let mut indices = std::collections::BTreeMap::<String, usize>::new();
        let mut totals = Vec::<(i64, i64, Option<i64>)>::new();
        let mut tags = conn.prepare("SELECT id, name FROM tags")?;
        let mut rows = tags.query([])?;
        while let Some(row) = rows.next()? {
            let name: String = row.get(1)?;
            let path = paths.entry(row.get(0)?).or_default();
            for end in name.match_indices('/').map(|(i, _)| i).chain([name.len()]) {
                let idx = indices.entry(name[..end].into()).or_insert_with(|| {
                    totals.push((0, 0, None));
                    totals.len() - 1
                });
                path.push(*idx);
            }
        }
        let mut links = conn.prepare(
            "SELECT n.rowid, nt.tag_id FROM note_tags nt JOIN notes n ON n.id=nt.note_id
             WHERE n.deleted_at IS NULL ORDER BY nt.note_id",
        )?;
        let mut rows = links.query([])?;
        while let Some(row) = rows.next()? {
            let note_id: i64 = row.get(0)?;
            let tag_id: i64 = row.get(1)?;
            let Some(path) = paths.get(&tag_id) else {
                continue;
            };
            for &idx in path {
                let (_, total, previous) = &mut totals[idx];
                if *previous != Some(note_id) {
                    *total += 1;
                    *previous = Some(note_id);
                }
            }
            if let Some(&idx) = path.last() {
                totals[idx].0 += 1;
            }
        }
        Ok(indices
            .into_iter()
            .filter_map(|(name, idx)| {
                let (count, total_count, _) = totals[idx];
                (total_count > 0).then_some(TagCount {
                    name,
                    count,
                    total_count,
                })
            })
            .collect())
    }

    pub fn rename_tag(&self, old_name: &str, new_name: &str) -> AppResult<usize> {
        let old = old_name.trim();
        let new = new_name.trim();
        if old.is_empty() || parse_markdown(&format!("#{new}")).tags != [new] {
            return Err(AppError::InvalidInput("Invalid tag name".into()));
        }
        if old == new {
            return Ok(0);
        }
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let ids = {
            let mut stmt = tx.prepare(
                "SELECT DISTINCT nt.note_id FROM note_tags nt
                 JOIN tags t ON t.id=nt.tag_id JOIN notes n ON n.id=nt.note_id
                 WHERE n.deleted_at IS NULL AND (t.name=?1 OR instr(t.name, ?1 || '/')=1)",
            )?;
            let rows = stmt.query_map([old], |r| r.get::<_, String>(0))?;
            rows.collect::<Result<Vec<_>, _>>()?
        };
        let mut updated = 0;
        for id in ids {
            let note = read_note_inner(&tx, &id)?;
            let md = rename_tag_in_markdown(&note.content_md, old, new);
            if md == note.content_md {
                continue;
            }
            let parsed = parse_markdown(&md);
            for name in &note.tags {
                if let Some(rest) = name
                    .strip_prefix(old)
                    .filter(|rest| rest.is_empty() || rest.starts_with('/'))
                {
                    if !parsed.tags.contains(&format!("{new}{rest}")) {
                        return Err(AppError::InvalidInput("Invalid nested tag".into()));
                    }
                }
            }
            let now = now_ms();
            maybe_insert_revision(&tx, &id, &note.content_md, &note.content_hash, now, true)?;
            Self::persist_note_content(&tx, &id, &md, &compute_content_hash(&md), now)?;
            updated += 1;
        }
        tx.commit()?;
        Ok(updated)
    }

    #[cfg(test)]
    pub fn list_revisions(&self, note_id: &str) -> AppResult<Vec<NoteRevision>> {
        self.revisions(note_id, true)
    }

    pub fn revision_content(&self, note_id: &str, revision_id: i64) -> AppResult<String> {
        Ok(self.read_conn().query_row(
            "SELECT content_md FROM note_revisions WHERE note_id=?1 AND id=?2",
            params![note_id, revision_id],
            |row| row.get(0),
        )?)
    }

    pub fn revisions(&self, note_id: &str, include_body: bool) -> AppResult<Vec<NoteRevision>> {
        let conn = self.read_conn();
        let mut stmt = conn.prepare(
            "SELECT id, note_id, CASE WHEN ?2 THEN content_md ELSE '' END, content_hash, created_at
             FROM note_revisions
             WHERE note_id = ?1
             ORDER BY created_at DESC, id DESC",
        )?;
        let rows = stmt
            .query_map(params![note_id, include_body], |row| {
                Ok(NoteRevision {
                    id: row.get(0)?,
                    note_id: row.get(1)?,
                    content_md: row.get(2)?,
                    content_hash: row.get(3)?,
                    created_at: row.get(4)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn restore_revision_if_current(
        &self,
        note_id: &str,
        revision_id: i64,
        expected_content_hash: &str,
    ) -> AppResult<Note> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let current = read_note_for_edit(&tx, note_id, Some(expected_content_hash))?;
        let target_md: String = tx
            .query_row(
                "SELECT content_md FROM note_revisions WHERE id = ?1 AND note_id = ?2",
                params![revision_id, note_id],
                |row| row.get(0),
            )
            .optional()?
            .ok_or_else(|| AppError::NotFound(format!("Revision {}", revision_id)))?;
        let target_hash = compute_content_hash(&target_md);
        let note = if target_hash == current.content_hash {
            current
        } else {
            let now = now_ms();
            // Snapshot even empty content: it may be a deliberate edit made before restore.
            maybe_insert_revision(
                &tx,
                note_id,
                &current.content_md,
                &current.content_hash,
                now,
                true,
            )?;
            Self::persist_note_content(&tx, note_id, &target_md, &target_hash, now)?;
            read_note_inner(&tx, note_id)?
        };
        tx.commit()?;
        Ok(note)
    }

    pub fn visit_active_notes(
        &self,
        mut visit: impl FnMut(Note) -> AppResult<()>,
    ) -> AppResult<usize> {
        let conn = self.read_conn();
        let mut stmt = conn.prepare(
            "SELECT id FROM notes WHERE deleted_at IS NULL ORDER BY created_at DESC,id DESC",
        )?;
        let mut rows = stmt.query([])?;
        let mut count = 0;
        while let Some(row) = rows.next()? {
            visit(read_note_inner(&conn, &row.get::<_, String>(0)?)?)?;
            count += 1;
        }
        Ok(count)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::NoteFilter;
    use tempfile::tempdir;

    #[test]
    fn quoted_tasks_in_existing_notes_are_repaired_without_editing_content() {
        let dir = tempdir().unwrap();
        let db = Database::open_in_memory(dir.path().into()).unwrap();
        let before = db
            .create_note("> **决定**\n>\n> - [ ] alpha\n\n- [ ] beta")
            .unwrap();
        db.conn
            .lock()
            .unwrap()
            .execute("UPDATE notes SET todo_total=1", [])
            .unwrap();
        db.refresh_writing_metadata().unwrap();
        db.refresh_writing_metadata().unwrap();
        let after = db.get_note(&before.id).unwrap();
        assert_eq!(after.todo_total, 2);
        assert_eq!(before.content_md, after.content_md);
        assert_eq!(before.content_hash, after.content_hash);
        assert_eq!(before.sync_version, after.sync_version);
        assert_eq!(before.updated_at, after.updated_at);
    }

    #[test]
    fn daily_append_is_atomic_and_skips_trashed_days() {
        let dir = tempdir().unwrap();
        let db = Database::open_in_memory(dir.path().into()).unwrap();
        let append = |body: &str| {
            db.save_draft(body).unwrap();
            db.capture(
                &Uuid::new_v4().to_string(),
                body,
                Some(CaptureTarget::Daily),
            )
            .unwrap()
        };
        let id = append("first #today");
        assert_eq!(id, append("- [ ] second"));
        let note = db.get_note(&id).unwrap();
        assert!(note.content_md.contains("first #today"));
        assert_eq!(note.todo_total, 1);
        db.soft_delete_note(&id).unwrap();
        assert_ne!(id, append("third"));
    }

    #[test]
    fn targeted_append_retries_do_not_duplicate_or_clear_other_edits() {
        let dir = tempdir().unwrap();
        let db = Database::open_in_memory(dir.path().into()).unwrap();
        let note = db.create_note("one").unwrap();
        let target = || {
            Some(CaptureTarget::Append {
                id: note.id.clone(),
                hash: note.content_hash.clone(),
            })
        };
        db.save_draft("two").unwrap();
        let key = Uuid::new_v4().to_string();
        db.capture(&key, "two", target()).unwrap();
        db.save_draft("three").unwrap();
        assert_eq!(db.capture(&key, "two", target()).unwrap(), note.id);
        assert!(db
            .capture(&Uuid::new_v4().to_string(), "three", target())
            .is_err());
        assert_eq!(db.get_draft().unwrap(), "three");
        assert_eq!(db.get_note(&note.id).unwrap().content_md, "one\n\ntwo");
        assert!(db.capture(&key, "two", None).is_err());
    }

    #[test]
    fn guarded_save_rejects_stale_deleted_and_missing_notes() {
        let dir = tempdir().unwrap();
        let db = Database::open_in_memory(dir.path().to_path_buf()).unwrap();
        let initial = db.create_note("Original #old").unwrap();
        let save =
            |content: &str, hash: &str| db.update_note_if_current(&initial.id, content, hash);
        let latest = save("Updated #new", &initial.content_hash).unwrap();
        assert_eq!(latest.content_hash, compute_content_hash("Updated #new"));
        assert_eq!(latest.sync_version, initial.sync_version + 1);
        assert_eq!(latest.tags, ["new"]);
        assert_eq!(db.list_revisions(&initial.id).unwrap().len(), 1);

        for content in ["Another window", "Updated #new"] {
            let error = save(content, &initial.content_hash).unwrap_err();
            assert_eq!(serde_json::to_value(error).unwrap(), "NOTE_EDIT_CONFLICT");
        }
        let unchanged = save(&latest.content_md, &latest.content_hash).unwrap();
        assert_eq!(unchanged.sync_version, latest.sync_version);
        assert_eq!(unchanged.updated_at, latest.updated_at);

        db.soft_delete_note(&initial.id).unwrap();
        let deleted = db.get_note(&initial.id).unwrap();
        let error = save(&latest.content_md, &latest.content_hash).unwrap_err();
        assert_eq!(serde_json::to_value(error).unwrap(), "NOTE_EDIT_CONFLICT");
        assert_eq!(
            db.get_note(&initial.id).unwrap().sync_version,
            deleted.sync_version
        );
        db.permanent_delete_note(&initial.id).unwrap();
        let error = save("Another window", &latest.content_hash).unwrap_err();
        assert_eq!(serde_json::to_value(error).unwrap(), "NOTE_EDIT_CONFLICT");
    }

    #[test]
    fn guarded_revision_restore_snapshots_the_latest_saved_edit() {
        let dir = tempdir().unwrap();
        let db = Database::open_in_memory(dir.path().to_path_buf()).unwrap();
        let initial = db.create_note("Original").unwrap();
        let revision_id = db.list_revisions(&initial.id).unwrap()[0].id;
        let restore = |hash: &str| db.restore_revision_if_current(&initial.id, revision_id, hash);
        let unchanged = restore(&initial.content_hash).unwrap();
        assert_eq!(unchanged.sync_version, initial.sync_version);
        assert_eq!(db.list_revisions(&initial.id).unwrap().len(), 1);

        for content in ["Original, edited", ""] {
            let revision_count = db.list_revisions(&initial.id).unwrap().len();
            let latest = db
                .update_note_if_current(&initial.id, content, &initial.content_hash)
                .unwrap();
            let error = restore(&initial.content_hash).unwrap_err();
            assert_eq!(serde_json::to_value(error).unwrap(), "NOTE_EDIT_CONFLICT");
            assert_eq!(db.get_note(&initial.id).unwrap().content_md, content);
            assert_eq!(
                db.list_revisions(&initial.id).unwrap().len(),
                revision_count
            );

            let restored = restore(&latest.content_hash).unwrap();
            assert_eq!(restored.content_md, initial.content_md);
            assert_eq!(restored.content_hash, initial.content_hash);
            assert_eq!(restored.sync_version, latest.sync_version + 1);
            let revisions = db.list_revisions(&initial.id).unwrap();
            assert_eq!(revisions[0].content_md, content);
            assert_eq!(revisions[0].content_hash, latest.content_hash);
        }

        db.soft_delete_note(&initial.id).unwrap();
        let error = restore(&initial.content_hash).unwrap_err();
        assert_eq!(serde_json::to_value(error).unwrap(), "NOTE_EDIT_CONFLICT");
        db.permanent_delete_note(&initial.id).unwrap();
        let error = restore(&initial.content_hash).unwrap_err();
        assert_eq!(serde_json::to_value(error).unwrap(), "NOTE_EDIT_CONFLICT");
    }

    #[test]
    fn permanent_delete_only_purges_notes_still_in_trash() {
        let dir = tempdir().unwrap();
        let db = Database::open_in_memory(dir.path().to_path_buf()).unwrap();
        let note = db.create_note("Indexed #retained").unwrap();
        assert!(db.permanent_delete_note(&note.id).is_err());
        db.soft_delete_note(&note.id).unwrap();
        db.restore_note(&note.id).unwrap();
        assert!(db.permanent_delete_note(&note.id).is_err());
        assert_eq!(db.get_note(&note.id).unwrap().tags, ["retained"]);
        assert_eq!(db.search_notes("Indexed", 10).unwrap()[0].id, note.id);
        db.soft_delete_note(&note.id).unwrap();
        db.permanent_delete_note(&note.id).unwrap();
        assert!(db.get_note(&note.id).is_err());
        assert!(db.list_revisions(&note.id).unwrap().is_empty());
        let conn = db.conn.lock().unwrap();
        assert!(!conn
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM notes_fts WHERE note_id = ?1)",
                [&note.id],
                |r| r.get::<_, bool>(0)
            )
            .unwrap());
    }

    #[test]
    fn full_note_lifecycle_tags_todos_revisions_and_trash() {
        let dir = tempdir().unwrap();
        let db = Database::open_in_memory(dir.path().to_path_buf()).unwrap();

        let created = db
            .create_note("# 晨间闪念\n\n- [ ] 写好 Rust 引擎\n- [x] 完成蓝图\n\n#工作/架构 #灵感")
            .unwrap();
        assert_eq!(created.title, "晨间闪念");
        assert_eq!(created.todo_total, 2);
        assert_eq!(created.todo_done, 1);
        assert_eq!(created.tags, vec!["工作/架构", "灵感"]);

        // Sidebar counts
        let counts = db.get_sidebar_counts().unwrap();
        assert_eq!(counts.all, 1);
        assert_eq!(counts.todos, 1);
        assert_eq!(counts.pinned, 0);

        // Pin note
        let pinned = db.toggle_pin_note(&created.id, None).unwrap();
        assert!(pinned.is_pinned);
        assert_eq!(db.get_sidebar_counts().unwrap().pinned, 1);

        // Nested tag filtering by parent tag "工作" matches "工作/架构"
        let by_parent = db
            .list_notes(&NoteFilter {
                tag: Some("工作".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(by_parent.len(), 1);

        // Rename tag
        let renamed_count = db.rename_tag("工作", "项目").unwrap();
        assert_eq!(renamed_count, 1);
        let refreshed = db.get_note(&created.id).unwrap();
        assert!(refreshed.tags.contains(&"项目/架构".to_string()));

        // Update substantially to create a second revision and restore first revision
        let long_addition = format!(
            "{}\n\n这是一段新增的足够长的架构推演内容，用来验证自动快照机制是否可靠生效。",
            refreshed.content_md
        );
        let edited = db.update_note(&created.id, &long_addition).unwrap();
        let revs = db.list_revisions(&created.id).unwrap();
        assert!(revs.len() >= 2);

        let oldest = revs.last().unwrap();
        let restored = db
            .restore_revision_if_current(&created.id, oldest.id, &edited.content_hash)
            .unwrap();
        assert_eq!(restored.content_md, created.content_md);

        // Soft delete -> trash -> restore -> soft delete -> permanent delete
        db.soft_delete_note(&created.id).unwrap();
        assert_eq!(db.get_sidebar_counts().unwrap().trash, 1);
        assert_eq!(db.get_sidebar_counts().unwrap().all, 0);

        db.restore_note(&created.id).unwrap();
        assert_eq!(db.get_sidebar_counts().unwrap().all, 1);

        db.soft_delete_note(&created.id).unwrap();
        db.permanent_delete_note(&created.id).unwrap();
        assert_eq!(db.get_sidebar_counts().unwrap().all, 0);
        assert!(db.list_tags_with_counts().unwrap().is_empty());
    }
}

#[cfg(test)]
mod capture_tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn capture_is_atomic_idempotent_and_preserves_a_newer_draft() {
        let dir = tempdir().unwrap();
        let db = Database::open_in_memory(dir.path().into()).unwrap();
        let request = Uuid::new_v4().to_string();
        db.save_draft("first").unwrap();
        assert!(db.commit_quick_capture(&request, "stale").is_err());
        db.conn
            .lock()
            .unwrap()
            .execute_batch(
                "CREATE TRIGGER fail_receipt BEFORE INSERT ON quick_commits
             BEGIN SELECT RAISE(ABORT,'full'); END;",
            )
            .unwrap();
        assert!(db.commit_quick_capture(&request, "first").is_err());
        assert_eq!(db.get_draft().unwrap(), "first");
        assert_eq!(db.get_sidebar_counts().unwrap().all, 0);
        db.conn
            .lock()
            .unwrap()
            .execute_batch("DROP TRIGGER fail_receipt")
            .unwrap();
        let id = db.commit_quick_capture(&request, "first").unwrap();
        assert_eq!(db.get_draft().unwrap(), "");
        db.save_draft("second").unwrap();
        assert_eq!(db.commit_quick_capture(&request, "first").unwrap(), id);
        assert!(db.commit_quick_capture(&request, "second").is_err());
        assert_eq!(db.get_draft().unwrap(), "second");
        assert_eq!(db.get_sidebar_counts().unwrap().all, 1);
    }

    #[test]
    fn parent_tags_count_distinct_notes_and_rename_is_atomic() {
        let dir = tempdir().unwrap();
        let db = Database::open_in_memory(dir.path().into()).unwrap();
        let first = db.create_note("#声音/海浪 #声音/风").unwrap();
        let last = db.create_note("#声音 #声音/风").unwrap();
        let trash = db.create_note("#声音").unwrap();
        db.soft_delete_note(&trash.id).unwrap();
        let tags = db.list_tags_with_counts().unwrap();
        let parent = tags.iter().find(|tag| tag.name == "声音").unwrap();
        assert_eq!((parent.count, parent.total_count), (1, 2));
        db.conn
            .lock()
            .unwrap()
            .execute_batch(
                "CREATE TRIGGER fail_rename BEFORE UPDATE ON notes WHEN
             EXISTS(SELECT 1 FROM notes WHERE content_md LIKE '%#录音%')
             BEGIN SELECT RAISE(ABORT,'full'); END;",
            )
            .unwrap();
        assert!(db.rename_tag("声音", "录音").is_err());
        assert_eq!(db.get_note(&first.id).unwrap().content_md, first.content_md);
        assert_eq!(db.get_note(&last.id).unwrap().content_md, last.content_md);
        db.conn
            .lock()
            .unwrap()
            .execute_batch("DROP TRIGGER fail_rename")
            .unwrap();
        assert_eq!(db.rename_tag("声音", "录音").unwrap(), 2);
        assert_eq!(db.get_note(&trash.id).unwrap().content_md, trash.content_md);
        assert!(db.rename_tag("录音", "bad tag").is_err());
    }

    #[test]
    fn note_links_backfill_check_status_and_inline_task_toggle() {
        let dir = tempdir().unwrap();
        let db = Database::open(dir.path().join("live")).unwrap();
        let target = db.create_note("target").unwrap();
        let trashed = db.create_note("trashed").unwrap();
        db.soft_delete_note(&trashed.id).unwrap();
        let missing = Uuid::new_v4().to_string();

        let src = db
            .create_note(&format!(
                "[ok](./note-{}.md) [old](./note-{}.md) [gone](./note-{}.md)\n- [ ] first\n- [ ] second",
                target.id, trashed.id, missing
            ))
            .unwrap();

        let statuses = db
            .check_note_links(&[target.id.clone(), trashed.id.clone(), missing.clone()])
            .unwrap();
        assert_eq!(statuses[&target.id], "active");
        assert_eq!(statuses[&trashed.id], "trashed");
        assert_eq!(statuses[&missing], "missing");

        // Verify backfill works on pre-existing notes without touching timestamps
        db.conn.lock().unwrap().execute("DELETE FROM note_links", []).unwrap();
        db.conn
            .lock()
            .unwrap()
            .execute("DELETE FROM app_settings WHERE key='note_links_v1'", [])
            .unwrap();
        db.backfill_note_links().unwrap();
        let count: i64 = db
            .read_conn()
            .query_row(
                "SELECT count(*) FROM note_links WHERE source_id = ?1",
                [&src.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 3);
        assert_eq!(db.get_note(&src.id).unwrap().content_hash, src.content_hash);

        // Stale hash or wrong count conflicts
        assert!(db.toggle_open_task(&src.id, 0, 2, "stale").is_err());
        assert!(db.toggle_open_task(&src.id, 0, 1, &src.content_hash).is_err());

        // Valid inline task toggle updates counts and content
        let updated = db.toggle_open_task(&src.id, 0, 2, &src.content_hash).unwrap();
        assert_eq!((updated.todo_total, updated.todo_done), (2, 1));
        assert!(updated.content_md.contains("- [x] first\n- [ ] second"));
    }

    #[test]
    fn workspace_prefs_roundtrip_persists_in_sqlite() {
        let dir = tempdir().unwrap();
        let db = Database::open(dir.path().join("live")).unwrap();
        db.save_templates(&[crate::models::UserTemplate {
            name: "Daily".into(),
            body: "## {{date}}".into(),
        }])
        .unwrap();
        db.save_saved_filters(&[crate::models::SavedFilter {
            name: "Recent work".into(),
            view: "all".into(),
            selected_tag: Some("work".into()),
            sort_by: "updated".into(),
            search_query: "".into(),
            days: 7,
        }])
        .unwrap();
        db.save_folded_headings("n1", &[0, 2]).unwrap();
        db.save_auto_backup_config(&crate::models::AutoBackupConfig {
            parent: "/tmp/backups".into(),
            days: 1,
            keep_count: 3,
            last: 123,
        })
        .unwrap();
        db.save_pinned_window_state(
            "n1",
            &crate::models::PinnedWindowState {
                x: 100,
                y: 200,
                width: 360,
                height: 420,
                opacity: 85,
            },
        )
        .unwrap();

        let prefs = db.get_workspace_prefs().unwrap();
        assert_eq!(prefs.templates.len(), 1);
        assert_eq!(prefs.saved_filters.len(), 1);
        assert_eq!(prefs.folded_headings["n1"], vec![0, 2]);
        assert_eq!(prefs.auto_backup.keep_count, 3);
        assert_eq!(prefs.pinned_windows["n1"].opacity, 85);
        assert_eq!(prefs.pinned_windows["_last"].width, 360);
    }
}
