use crate::attachments::mime_for_extension;
use crate::db::Database;
use crate::error::AppResult;
use crate::models::{ExportResult, ImportResult, Note};
use chrono::{DateTime, TimeZone, Utc};
use regex::Regex;
use std::collections::HashSet;
use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

static ASSET_URI_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"fleeting-asset://(?:localhost/)?([A-Za-z0-9._-]+)").unwrap());
static MD_IMG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"!\[([^\]]*)\]\(([^)\s]+)\)").unwrap());

fn sanitize_filename(title: &str) -> String {
    let cleaned: String = title
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '-',
            c if c.is_control() => ' ',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "untitled".to_string()
    } else {
        trimmed.chars().take(60).collect()
    }
}

fn format_iso(ts_ms: i64) -> String {
    Utc.timestamp_millis_opt(ts_ms)
        .single()
        .map(|dt| dt.to_rfc3339())
        .unwrap_or_else(|| ts_ms.to_string())
}

fn render_note_with_frontmatter(note: &Note, asset_prefix: &str) -> (String, Vec<String>) {
    let mut referenced = Vec::new();
    let mut seen = HashSet::new();

    let rewritten_body = ASSET_URI_RE
        .replace_all(&note.content_md, |caps: &regex::Captures| {
            let fname = caps[1].to_string();
            if seen.insert(fname.clone()) {
                referenced.push(fname.clone());
            }
            format!("{}{}", asset_prefix, fname)
        })
        .to_string();

    let tags_yaml = if note.tags.is_empty() {
        "[]".to_string()
    } else {
        let items: Vec<String> = note
            .tags
            .iter()
            .map(|t| format!("\"{}\"", t.replace('"', "\\\"")))
            .collect();
        format!("[{}]", items.join(", "))
    };

    let md = format!(
        "---\nid: \"{}\"\ntitle: \"{}\"\ncreated_at: \"{}\"\nupdated_at: \"{}\"\npinned: {}\ntags: {}\n---\n\n{}",
        note.id,
        note.title.replace('"', "\\\""),
        format_iso(note.created_at),
        format_iso(note.updated_at),
        note.is_pinned,
        tags_yaml,
        rewritten_body
    );

    (md, referenced)
}

fn parse_frontmatter(raw: &str) -> (String, Option<i64>, Option<i64>, Vec<String>) {
    let trimmed = raw.trim_start_matches('\u{feff}');
    if !trimmed.starts_with("---\n") && !trimmed.starts_with("---\r\n") {
        return (trimmed.to_string(), None, None, Vec::new());
    }

    let rest = &trimmed[3..].trim_start_matches(['\r', '\n']);
    let Some(end_idx) = rest.find("\n---") else {
        return (trimmed.to_string(), None, None, Vec::new());
    };

    let fm_block = &rest[..end_idx];
    let after = &rest[end_idx + 4..];
    let body = after.trim_start_matches(['\r', '\n']).to_string();

    let mut created_at = None;
    let mut updated_at = None;
    let mut extra_tags = Vec::new();

    for line in fm_block.lines() {
        let line = line.trim();
        if let Some(val) = line.strip_prefix("created_at:") {
            let v = val.trim().trim_matches('"').trim_matches('\'');
            if let Ok(dt) = DateTime::parse_from_rfc3339(v) {
                created_at = Some(dt.timestamp_millis());
            }
        } else if let Some(val) = line.strip_prefix("updated_at:") {
            let v = val.trim().trim_matches('"').trim_matches('\'');
            if let Ok(dt) = DateTime::parse_from_rfc3339(v) {
                updated_at = Some(dt.timestamp_millis());
            }
        } else if let Some(val) = line.strip_prefix("tags:") {
            let v = val.trim().trim_start_matches('[').trim_end_matches(']');
            for part in v.split(',') {
                let tag = part
                    .trim()
                    .trim_matches('"')
                    .trim_matches('\'')
                    .trim_start_matches('#');
                if !tag.is_empty() {
                    extra_tags.push(tag.to_string());
                }
            }
        }
    }

    (body, created_at, updated_at, extra_tags)
}

impl Database {
    pub fn export_note_markdown(&self, note_id: &str, dest_path: &Path) -> AppResult<ExportResult> {
        let note = self.get_note(note_id)?;
        let (md, referenced) = render_note_with_frontmatter(&note, "./assets/");
        if let Some(parent) = dest_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(dest_path, md)?;

        let mut copied = 0;
        if !referenced.is_empty() {
            if let Some(parent) = dest_path.parent() {
                let assets_out = parent.join("assets");
                std::fs::create_dir_all(&assets_out)?;
                for fname in referenced {
                    if let Ok(src) = self.get_attachment_file_path(&fname) {
                        std::fs::copy(&src, assets_out.join(&fname))?;
                        copied += 1;
                    }
                }
            }
        }

        Ok(ExportResult {
            path: dest_path.to_string_lossy().to_string(),
            note_count: 1,
            attachment_count: copied,
        })
    }

    pub fn export_all_markdown_zip(&self, dest_zip: &Path) -> AppResult<ExportResult> {
        let notes = self.list_all_active_notes_full()?;
        if let Some(parent) = dest_zip.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let file = File::create(dest_zip)?;
        let mut zip = ZipWriter::new(file);
        let options = SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);

        let mut all_assets = HashSet::new();
        let mut used_names = HashSet::new();

        for note in &notes {
            let (md, refs) = render_note_with_frontmatter(note, "../assets/");
            for r in refs {
                all_assets.insert(r);
            }
            let base = sanitize_filename(&note.title);
            let short_id = &note.id[..note.id.len().min(8)];
            let mut candidate = format!("notes/{}-{}.md", base, short_id);
            let mut idx = 1;
            while !used_names.insert(candidate.clone()) {
                candidate = format!("notes/{}-{}-{}.md", base, short_id, idx);
                idx += 1;
            }
            zip.start_file(&candidate, options)?;
            zip.write_all(md.as_bytes())?;
        }

