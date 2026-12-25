# Changelog

All notable changes to **Fleeting** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.0] - 2026-12-25

闪念 0.4.0 改用 macOS Vision 与 Windows `Windows.Media.Ocr` 系统原生离线 OCR，移除 Tesseract/WASM 依赖，前端包体缩减约 8.3 MB。同时将工作区能力收拢回左栏常用筛选、待办按任务直接勾选以及右栏大纲/标注、行级差异历史与反向链接，并补齐 `[[` 双向链接、孤儿附件清理、自动备份保留策略以及编辑器与数据库并发性能优化。

### Added
- Native offline OCR via macOS Vision (`VNRecognizeTextRequest`) and Windows `Windows.Media.Ocr`, removing `tesseract.js` / WASM / language model files (~8.3 MB smaller frontend bundle).
- `note_links` index table with broken/trashed internal link visual indicators and cursor-following `[[` wikilink autocomplete.
- Inline task completion directly from the new **By Note / By Task** toggle inside the Tasks view (`content_hash` guarded transaction).
- Saved Filters in the left sidebar, Recent Notes in the empty Command Palette (`⌘K`), and right-click context menus on note cards and tags.
- Floating code-block language selector and copy button with 17 highlighted languages (adds Go, Java, C, C++, Swift, YAML, Markdown, Diff).
- Unified line-by-line LCS diff view with collapsed context inside Revision History, plus Backlinks inside Inspector Info and Callouts alongside Outline.
- Automatic backup retention rotation (manual backups untouched) and safe orphan attachment cleanup preview/GC in Settings.
- Persistent storage in SQLite for templates, saved filters, folded headings, bold highlight toggle, pane widths, auto-backup config, and pinned note geometry/opacity.
- External link `Cmd/Ctrl+Click` open in default browser and inline link action popover.
- Windows unified single title bar with native-style window controls, Quick Capture cursor-monitor positioning, gentle auto-height, macOS previous-app focus restore, and background animation pause.

### Changed
- Consolidated `WorkspaceNav` modal back into native workspace panes (Inspector **Outline / History / Info**, Sidebar Saved Filters, Tasks **By Note / By Task**, Command Palette Recent Notes) and removed duplicate Settings button from top bar.
- Pure Markdown heading semantics (removed implicit CSS enlargement of the first paragraph).
- Unified modal and dialog styling across Image Lightbox, Link picker, and Template manager; tuned callout and syntax-highlighting palettes for all four illustrated themes.
- WAL read/write SQLite connection separation, batched search tag loading, raw binary IPC image uploads, zero-remount Tiptap state switching with isolated undo history, and decoupled Quick Capture bundle.

## [0.3.1] - 2026-12-12

主窗口在前台时约每 3 分钟检查一次更新，后台约每小时一次。回到应用会按需补查。版本未变时只读取响应头，离线时暂停。仍由你决定何时下载、安装和重启。

### Changed
- Check for releases about every three minutes while the main window has focus and hourly in the background. Catch up on return, pause offline and slow down after failures.
- Reuse known release information when GitHub points to the same version. Updates still require your approval and a verified package.

### Fixed
- Apply an ad hoc signature to the entire macOS app bundle so local integrity checks cover its resources. This does not provide Apple notarization.

## [0.3.0] - 2026-12-12

闪念 0.3.0 支持把速记追加到今天或已有笔记。写作时可用 `/` 插入标注和表格，在正文旁查看大纲、历史和笔记信息。代码语言和速记保存位置菜单跟随主题，按 Esc 可单独收起菜单。

