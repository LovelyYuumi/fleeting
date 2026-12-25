# Fleeting (闪念)

![Version](https://img.shields.io/badge/version-v0.4.0-c85a32?style=flat-square)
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
- **Local-First SQLite + CJK Full-Text Search**: Atomic WAL-mode SQLite database with custom CJK-aware FTS5 indexing for millisecond single-character Chinese and prefix English search.
- **Portable Markdown**: Import existing Markdown files or export individual `.md` notes with their attachments. Bulk ZIP export is a Markdown archive of active notes and their referenced attachments. It excludes version history and trash and cannot be restored directly; extract it, preserve the directory layout, and import the Markdown files.
- **Lightweight & Native**: Built with **Tauri 2 (Rust)** + **React 19 / TypeScript** for low memory footprint (~40 MB resident in tray) and tiny installers.

---

## Installation

### Option 1: One-Click Install Script (Recommended)

#### macOS (Apple Silicon & Intel)

Open **Terminal** and run:

```bash
curl -fsSL https://raw.githubusercontent.com/LovelyYuumi/fleeting/main/scripts/install.sh | bash
```

What this script does automatically:
- Detects Apple Silicon (`arm64`) or Intel (`x86_64`) and downloads the matching `.dmg` from the latest GitHub Release.
- Installs `Fleeting.app` into `/Applications` (or `~/Applications` if `/Applications` is not writable).
- Clears macOS Gatekeeper quarantine (`xattr -cr`) so you can launch immediately.

> **Install a specific version** or **upgrade**: re-run the same command anytime, or pin a version with:
> ```bash
> VERSION=v0.1.0 curl -fsSL https://raw.githubusercontent.com/LovelyYuumi/fleeting/main/scripts/install.sh | bash
> ```

#### Windows (Windows 10 / 11)

Open **PowerShell** and run:

```powershell
irm https://raw.githubusercontent.com/LovelyYuumi/fleeting/main/scripts/install.ps1 | iex
```

> **Optional flags**:
> - Silent install: `$env:FLEETING_SILENT="1"; irm https://raw.githubusercontent.com/LovelyYuumi/fleeting/main/scripts/install.ps1 | iex`
> - Specific version: `$env:FLEETING_VERSION="v0.1.0"; irm https://raw.githubusercontent.com/LovelyYuumi/fleeting/main/scripts/install.ps1 | iex`

---

### Option 2: Manual Download from GitHub Releases

Download the prebuilt installer from the [Releases page](https://github.com/LovelyYuumi/fleeting/releases):

- **macOS**:
  1. Download `Fleeting_*_aarch64.dmg` (Apple Silicon M1/M2/M3/M4) or `Fleeting_*_x64.dmg` (Intel).
  2. Open the `.dmg` and drag **Fleeting** into **Applications**.
  3. Because Fleeting is an independent open-source app without a paid Apple notarization certificate, if macOS displays *"Fleeting is damaged and can't be opened"* or *"unidentified developer"*, run once in Terminal:
     ```bash
     xattr -cr /Applications/Fleeting.app
     ```
- **Windows**:
  1. Download `Fleeting_*_x64-setup.exe` (recommended) or `Fleeting_*_x64_en-US.msi`.
  2. Double-click to install. If Windows SmartScreen prompts, click **More info** → **Run anyway**.

### Choose your look

Open the theme icon at the bottom left, or go to **Settings → Appearance & Typography**. Obsidian Prism, Sakura Glass, Deep Sea Beacon, and Crimson Orbit each have illustrated previews. Turn off **Theme motion** to keep the colors and static art without animation. New libraries open with a blank editor. Use the guide in the top banner or replay it from **Settings → System**.

### Writing, navigation and backups

- Type `/` on a blank line for callouts, tables and code blocks, or type `[[` to link another note. Select text to highlight it, or open an image for native offline OCR via macOS Vision / Windows `Windows.Media.Ocr`. Press `Cmd/Ctrl + Shift + F` to find text in the current note.
- Use **Saved Filters** in the left sidebar and toggle **By Note / By Task** in the Tasks view to check off open tasks inline. Toggle the Right Inspector to browse **Outline & Callouts**, **History** (with unified line-by-line diff), and **Info** (including indexed backlinks).
- Quick Capture can create a note or append to today’s note or a recent note, remembers your position near the cursor monitor, gently auto-sizes as you write, and restores focus to the previous app on macOS.
- The destination and code language menus match your theme. Use arrow keys to navigate, Enter to confirm and Esc to cancel.

- A blank note is created on first input. Use **Untagged** to find uncategorized notes. In Quick Capture, press Esc or click × to hide and keep your draft. If tag suggestions are open, Esc dismisses them first. Use Cmd/Ctrl + Enter to save a note and hide, or choose **Save and keep writing** to open it in the workspace.
- Filter the list without losing the current document. Load more notes in pages of 60. Right-click note cards or tags for quick actions, and find recent notes in the empty Command Palette (`Cmd/Ctrl + K`).
- In Settings, choose **Create backup** and select a destination. Automatic backups are off by default; choose a schedule, folder, and retention count (manual backups are untouched). Keep the entire unencrypted Fleeting-Backup folder private—it includes history, trash, drafts, preferences and referenced images. You can also preview and clean up orphaned image attachments in Settings.
- **Verify and restore a copy** checks the database and images and writes a new Fleeting-Restored folder. Only use trusted backups. Recovery leaves the current library untouched and does not automatically switch libraries. Markdown archives remain available for interchange.

### In-app updates

Official builds check GitHub Releases about three seconds after launch, then about every three minutes while the main window has focus and hourly in the background. Returning after a minute or more can trigger a catch-up check. Checks pause offline and slow down after failures. The main window shows a notice when a new version is available. To check manually, open **Settings → Software updates**. Nothing is installed until you choose **Download, install and restart**. If a window cannot save its edits, Fleeting stops the update and keeps your work.

Older builds without the updater need one manual upgrade to an updater-enabled release. Local builds without signing configuration do not check for updates. Maintainers: see [update signing and release setup](docs/UPDATES.md).

### Uninstall

- **macOS**: Delete `/Applications/Fleeting.app` (notes are safely kept in `~/Library/Application Support/com.fleeting.notes/` unless you remove that folder).
- **Windows**: Uninstall **Fleeting** from *Settings → Apps → Installed apps* (notes are kept in `%APPDATA%\com.fleeting.notes\`).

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