        let mut exported_assets = 0;
        for fname in all_assets {
            if let Ok(src) = self.get_attachment_file_path(&fname) {
                if let Ok(bytes) = std::fs::read(&src) {
                    zip.start_file(format!("assets/{}", fname), options)?;
                    zip.write_all(&bytes)?;
                    exported_assets += 1;
                }
            }
        }

        let metadata = serde_json::json!({
            "app": "Fleeting",
            "version": env!("CARGO_PKG_VERSION"),
            "exportedAt": Utc::now().to_rfc3339(),
            "noteCount": notes.len(),
            "attachmentCount": exported_assets,
        });
        zip.start_file("metadata.json", options)?;
        zip.write_all(serde_json::to_string_pretty(&metadata)?.as_bytes())?;
        zip.finish()?;

        Ok(ExportResult {
            path: dest_zip.to_string_lossy().to_string(),
            note_count: notes.len(),
            attachment_count: exported_assets,
        })
    }

    pub fn import_markdown_paths(&self, paths: &[PathBuf]) -> AppResult<ImportResult> {
        let mut md_files: Vec<PathBuf> = Vec::new();
        for path in paths {
            if path.is_dir() {
                for entry in walkdir::WalkDir::new(path)
                    .into_iter()
                    .filter_map(|e| e.ok())
                {
                    let p = entry.path();
                    if p.is_file()
                        && p.extension()
                            .and_then(|e| e.to_str())
                            .is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"))
                    {
                        md_files.push(p.to_path_buf());
                    }
                }
            } else if path.is_file() {
                md_files.push(path.clone());
            }
        }

        let mut imported_ids = Vec::new();
        let mut skipped = 0;

        for md_path in md_files {
            let Ok(raw) = std::fs::read_to_string(&md_path) else {
                skipped += 1;
                continue;
            };
            let (mut body, created_at, updated_at, fm_tags) = parse_frontmatter(&raw);
            if body.trim().is_empty() {
                skipped += 1;
                continue;
            }

            // Migrate relative local image links into attachments/
            if let Some(base_dir) = md_path.parent() {
                let mut replacements: Vec<(String, String)> = Vec::new();
                for caps in MD_IMG_RE.captures_iter(&body) {
                    let full_url = caps[2].to_string();
                    if full_url.starts_with("http://")
                        || full_url.starts_with("https://")
                        || full_url.starts_with("fleeting-asset://")
                        || full_url.starts_with("data:")
                    {
                        continue;
                    }
                    let local_img = base_dir.join(&full_url);
                    if local_img.is_file() {
                        if let Ok(bytes) = std::fs::read(&local_img) {
                            let ext = local_img
                                .extension()
                                .and_then(|e| e.to_str())
                                .unwrap_or("png");
                            let mime = mime_for_extension(ext);
                            if let Ok(info) = self.save_image_attachment(&bytes, mime) {
                                replacements.push((full_url, info.asset_uri));
                            }
                        }
                    }
                }
                for (old_url, new_uri) in replacements {
                    body = body.replace(&format!("({})", old_url), &format!("({})", new_uri));
                }
            }

            // Ensure frontmatter tags not already in body are preserved
            let existing = crate::parser::parse_markdown(&body);
            let missing_tags: Vec<String> = fm_tags
                .into_iter()
                .filter(|t| !existing.tags.contains(t))
                .map(|t| format!("#{}", t))
                .collect();
            if !missing_tags.is_empty() {
                body.push_str("\n\n");
                body.push_str(&missing_tags.join(" "));
            }

            let note = self.create_note_with_timestamps(&body, created_at, updated_at)?;
            imported_ids.push(note.id);
        }

        Ok(ImportResult {
            imported_count: imported_ids.len(),
            skipped_count: skipped,
            note_ids: imported_ids,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn roundtrip_markdown_export_zip_and_import_with_attachments() {
        let dir = tempdir().unwrap();
        let db = Database::open_in_memory(dir.path().to_path_buf()).unwrap();

        let img = db
            .save_image_attachment(&[137, 80, 78, 71, 13, 10, 26, 10], "image/png")
            .unwrap();
        let md = format!("# 导出测试\n\n正文内容。\n\n![图]({})\n\n#测试/导出", img.asset_uri);
        let note = db.create_note(&md).unwrap();

        let single_out = dir.path().join("single").join("test.md");
        let single_res = db.export_note_markdown(&note.id, &single_out).unwrap();
        assert_eq!(single_res.note_count, 1);
        assert_eq!(single_res.attachment_count, 1);
        assert!(dir.path().join("single/assets").join(&img.filename).exists());

        let zip_out = dir.path().join("backup.zip");
        let zip_res = db.export_all_markdown_zip(&zip_out).unwrap();
        assert_eq!(zip_res.note_count, 1);
        assert_eq!(zip_res.attachment_count, 1);
        assert!(zip_out.exists());

        // Import exported single markdown back into a fresh DB
        let dir2 = tempdir().unwrap();
        let db2 = Database::open_in_memory(dir2.path().to_path_buf()).unwrap();
        let import_res = db2.import_markdown_paths(&[single_out]).unwrap();
        assert_eq!(import_res.imported_count, 1);

        let imported = db2.get_note(&import_res.note_ids[0]).unwrap();
        assert_eq!(imported.title, "导出测试");
        assert!(imported.tags.contains(&"测试/导出".to_string()));
        assert!(imported.has_image);
        assert!(imported.content_md.contains("fleeting-asset://"));
    }
}
