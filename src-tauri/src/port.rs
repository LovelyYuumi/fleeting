use crate::attachments::mime_for_extension;
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{ExportResult, ImportResult, Note};
use chrono::{DateTime, TimeZone, Utc};
use regex::Regex;
use serde_json::json;
use std::collections::{BTreeSet, HashSet};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use tempfile::{tempdir_in, NamedTempFile};
use yaml_serde::{Mapping, Value};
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

    // JSON strings and arrays are valid YAML and escape quotes and backslashes in titles.
    let md = format!(
        "---\nid: {}\ntitle: {}\ncreated_at: {}\nupdated_at: {}\npinned: {}\ntags: {}\n---\n\n{}",
        json!(note.id),
        json!(note.title),
        json!(format_iso(note.created_at)),
        json!(format_iso(note.updated_at)),
        note.is_pinned,
        json!(note.tags),
        rewritten_body
    );

    (md, referenced)
}

fn split_frontmatter(raw: &str) -> Option<(Mapping, &str)> {
    let rest = raw
        .strip_prefix("---\n")
        .or_else(|| raw.strip_prefix("---\r\n"))?;
    let mut offset = 0;
    for line in rest.split_inclusive('\n') {
        if matches!(line, "---" | "---\n" | "---\r\n") {
            let metadata: Mapping = yaml_serde::from_str(&rest[..offset]).ok()?;
            // A prose sentence containing a colon can also be valid YAML. Require metadata keys.
            if metadata.is_empty()
                || !metadata.keys().all(|key| {
                    key.as_str().is_some_and(|key| {
                        let mut chars = key.chars();
                        chars.next().is_some_and(|c| c.is_alphabetic() || c == '_')
                            && chars.all(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '.'))
                    })
                })
            {
                return None;
            }
            return Some((metadata, &rest[offset + line.len()..]));
        }
        offset += line.len();
    }
    None
}

fn parse_frontmatter(raw: &str) -> (String, Option<i64>, Option<i64>, Vec<String>) {
    let raw = raw.strip_prefix('\u{feff}').unwrap_or(raw);
    let Some((metadata, mut body)) = split_frontmatter(raw) else {
        return (raw.to_string(), None, None, Vec::new());
    };

    let timestamp = |key| {
        let value = metadata.get(key).and_then(Value::as_str)?;
        DateTime::parse_from_rfc3339(value)
            .ok()
            .map(|dt| dt.timestamp_millis())
    };
    let tags = match metadata.get("tags") {
        Some(Value::Sequence(values)) => values.iter().filter_map(Value::as_str).collect(),
        Some(Value::String(value)) => value.split(',').collect(),
        _ => Vec::new(),
    };
    let tags = tags
        .into_iter()
        .map(|tag| tag.trim().trim_start_matches('#'))
        .filter(|tag| !tag.is_empty())
        .map(str::to_string)
        .collect();

    // Undo Fleeting's own separator line without trimming blank lines from a note's body.
    if ["title", "created_at", "updated_at", "pinned", "tags"]
        .iter()
        .all(|key| metadata.contains_key(*key))
        && metadata
            .get("id")
            .and_then(Value::as_str)
            .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok())
    {
        body = body
            .strip_prefix("\r\n")
            .or_else(|| body.strip_prefix('\n'))
            .unwrap_or(body);
    }

    (
        body.to_string(),
        timestamp("created_at"),
        timestamp("updated_at"),
        tags,
    )
}

fn export_parent(path: &Path) -> AppResult<&Path> {
    let parent = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent)?;
    Ok(parent)
}

fn publish_export(file: NamedTempFile, dest: &Path) -> AppResult<()> {
    file.persist(dest).map_err(|err| err.error)?;
    Ok(())
}

impl Database {
    fn read_export_attachment(&self, filename: &str) -> AppResult<Vec<u8>> {
        let src = self.get_attachment_file_path(filename)?;
        if !fs::metadata(&src)?.is_file() {
            return Err(AppError::Io(io::Error::other("Not a regular file")));
        }
        Ok(fs::read(src)?)
    }

