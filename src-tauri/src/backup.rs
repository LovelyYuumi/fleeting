use crate::db::settings::TEMPLATES_KEY;
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{ExportResult, UserTemplate};
use crate::parser::parse_markdown;
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, WebviewWindow};

const MANIFEST: &str = "fleeting-backup.json";
const DB: &str = "fleeting.db";
const AUTO_BACKUP_PREFIX: &str = "Fleeting-AutoBackup-";
const MANUAL_BACKUP_PREFIX: &str = "Fleeting-Backup-";

#[derive(Debug, Serialize, Deserialize, PartialEq)]
struct Manifest {
    version: u32,
    #[serde(default)]
    automatic: bool,
    database: String,
    notes: usize,
    revisions: usize,
    attachments: BTreeMap<String, String>,
}

fn invalid() -> AppError {
    AppError::InvalidInput("Invalid or incomplete Fleeting backup".into())
}

fn regular_file(path: &Path) -> AppResult<File> {
    if !fs::symlink_metadata(path)?.is_file() {
        return Err(invalid());
    }
    Ok(File::open(path)?)
}

fn checksum(path: &Path) -> AppResult<String> {
    let mut data = regular_file(path)?;
    let mut hash = Sha256::new();
    io::copy(&mut data, &mut hash)?;
    Ok(format!("{:x}", hash.finalize()))
}

fn asset_path(dir: &Path, name: &str) -> AppResult<PathBuf> {
    let (id, ext) = name.split_once('.').ok_or_else(invalid)?;
    if id.len() != 16
        || !id.bytes().all(|c| c.is_ascii_hexdigit())
        || !matches!(
            ext,
            "png" | "jpg" | "jpeg" | "webp" | "gif" | "avif" | "svg"
        )
    {
        return Err(invalid());
    }
    let root = dir.join("attachments");
    if !fs::symlink_metadata(&root)?.is_dir() {
        return Err(invalid());
    }
    Ok(root.join(name))
}

fn copy_file(source: &Path, target: &Path) -> AppResult<()> {
    let mut src = regular_file(source)?;
    let mut out = File::create_new(target)?;
    io::copy(&mut src, &mut out)?;
    out.sync_all()?;
    Ok(())
}

/// Collects every attachment filename referenced by active notes, trashed notes,
/// revisions, quick-capture draft, and saved user templates.
pub(crate) fn collect_referenced_attachments(conn: &Connection) -> AppResult<HashSet<String>> {
    let mut names = HashSet::new();
    let mut stmt = conn.prepare(
        "SELECT content_md FROM notes UNION ALL SELECT content_md FROM note_revisions
         UNION ALL SELECT value FROM app_settings WHERE key='quick_capture_draft'",
    )?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let text: String = row.get(0)?;
        if text.contains("fleeting-asset://") {
            names.extend(parse_markdown(&text).attachment_filenames);
        }
    }
    let templates_raw: Option<String> = conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            [TEMPLATES_KEY],
            |r| r.get(0),
        )
        .ok();
    if let Some(json) = templates_raw {
        if let Ok(templates) = serde_json::from_str::<Vec<UserTemplate>>(&json) {
            for tpl in templates {
                if tpl.body.contains("fleeting-asset://") {
                    names.extend(parse_markdown(&tpl.body).attachment_filenames);
                }
            }
        }
    }
    Ok(names)
}

