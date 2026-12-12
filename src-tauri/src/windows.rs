use crate::error::{AppError, AppResult};
use crate::updater::{UpdateState, UPDATE_PENDING_EDITS};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub fn toggle_quick_capture(app: &AppHandle) -> AppResult<()> {
    let Some(win) = app.get_webview_window("quick") else {
        return Err(AppError::Runtime("Quick capture window not found".into()));
    };

    let visible = win.is_visible().unwrap_or(false);
    let focused = win.is_focused().unwrap_or(false);

    if visible && focused {
        app.emit_to("quick", "fleeting://request-close", ())
            .map_err(|e| AppError::Runtime(e.to_string()))?;
    } else {
        let _ = win.center();
        win.show().map_err(|e| AppError::Runtime(e.to_string()))?;
        let _ = win.set_focus();
        let _ = app.emit_to("quick", "fleeting://quick-capture-opened", ());
    }
    Ok(())
}

pub fn hide_quick_capture(app: &AppHandle) -> AppResult<()> {
    if let Some(win) = app.get_webview_window("quick") {
        win.hide().map_err(|e| AppError::Runtime(e.to_string()))?;
    }
    Ok(())
}

pub fn toggle_main_window(app: &AppHandle) -> AppResult<()> {
    let Some(win) = app.get_webview_window("main") else {
        return Err(AppError::Runtime("Main window not found".into()));
    };

    let visible = win.is_visible().unwrap_or(false);
    let focused = win.is_focused().unwrap_or(false);
    let minimized = win.is_minimized().unwrap_or(false);

    if visible && focused && !minimized {
        win.hide().map_err(|e| AppError::Runtime(e.to_string()))?;
    } else {
        let _ = win.unminimize();
        win.show().map_err(|e| AppError::Runtime(e.to_string()))?;
        let _ = win.set_focus();
    }
    Ok(())
}

pub fn show_main_window(app: &AppHandle, note_id: Option<String>) -> AppResult<()> {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        win.show().map_err(|e| AppError::Runtime(e.to_string()))?;
        let _ = win.set_focus();
        if let Some(id) = note_id {
            let _ = app.emit_to("main", "fleeting://select-note", id);
        }
    }
    Ok(())
}

pub fn open_pinned_note_window(app: &AppHandle, note_id: &str) -> AppResult<()> {
    let update = app.state::<UpdateState>();
    let _operation = update
        .begin_pin_operation()
        .ok_or_else(|| AppError::Runtime(UPDATE_PENDING_EDITS.into()))?;
    let label = format!("pin-{}", note_id);
    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.unminimize();
        existing
            .show()
            .map_err(|e| AppError::Runtime(e.to_string()))?;
        let _ = existing.set_focus();
        return Ok(());
    }

    let url = WebviewUrl::App(format!("index.html?window=pin&noteId={}", note_id).into());
    WebviewWindowBuilder::new(app, &label, url)
        .title("Fleeting Pin")
        .inner_size(350.0, 400.0)
        .min_inner_size(260.0, 220.0)
        .decorations(false)
        .always_on_top(true)
        .resizable(true)
        .shadow(true)
        .center()
        .build()
        .map_err(|e| AppError::Runtime(e.to_string()))?;

    Ok(())
}

pub fn close_pinned_note_window(app: &AppHandle, note_id: &str) -> AppResult<()> {
    let update = app.state::<UpdateState>();
    let _operation = update
        .begin_pin_operation()
        .ok_or_else(|| AppError::Runtime(UPDATE_PENDING_EDITS.into()))?;
    let label = format!("pin-{}", note_id);
    if let Some(win) = app.get_webview_window(&label) {
        win.destroy()
            .map_err(|e| AppError::Runtime(e.to_string()))?;
    }
    Ok(())
}

pub fn register_global_shortcuts(
    app: &AppHandle,
    quick_shortcut: &str,
    main_shortcut: &str,
) -> AppResult<()> {
    if !quick_shortcut.trim().is_empty()
        && !main_shortcut.trim().is_empty()
        && quick_shortcut.trim().parse::<Shortcut>().ok()
            == main_shortcut.trim().parse::<Shortcut>().ok()
    {
        return Err(AppError::InvalidInput("Duplicate shortcuts".into()));
    }
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();

    let quick_trimmed = quick_shortcut.trim();
    if !quick_trimmed.is_empty() {
        let parsed: Shortcut = quick_trimmed
            .parse()
            .map_err(|e| AppError::InvalidInput(format!("Invalid quick shortcut: {:?}", e)))?;
        gs.on_shortcut(parsed, |app_handle, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                let _ = toggle_quick_capture(app_handle);
            }
        })
        .map_err(|e| AppError::Runtime(format!("Failed to register quick shortcut: {}", e)))?;
    }

    let main_trimmed = main_shortcut.trim();
    if !main_trimmed.is_empty() && main_trimmed != quick_trimmed {
        let parsed: Shortcut = main_trimmed
            .parse()
            .map_err(|e| AppError::InvalidInput(format!("Invalid main shortcut: {:?}", e)))?;
        gs.on_shortcut(parsed, |app_handle, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                let _ = toggle_main_window(app_handle);
            }
        })
        .map_err(|e| AppError::Runtime(format!("Failed to register main shortcut: {}", e)))?;
    }

    Ok(())
}
