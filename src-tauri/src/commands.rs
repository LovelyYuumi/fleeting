use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{
    AppInfo, AppSettings, AttachmentInfo, ExportResult, ImportResult, Note, NoteCursor, NoteFilter,
    NoteRevision, NoteSummary, NotesChangedEvent, SearchResult, SidebarCounts, TagCount,
};
use crate::windows;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_autostart::ManagerExt;

fn emit_notes_changed(
    app: &AppHandle,
    kind: &str,
    note_id: Option<String>,
    source_window: Option<&str>,
) {
    let _ = app.emit(
        "fleeting://notes-changed",
        NotesChangedEvent {
            kind: kind.to_string(),
            note_id,
            source_window: source_window.map(str::to_string),
        },
    );
}

#[tauri::command]
pub fn write_editor_clipboard(text: String, html: Option<String>) -> AppResult<()> {
    #[cfg(target_os = "macos")]
    {
        use objc2::runtime::ProtocolObject;
        use objc2_app_kit::{
            NSPasteboard, NSPasteboardItem, NSPasteboardTypeHTML, NSPasteboardTypeString,
        };
        use objc2_foundation::{NSArray, NSString};

        // WebKit's HTML pasteboard sanitizer injects the source color scheme.
        // Supply semantic markup directly so the receiving editor sets the colors.
        let item = NSPasteboardItem::new();
        // SAFETY: AppKit supplies both process-lifetime pasteboard type constants.
        let (plain_type, html_type) = unsafe { (NSPasteboardTypeString, NSPasteboardTypeHTML) };
        if item.setString_forType(&NSString::from_str(&text), plain_type)
            && html
                .as_ref()
                .is_none_or(|html| item.setString_forType(&NSString::from_str(html), html_type))
        {
            let board = NSPasteboard::generalPasteboard();
            board.clearContents();
            if board.writeObjects(&NSArray::from_slice(&[ProtocolObject::from_ref(&*item)])) {
                return Ok(());
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (text, html);
    Err(AppError::Runtime("Clipboard write failed".into()))
}

#[tauri::command]
pub fn get_app_info(db: State<'_, Database>) -> AppResult<AppInfo> {
    let platform = if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else {
        "linux"
    };
    Ok(AppInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        data_dir: db.data_dir.to_string_lossy().to_string(),
        attachments_dir: db.attachments_dir.to_string_lossy().to_string(),
        platform: platform.to_string(),
        needs_onboarding: db.needs_onboarding()?,
    })
}

#[tauri::command]
pub fn set_onboarding_pending(
    window: WebviewWindow,
    db: State<'_, Database>,
    pending: bool,
) -> AppResult<()> {
    if window.label() != "main" {
        return Err(AppError::Runtime(
            "Only the main window can change onboarding state".into(),
        ));
    }
    db.set_onboarding_pending(pending)
}

#[tauri::command]
pub fn create_note(app: AppHandle, db: State<'_, Database>, content_md: String) -> AppResult<Note> {
    let note = db.create_note(&content_md)?;
    emit_notes_changed(&app, "created", Some(note.id.clone()), None);
    Ok(note)
}

#[tauri::command]
pub fn get_note(db: State<'_, Database>, note_id: String) -> AppResult<Note> {
    db.get_note(&note_id)
}

#[tauri::command]
pub fn update_note(
    app: AppHandle,
    window: WebviewWindow,
    db: State<'_, Database>,
    note_id: String,
    content_md: String,
    expected_content_hash: String,
) -> AppResult<Note> {
    let note = db.update_note_if_current(&note_id, &content_md, &expected_content_hash)?;
    emit_notes_changed(&app, "updated", Some(note.id.clone()), Some(window.label()));
    Ok(note)
}

#[tauri::command]
pub fn list_notes(
    db: State<'_, Database>,
    filter: NoteFilter,
    after: Option<NoteCursor>,
) -> AppResult<Vec<NoteSummary>> {
    db.list_page(&filter, after.as_ref(), 61)
}

#[tauri::command]
pub fn get_sidebar_counts(db: State<'_, Database>) -> AppResult<SidebarCounts> {
    db.get_sidebar_counts()
}

#[tauri::command]
pub fn toggle_pin_note(
    app: AppHandle,
    db: State<'_, Database>,
    note_id: String,
) -> AppResult<Note> {
    let note = db.toggle_pin_note(&note_id, None)?;
    emit_notes_changed(&app, "updated", Some(note.id.clone()), None);
    Ok(note)
}

#[tauri::command]
pub fn soft_delete_note(app: AppHandle, db: State<'_, Database>, note_id: String) -> AppResult<()> {
    db.soft_delete_note(&note_id)?;
    emit_notes_changed(&app, "deleted", Some(note_id), None);
    Ok(())
}

#[tauri::command]
pub fn restore_note(app: AppHandle, db: State<'_, Database>, note_id: String) -> AppResult<Note> {
    let note = db.restore_note(&note_id)?;
    emit_notes_changed(&app, "restored", Some(note.id.clone()), None);
    Ok(note)
}

#[tauri::command]
pub fn permanent_delete_note(
    app: AppHandle,
    db: State<'_, Database>,
    note_id: String,
) -> AppResult<()> {
    db.permanent_delete_note(&note_id)?;
    emit_notes_changed(&app, "purged", Some(note_id), None);
    Ok(())
}

#[tauri::command]
pub fn empty_trash(app: AppHandle, db: State<'_, Database>) -> AppResult<usize> {
    let count = db.empty_trash()?;
    emit_notes_changed(&app, "purged", None, None);
    Ok(count)
}

#[tauri::command]
pub fn search_notes(
    db: State<'_, Database>,
    query: String,
    limit: Option<usize>,
) -> AppResult<Vec<SearchResult>> {
    db.search_notes(&query, limit.unwrap_or(40))
}

#[tauri::command]
pub fn list_tags_with_counts(db: State<'_, Database>) -> AppResult<Vec<TagCount>> {
    db.list_tags_with_counts()
}

#[tauri::command]
pub fn rename_tag(
    app: AppHandle,
    db: State<'_, Database>,
    old_name: String,
    new_name: String,
) -> AppResult<usize> {
    let count = db.rename_tag(&old_name, &new_name)?;
    emit_notes_changed(&app, "tags_renamed", None, None);
    Ok(count)
}

#[tauri::command]
pub fn list_note_revisions(
    db: State<'_, Database>,
    note_id: String,
) -> AppResult<Vec<NoteRevision>> {
    db.revisions(&note_id, false)
}

#[tauri::command]
pub fn get_revision_content(
    db: State<'_, Database>,
    note_id: String,
    revision_id: i64,
) -> AppResult<String> {
    db.revision_content(&note_id, revision_id)
}

#[tauri::command]
pub fn restore_note_revision(
    app: AppHandle,
    window: WebviewWindow,
    db: State<'_, Database>,
    note_id: String,
    revision_id: i64,
    expected_content_hash: String,
) -> AppResult<Note> {
    let note = db.restore_revision_if_current(&note_id, revision_id, &expected_content_hash)?;
    emit_notes_changed(&app, "updated", Some(note.id.clone()), Some(window.label()));
    Ok(note)
}

#[tauri::command]
pub fn save_image_attachment(
    db: State<'_, Database>,
    bytes: Vec<u8>,
    mime_type: String,
) -> AppResult<AttachmentInfo> {
    db.save_image_attachment(&bytes, &mime_type)
}

#[tauri::command]
pub fn read_attachment_data_url(db: State<'_, Database>, filename: String) -> AppResult<String> {
    db.read_attachment_data_url(&filename)
}

#[tauri::command]
pub fn get_settings(db: State<'_, Database>) -> AppResult<AppSettings> {
    db.get_settings()
}

#[tauri::command]
pub fn update_settings(
    app: AppHandle,
    db: State<'_, Database>,
    settings: AppSettings,
) -> AppResult<AppSettings> {
    let prev = db.get_settings()?;

    if prev.quick_capture_shortcut != settings.quick_capture_shortcut
        || prev.main_window_shortcut != settings.main_window_shortcut
    {
        if let Err(err) = windows::register_global_shortcuts(
            &app,
            &settings.quick_capture_shortcut,
            &settings.main_window_shortcut,
        ) {
            // Rollback to previously active global shortcuts so hotkeys are never left unregistered
            let _ = windows::register_global_shortcuts(
                &app,
                &prev.quick_capture_shortcut,
                &prev.main_window_shortcut,
            );
            return Err(err);
        }
    }

    if prev.autostart != settings.autostart {
        let autolaunch = app.autolaunch();
        let res = if settings.autostart {
            autolaunch.enable()
        } else {
            autolaunch.disable()
        };
        if let Err(e) = res {
            let _ = windows::register_global_shortcuts(
                &app,
                &prev.quick_capture_shortcut,
                &prev.main_window_shortcut,
            );
            return Err(AppError::Runtime(e.to_string()));
        }
    }

    let saved = db.update_settings(&settings)?;
    let _ = app.emit("fleeting://settings-changed", &saved);
    Ok(saved)
}

#[tauri::command]
pub fn commit_quick_capture(
    window: WebviewWindow,
    app: AppHandle,
    db: State<'_, Database>,
    request_id: String,
    content: String,
    target: Option<crate::db::notes::CaptureTarget>,
) -> AppResult<String> {
    if window.label() != "quick" {
        return Err(AppError::InvalidInput("Capture window required".into()));
    }
    let id = db.capture(&request_id, &content, target)?;
    emit_notes_changed(&app, "created", Some(id.clone()), Some("quick"));
    Ok(id)
}

#[derive(serde::Serialize)]
pub struct NoteReference {
    id: String,
    title: String,
    hash: String,
    tasks: Vec<String>,
}

fn references(db: &Database, target: Option<String>, offset: u32) -> AppResult<Vec<NoteReference>> {
    let conn = db.conn.lock().unwrap();
    let mut stmt = conn.prepare(
        "SELECT id,title,content_hash,content_md FROM notes WHERE deleted_at IS NULL AND
         ((?1 IS NULL AND todo_total>todo_done) OR (?1 IS NOT NULL AND id<>?1 AND instr(content_md,'](./note-' || ?1 || '.md)')>0))
         ORDER BY updated_at DESC,id DESC")?;
    let mut rows = stmt.query([&target])?;
    let mut remaining = offset;
    let mut result = Vec::new();
    while let Some(row) = rows.next()? {
        let content = row.get::<_, String>(3)?;
        if target.as_ref().is_some_and(|id| {
            !crate::parser::note_links(&content)
                .iter()
                .any(|r| &content[r.clone()] == id)
        }) {
            continue;
        }
        if remaining > 0 {
            remaining -= 1;
            continue;
        }
        let tasks = if target.is_none() {
            crate::parser::open_tasks(&content)
        } else {
            Vec::new()
        };
        result.push(NoteReference {
            id: row.get(0)?,
            title: row.get(1)?,
            hash: row.get(2)?,
            tasks,
        });
        if result.len() == 51 {
            break;
        }
    }
    Ok(result)
}

#[cfg(test)]
mod reference_tests {
    use super::*;

    #[test]
    fn tasks_and_backlinks_skip_examples_done_items_and_trash() {
        let folder = tempfile::tempdir().unwrap();
        let db = Database::open_in_memory(folder.path().into()).unwrap();
        let target = db.create_note("target").unwrap();
        let link = format!("[target](./note-{}.md)", target.id);
        db.create_note(&format!("~~~md\n{link}\n- [ ] fake\n~~~"))
            .unwrap();
        db.create_note(&format!("`{link}`")).unwrap();
        let source = db
            .create_note(&format!("{link}\n- [ ] alpha\n- [x] done\n- [ ] alpha"))
            .unwrap();
        let tasks = references(&db, None, 0).unwrap();
        assert_eq!(tasks.len(), 1);
        assert_eq!(tasks[0].tasks, ["alpha", "alpha"]);
        assert_eq!(
            references(&db, Some(target.id.clone()), 0).unwrap().len(),
            1
        );
        assert!(references(&db, None, 1).unwrap().is_empty());
        db.soft_delete_note(&source.id).unwrap();
        assert!(references(&db, None, 0).unwrap().is_empty());
        assert!(references(&db, Some(target.id), 0).unwrap().is_empty());
    }
}

#[tauri::command]
pub async fn note_references(
    app: AppHandle,
    target: Option<String>,
    offset: u32,
) -> AppResult<Vec<NoteReference>> {
    tauri::async_runtime::spawn_blocking(move || {
        references(&app.state::<Database>(), target, offset)
    })
    .await
    .map_err(|e| AppError::Runtime(e.to_string()))?
}

#[tauri::command]
pub fn save_original_image(
    db: State<'_, Database>,
    filename: String,
    dest: PathBuf,
) -> AppResult<()> {
    let src = db.get_attachment_file_path(&filename)?;
    if !filename.split_once('.').is_some_and(|(stem, ext)| {
        stem.len() == 16
            && stem.bytes().all(|c| c.is_ascii_hexdigit())
            && crate::attachments::mime_for_extension(ext).starts_with("image/")
    }) {
        return Err(AppError::InvalidInput("Invalid image name".into()));
    }
    if dest.extension() != src.extension() || !std::fs::symlink_metadata(&src)?.is_file() {
        return Err(AppError::InvalidInput("Invalid image destination".into()));
    }
    let mut file = std::fs::File::create_new(dest)?;
    std::io::copy(&mut std::fs::File::open(src)?, &mut file)?;
    Ok(())
}

#[tauri::command]
pub fn get_draft(db: State<'_, Database>) -> AppResult<String> {
    db.get_draft()
}

#[tauri::command]
pub fn save_draft(db: State<'_, Database>, content: String) -> AppResult<()> {
    db.save_draft(&content)
}

#[tauri::command]
pub fn toggle_quick_capture(app: AppHandle) -> AppResult<()> {
    windows::toggle_quick_capture(&app)
}

#[tauri::command]
pub fn hide_quick_capture(app: AppHandle) -> AppResult<()> {
    windows::hide_quick_capture(&app)
}

#[tauri::command]
pub fn toggle_main_window(app: AppHandle) -> AppResult<()> {
    windows::toggle_main_window(&app)
}

#[tauri::command]
pub fn open_main_window(app: AppHandle, note_id: Option<String>) -> AppResult<()> {
    windows::show_main_window(&app, note_id)
}

#[tauri::command]
pub fn open_pinned_note(app: AppHandle, note_id: String) -> AppResult<()> {
    windows::open_pinned_note_window(&app, &note_id)
}

#[tauri::command]
pub fn close_pinned_note(window: WebviewWindow, app: AppHandle, note_id: String) -> AppResult<()> {
    if window.label() != format!("pin-{note_id}") {
        return Err(AppError::InvalidInput("Wrong window".into()));
    }
    windows::close_pinned_note_window(&app, &note_id)
}

#[tauri::command]
pub fn export_note_markdown(
    db: State<'_, Database>,
    note_id: String,
    dest_path: String,
) -> AppResult<ExportResult> {
    db.export_note_markdown(&note_id, &PathBuf::from(dest_path))
}

#[tauri::command]
pub async fn export_all_markdown_zip(app: AppHandle, dest_path: String) -> AppResult<ExportResult> {
    let barrier = crate::updater::SaveBarrier::begin(&app)
        .await
        .map_err(|e| AppError::Runtime(e.into()))?;
    barrier
        .wait()
        .await
        .map_err(|e| AppError::Runtime(e.into()))?;
    tauri::async_runtime::spawn_blocking(move || {
        let _barrier = barrier;
        app.state::<Database>()
            .export_all_markdown_zip(&PathBuf::from(dest_path))
    })
    .await
    .map_err(|e| AppError::Runtime(e.to_string()))?
}

#[tauri::command]
pub fn import_markdown_files(
    app: AppHandle,
    db: State<'_, Database>,
    paths: Vec<String>,
) -> AppResult<ImportResult> {
    let pb: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
    let result = db.import_markdown_paths(&pb)?;
    if result.imported_count > 0 {
        emit_notes_changed(&app, "imported", result.note_ids.first().cloned(), None);
    }
    Ok(result)
}

#[tauri::command]
pub fn open_data_folder(db: State<'_, Database>) -> AppResult<()> {
    let dir = &db.data_dir;
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(dir)
            .spawn()
            .map_err(|e| AppError::Runtime(e.to_string()))?;
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(dir)
            .spawn()
            .map_err(|e| AppError::Runtime(e.to_string()))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| AppError::Runtime(e.to_string()))?;
    }
    Ok(())
}
