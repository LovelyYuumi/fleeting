use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{
    AppInfo, AppSettings, AttachmentInfo, ExportResult, ImportResult, Note, NoteFilter,
    NoteRevision, NoteSummary, NotesChangedEvent, SearchResult, SidebarCounts, TagCount,
};
use crate::windows;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, State, WebviewWindow};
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
pub fn list_notes(db: State<'_, Database>, filter: NoteFilter) -> AppResult<Vec<NoteSummary>> {
    db.list_notes(&filter)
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
    db.list_revisions(&note_id)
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
pub fn cleanup_orphan_attachments(db: State<'_, Database>) -> AppResult<usize> {
    db.cleanup_orphan_attachments()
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
            // Do not fail settings save if OS rejects autostart in dev mode
            eprintln!("Autostart toggle warning: {}", e);
        }
    }

    let saved = db.update_settings(&settings)?;
    let _ = app.emit("fleeting://settings-changed", &saved);
    Ok(saved)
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
pub fn close_pinned_note(app: AppHandle, note_id: String) -> AppResult<()> {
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
pub fn export_all_markdown_zip(
    db: State<'_, Database>,
    dest_path: String,
) -> AppResult<ExportResult> {
    db.export_all_markdown_zip(&PathBuf::from(dest_path))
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
