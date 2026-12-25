use crate::db::Database;
use crate::error::AppResult;
use crate::models::{NoteCursor, NoteFilter, NoteSummary, SearchResult};
use crate::parser::build_fts_query;
use rusqlite::{params, params_from_iter};

fn indexed_query(query: &str) -> Option<String> {
    if query.contains(['%', '_']) {
        None
    } else {
        build_fts_query(query)
    }
}

// SQLite's built-in lower() only folds ASCII. Avoid copying entire bodies
// for CJK and symbol-only fallback searches.
fn literal_match(query: &str) -> &'static str {
    if query.bytes().any(|c| c.is_ascii_alphabetic()) {
        "(instr(lower(title),lower(?))>0 OR instr(lower(content_md),lower(?))>0)"
    } else {
        "(instr(title,?)>0 OR instr(content_md,?)>0)"
    }
}

fn load_tags(conn: &rusqlite::Connection, notes: &mut [NoteSummary]) -> AppResult<()> {
    for page in notes.chunks_mut(400) {
        let indices = page
            .iter()
            .enumerate()
            .map(|(i, n)| (n.id.clone(), i))
            .collect::<std::collections::HashMap<_, _>>();
        let slots = vec!["?"; page.len()].join(",");
        let mut stmt = conn.prepare(&format!(
            "SELECT nt.note_id,t.name FROM note_tags nt JOIN tags t ON nt.tag_id=t.id
             WHERE nt.note_id IN ({slots}) ORDER BY nt.note_id,t.name"
        ))?;
        let mut pairs = stmt.query(params_from_iter(indices.keys()))?;
        while let Some(pair) = pairs.next()? {
            page[indices[&pair.get::<_, String>(0)?]]
                .tags
                .push(pair.get(1)?);
        }
    }
    Ok(())
}

impl Database {
    #[cfg(test)]
    pub fn list_notes(&self, filter: &NoteFilter) -> AppResult<Vec<NoteSummary>> {
        self.list_page(filter, None, 100)
    }

    pub fn list_page(
        &self,
        filter: &NoteFilter,
        after: Option<&NoteCursor>,
        limit: usize,
    ) -> AppResult<Vec<NoteSummary>> {
        use rusqlite::types::Value;
        let conn = self.read_conn();
        let view = filter.view.as_deref().unwrap_or("all");
        let view_predicate = match view {
            "trash" => "n.deleted_at IS NOT NULL",
            "pinned" => "n.deleted_at IS NULL AND n.is_pinned = 1",
            "untagged" => {
                "n.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM note_tags WHERE note_id=n.id)"
            }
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
        // Without statistics SQLite may prefer idx_notes_deleted and sort the entire library.
        let index = if view == "all"
            && tag.is_none()
            && query.is_none()
            && filter.sort_by.as_deref() != Some("created")
        {
            "INDEXED BY idx_active_order"
        } else {
            ""
        };
        let select_rows =
            |fts_query: Option<&str>, cursor: Option<&NoteCursor>| -> AppResult<Vec<NoteSummary>> {
                let mut sql = format!(
                    "SELECT n.id, n.title, n.excerpt, n.is_pinned, n.todo_total, n.todo_done,
                        n.word_count, n.has_image, n.created_at, n.updated_at, n.deleted_at
                 FROM notes n {index} WHERE {view_predicate}"
                );
                let mut values = Vec::<Value>::with_capacity(7);
                if let Some(tag) = tag {
                    sql.push_str(
                        " AND EXISTS (
                         SELECT 1 FROM note_tags nt INNER JOIN tags t ON t.id = nt.tag_id
                         WHERE nt.note_id = n.id AND (t.name = ?1 OR instr(t.name, ?1 || '/') = 1)
                     )",
                    );
                    values.push(tag.to_owned().into());
                }
                if let Some(since) = filter.since {
                    sql.push_str(" AND n.updated_at >= ?");
                    values.push(since.into());
                }
                if let Some(fts_query) = fts_query {
                    // Soft-deleted notes stay indexed; the view predicate controls their visibility.
                    sql.push_str(
                        " AND n.id IN (SELECT note_id FROM notes_fts WHERE notes_fts MATCH ?)",
                    );
                    values.push(fts_query.to_owned().into());
                } else if let Some(query) = query {
                    sql.push_str(" AND ");
                    sql.push_str(literal_match(query));
                    values.push(query.to_owned().into());
                    values.push(query.to_owned().into());
                }
                if let Some(cursor) = cursor {
                    if view == "trash" {
                        sql.push_str(" AND (n.deleted_at,n.id)<(?,?)");
                    } else {
                        let column = if filter.sort_by.as_deref() == Some("created") {
                            "n.created_at"
                        } else {
                            "n.updated_at"
                        };
                        sql.push_str(&format!(" AND (n.is_pinned,{column},n.id)<(?,?,?)"));
                        values.push(i64::from(cursor.pinned).into());
                    }
                    values.push(cursor.time.into());
                    values.push(cursor.id.clone().into());
                }
                sql.push_str(&format!(" ORDER BY {order_by}, n.id DESC LIMIT ?"));
                values.push((limit as i64).into());
                let mut stmt = conn.prepare(&sql)?;
                let rows = stmt
                    .query_map(params_from_iter(values), map_summary_row)?
                    .collect::<Result<Vec<_>, _>>()?;
                Ok(rows)
            };

        let mut rows = if let Some(expr) = query.and_then(indexed_query) {
            let matches = select_rows(Some(&expr), after)?;
            // Never switch from indexed to literal matching at the end of an indexed result set.
            if matches.is_empty() && (after.is_none() || select_rows(Some(&expr), None)?.is_empty())
            {
                select_rows(None, after)?
            } else {
                matches
            }
        } else {
            select_rows(None, after)?
        };
        load_tags(&conn, &mut rows)?;
        Ok(rows)
    }

