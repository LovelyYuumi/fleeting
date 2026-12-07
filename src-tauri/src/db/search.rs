use crate::db::Database;
use crate::error::AppResult;
use crate::models::SearchResult;
use crate::parser::build_fts_query;
use rusqlite::params;

impl Database {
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

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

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
