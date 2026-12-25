mod attachments;
mod backup;
mod commands;
mod db;
mod error;
mod models;
mod ocr;
mod parser;
mod port;
mod updater;
mod windows;

use crate::db::Database;
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, RunEvent, WindowEvent, RESTART_EXIT_CODE};
use tauri_plugin_autostart::MacosLauncher;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--hidden"]),
        ))
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let _ = windows::show_main_window(app, None);
        }))
        .setup(|app| {
            updater::init(app.handle())?;
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("Failed to resolve app data directory");
            let database =
                Database::open(data_dir).expect("Failed to initialize Fleeting database");
            let settings = database.get_settings().unwrap_or_default();
            app.manage(database);

            #[cfg(target_os = "macos")]
            {
                // AppKit's built-in Quit terminates before Tauri can await renderer saves.
                // Route the default application menu's final item through RequestExit.
                let menu = Menu::default(app.handle())?;
                if let Some(submenu) = menu.items()?.first().and_then(|item| item.as_submenu()) {
                    if let Some(last) = submenu.items()?.len().checked_sub(1) {
                        submenu.remove_at(last)?;
                    }
                    let label = if settings.language == "zh-CN" {
                        "退出 Fleeting"
                    } else {
                        "Quit Fleeting"
                    };
                    submenu.append(&MenuItem::with_id(
                        app,
                        "fleeting-quit",
                        label,
                        true,
                        Some("Cmd+Q"),
                    )?)?;
                }
                app.set_menu(menu)?;
                app.on_menu_event(|app, event| {
                    if event.id().as_ref() == "fleeting-quit" {
                        app.exit(0);
                    }
                });
            }

            // Register global shortcuts (warn instead of crashing if shortcut is occupied by another app)
            if let Err(err) = windows::register_global_shortcuts(
                app.handle(),
                &settings.quick_capture_shortcut,
                &settings.main_window_shortcut,
            ) {
                eprintln!("Global shortcut registration warning: {}", err);
            }

            // Build system tray
            let quick_item = MenuItem::with_id(
                app,
                "quick_capture",
                "Quick Capture / 悬浮速记",
                true,
                None::<&str>,
            )?;
            let open_main_item = MenuItem::with_id(
                app,
                "open_main",
                "Open Fleeting / 打开主窗口",
                true,
                None::<&str>,
            )?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit / 退出", true, None::<&str>)?;

            let tray_menu =
                Menu::with_items(app, &[&quick_item, &open_main_item, &sep, &quit_item])?;

            let tray_bytes = include_bytes!("../icons/tray-icon.png");
            let tray_icon = Image::from_bytes(tray_bytes)
                .unwrap_or_else(|_| app.default_window_icon().unwrap().clone());

            let tray_builder = TrayIconBuilder::with_id("fleeting-tray")
                .menu(&tray_menu)
                .tooltip("Fleeting")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "quick_capture" => {
                        let _ = windows::toggle_quick_capture(app);
                    }
                    "open_main" => {
                        let _ = windows::show_main_window(app, None);
                    }
                    "quit" if !app.state::<updater::UpdateState>().fenced() => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let _ = windows::toggle_quick_capture(tray.app_handle());
                    }
                });

            #[cfg(target_os = "macos")]
            let tray_builder = tray_builder.icon_templated(tray_icon);
            #[cfg(not(target_os = "macos"))]
            let tray_builder = tray_builder.icon(tray_icon);

            let _ = tray_builder.build(app)?;

            // If launched with --hidden (e.g. autostart), keep main window hidden in tray
            let args: Vec<String> = std::env::args().collect();
            if let Some(main_win) = app.get_webview_window("main") {
                #[cfg(target_os = "windows")]
                let _ = main_win.set_decorations(false);
                if args.iter().any(|a| a == "--hidden") {
                    let _ = main_win.hide();
                    let _ = tauri::Emitter::emit_to(
                        app.handle(),
                        "main",
                        "fleeting://window-visibility",
                        false,
                    );
                }
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            let update = window.try_state::<updater::UpdateState>();
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    if update.is_some_and(|state| state.fenced()) {
                        api.prevent_close();
                    } else if window.label() == "main" {
                        api.prevent_close();
                        let _ = window.hide();
                        let _ = tauri::Emitter::emit_to(
                            window,
                            "main",
                            "fleeting://window-visibility",
                            false,
                        );
                    } else if window.label() == "quick" || window.label().starts_with("pin-") {
                        if let Some(note_id) = window.label().strip_prefix("pin-") {
                            windows::save_pin_geometry(window.app_handle(), window, note_id);
                        }
                        api.prevent_close();
                        let _ = tauri::Emitter::emit_to(
                            window,
                            window.label(),
                            "fleeting://request-close",
                            (),
                        );
                    }
                }
                WindowEvent::Destroyed => {
                    if let Some(update) = update {
                        update.window_destroyed(window.label());
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_app_info,
            backup::create_backup,
            backup::restore_backup_copy,
            commands::set_onboarding_pending,
            commands::write_editor_clipboard,
            commands::create_note,
            commands::get_note,
            commands::update_note,
            commands::list_notes,
            commands::get_sidebar_counts,
            commands::toggle_pin_note,
            commands::soft_delete_note,
            commands::restore_note,
            commands::permanent_delete_note,
            commands::empty_trash,
            commands::search_notes,
            commands::list_tags_with_counts,
            commands::rename_tag,
            commands::list_note_revisions,
            commands::get_revision_content,
            commands::restore_note_revision,
            commands::save_image_attachment,
            commands::read_attachment_data_url,
            commands::scan_orphan_attachments,
            commands::cleanup_orphan_attachments,
            commands::toggle_open_task,
            commands::check_note_links,
            commands::get_workspace_prefs,
            commands::save_templates,
            commands::save_saved_filters,
            commands::save_folded_headings,
            commands::save_auto_backup_config,
            commands::save_pinned_window_state,
            commands::open_external_url,
            commands::recognize_attachment_ocr,
            commands::get_settings,
            commands::update_settings,
            commands::commit_quick_capture,
            commands::note_references,
            commands::save_original_image,
            commands::get_draft,
            commands::save_draft,
            commands::toggle_quick_capture,
            commands::hide_quick_capture,
            commands::toggle_main_window,
            commands::open_main_window,
            commands::open_pinned_note,
            commands::close_pinned_note,
            commands::export_note_markdown,
            commands::export_all_markdown_zip,
            commands::import_markdown_files,
            commands::open_data_folder,
            updater::check_app_update,
            updater::install_app_update,
            updater::confirm_update_ready,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Fleeting application")
        .run(|app, event| {
            if let RunEvent::ExitRequested { code, api, .. } = event {
                if code != Some(RESTART_EXIT_CODE)
                    && app.try_state::<updater::UpdateState>().is_some()
                    && !updater::handle_exit(app)
                {
                    api.prevent_exit();
                }
            }
        });
}
