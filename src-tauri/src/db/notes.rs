use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{Note, NoteRevision, SidebarCounts, TagCount};
use crate::parser::{
    compute_content_hash, parse_markdown, rename_tag_in_markdown, tokenize_for_fts,
};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use uuid::Uuid;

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
    conn.execute("DELETE FROM note_tags WHERE note_id = ?1", params![note_id])?;
    for tag in tags {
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
    conn.execute(
        "DELETE FROM note_attachments WHERE note_id = ?1",
        params![note_id],
    )?;
    for filename in filenames {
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
        let now = now_ms();
        let created_at = created_at_override.unwrap_or(now);
        let updated_at = updated_at_override.unwrap_or(created_at);
        let id = Uuid::now_v7().to_string();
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

        sync_note_tags(&tx, &id, &parsed.tags, now)?;
        sync_note_attachments(&tx, &id, &parsed.attachment_filenames)?;
        upsert_fts(&tx, &id, &parsed.title, &parsed.plain_text, &parsed.tags)?;
        maybe_insert_revision(&tx, &id, content_md, &hash, now, false)?;

        let note = read_note_inner(&tx, &id)?;
        tx.commit()?;
        Ok(note)
    }

    pub fn get_note(&self, note_id: &str) -> AppResult<Note> {
        let conn = self.conn.lock().unwrap();
        read_note_inner(&conn, note_id)
    }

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
        upsert_fts(tx, note_id, &parsed.title, &parsed.plain_text, &parsed.tags)?;
        Ok(())
    }

    pub fn get_sidebar_counts(&self) -> AppResult<SidebarCounts> {
        let conn = self.conn.lock().unwrap();
        let all: i64 = conn.query_row(
            "SELECT COUNT(*) FROM notes WHERE deleted_at IS NULL",
            [],
            |r| r.get(0),
        )?;
        let pinned: i64 = conn.query_row(
            "SELECT COUNT(*) FROM notes WHERE deleted_at IS NULL AND is_pinned = 1",
            [],
            |r| r.get(0),
        )?;
        let todos: i64 = conn.query_row(
            "SELECT COUNT(*) FROM notes WHERE deleted_at IS NULL AND todo_total > 0 AND todo_done < todo_total",
            [],
            |r| r.get(0),
        )?;
        let trash: i64 = conn.query_row(
            "SELECT COUNT(*) FROM notes WHERE deleted_at IS NOT NULL",
            [],
            |r| r.get(0),
        )?;
        Ok(SidebarCounts {
            all,
            pinned,
            todos,
            trash,
        })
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
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT t.name, COUNT(DISTINCT n.id) as cnt
             FROM tags t
             INNER JOIN note_tags nt ON nt.tag_id = t.id
             INNER JOIN notes n ON n.id = nt.note_id
             WHERE n.deleted_at IS NULL
             GROUP BY t.id, t.name
             ORDER BY t.name ASC",
        )?;
        let rows = stmt
            .query_map([], |row| {
                Ok(TagCount {
                    name: row.get(0)?,
                    count: row.get(1)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    pub fn rename_tag(&self, old_name: &str, new_name: &str) -> AppResult<usize> {
        let old_clean = old_name.trim().trim_matches('/');
        let new_clean = new_name.trim().trim_matches('/');
        if old_clean.is_empty() || new_clean.is_empty() {
            return Err(AppError::InvalidInput("Tag name cannot be empty".into()));
        }
        if old_clean == new_clean {
            return Ok(0);
        }

        let note_ids: Vec<String> = {
            let conn = self.conn.lock().unwrap();
            let prefix = format!("{}/%", old_clean);
            let mut stmt = conn.prepare(
                "SELECT DISTINCT nt.note_id
                 FROM note_tags nt
                 INNER JOIN tags t ON t.id = nt.tag_id
                 WHERE t.name = ?1 OR t.name LIKE ?2",
            )?;
            let rows = stmt
                .query_map(params![old_clean, prefix], |r| r.get(0))?
                .collect::<Result<Vec<_>, _>>()?;
            rows
        };

        let mut updated = 0;
        for id in note_ids {
            let note = self.get_note(&id)?;
            let next_md = rename_tag_in_markdown(&note.content_md, old_clean, new_clean);
            if next_md != note.content_md {
                self.update_note(&id, &next_md)?;
                updated += 1;
            }
        }
        Ok(updated)
    }

    pub fn list_revisions(&self, note_id: &str) -> AppResult<Vec<NoteRevision>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, note_id, content_md, content_hash, created_at
             FROM note_revisions
             WHERE note_id = ?1
             ORDER BY created_at DESC, id DESC",
        )?;
        let rows = stmt
            .query_map(params![note_id], |row| {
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

    pub fn list_all_active_notes_full(&self) -> AppResult<Vec<Note>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt =
            conn.prepare("SELECT id FROM notes WHERE deleted_at IS NULL ORDER BY created_at DESC")?;
        let ids: Vec<String> = stmt
            .query_map([], |r| r.get(0))?
            .collect::<Result<Vec<_>, _>>()?;
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            out.push(read_note_inner(&conn, &id)?);
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::NoteFilter;
    use tempfile::tempdir;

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
