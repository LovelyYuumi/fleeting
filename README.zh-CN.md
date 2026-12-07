# Fleeting（闪念）

![Version](https://img.shields.io/badge/version-v0.1.0-c85a32?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-6b645b?style=flat-square)
![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows-23201c?style=flat-square)

简体中文 | [English](./README.md) | [更新日志](./CHANGELOG.md) | [架构设计蓝图](./docs/BLUEPRINT.md)

一款快捷、温润、美观的开源跨平台桌面速记与轻量 Markdown 笔记软件，兼容 **macOS** 与 **Windows**。

灵感闪现时 0.5 秒唤起悬浮窗落笔，无需纠结分类；安静回顾时在温润纸墨的三栏空间里搜索、整理、润色，所有数据完全掌握在你自己本地。

---

## 核心特性

- **全局一键唤出 / 隐藏悬浮速记窗**：任意界面按下 `⌃⌥N`（macOS）/ `Ctrl+Alt+N`（Windows）秒弹无边框速记卡片；敲完按 `⌘↵` / `Ctrl+Enter` 保存并自动隐藏，未提交内容自动保留草稿绝不丢字。
- **全局唤出 / 隐藏主窗口**：按下 `⌃⌥M` / `Ctrl+Alt+M` 随时唤出或隐藏主界面回托盘（两组全局热键均可在设置页自由录制修改）。
- **温润纸墨三栏空间 + 可折叠右栏**：
  - 展开 / 折叠左栏（视图与多级 `#标签` 树）：`⌘B` / `Ctrl+B`
  - 展开 / 折叠右栏（标题大纲 / 历史快照 / 笔记信息）：`⌥⌘B` / `Ctrl+Alt+B`
  - 展开 / 折叠笔记列表栏：`⌘⇧L` / `Ctrl+Shift+L`
  - 一键专注写作模式：`⌘\` / `Ctrl+\`
  - 命令面板全局检索与指令：`⌘K` / `Ctrl+K`
  - 应用内快捷键速查表：`⌘/` / `Ctrl+/`
- **单条笔记「钉在桌面」**：按 `⌥⌘P` / `Ctrl+Alt+P` 把任意笔记弹出为始终置顶的小浮窗，支持透明度调节并与主窗口实时双向同步。
- **实时渲染 Markdown 与截图粘贴**：所见即所得排版、可勾选待办 `- [ ]`、输入 `#` 实时补全多级嵌套标签（如 `#工作/架构`）、直接 `⌘/Ctrl+V` 粘贴剪贴板截图，底层始终存标准 Markdown。
- **本地优先 SQLite + 中英文毫秒级检索**：WAL 模式单文件数据库 + 针对中英文优化的 FTS5 全文索引（支持单字/双字中文与英文前缀秒搜）；支持回收站、轻量历史快照恢复、一键导出单篇 `.md` 或全库 `.zip` 备份（含附件）以及批量导入 Markdown。
- **极致轻量**：基于 **Tauri 2 (Rust)** + **React 19 / TypeScript** 构建，常驻托盘内存低、启动迅捷、安装包小巧。

---

## 常用快捷键

| 功能 | macOS | Windows |
| :--- | :--- | :--- |
| 唤出 / 隐藏悬浮速记窗 | `⌃ ⌥ N` | `Ctrl + Alt + N` |
| 唤出 / 隐藏主窗口 | `⌃ ⌥ M` | `Ctrl + Alt + M` |
| 展开 / 折叠左栏 | `⌘ B` | `Ctrl + B` |
| 展开 / 折叠右栏（大纲/快照/信息） | `⌥ ⌘ B` | `Ctrl + Alt + B` |
| 展开 / 折叠笔记列表栏 | `⌘ ⇧ L` | `Ctrl + Shift + L` |
| 专注写作模式 | `⌘ \` | `Ctrl + \` |
| 命令面板 | `⌘ K` | `Ctrl + K` |
| 新建笔记 | `⌘ N` | `Ctrl + N` |
| 钉在桌面（独立置顶小窗） | `⌥ ⌘ P` | `Ctrl + Alt + P` |
| 正文加粗 | `⌘ ⇧ B` | `Ctrl + Shift + B` |
| 快捷键速查卡片 | `⌘ /` | `Ctrl + /` |

---

## 本地开发与构建

### 环境要求

- **Node.js** 20+ 与 **pnpm** 10+
- **Rust** 1.80+
- [Tauri 2 系统依赖](https://v2.tauri.app/start/prerequisites/)（macOS 需 Xcode Command Line Tools；Windows 需 Visual Studio C++ Build Tools 与 WebView2）

### 常用命令

```bash
# 安装前端依赖
pnpm install

# 启动桌面端开发模式
pnpm tauri dev

# 前端类型检查与单元测试
pnpm typecheck
pnpm test

# Rust 后端单元测试
cd src-tauri && cargo test

# 构建发布安装包（macOS .dmg / Windows .msi & .exe）
pnpm tauri build
```

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