    pub fn search_notes(&self, raw_query: &str, limit: usize) -> AppResult<Vec<SearchResult>> {
        let query_trimmed = raw_query.trim();
        if query_trimmed.is_empty() {
            return Ok(Vec::new());
        }

        let conn = self.read_conn();
        let limit_i64 = limit.clamp(1, 200) as i64;

        let mut results: Vec<SearchResult> = Vec::new();

        if let Some(fts_expr) = indexed_query(query_trimmed) {
            let mut stmt = conn.prepare(
                "WITH hits AS MATERIALIZED (
                    SELECT n.id, bm25(notes_fts, 0.0, 4.0, 1.0, 2.5) AS score
                    FROM notes_fts JOIN notes n ON n.id = notes_fts.note_id
                    WHERE notes_fts MATCH ?1 AND n.deleted_at IS NULL
                    ORDER BY score, n.updated_at DESC, n.id DESC LIMIT ?2
                 )
                 SELECT n.id, n.title,
                    CASE WHEN instr(lower(n.plain_text), lower(?3)) > 0
                         THEN substr(n.plain_text, max(1,instr(lower(n.plain_text),lower(?3))-10),120)
                         ELSE n.excerpt END,
                    n.is_pinned, n.updated_at, hits.score
                 FROM hits JOIN notes n ON n.id=hits.id
                 ORDER BY hits.score,n.updated_at DESC,n.id DESC",
            )?;

            let rows = stmt
                .query_map(params![fts_expr, limit_i64, query_trimmed], |row| {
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

        if results.is_empty() {
            let sql = format!(
                "SELECT id, title, excerpt, is_pinned, updated_at
                 FROM notes WHERE deleted_at IS NULL AND {}
                 ORDER BY updated_at DESC, id DESC LIMIT ?",
                literal_match(query_trimmed)
            );
            let mut stmt = conn.prepare(&sql)?;
            results = stmt
                .query_map(params![query_trimmed, query_trimmed, limit_i64], |row| {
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

        // Attach tags in a single batched query (no N+1)
        if !results.is_empty() {
            let indices: std::collections::HashMap<String, usize> = results
                .iter()
                .enumerate()
                .map(|(i, item)| (item.id.clone(), i))
                .collect();
            let slots = vec!["?"; results.len()].join(",");
            let mut tag_stmt = conn.prepare(&format!(
                "SELECT nt.note_id, t.name FROM note_tags nt
                 INNER JOIN tags t ON nt.tag_id = t.id
                 WHERE nt.note_id IN ({slots})
                 ORDER BY nt.note_id, t.name ASC"
            ))?;
            let mut pairs = tag_stmt.query(params_from_iter(indices.keys()))?;
            while let Some(pair) = pairs.next()? {
                let note_id: String = pair.get(0)?;
                let tag: String = pair.get(1)?;
                if let Some(&idx) = indices.get(&note_id) {
                    results[idx].tags.push(tag);
                }
            }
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
    fn saved_filters_apply_time_tag_and_search_together() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open_in_memory(dir.path().into()).unwrap();
        for time in [1, 10, 11] {
            db.create_note_with_timestamps("query #work/dev", Some(time), Some(time))
                .unwrap();
        }
        db.create_note("query #other").unwrap();
        let filter = crate::models::NoteFilter {
            view: Some("all".into()),
            tag: Some("work".into()),
            since: Some(10),
            query: Some("query".into()),
            sort_by: None,
        };
        let notes = db.list_notes(&filter).unwrap();
        assert_eq!(
            notes.iter().map(|n| n.updated_at).collect::<Vec<_>>(),
            [11, 10]
        );
    }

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
                since: None,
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

#[cfg(test)]
mod paging_tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn pages_are_stable_across_ties_pins_and_more_than_100_hits() {
        let dir = tempdir().unwrap();
        let db = Database::open_in_memory(dir.path().into()).unwrap();
        for i in 0..127 {
            let row = db
                .create_note_with_timestamps(
                    &format!("命中 {i} #话题/甲 #话题/乙"),
                    Some(42),
                    Some(77),
                )
                .unwrap();
            if i % 3 == 0 {
                db.toggle_pin_note(&row.id, Some(true)).unwrap();
            }
        }
        let filter = NoteFilter {
            query: Some("命中".into()),
            tag: Some("话题".into()),
            ..Default::default()
        };
        let full = db.list_page(&filter, None, 200).unwrap();
        let mut paged = Vec::new();
        let mut cursor = None;
        loop {
            let mut page = db.list_page(&filter, cursor.as_ref(), 61).unwrap();
            let more = page.len() > 60;
            page.truncate(60);
            let row = page.last().unwrap();
            cursor = Some(NoteCursor {
                pinned: row.is_pinned,
                time: row.updated_at,
                id: row.id.clone(),
            });
            paged.extend(page);
            if !more {
                break;
            }
        }
        assert_eq!(paged.len(), 127);
        assert_eq!(
            serde_json::to_vec(&paged).unwrap(),
            serde_json::to_vec(&full).unwrap()
        );
    }

    #[test]
    fn literal_queries_agree_and_untagged_excludes_deleted_notes() {
        let dir = tempdir().unwrap();
        let db = Database::open_in_memory(dir.path().into()).unwrap();
        let literal = db.create_note("降价 5% a_b").unwrap();
        db.create_note("降价 50 a b #工作").unwrap();
        let deleted = db.create_note("5% a_b").unwrap();
        db.soft_delete_note(&deleted.id).unwrap();
        for q in ["%", "_", "5%", "a_b"] {
            let rows = db
                .list_notes(&NoteFilter {
                    query: Some(q.into()),
                    ..Default::default()
                })
                .unwrap();
            let hits = db.search_notes(q, 20).unwrap();
            assert_eq!((rows.len(), hits.len()), (1, 1));
            assert_eq!(rows[0].id, literal.id);
            assert_eq!(hits[0].id, literal.id);
        }
        assert_eq!(db.get_sidebar_counts().unwrap().untagged, 1);
        assert_eq!(
            db.list_notes(&NoteFilter {
                view: Some("untagged".into()),
                ..Default::default()
            })
            .unwrap()[0]
                .id,
            literal.id
        );
    }
}