// Build the inventory from the snapshot. Historical and draft images may have
// no row in note_attachments, and unrelated orphan files should stay private.
fn inventory(root: &Path, copy_from: Option<&Path>, automatic: bool) -> AppResult<Manifest> {
    let path = root.join(DB);
    let database = checksum(&path)?;
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    conn.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")?;
    let integrity: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    if integrity != "ok" || conn.prepare("PRAGMA foreign_key_check")?.exists([])? {
        return Err(invalid());
    }
    let mut files = BTreeMap::new();
    let mut referenced: Vec<String> = collect_referenced_attachments(&conn)?.into_iter().collect();
    referenced.sort();
    for name in referenced {
        let file = asset_path(root, &name)?;
        if let Some(src) = copy_from {
            copy_file(&asset_path(src, &name)?, &file)?;
        }
        let sum = checksum(&file)?;
        if !sum.starts_with(&name[..16]) {
            return Err(invalid());
        }
        files.insert(name, sum);
    }
    Ok(Manifest {
        version: 1,
        automatic,
        database,
        notes: conn.query_row("SELECT count(*) FROM notes", [], |r| r.get(0))?,
        revisions: conn.query_row("SELECT count(*) FROM note_revisions", [], |r| r.get(0))?,
        attachments: files,
    })
}

fn rotate_auto_backups(parent: &Path, keep_count: usize) {
    if keep_count == 0 {
        return;
    }
    let Ok(entries) = fs::read_dir(parent) else {
        return;
    };
    let mut candidates = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !name.starts_with(AUTO_BACKUP_PREFIX) {
            continue;
        }
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if !meta.is_dir() {
            continue;
        }
        let Ok(file) = regular_file(&path.join(MANIFEST)) else {
            continue;
        };
        let Ok(manifest) = serde_json::from_reader::<_, Manifest>(file.take(32 * 1024 * 1024))
        else {
            continue;
        };
        if !manifest.automatic {
            continue;
        }
        let modified = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);
        candidates.push((modified, name.to_string(), path));
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    for (_, _, old_path) in candidates.into_iter().skip(keep_count) {
        let _ = fs::remove_dir_all(old_path);
    }
}

fn result(path: PathBuf, manifest: &Manifest) -> ExportResult {
    ExportResult {
        path: path.to_string_lossy().into_owned(),
        note_count: manifest.notes,
        attachment_count: manifest.attachments.len(),
    }
}

impl Database {
    fn backup_to(
        &self,
        parent: &Path,
        automatic: bool,
        keep_count: usize,
        snapshot_ready: impl FnOnce(),
    ) -> AppResult<ExportResult> {
        let prefix = if automatic {
            AUTO_BACKUP_PREFIX
        } else {
            MANUAL_BACKUP_PREFIX
        };
        let stage = tempfile::Builder::new()
            .prefix(prefix)
            .tempdir_in(parent)?;
        let root = stage.path();
        fs::create_dir(root.join("attachments"))?;
        let db = root.join(DB);
        self.conn
            .lock()
            .unwrap()
            .execute("VACUUM INTO ?1", [db.to_str().ok_or_else(invalid)?])?;
        // Content-addressed attachments are immutable. Release the editing
        // barrier before hashing and copying the snapshot's attachments.
        snapshot_ready();
        let manifest = inventory(root, Some(&self.data_dir), automatic)?;
        let file = File::create_new(root.join(MANIFEST))?;
        serde_json::to_writer_pretty(&file, &manifest)?;
        file.sync_all()?;
        let kept = stage.keep();
        if automatic && keep_count > 0 {
            rotate_auto_backups(parent, keep_count);
        }
        Ok(result(kept, &manifest))
    }
}

// A restore always produces a separate directory. No live connection, settings,
// or existing destination file is replaced during verification.
fn restore_to(source: &Path, parent: &Path) -> AppResult<ExportResult> {
    let file = regular_file(&source.join(MANIFEST))?;
    let manifest: Manifest = serde_json::from_reader(file.take(32 * 1024 * 1024))?;
    if manifest.version != 1 {
        return Err(invalid());
    }
    let stage = tempfile::Builder::new()
        .prefix("Fleeting-Restored-")
        .tempdir_in(parent)?;
    let root = stage.path();
    fs::create_dir(root.join("attachments"))?;
    copy_file(&source.join(DB), &root.join(DB))?;
    if manifest.database != checksum(&root.join(DB))? {
        return Err(invalid());
    }
    for name in manifest.attachments.keys() {
        copy_file(&asset_path(source, name)?, &asset_path(root, name)?)?;
    }
    if inventory(root, None, manifest.automatic)? != manifest {
        return Err(invalid());
    }
    Ok(result(stage.keep(), &manifest))
}

