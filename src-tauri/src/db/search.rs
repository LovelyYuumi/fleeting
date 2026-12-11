use super::notes::fetch_note_tags;
use crate::db::Database;
use crate::error::AppResult;
use crate::models::{NoteFilter, NoteSummary, SearchResult};
use crate::parser::build_fts_query;
use rusqlite::{params, params_from_iter};

impl Database {
    pub fn list_notes(&self, filter: &NoteFilter) -> AppResult<Vec<NoteSummary>> {
        let conn = self.conn.lock().unwrap();
        let view = filter.view.as_deref().unwrap_or("all");
        let view_predicate = match view {
            "trash" => "n.deleted_at IS NOT NULL",
            "pinned" => "n.deleted_at IS NULL AND n.is_pinned = 1",
            "todos" => "n.deleted_at IS NULL AND n.todo_total > 0 AND n.todo_done < n.todo_total",
            _ => "n.deleted_at IS NULL",
        };
        let order_by = match (view, filter.sort_by.as_deref()) {
            ("trash", _) => "n.deleted_at DESC",
            (_, Some("created")) => "n.is_pinned DESC, n.created_at DESC",
            _ => "n.is_pinned DESC, n.updated_at DESC",
        };
        let tag = filter
            .tag
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let query = filter
            .query
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let select_rows = |fts_query: Option<&str>| -> AppResult<Vec<NoteSummary>> {
            let mut sql = format!(
                "SELECT n.id, n.title, n.excerpt, n.is_pinned, n.todo_total, n.todo_done,
                        n.word_count, n.has_image, n.created_at, n.updated_at, n.deleted_at
                 FROM notes n WHERE {view_predicate}"
            );
            let mut values = Vec::with_capacity(3);
            if let Some(tag) = tag {
                sql.push_str(
                    " AND EXISTS (
                         SELECT 1 FROM note_tags nt INNER JOIN tags t ON t.id = nt.tag_id
                         WHERE nt.note_id = n.id AND (t.name = ?1 OR instr(t.name, ?1 || '/') = 1)
                     )",
                );
                values.push(tag);
            }
            if let Some(fts_query) = fts_query {
                // Soft-deleted notes stay indexed; the view predicate controls their visibility.
                sql.push_str(
                    " AND n.id IN (SELECT note_id FROM notes_fts WHERE notes_fts MATCH ?)",
                );
                values.push(fts_query);
            } else if let Some(query) = query {
                sql.push_str(
                    " AND (instr(lower(n.title), lower(?)) > 0
                        OR instr(lower(n.content_md), lower(?)) > 0)",
                );
                values.extend([query, query]);
            }
            sql.push_str(&format!(" ORDER BY {order_by}, n.id DESC"));
            if query.is_some() {
                sql.push_str(" LIMIT 100");
            }
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt
                .query_map(params_from_iter(values), map_summary_row)?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        };

        let mut rows = match query.and_then(build_fts_query) {
            Some(fts_query) => select_rows(Some(&fts_query))?,
            None => Vec::new(),
        };
        if rows.is_empty() {
            rows = select_rows(None)?;
        }
        for note in &mut rows {
            note.tags = fetch_note_tags(&conn, &note.id)?;
        }
        Ok(rows)
    }

    pub fn search_notes(&self, raw_query: &str, limit: usize) -> AppResult<Vec<SearchResult>> {
        let query_trimmed = raw_query.trim();
        if query_trimmed.is_empty() {
            return Ok(Vec::new());
        }

        let conn = self.conn.lock().unwrap();
        let limit_i64 = limit.clamp(1, 200) as i64;

        let mut results: Vec<SearchResult> = Vec::new();

        if let Some(fts_expr) = build_fts_query(query_trimmed) {
            let mut stmt = conn.prepare(
                "SELECT n.id, n.title, n.excerpt, n.is_pinned, n.updated_at,
                        bm25(notes_fts, 4.0, 1.0, 2.5) AS rank
                 FROM notes_fts
                 INNER JOIN notes n ON n.id = notes_fts.note_id
                 WHERE notes_fts MATCH ?1 AND n.deleted_at IS NULL
                 ORDER BY rank ASC, n.updated_at DESC
                 LIMIT ?2",
            )?;

            let rows = stmt
                .query_map(params![fts_expr, limit_i64], |row| {
                    Ok(SearchResult {
                        id: row.get(0)?,
                        title: row.get(1)?,
                        excerpt: row.get(2)?,
                        tags: Vec::new(),
                        is_pinned: row.get::<_, i64>(3)? != 0,
                        updated_at: row.get(4)?,
                        score: row.get(5)?,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;
            results = rows;
        }

        // Fallback substring LIKE search if FTS query had no indexable tokens (e.g. symbols)
        if results.is_empty() {
            let like_pat = format!("%{}%", query_trimmed);
            let mut stmt = conn.prepare(
                "SELECT id, title, excerpt, is_pinned, updated_at
                 FROM notes
                 WHERE deleted_at IS NULL AND (title LIKE ?1 OR content_md LIKE ?1)
                 ORDER BY updated_at DESC
                 LIMIT ?2",
            )?;
            results = stmt
                .query_map(params![like_pat, limit_i64], |row| {
                    Ok(SearchResult {
                        id: row.get(0)?,
                        title: row.get(1)?,
                        excerpt: row.get(2)?,
                        tags: Vec::new(),
                        is_pinned: row.get::<_, i64>(3)? != 0,
                        updated_at: row.get(4)?,
                        score: 0.0,
                    })
                })?
                .collect::<Result<Vec<_>, _>>()?;
        }

        // Attach tags
        let mut tag_stmt = conn.prepare(
            "SELECT t.name FROM tags t
             INNER JOIN note_tags nt ON nt.tag_id = t.id
             WHERE nt.note_id = ?1
             ORDER BY t.name ASC",
        )?;
        for item in &mut results {
            item.tags = tag_stmt
                .query_map(params![item.id], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
        }

        Ok(results)
    }
}

fn map_summary_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<NoteSummary> {
    Ok(NoteSummary {
        id: row.get(0)?,
        title: row.get(1)?,
        excerpt: row.get(2)?,
        is_pinned: row.get::<_, i64>(3)? != 0,
        todo_total: row.get(4)?,
        todo_done: row.get(5)?,
        word_count: row.get(6)?,
        has_image: row.get::<_, i64>(7)? != 0,
        tags: Vec::new(),
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
        deleted_at: row.get(10)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn list_search_applies_view_nested_tag_and_sort_before_limit() {
        let dir = tempdir().unwrap();
        let db = Database::open_in_memory(dir.path().to_path_buf()).unwrap();
        let older = db
            .create_note_with_timestamps("笔记\n\n- [ ] open\n\n#work/nested", Some(1), Some(500))
            .unwrap();
        let newer = db
            .create_note_with_timestamps("笔记\n\n- [ ] open\n\n#work", Some(2), Some(400))
            .unwrap();
        let pinned = db
            .create_note("笔记\n\n- [x] done\n\n#work/nested")
            .unwrap();
        db.toggle_pin_note(&pinned.id, Some(true)).unwrap();
        let other_ids: Vec<_> = (0..101)
            .map(|i| {
                db.create_note_with_timestamps(
                    "# 笔记 笔记 笔记\n\n#workforce/nested",
                    Some(3 + i),
                    Some(700 - i),
                )
                .unwrap()
                .id
            })
            .collect();
        let ids = |view: &str, tag: Option<&str>, sort: &str| {
            db.list_notes(&crate::models::NoteFilter {
                view: Some(view.into()),
                tag: tag.map(str::to_string),
                sort_by: Some(sort.into()),
                query: Some("笔记".into()),
            })
            .unwrap()
            .into_iter()
            .map(|note| note.id)
            .collect::<Vec<_>>()
        };
        let by_created = ids("all", None, "created");
        assert_eq!(by_created.len(), 100);
        assert_eq!(by_created[0], pinned.id);
        assert_eq!(by_created[1], other_ids[100]);
        assert_eq!(by_created[99], other_ids[2]);
        let by_updated = ids("all", None, "updated");
        assert_eq!(by_updated[1], other_ids[0]);
        assert_eq!(by_updated[99], other_ids[98]);
        assert_eq!(
            ids("all", Some("work"), "created"),
            [pinned.id.clone(), newer.id.clone(), older.id.clone()]
        );
        assert_eq!(
            ids("todos", Some("work"), "created"),
            [newer.id.clone(), older.id.clone()]
        );
        assert_eq!(
            ids("todos", Some("work"), "updated"),
            [older.id.clone(), newer.id.clone()]
        );
        assert_eq!(
            ids("pinned", Some("work"), "updated"),
            std::slice::from_ref(&pinned.id)
        );

        db.soft_delete_note(&older.id).unwrap();
        assert_eq!(
            ids("trash", Some("work"), "created"),
            std::slice::from_ref(&older.id)
        );
        assert_eq!(
            ids("todos", Some("work"), "created"),
            std::slice::from_ref(&newer.id)
        );
        assert!(!db
            .search_notes("笔记", 200)
            .unwrap()
            .iter()
            .any(|note| note.id == older.id));
        db.restore_note(&older.id).unwrap();
        assert!(ids("trash", Some("work"), "created").is_empty());
        assert!(db
            .search_notes("笔记", 200)
            .unwrap()
            .iter()
            .any(|note| note.id == older.id));
    }

    #[test]
    fn list_search_literal_fallback_obeys_view() {
        let dir = tempdir().unwrap();
        let db = Database::open_in_memory(dir.path().to_path_buf()).unwrap();
        let note = db.create_note("Contains 5%").unwrap();
        db.create_note("Contains 50").unwrap();
        db.soft_delete_note(&note.id).unwrap();
        let mut filter = crate::models::NoteFilter {
            view: Some("trash".into()),
            query: Some("%".into()),
            ..Default::default()
        };
        assert_eq!(db.list_notes(&filter).unwrap()[0].id, note.id);
        filter.view = Some("all".into());
        assert!(db.list_notes(&filter).unwrap().is_empty());
    }

    #[test]
    fn searches_chinese_single_char_two_char_and_mixed_english_queries() {
        let dir = tempdir().unwrap();
        let db = Database::open_in_memory(dir.path().to_path_buf()).unwrap();

        db.create_note("# 闪念笔记架构\n\n采用 Tauri 2 和 SQLite WAL 模式构建。#产品/架构")
            .unwrap();
        db.create_note("# 周末买菜清单\n\n番茄、鸡蛋、小葱。#生活")
            .unwrap();

        // Single Chinese character
        let r1 = db.search_notes("墨", 20).unwrap();
        assert_eq!(r1.len(), 0);
        let r2 = db.search_notes("蛋", 20).unwrap();
        assert_eq!(r2.len(), 1);
        assert_eq!(r2[0].title, "周末买菜清单");

        // Two-character Chinese substring
        let r3 = db.search_notes("架构", 20).unwrap();
        assert_eq!(r3.len(), 1);
        assert_eq!(r3[0].title, "闪念笔记架构");

        // Mixed English prefix + Chinese
        let r4 = db.search_notes("tau 笔记", 20).unwrap();
        assert_eq!(r4.len(), 1);
        assert_eq!(r4[0].title, "闪念笔记架构");

        // Special characters shouldn't crash FTS5
        let r5 = db.search_notes("\"foo\" (bar)* ^baz", 20).unwrap();
        assert_eq!(r5.len(), 0);
    }
}
