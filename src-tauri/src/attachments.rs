use crate::backup::collect_referenced_attachments;
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{AttachmentInfo, OrphanAttachmentReport};
use base64::Engine;
use rusqlite::params;
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use std::time::{Duration, SystemTime};

const ORPHAN_GRACE_PERIOD: Duration = Duration::from_secs(10 * 60);
type OrphanEntry = (String, PathBuf, u64);

pub fn extension_for_mime(mime: &str) -> &'static str {
    match mime.to_ascii_lowercase().as_str() {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/svg+xml" => "svg",
        "image/avif" => "avif",
        _ => "png",
    }
}

pub fn mime_for_extension(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        _ => "application/octet-stream",
    }
}

pub fn validate_filename(filename: &str) -> AppResult<&str> {
    if filename.is_empty()
        || filename.contains('/')
        || filename.contains('\\')
        || filename.contains("..")
    {
        return Err(AppError::InvalidInput("Invalid attachment filename".into()));
    }
    Ok(filename)
}

impl Database {
    pub fn save_image_attachment(
        &self,
        bytes: &[u8],
        mime_type: &str,
    ) -> AppResult<AttachmentInfo> {
        if bytes.is_empty() {
            return Err(AppError::InvalidInput("Image payload is empty".into()));
        }
        if bytes.len() > 25 * 1024 * 1024 {
            return Err(AppError::InvalidInput(
                "Image exceeds 25 MB size limit".into(),
            ));
        }

        let mut hasher = Sha256::new();
        hasher.update(bytes);
        let full_hash: String = hasher
            .finalize()
            .iter()
            .map(|b| format!("{:02x}", b))
            .collect();
        let id = full_hash[..16].to_string();
        let ext = extension_for_mime(mime_type);
        let filename = format!("{}.{}", id, ext);
        let file_path = self.attachments_dir.join(&filename);

        if !file_path.exists() {
            std::fs::write(&file_path, bytes)?;
        }

        let now = chrono::Utc::now().timestamp_millis();
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT OR IGNORE INTO attachments (id, filename, mime_type, byte_size, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, filename, mime_type, bytes.len() as i64, now],
        )?;

        Ok(AttachmentInfo {
            id,
            asset_uri: format!("fleeting-asset://{}", filename),
            filename,
            file_path: file_path.to_string_lossy().to_string(),
            mime_type: mime_type.to_string(),
            byte_size: bytes.len() as i64,
        })
    }

    pub fn get_attachment_file_path(&self, filename: &str) -> AppResult<PathBuf> {
        let clean = validate_filename(filename)?;
        let path = self.attachments_dir.join(clean);
        if !path.exists() {
            return Err(AppError::NotFound(format!("Attachment {}", clean)));
        }
        Ok(path)
    }

    pub fn read_attachment_data_url(&self, filename: &str) -> AppResult<String> {
        let path = self.get_attachment_file_path(filename)?;
        let bytes = std::fs::read(&path)?;
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("png");
        let mime = mime_for_extension(ext);
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        Ok(format!("data:{};base64,{}", mime, encoded))
    }

    fn collect_orphans(&self, min_age: Duration) -> AppResult<(Vec<OrphanEntry>, u64)> {
        let conn = self.read_conn();
        let referenced = collect_referenced_attachments(&conn)?;
        drop(conn);

        let now = SystemTime::now();
        let mut orphans = Vec::new();
        let mut total_bytes = 0u64;
        let Ok(entries) = std::fs::read_dir(&self.attachments_dir) else {
            return Ok((orphans, 0));
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if referenced.contains(name) {
                continue;
            }
            let Ok(meta) = std::fs::symlink_metadata(&path) else {
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            let is_hashed_image = name.split_once('.').is_some_and(|(stem, ext)| {
                stem.len() == 16
                    && stem.bytes().all(|c| c.is_ascii_hexdigit())
                    && mime_for_extension(ext).starts_with("image/")
            });
            if !is_hashed_image {
                continue;
            }
            let modified = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
            if now.duration_since(modified).unwrap_or(Duration::ZERO) < min_age {
                continue;
            }
            let size = meta.len();
            total_bytes += size;
            orphans.push((name.to_string(), path, size));
        }
        Ok((orphans, total_bytes))
    }

    pub fn scan_orphan_attachments(&self) -> AppResult<OrphanAttachmentReport> {
        let (orphans, total_bytes) = self.collect_orphans(ORPHAN_GRACE_PERIOD)?;
        Ok(OrphanAttachmentReport {
            count: orphans.len(),
            total_bytes,
        })
    }

    pub fn cleanup_orphan_attachments(&self) -> AppResult<OrphanAttachmentReport> {
        self.cleanup_orphan_attachments_with_grace(ORPHAN_GRACE_PERIOD)
    }

    pub(crate) fn cleanup_orphan_attachments_with_grace(
        &self,
        min_age: Duration,
    ) -> AppResult<OrphanAttachmentReport> {
        let (orphans, _) = self.collect_orphans(min_age)?;
        let mut removed_count = 0usize;
        let mut removed_bytes = 0u64;
        let conn = self.conn.lock().unwrap();
        let referenced = collect_referenced_attachments(&conn)?;
        for (name, path, size) in orphans {
            if referenced.contains(&name) {
                continue;
            }
            if std::fs::remove_file(&path).is_ok() {
                let _ = conn.execute("DELETE FROM attachments WHERE filename = ?1", params![name]);
                removed_count += 1;
                removed_bytes += size;
            }
        }
        Ok(OrphanAttachmentReport {
            count: removed_count,
            total_bytes: removed_bytes,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::UserTemplate;

    #[test]
    fn orphan_gc_protects_notes_revisions_trash_drafts_templates_and_recent_files() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(dir.path().join("live")).unwrap();

        let active_img = db.save_image_attachment(b"active", "image/png").unwrap();
        let rev_img = db.save_image_attachment(b"revision", "image/png").unwrap();
        let trash_img = db.save_image_attachment(b"trash", "image/png").unwrap();
        let draft_img = db.save_image_attachment(b"draft", "image/png").unwrap();
        let tpl_img = db.save_image_attachment(b"template", "image/png").unwrap();
        let orphan_img = db.save_image_attachment(b"orphan", "image/png").unwrap();

        let n1 = db
            .create_note(&format!("![]({})", rev_img.asset_uri))
            .unwrap();
        db.update_note(&n1.id, &format!("![]({})", active_img.asset_uri))
            .unwrap();
        let n2 = db
            .create_note(&format!("![]({})", trash_img.asset_uri))
            .unwrap();
        db.soft_delete_note(&n2.id).unwrap();
        db.save_draft(&format!("![]({})", draft_img.asset_uri))
            .unwrap();
        db.save_templates(&[UserTemplate {
            name: "t".into(),
            body: format!("![]({})", tpl_img.asset_uri),
        }])
        .unwrap();

        // Within grace period, nothing is eligible yet.
        assert_eq!(db.scan_orphan_attachments().unwrap().count, 0);

        // With zero grace period (simulating old orphan), only the unreferenced file is removed.
        let cleaned = db
            .cleanup_orphan_attachments_with_grace(Duration::ZERO)
            .unwrap();
        assert_eq!(cleaned.count, 1);
        assert_eq!(cleaned.total_bytes, 6);
        assert!(!PathBuf::from(&orphan_img.file_path).exists());
        for kept in [&active_img, &rev_img, &trash_img, &draft_img, &tpl_img] {
            assert!(PathBuf::from(&kept.file_path).exists());
        }
    }
}
