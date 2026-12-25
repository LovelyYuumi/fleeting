use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::PinnedWindowState;
use crate::updater::{UpdateState, UPDATE_PENDING_EDITS};
#[cfg(target_os = "macos")]
use std::sync::atomic::{AtomicI32, Ordering};
use tauri::{AppHandle, Emitter, LogicalPosition, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

#[cfg(target_os = "macos")]
static PREVIOUS_APP_PID: AtomicI32 = AtomicI32::new(0);

#[cfg(target_os = "macos")]
fn capture_previous_app() {
    use objc2_app_kit::NSWorkspace;
    let self_pid = std::process::id() as i32;
    let workspace = NSWorkspace::sharedWorkspace();
    if let Some(app) = workspace.frontmostApplication() {
        let pid = app.processIdentifier();
        if pid > 0 && pid != self_pid {
            PREVIOUS_APP_PID.store(pid, Ordering::SeqCst);
        }
    }
}

#[cfg(target_os = "macos")]
fn restore_previous_app() {
    use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication};
    let pid = PREVIOUS_APP_PID.swap(0, Ordering::SeqCst);
    let self_pid = std::process::id() as i32;
    if pid > 0 && pid != self_pid {
        if let Some(app) = NSRunningApplication::runningApplicationWithProcessIdentifier(pid) {
            let _ = app.activateWithOptions(NSApplicationActivationOptions::empty());
        }
    }
}

fn position_quick_capture(win: &WebviewWindow) {
    let win_size = match win.outer_size() {
        Ok(s) => s,
        Err(_) => {
            let _ = win.center();
            return;
        }
    };
    let target_monitor = win
        .cursor_position()
        .ok()
        .and_then(|cursor| {
            win.available_monitors().ok().and_then(|monitors| {
                monitors.into_iter().find(|m| {
                    let pos = m.position();
                    let size = m.size();
                    cursor.x >= pos.x as f64
                        && cursor.x < (pos.x + size.width as i32) as f64
                        && cursor.y >= pos.y as f64
                        && cursor.y < (pos.y + size.height as i32) as f64
                })
            })
        })
        .or_else(|| win.primary_monitor().ok().flatten());

    let Some(monitor) = target_monitor else {
        let _ = win.center();
        return;
    };

    let area = monitor.work_area();
    let max_x = area.position.x + area.size.width as i32 - win_size.width as i32;
    let max_y = area.position.y + area.size.height as i32 - win_size.height as i32;
    let x = area.position.x + (area.size.width as i32 - win_size.width as i32) / 2;
    let y = area.position.y + ((area.size.height as f64 * 0.24) as i32);
    let clamped_x = x.clamp(area.position.x, max_x.max(area.position.x));
    let clamped_y = y.clamp(area.position.y, max_y.max(area.position.y));
    let _ = win.set_position(PhysicalPosition::new(clamped_x, clamped_y));
}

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
        #[cfg(target_os = "macos")]
        capture_previous_app();
        position_quick_capture(&win);
        win.show().map_err(|e| AppError::Runtime(e.to_string()))?;
        let _ = win.set_focus();
        let _ = app.emit_to("quick", "fleeting://window-visibility", true);
        let _ = app.emit_to("quick", "fleeting://quick-capture-opened", ());
    }
    Ok(())
}

pub fn hide_quick_capture(app: &AppHandle, restore_focus: bool) -> AppResult<()> {
    if let Some(win) = app.get_webview_window("quick") {
        win.hide().map_err(|e| AppError::Runtime(e.to_string()))?;
        let _ = app.emit_to("quick", "fleeting://window-visibility", false);
        #[cfg(target_os = "macos")]
        if restore_focus {
            restore_previous_app();
        } else {
            PREVIOUS_APP_PID.store(0, Ordering::SeqCst);
        }
        #[cfg(not(target_os = "macos"))]
        let _ = restore_focus;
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
        let _ = app.emit_to("main", "fleeting://window-visibility", false);
    } else {
        let _ = win.unminimize();
        win.show().map_err(|e| AppError::Runtime(e.to_string()))?;
        let _ = win.set_focus();
        let _ = app.emit_to("main", "fleeting://window-visibility", true);
    }
    Ok(())
}

