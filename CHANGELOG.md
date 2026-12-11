# Changelog

All notable changes to **Fleeting** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

[Unreleased]: https://github.com/LovelyYuumi/fleeting/compare/v0.2.2...HEAD
[0.2.2]: https://github.com/LovelyYuumi/fleeting/compare/v0.1.2...v0.2.2
[0.1.2]: https://github.com/LovelyYuumi/fleeting/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/LovelyYuumi/fleeting/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/LovelyYuumi/fleeting/releases/tag/v0.1.0