自动备份默认关闭。在「设置 → 整库备份与恢复」中选择周期和目录即可启用。备份未加密，请妥善保管。详见[写作与回顾指南](https://github.com/LovelyYuumi/fleeting/blob/v0.3.0/docs/refactor/writing-guide.md)。

### Added
- Callouts, selection tools, heading folds, slash commands, GFM tables, highlighted code, templates and offline Chinese/English image recognition.
- Find in note, note links and backlinks, reading navigation, saved filters, open-task navigation, daily and targeted capture, and opt-in scheduled backups.
- Show quick bilingual tooltips on hover and keyboard focus, with platform shortcuts and explanations for disabled editor actions.
- Blank first-run editor, untagged notes, quick capture handoff to the workspace, undo for draft clearing and moving notes to trash, and version comparison.
- Verified local library backups and recovery to a separate folder, including trash, revisions, preferences, drafts and referenced images.

### Changed
- Choose code languages and Quick Capture destinations in themed menus that open within the window. Navigate with the keyboard and press Esc to dismiss just the menu.
- Keep note details beside the editor at all supported widths, anchor note actions to the ellipsis, and show backup frequency and folder status together.
- Page note summaries, batch tag reads, defer history and Markdown serialization, and load window-specific frontend code separately.
- Adapt side panels to available writing space and improve theme contrast, keyboard access and bilingual labels.

### Fixed
- Preserve bracketed image names, nested code fences, URL delimiters and tasks inside callouts. Release the editor once a backup snapshot has been captured.
- Restore paged reading positions, keep slash input on link cancellation, and make Find respond to Escape after button clicks.
- Prevent background shortcuts during dialogs, double-counting parent tags and wildcard mismatches in symbol searches.
- Commit quick captures atomically, check window saves before normal quit and archive export, guard pending image insertion, and disable unsafe orphan cleanup.
- Rename tags in one transaction and limit Markdown image imports to the selected tree or adjacent archive assets.

## [0.2.2] - 2026-12-11

### Added
- Four animated themes: Obsidian Prism, Sakura Glass, Deep Sea Beacon, and Crimson Orbit. The sidebar theme button and Settings offer illustrated previews and a motion toggle; the themes respect the OS reduced-motion preference.
- A skippable first-run guide lets new users choose their theme first. Existing users can replay it from Settings without changing their notes or settings.
- Signed in-app updates for official macOS and Windows releases, with automatic and manual checks, opt-in installation, and an all-window save check before restart. Users of older versions need one manual upgrade to enable them.
- Copy a selection as Markdown with `Cmd/Ctrl+Shift+M` or the editor toolbar in Main and Quick Capture.

### Fixed
- Ordinary copy and cut preserve list numbering, nesting, and task status in plain and rich text. Copying in macOS dark mode no longer transfers the source text color.
- Keep unsaved edits on save failures or multi-window conflicts; support saving a copy instead of silently overwriting the original. Isolate undo history on note switches, save before restoring history, and prevent cleared Quick Capture drafts from returning.
- Respect the active view and order when searching the list, discard stale note selections, and restrict permanent deletion to notes still in Trash.
- Preserve Markdown with thematic breaks during import and fail safely when exporting notes with missing attachments. The ZIP export is labeled a Markdown archive, not a full backup.

## [0.1.2] - 2026-12-07

### Fixed
- **Inline `#tag` rendering in macOS WKWebView**: Removed `display: inline-block` from `.fleeting-tag-inline` (which caused WebKit `contenteditable` to inject `&nbsp;` and desync inline spans after tags while keeping `white-space: nowrap` for non-wrapping pills), and added a post-`compositionend` decoration refresh in `TagHighlightExtension` so `#tags` committed via Chinese/CJK IME immediately render with pill styling.
- **Tag autocomplete insertion**: Switched `applyTagSuggestion` from HTML-parsing `insertContentAt` to pure `tr.insertText` to prevent stray `&nbsp;` / HTML boundary issues.
- **Duplicate Tiptap Link extension**: Configured `link` directly inside `StarterKit` to eliminate the Tiptap 3 duplicate extension warning.

## [0.1.1] - 2026-12-07

### Added
- One-click installation scripts for macOS (`scripts/install.sh`, with automatic architecture detection, Gatekeeper quarantine cleanup, and rate-limit-free GitHub release redirect) and Windows (`scripts/install.ps1`).
- Native `<dialog>` confirmation modal (`ConfirmDialog`) for destructive Trash actions (**Empty Trash** and **Delete Permanently**), with safe `Cancel` default focus.
- Comprehensive installation and uninstall instructions in `README.md` and `README.zh-CN.md`.

### Fixed
- **Empty Trash confirmation bug**: Replaced unreliable `window.confirm()` in macOS WKWebView/Tauri with an explicit native `<dialog>` confirmation modal so Trash is never cleared before explicit user confirmation, and added confirmation protection to single-note permanent deletion.
- **Autosave & cross-window sync race**: Prevented self-echoed `fleeting://notes-changed` events from overwriting the active editor or jumping the cursor mid-typing in both `MainWindow` and `PinnedNoteWindow`.
- **Pending edit loss on fast switch**: Flushed pending debounced edits before switching notes, creating notes, exporting, deleting, or opening/closing pinned desktop windows.
- **Editor formatting shortcuts**: Fixed stale editor closure in `MarkdownEditor` so `⌘⇧T` / `Ctrl+Shift+T` (Task List), `⌥⌘C` / `Ctrl+Alt+C` (Code Block), and `⌘1/2/3` (Headings) always execute reliably.
- **IME & Escape handling**: Respected `isComposing` and event propagation so pressing `Esc` to close `#tag` autocomplete or cancel Chinese IME candidates does not hide `QuickCaptureWindow`, and pressing `Esc` while recording a global shortcut does not close `SettingsModal`.
- **Quick Capture double-submit**: Guarded `⌘↵` / `Ctrl+Enter` against duplicate note creation on rapid double press.
- **Global shortcut rollback**: Rolled back to previously active global shortcuts in Rust and restored UI settings state if registering a newly recorded shortcut fails.
- **Cross-window note reveal**: Opening a note from a Pinned window or Command Palette while filtered in Trash or a tag view now automatically reveals the note in the main list.
- **GitHub Actions CI & Release**: Specified `"packageManager": "pnpm@12.23.0"` in `package.json` and added atomic release publishing after all platform builds succeed.

## [0.1.0] - 2026-12-07

### Added
- **Multi-window desktop architecture (Tauri 2 + Rust + React 19)** supporting **macOS** and **Windows**, resident in the system tray with single-instance protection and optional launch-at-login.
- **Global Quick Capture window** (`⌃⌥N` on macOS / `Ctrl+Alt+N` on Windows) with instant toggle show/hide, `⌘↵` / `Ctrl+Enter` save-and-hide, automatic unsaved draft persistence, and direct clipboard screenshot paste.
- **Global Main Workspace toggle** (`⌃⌥M` on macOS / `Ctrl+Alt+M` on Windows), with customizable shortcut recording in Settings.
- **Warm Editorial three-pane workspace + collapsible Right Inspector**:
  - Left Sidebar (`⌘B` / `Ctrl+B`): Smart Views (All, Pinned, Tasks, Trash) with live counts, hierarchical nested `#tag` tree (`#work/ideas`) with inline rename, theme quick-toggle, and version indicator.
  - Note Stream List (`⌘⇧L` / `Ctrl+Shift+L`): Timeline cards with pin indicators, task progress badges, clickable `#tag` filters, inline list search (`⌘F`), and drag-to-resize split panes.
  - Real-time Markdown Editor (Tiptap 3 + `@tiptap/markdown`): Live headings, task checklists, quotes, code blocks, inline `#tag` highlighting & autocomplete, clipboard/drag-and-drop image attachments, and native image lightbox.
  - Right Inspector (`⌥⌘B` / `Ctrl+Alt+B`): Aligned segmented tabs for Document Outline (TOC jump), Version History snapshots with one-click restore, and Note Info.
  - Focus / Zen Mode (`⌘\` / `Ctrl+\`) to collapse all surrounding panes at once.
- **Pin Any Note to Desktop** (`⌥⌘P` / `Ctrl+Alt+P`): Detach any note into an always-on-top mini window with adjustable opacity and live two-way sync.
- **Command Palette (`⌘K` / `Ctrl+K`) & Keyboard Shortcuts Cheat Sheet (`⌘/` / `Ctrl+/`)**.
- **Local-first SQLite storage (WAL mode)** with zero-dependency CJK-aware FTS5 full-text search (single-character Chinese, multi-character phrases, and English prefix queries), soft-delete Trash, automatic debounced revision snapshots, single `.md` export, full `.zip` backup export (with attachments), and batch Markdown import.
- **Bilingual UI (i18n)** in Simplified Chinese (`zh-CN`) and English (`en-US`).
- **Open-source engineering**: MIT License, bilingual READMEs, `CONTRIBUTING.md`, `AGENTS.md`, `docs/BLUEPRINT.md`, and GitHub Actions CI & cross-platform release workflows.

[Unreleased]: https://github.com/LovelyYuumi/fleeting/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/LovelyYuumi/fleeting/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/LovelyYuumi/fleeting/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/LovelyYuumi/fleeting/compare/v0.2.2...v0.3.0
[0.2.2]: https://github.com/LovelyYuumi/fleeting/compare/v0.1.2...v0.2.2
[0.1.2]: https://github.com/LovelyYuumi/fleeting/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/LovelyYuumi/fleeting/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/LovelyYuumi/fleeting/releases/tag/v0.1.0