pub fn show_main_window(app: &AppHandle, note_id: Option<String>) -> AppResult<()> {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        win.show().map_err(|e| AppError::Runtime(e.to_string()))?;
        let _ = win.set_focus();
        let _ = app.emit_to("main", "fleeting://window-visibility", true);
        if let Some(id) = note_id {
            let _ = app.emit_to("main", "fleeting://select-note", id);
        }
    }
    Ok(())
}

pub fn save_pin_geometry(app: &AppHandle, win: &tauri::Window, note_id: &str) {
    let Ok(scale) = win.scale_factor() else {
        return;
    };
    let (Ok(pos), Ok(size)) = (win.outer_position(), win.inner_size()) else {
        return;
    };
    let db = app.state::<Database>();
    let existing_opacity = db
        .get_pinned_window_state(note_id)
        .ok()
        .flatten()
        .map(|s| s.opacity)
        .unwrap_or(100);
    let state = PinnedWindowState {
        x: (pos.x as f64 / scale).round() as i32,
        y: (pos.y as f64 / scale).round() as i32,
        width: (size.width as f64 / scale).round().max(260.0) as u32,
        height: (size.height as f64 / scale).round().max(220.0) as u32,
        opacity: existing_opacity,
    };
    let _ = db.save_pinned_window_state(note_id, &state);
}

fn is_position_on_any_monitor(app: &AppHandle, x: i32, y: i32) -> bool {
    let Ok(monitors) = app.available_monitors() else {
        return false;
    };
    monitors.into_iter().any(|m| {
        let scale = m.scale_factor();
        let area = m.work_area();
        let left = (area.position.x as f64 / scale) as i32;
        let top = (area.position.y as f64 / scale) as i32;
        let right = left + (area.size.width as f64 / scale) as i32;
        let bottom = top + (area.size.height as f64 / scale) as i32;
        x >= left - 40 && x < right - 60 && y >= top - 20 && y < bottom - 60
    })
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

    let db = app.state::<Database>();
    let saved = db
        .get_pinned_window_state_exact(note_id)
        .ok()
        .flatten()
        .map(|s| (s, false))
        .or_else(|| {
            db.get_pinned_window_state("_last")
                .ok()
                .flatten()
                .map(|s| (s, true))
        });

    let (width, height, restored_pos) = match saved {
        Some((s, offset)) => {
            let x = if offset { s.x + 24 } else { s.x };
            let y = if offset { s.y + 24 } else { s.y };
            let pos = is_position_on_any_monitor(app, x, y).then_some((x, y));
            (s.width.max(260) as f64, s.height.max(220) as f64, pos)
        }
        None => (350.0, 400.0, None),
    };

    let url = WebviewUrl::App(format!("index.html?window=pin&noteId={}", note_id).into());
    let mut builder = WebviewWindowBuilder::new(app, &label, url)
        .title("Fleeting Pin")
        .inner_size(width, height)
        .min_inner_size(260.0, 220.0)
        .decorations(false)
        .always_on_top(true)
        .resizable(true)
        .shadow(true);
    builder = if restored_pos.is_some() {
        builder
    } else {
        builder.center()
    };
    let win = builder
        .build()
        .map_err(|e| AppError::Runtime(e.to_string()))?;
    if let Some((x, y)) = restored_pos {
        let _ = win.set_position(LogicalPosition::new(x as f64, y as f64));
    }

    Ok(())
}

pub fn close_pinned_note_window(app: &AppHandle, note_id: &str) -> AppResult<()> {
    let update = app.state::<UpdateState>();
    let _operation = update
        .begin_pin_operation()
        .ok_or_else(|| AppError::Runtime(UPDATE_PENDING_EDITS.into()))?;
    let label = format!("pin-{}", note_id);
    if let Some(win) = app.get_webview_window(&label) {
        save_pin_geometry(app, &win.as_ref().window(), note_id);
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