    fn stage_export_attachments<'a>(
        &self,
        filenames: impl IntoIterator<Item = &'a String>,
        mut write: impl FnMut(&str, &[u8]) -> AppResult<()>,
    ) -> AppResult<()> {
        let mut failed = Vec::new();
        for filename in filenames {
            match self.read_export_attachment(filename) {
                Ok(bytes) => write(filename, &bytes)?,
                Err(err) => failed.push(format!("{filename}: {err}")),
            }
        }
        if !failed.is_empty() {
            return Err(AppError::Io(io::Error::other(format!(
                "Could not read referenced attachments: {}",
                failed.join("; ")
            ))));
        }
        Ok(())
    }

    pub fn export_note_markdown(&self, note_id: &str, dest_path: &Path) -> AppResult<ExportResult> {
        let note = self.get_note(note_id)?;
        let (md, referenced) = render_note_with_frontmatter(&note, "./assets/");
        let parent = export_parent(dest_path)?;
        let mut staged_note = NamedTempFile::new_in(parent)?;
        staged_note.write_all(md.as_bytes())?;
        staged_note.as_file().sync_all()?;

        if !referenced.is_empty() {
            let staged_assets = tempdir_in(parent)?;
            self.stage_export_attachments(&referenced, |filename, bytes| {
                fs::write(staged_assets.path().join(filename), bytes)?;
                Ok(())
            })?;

            // Publish the sidecars before replacing the Markdown that references them.
            let assets_out = parent.join("assets");
            if assets_out.try_exists()? {
                // A shared assets directory cannot be replaced as a unit.
                for filename in &referenced {
                    fs::rename(
                        staged_assets.path().join(filename),
                        assets_out.join(filename),
                    )?;
                }
            } else {
                fs::rename(staged_assets.path(), assets_out)?;
            }
        }
        publish_export(staged_note, dest_path)?;

        Ok(ExportResult {
            path: dest_path.to_string_lossy().to_string(),
            note_count: 1,
            attachment_count: referenced.len(),
        })
    }

    pub fn export_all_markdown_zip(&self, dest_zip: &Path) -> AppResult<ExportResult> {
        let notes = self.list_all_active_notes_full()?;
        let parent = export_parent(dest_zip)?;
        let mut staged_zip = NamedTempFile::new_in(parent)?;
        let mut zip = ZipWriter::new(staged_zip.as_file_mut());
        let options =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

        let mut all_assets = BTreeSet::new();
        let mut used_names = HashSet::new();

        for note in &notes {
            let (md, refs) = render_note_with_frontmatter(note, "../assets/");
            all_assets.extend(refs);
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

        self.stage_export_attachments(&all_assets, |filename, bytes| {
            zip.start_file(format!("assets/{filename}"), options)?;
            zip.write_all(bytes)?;
            Ok(())
        })?;

        let metadata = json!({
            "app": "Fleeting",
            "version": env!("CARGO_PKG_VERSION"),
            "exportedAt": Utc::now().to_rfc3339(),
            "noteCount": notes.len(),
            "attachmentCount": all_assets.len(),
        });
        zip.start_file("metadata.json", options)?;
        zip.write_all(serde_json::to_string_pretty(&metadata)?.as_bytes())?;
        zip.finish()?;
        staged_zip.as_file().sync_all()?;
        publish_export(staged_zip, dest_zip)?;

        Ok(ExportResult {
            path: dest_zip.to_string_lossy().to_string(),
            note_count: notes.len(),
            attachment_count: all_assets.len(),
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
                        && p.extension().and_then(|e| e.to_str()).is_some_and(|e| {
                            e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown")
                        })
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
    use std::fs::File;
    use tempfile::tempdir;

    #[test]
    fn preserves_markdown_thematic_breaks_and_invalid_frontmatter() {
        for raw in [
            "---\n\n# Heading\n\n---\n\nBody  \n",
            "---\nJust a paragraph\n---\n\nBody\n",
            "---\nA sentence: still ordinary prose\n---\nBody\n",
            "---\n\n---\nBody\n",
            "---\n- title\n- tags\n---\nBody\n",
            "---\ntitle: [invalid\n---\nBody\n",
            "---\ntitle: Maybe\n----\nBody\n",
            "---\ntitle: Maybe\n----\n\n# Markdown\n\n---\n",
            "---\ntitle: Unclosed\nBody\n",
        ] {
            assert_eq!(
                parse_frontmatter(raw),
                (raw.to_string(), None, None, vec![])
            );
        }
    }

    #[test]
    fn reads_yaml_mapping_without_trimming_the_markdown_body() {
        let raw = concat!(
            "\u{feff}---\r\n",
            "title: \"A note: with metadata\"\r\n",
            "created_at: '2024-01-02T03:04:05.123Z'\r\n",
            "updated_at: 2024-01-02T04:04:05.123+01:00\r\n",
            "tags:\r\n  - '#work/research'\r\n  - 跨平台\r\n",
            "---\r\n\r\n\r\n    indented code  \r\n\r\n---\r\n",
        );
        let (body, created_at, updated_at, tags) = parse_frontmatter(raw);
        assert_eq!(body, "\r\n\r\n    indented code  \r\n\r\n---\r\n");
        assert_eq!(created_at, Some(1_704_164_645_123));
        assert_eq!(updated_at, created_at);
        assert_eq!(tags, ["work/research", "跨平台"]);
        assert_eq!(parse_frontmatter("---\ntitle: Empty body\n---").0, "");
    }

    #[test]
    fn attachment_errors_leave_existing_exports_and_sidecars_untouched() {
        let dir = tempdir().unwrap();
        let db = Database::open_in_memory(dir.path().join("db")).unwrap();
        let readable = db.save_image_attachment(b"fixture", "image/png").unwrap();
        // A directory at an attachment's path fails even when tests run as an administrator.
        std::fs::create_dir(db.attachments_dir.join("unreadable.png")).unwrap();
        let note = db
            .create_note(&format!(
                "![ok]({})\n![missing](fleeting-asset://missing.png)\n![unreadable](fleeting-asset://unreadable.png)",
                readable.asset_uri
            ))
            .unwrap();
        let out = dir.path().join("out");
        let assets = out.join("assets");
        std::fs::create_dir_all(&assets).unwrap();
        let prior_asset = assets.join(&readable.filename);
        std::fs::write(&prior_asset, b"previous asset").unwrap();
        let md = out.join("note.md");
        let zip = out.join("archive.zip");
        for dest in [&md, &zip] {
            std::fs::write(dest, b"previous output").unwrap();
        }

        for result in [
            db.export_note_markdown(&note.id, &md),
            db.export_all_markdown_zip(&zip),
        ] {
            let error = result.unwrap_err().to_string();
            assert!(error.contains("missing.png"), "{error}");
            assert!(error.contains("unreadable.png"), "{error}");
        }
        for dest in [&md, &zip] {
            assert_eq!(std::fs::read(dest).unwrap(), b"previous output");
        }
        assert_eq!(std::fs::read(&prior_asset).unwrap(), b"previous asset");
        assert_eq!(std::fs::read_dir(&out).unwrap().count(), 3);
        assert_eq!(std::fs::read_dir(&assets).unwrap().count(), 1);

        let new = dir.path().join("new");
        assert!(db
            .export_note_markdown(&note.id, &new.join("note.md"))
            .is_err());
        assert!(db
            .export_all_markdown_zip(&new.join("archive.zip"))
            .is_err());
        assert_eq!(std::fs::read_dir(&new).unwrap().count(), 0);
    }

    #[test]
    fn roundtrip_markdown_export_zip_and_import_with_attachments() {
        let dir = tempdir().unwrap();
        let db = Database::open_in_memory(dir.path().to_path_buf()).unwrap();

        let image = br#"<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><path d="M0 0h1v1H0z"/></svg>"#;
        let img = db.save_image_attachment(image, "image/svg+xml").unwrap();
        let md = format!(
            "\n\n# 导出测试 \"C:\\Users\"\n\n正文内容。\n\n![图]({})\n\n#测试/导出  \n\n",
            img.asset_uri
        );
        let note = db
            .create_note_with_timestamps(&md, Some(1_704_164_645_123), Some(1_704_164_646_456))
            .unwrap();
        let trashed = db
            .create_note("![trashed](fleeting-asset://trash.png)")
            .unwrap();
        db.soft_delete_note(&trashed.id).unwrap();

        let single_out = dir.path().join("single/test.md");
        std::fs::create_dir_all(single_out.parent().unwrap()).unwrap();
        std::fs::write(&single_out, b"replace me").unwrap();
        let single_res = db.export_note_markdown(&note.id, &single_out).unwrap();
        assert_eq!(single_res.note_count, 1);
        assert_eq!(single_res.attachment_count, 1);
        assert!(std::fs::read_to_string(&single_out)
            .unwrap()
            .contains(&format!("![图](./assets/{})", img.filename)));
        let single_asset = dir.path().join("single/assets").join(&img.filename);
        assert_eq!(std::fs::read(&single_asset).unwrap(), image);
        std::fs::write(&single_asset, b"outdated asset").unwrap();
        db.export_note_markdown(&note.id, &single_out).unwrap();
        assert_eq!(std::fs::read(&single_asset).unwrap(), image);

        let zip_out = dir.path().join("archive.zip");
        std::fs::write(&zip_out, b"replace me").unwrap();
        let zip_res = db.export_all_markdown_zip(&zip_out).unwrap();
        assert_eq!(zip_res.note_count, 1);
        assert_eq!(zip_res.attachment_count, 1);
        let extracted = dir.path().join("extracted");
        let mut archive = zip::ZipArchive::new(File::open(&zip_out).unwrap()).unwrap();
        assert_eq!(archive.len(), 3);
        archive.extract(&extracted).unwrap();
        let zip_note_path = std::fs::read_dir(extracted.join("notes"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        assert!(std::fs::read_to_string(&zip_note_path)
            .unwrap()
            .contains(&format!("![图](../assets/{})", img.filename)));
        assert_eq!(
            std::fs::read(extracted.join("assets").join(&img.filename)).unwrap(),
            image
        );

        for import_path in [single_out, zip_note_path] {
            let fresh = tempdir().unwrap();
            let target = Database::open_in_memory(fresh.path().to_path_buf()).unwrap();
            let res = target.import_markdown_paths(&[import_path]).unwrap();
            assert_eq!(res.imported_count, 1);
            let imported = target.get_note(&res.note_ids[0]).unwrap();
            assert_eq!(imported.title, note.title);
            assert_eq!(imported.created_at, note.created_at);
            assert_eq!(imported.updated_at, note.updated_at);
            assert_eq!(imported.tags, note.tags);
            assert!(imported.has_image);
            assert_eq!(imported.content_md, md);
            assert_eq!(
                std::fs::read(target.get_attachment_file_path(&img.filename).unwrap()).unwrap(),
                image
            );
        }
    }
}
