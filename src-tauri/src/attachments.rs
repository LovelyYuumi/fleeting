use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::AttachmentInfo;
use base64::Engine;
use rusqlite::params;
use sha2::{Digest, Sha256};
use std::path::PathBuf;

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
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("png");
        let mime = mime_for_extension(ext);
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        Ok(format!("data:{};base64,{}", mime, encoded))
    }

    pub fn cleanup_orphan_attachments(&self) -> AppResult<usize> {
        let cutoff = chrono::Utc::now().timestamp_millis() - 3600 * 1000;
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, filename FROM attachments
             WHERE created_at < ?1
               AND id NOT IN (SELECT DISTINCT attachment_id FROM note_attachments)",
        )?;
        let orphans: Vec<(String, String)> = stmt
            .query_map(params![cutoff], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        drop(stmt);

        let mut removed = 0;
        for (id, filename) in orphans {
            let path = self.attachments_dir.join(&filename);
            if path.exists() {
                let _ = std::fs::remove_file(&path);
            }
            conn.execute("DELETE FROM attachments WHERE id = ?1", params![id])?;
            removed += 1;
        }
        Ok(removed)
    }
}