#[tauri::command]
pub async fn create_backup(
    window: WebviewWindow,
    app: AppHandle,
    parent: PathBuf,
    automatic: Option<bool>,
    keep_count: Option<usize>,
) -> AppResult<ExportResult> {
    if window.label() != "main" {
        return Err(invalid());
    }
    let is_auto = automatic.unwrap_or(false);
    let keep = keep_count.unwrap_or(0);
    let barrier = crate::updater::SaveBarrier::begin(&app)
        .await
        .map_err(|e| AppError::Runtime(e.into()))?;
    barrier
        .wait()
        .await
        .map_err(|e| AppError::Runtime(e.into()))?;
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Database>()
            .backup_to(&parent, is_auto, keep, || drop(barrier))
    })
    .await
    .map_err(|e| AppError::Runtime(e.to_string()))?
}

#[tauri::command]
pub async fn restore_backup_copy(
    window: WebviewWindow,
    source: PathBuf,
    parent: PathBuf,
) -> AppResult<ExportResult> {
    if window.label() != "main" {
        return Err(invalid());
    }
    tauri::async_runtime::spawn_blocking(move || restore_to(&source, &parent))
        .await
        .map_err(|e| AppError::Runtime(e.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn roundtrip_includes_revisions_draft_trash_and_detects_corruption() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(dir.path().join("live")).unwrap();
        let asset = db.save_image_attachment(b"sample", "image/png").unwrap();
        let md = format!("![sample[1].png]({})", asset.asset_uri);
        let note = db.create_note(&md).unwrap();
        db.update_note(&note.id, "改写").unwrap();
        db.soft_delete_note(&note.id).unwrap();
        let draft = db.save_image_attachment(b"draft", "image/png").unwrap();
        db.save_draft(&format!("![draft]({})", draft.asset_uri))
            .unwrap();
        let backup = db.backup_to(dir.path(), false, 0, || {}).unwrap();
        assert_eq!(backup.attachment_count, 2);
        let source = Path::new(&backup.path);
        let restored = restore_to(source, dir.path()).unwrap();
        let copy = Database::open(PathBuf::from(restored.path)).unwrap();
        assert_eq!(copy.get_sidebar_counts().unwrap().trash, 1);
        assert_eq!(copy.get_draft().unwrap(), db.get_draft().unwrap());
        let revisions = copy.list_revisions(&note.id).unwrap();
        assert_eq!(revisions.len(), db.list_revisions(&note.id).unwrap().len());
        assert!(revisions.iter().any(|r| r.content_md == md));
        assert_eq!(copy.get_note(&note.id).unwrap().content_md, "改写");
        fs::write(asset_path(source, &asset.filename).unwrap(), b"broken").unwrap();
        assert!(restore_to(source, dir.path()).is_err());
        assert_eq!(fs::read(asset.file_path).unwrap(), b"sample");
        assert!(asset_path(source, "../outside").is_err());
    }

    #[test]
    fn auto_backup_rotation_keeps_manual_backups_untouched() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(dir.path().join("live")).unwrap();
        let dest = dir.path().join("dest");
        fs::create_dir_all(&dest).unwrap();
        db.create_note("hello").unwrap();

        let manual = db.backup_to(&dest, false, 1, || {}).unwrap();
        let auto1 = db.backup_to(&dest, true, 2, || {}).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(15));
        let auto2 = db.backup_to(&dest, true, 2, || {}).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(15));
        let auto3 = db.backup_to(&dest, true, 2, || {}).unwrap();

        assert!(Path::new(&manual.path).exists());
        assert!(!Path::new(&auto1.path).exists());
        assert!(Path::new(&auto2.path).exists());
        assert!(Path::new(&auto3.path).exists());
    }
}
