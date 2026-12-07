# AGENTS.md

Engineering guidelines and project conventions for AI coding agents and contributors working on **Fleeting**.

## Project Overview

**Fleeting（闪念）** is an open-source, cross-platform (**macOS & Windows**) quick-capture and lightweight Markdown note-taking desktop app built with:
- **Backend**: Rust + Tauri 2 (`src-tauri/src/`), `rusqlite` (bundled SQLite with WAL + FTS5), `tauri-plugin-global-shortcut`, `tauri-plugin-autostart`, `tauri-plugin-single-instance`, `tauri-plugin-dialog`.
- **Frontend**: React 19 + TypeScript + Vite + Tailwind CSS v4 + Zustand + Tiptap 3 (`@tiptap/markdown`) + Lucide Icons (`src/`).
- **Design Blueprint**: See [docs/BLUEPRINT.md](./docs/BLUEPRINT.md) for the full product and technical architecture.

## Directory Map

- `src/windows/` — Three window entrypoints (`MainWindow.tsx`, `QuickCaptureWindow.tsx`, `PinnedNoteWindow.tsx`), routed by `?window=` in `src/main.tsx`.
- `src/components/` — Modular UI (`editor/`, `sidebar/`, `note-list/`, `inspector/`, `command-palette/`, `settings/`, `shortcuts/`).
- `src/stores/` — Zustand state (`useNotesStore.ts`, `useSettingsStore.ts`).
- `src/lib/` — Typed Tauri IPC (`tauri.ts`), platform shortcut helpers (`platform.ts`), nested tag tree (`tagTree.ts`), heading outline (`outline.ts`), native `<dialog>` helper (`dialogDismiss.ts`).
- `src/i18n/` — Bilingual dictionaries (`zh-CN.json`, `en-US.json`).
- `src/styles/` — Warm-paper/charcoal design tokens (`tokens.css`) and editor typography (`editor.css`).
- `src-tauri/src/` — Rust core (`lib.rs`, `commands.rs`, `windows.rs`, `models.rs`, `error.rs`, `parser.rs`, `attachments.rs`, `port.rs`, `db/`).

## Core Architectural Invariants (Do Not Break)

1. **Single Source of Truth in Rust**:
   - Title extraction, `#tag` parsing (including nested `#a/b`), task list counts, word counts, and CJK FTS5 tokenization are computed in `src-tauri/src/parser.rs` on every save. Do not duplicate or diverge persistence rules in the frontend.
   - SQLite runs in WAL mode with `foreign_keys = ON`. Always use parameterized queries.
   - Keep `sync_version`, `content_hash`, `created_at`, `updated_at`, and `deleted_at` intact to preserve future sync compatibility.

2. **Portable Markdown & Image Assets**:
   - Database `content_md` must always store clean standard Markdown with `fleeting-asset://<filename>` image URIs.
   - Use `hydrateMarkdownAssets` / `dehydrateMarkdownAssets` in `src/lib/tauri.ts` at the editor load/save boundary.

3. **Keyboard Shortcut Conventions**:
   - Global defaults: Quick Capture = `Control+Alt+N` (`⌃⌥N` / `Ctrl+Alt+N`), Main Window = `Control+Alt+M` (`⌃⌥M` / `Ctrl+Alt+M`).
   - Pane toggles: Left Sidebar = `Cmd/Ctrl+B`, Right Inspector = `Opt+Cmd+B` / `Ctrl+Alt+B`, Note List = `Cmd/Ctrl+Shift+L`, Focus Mode = `Cmd/Ctrl+\`.
   - Because `Cmd/Ctrl+B` toggles the Left Sidebar, editor Bold intentionally binds `Cmd/Ctrl+Shift+B` (plus live `**text**` Markdown input). Do not rebind `Mod-b` inside Tiptap.

4. **UI & Modern Web Standards**:
   - Theme switching uses `<meta name="color-scheme">` + CSS `light-dark()` tokens in `src/styles/tokens.css` (do not introduce JS-only `.dark` class branching).
   - Modals (Command Palette, Settings, Shortcuts, Lightbox) use native `<dialog>` via `useModalDialog` (`showModal()`, `closedby="any"` + pointer bounding-rect fallback for macOS WKWebView).
   - Keep UI copy synchronized in both `src/i18n/zh-CN.json` and `src/i18n/en-US.json`.
   - Maintain crisp cross-platform behavior on both macOS (`WKWebView`, Overlay title bar, template tray icon) and Windows (`WebView2`, standard tray icon).

## Verification Commands

Always run the full check suite before committing or releasing:

```bash
pnpm typecheck
pnpm test
pnpm build
cd src-tauri && cargo test && cargo clippy --all-targets -- -D warnings
```

To verify macOS app packaging locally:

```bash
pnpm tauri build --bundles app
```

## Versioning & Release Workflow

Follow Semantic Versioning (`MAJOR.MINOR.PATCH`). When preparing a new release (e.g. `0.2.0`):

1. Bump the version in **all three** manifests so they stay identical:
   - `package.json` (`"version"`)
   - `src-tauri/Cargo.toml` (`version`)
   - `src-tauri/tauri.conf.json` (`"version"`)
2. Move entries from `[Unreleased]` into a new dated section `## [X.Y.Z] - YYYY-MM-DD` in `CHANGELOG.md` and update comparison links at the bottom.
3. Run the full verification suite above (`pnpm typecheck`, `pnpm test`, `pnpm build`, `cargo test`, `cargo clippy --all-targets -- -D warnings`).
4. Commit and push an annotated git tag:
   ```bash
   git add -A
   git commit -m "chore(release): vX.Y.Z"
   git tag -a vX.Y.Z -m "Release vX.Y.Z"
   git push origin main --tags
   ```
   Pushing a `v*` tag triggers `.github/workflows/release.yml` to build and publish macOS (`.dmg`) and Windows (`.msi` / `.exe`) draft release artifacts on GitHub.
