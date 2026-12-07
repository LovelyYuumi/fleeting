# Fleeting (闪念)

![Version](https://img.shields.io/badge/version-v0.1.0-c85a32?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-6b645b?style=flat-square)
![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows-23201c?style=flat-square)

[简体中文](./README.zh-CN.md) | English | [Changelog](./CHANGELOG.md) | [Architecture Blueprint](./docs/BLUEPRINT.md)

A fast, warm, open-source desktop quick-capture and lightweight Markdown note-taking app built for **macOS** and **Windows**.

Capture fleeting thoughts in under half a second from anywhere on your desktop—without folders getting in your way—then organize, search, and refine them in a calm warm-paper workspace.

---

## Highlights

- **Instant Global Quick Capture**: Press `⌃⌥N` (macOS) / `Ctrl+Alt+N` (Windows) anywhere to summon a frameless floating capture card. Type, paste screenshots, press `⌘↵` / `Ctrl+Enter` to save & hide—unsaved input is automatically persisted as a draft.
- **Global Toggle for Main Workspace**: Press `⌃⌥M` / `Ctrl+Alt+M` to summon or hide the main window back to the system tray. Both global shortcuts are customizable in Settings.
- **Warm Editorial Workspace**: A refined three-pane layout (Views & Nested `#Tags` · Timeline Stream · Real-Time Markdown Editor) plus a collapsible Right Inspector (Outline, Version Snapshots, Note Info), with automatic Warm Paper / Warm Charcoal themes.
- **Keyboard-First Controls**:
  - Toggle Left Sidebar: `⌘B` / `Ctrl+B`
  - Toggle Right Inspector: `⌥⌘B` / `Ctrl+Alt+B`
  - Toggle Note List: `⌘⇧L` / `Ctrl+Shift+L`
  - Focus / Zen Mode: `⌘\` / `Ctrl+\`
  - Command Palette: `⌘K` / `Ctrl+K`
  - Shortcuts Cheat Sheet: `⌘/` / `Ctrl+/`
- **Pin Any Note to Desktop**: Pop any note out into an always-on-top mini window (`⌥⌘P` / `Ctrl+Alt+P`) with adjustable opacity and live two-way sync.
- **Real-Time Markdown & Images**: Powered by Tiptap + standard Markdown storage, interactive `- [ ]` task lists, nested `#work/ideas` tag autocomplete, and direct clipboard screenshot paste.
- **Local-First SQLite + CJK Full-Text Search**: Atomic WAL-mode SQLite database with custom CJK-aware FTS5 indexing for millisecond single-character Chinese and prefix English search. Export single `.md` notes or a full `.zip` backup (including attachments) anytime, and import existing Markdown files.
- **Lightweight & Native**: Built with **Tauri 2 (Rust)** + **React 19 / TypeScript** for low memory footprint (~40 MB resident in tray) and tiny installers.

---

## Keyboard Shortcuts

| Action | macOS | Windows |
| :--- | :--- | :--- |
| Toggle Quick Capture | `⌃ ⌥ N` | `Ctrl + Alt + N` |
| Toggle Main Window | `⌃ ⌥ M` | `Ctrl + Alt + M` |
| Toggle Left Sidebar | `⌘ B` | `Ctrl + B` |
| Toggle Right Inspector | `⌥ ⌘ B` | `Ctrl + Alt + B` |
| Toggle Note List | `⌘ ⇧ L` | `Ctrl + Shift + L` |
| Focus / Zen Mode | `⌘ \` | `Ctrl + \` |
| Command Palette | `⌘ K` | `Ctrl + K` |
| New Note | `⌘ N` | `Ctrl + N` |
| Pin to Desktop | `⌥ ⌘ P` | `Ctrl + Alt + P` |
| Bold (Editor) | `⌘ ⇧ B` | `Ctrl + Shift + B` |
| Shortcuts Cheat Sheet | `⌘ /` | `Ctrl + /` |

---

## Development

### Prerequisites

- **Node.js** 20+ & **pnpm** 10+
- **Rust** 1.80+ (`rustup`)
- Platform prerequisites for [Tauri 2](https://v2.tauri.app/start/prerequisites/) (Xcode Command Line Tools on macOS; Visual Studio C++ Build Tools & WebView2 on Windows)

### Commands

```bash
# Install frontend dependencies
pnpm install

# Launch desktop app in dev mode
pnpm tauri dev

# Run frontend typecheck & unit tests
pnpm typecheck
pnpm test

# Run Rust backend unit tests
cd src-tauri && cargo test

# Build production installer (.dmg on macOS / .msi & .exe on Windows)
pnpm tauri build
```

---

## Architecture

- **Frontend (`src/`)**: React 19, TypeScript, Tailwind CSS v4, Zustand, Tiptap 3 (`@tiptap/markdown`), Lucide Icons, bilingual i18n (`zh-CN` / `en-US`).
- **Backend (`src-tauri/`)**: Tauri 2, Rust, `rusqlite` (bundled SQLite with WAL + FTS5), `tauri-plugin-global-shortcut`, `tauri-plugin-autostart`, `tauri-plugin-single-instance`, `tauri-plugin-dialog`.

---

## License

[MIT](./LICENSE)
