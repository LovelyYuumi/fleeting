# Contributing to Fleeting

Thank you for considering contributing to **Fleeting**!

## Development Setup

1. Install [Node.js 20+](https://nodejs.org/), [pnpm](https://pnpm.io/), and [Rust](https://rustup.rs/).
2. Follow the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for macOS or Windows.
3. Clone the repository and install dependencies:

```bash
pnpm install
```

4. Start the development app:

```bash
pnpm tauri dev
```

## Quality Checks Before Opening a PR

Please run all checks locally before submitting a pull request:

```bash
pnpm typecheck
pnpm test
pnpm build
cd src-tauri && cargo test && cargo clippy --all-targets
```

## Project Layout

- `src/` — React 19 + TypeScript frontend (`windows/`, `components/`, `stores/`, `lib/`, `i18n/`, `styles/`)
- `src-tauri/src/` — Rust Tauri 2 backend (`db/`, `parser.rs`, `attachments.rs`, `port.rs`, `windows.rs`, `commands.rs`)
- `.github/workflows/` — Cross-platform CI and release automation for macOS and Windows
