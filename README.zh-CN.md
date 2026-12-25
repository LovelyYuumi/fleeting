# Fleeting（闪念）

![Version](https://img.shields.io/badge/version-v0.4.0-c85a32?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-6b645b?style=flat-square)
![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows-23201c?style=flat-square)

简体中文 | [English](./README.md) | [更新日志](./CHANGELOG.md) | [架构设计蓝图](./docs/BLUEPRINT.md)

一款快捷、温润、美观的开源跨平台桌面速记与轻量 Markdown 笔记软件，兼容 **macOS** 与 **Windows**。

灵感闪现时 0.5 秒唤起悬浮窗落笔，无需纠结分类；安静回顾时在温润纸墨的三栏空间里搜索、整理、润色，所有数据完全掌握在你自己本地。

---

## 核心特性

- **全局一键唤出 / 隐藏悬浮速记窗**：任意界面按下 `⌃⌥N`（macOS）/ `Ctrl+Alt+N`（Windows）秒弹无边框速记卡片；敲完按 `⌘↵` / `Ctrl+Enter` 保存并自动隐藏，未提交的内容会自动保存为草稿。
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
- **本地优先 SQLite + 中英文毫秒级检索**：WAL 模式单文件数据库 + 针对中英文优化的 FTS5 全文索引（支持单字/双字中文与英文前缀秒搜），支持回收站与轻量历史快照恢复。
- **可迁移的 Markdown**：可批量导入 Markdown，也可导出单篇 `.md` 及其引用的附件。批量导出的 ZIP 是 Markdown 归档，仅含未删除笔记及其引用的附件，不含历史版本和回收站，不能直接恢复。需要重新导入时，请先解压，保留 `assets/` 的相对位置，再导入 Markdown 文件。
- **极致轻量**：基于 **Tauri 2 (Rust)** + **React 19 / TypeScript** 构建，常驻托盘内存低、启动迅捷、安装包小巧。

---

## 安装指南

### 方式一：一键安装脚本（推荐）

#### macOS（自动适配 Apple Silicon / Intel）

打开 **终端（Terminal）** 运行：

```bash
curl -fsSL https://raw.githubusercontent.com/LovelyYuumi/fleeting/main/scripts/install.sh | bash
```

脚本会自动完成以下操作：
- 自动识别 Apple Silicon（M 系列芯片）或 Intel 芯片，从 GitHub Releases 下载对应的 `.dmg`。
- 自动挂载并将 `Fleeting.app` 安装到 `/Applications`（无写权限时自动回退到 `~/Applications`）。
- 自动执行 `xattr -cr` 解除未签名开源应用的 macOS Gatekeeper 拦截，装完即可直接打开。

> **升级或安装指定版本**：升级时重新执行上述命令即可覆盖更新；如需安装指定版本：
> ```bash
> VERSION=v0.1.0 curl -fsSL https://raw.githubusercontent.com/LovelyYuumi/fleeting/main/scripts/install.sh | bash
> ```

#### Windows（Windows 10 / 11）

打开 **PowerShell** 运行：

```powershell
irm https://raw.githubusercontent.com/LovelyYuumi/fleeting/main/scripts/install.ps1 | iex
```

> **可选参数**：
> - 静默安装：`$env:FLEETING_SILENT="1"; irm https://raw.githubusercontent.com/LovelyYuumi/fleeting/main/scripts/install.ps1 | iex`
> - 指定版本：`$env:FLEETING_VERSION="v0.1.0"; irm https://raw.githubusercontent.com/LovelyYuumi/fleeting/main/scripts/install.ps1 | iex`

---

### 方式二：从 GitHub Releases 手动下载安装包

前往 [Releases 页面](https://github.com/LovelyYuumi/fleeting/releases) 下载对应平台安装包：

- **macOS**：
  1. Apple Silicon（M1/M2/M3/M4）下载 `Fleeting_*_aarch64.dmg`；Intel 芯片下载 `Fleeting_*_x64.dmg`。
  2. 双击打开 `.dmg`，将 **Fleeting** 拖入 **Applications（应用程序）** 文件夹。
  3. 由于开源项目未购买每年 $99 的 Apple 公证证书，首次打开若提示「已损坏，无法打开」或「无法验证开发者」，在终端执行一次以下命令即可放行：
     ```bash
     xattr -cr /Applications/Fleeting.app
     ```
- **Windows**：
  1. 下载 `Fleeting_*_x64-setup.exe`（推荐）或 `Fleeting_*_x64_en-US.msi`。
  2. 双击运行安装向导；若弹出 Windows SmartScreen 提示，点击「更多信息」→「仍要运行」。

### 选择主题

点击主窗口左下角的主题图标，或打开「设置 → 外观与排版」，即可预览并切换黑曜棱镜、樱雾琉璃、深海信标和赤月天轨。关闭「主题动效」即可保留配色和静态画面。新资料库首次打开即进入空白编辑器。可从顶部提示查看引导，也可从「设置 → 系统行为」重新开始。

### 写作、回顾与备份

- 在空行输入 `/` 插入标注、表格或代码块，或输入 `[[` 插入双向链接。选中文本可强调重点，点击图片可调用 macOS Vision / Windows `Windows.Media.Ocr` 系统原生离线 OCR。用 `⌘/Ctrl + Shift + F` 在当前笔记中查找。
- 左栏提供「常用筛选」，待办视图支持「按笔记 / 按任务」切换并直接勾选未完成任务。右上角展开右栏，即可在正文旁查看「大纲与标注」「历史（含行级差异对比）」和「信息（含反向链接）」。
- 速记可新建笔记、追加到今天或最近的笔记；唤出时跟随鼠标所在显示器并随内容柔和增高，在 macOS 收起后自动把焦点交还给上一个应用。保存位置和代码语言菜单跟随主题，支持方向键、Enter 和 Esc。参阅[写作与回顾指南](docs/refactor/writing-guide.md)。

- 新建后输入内容才会创建记录。无标签的笔记可从「未分类」找到。按 Esc 或点击速记窗右上角的 × 可以保留草稿并收起，下次唤起可继续编辑。标签建议展开时，第一次 Esc 只关闭建议。按 ⌘/Ctrl + Enter 保存为笔记并收起，或选择「保存并继续写」直接转到主窗口。
- 列表每次显示 60 条，可继续加载；筛选不会切走当前笔记。右键点击笔记卡片或标签可快捷操作，空搜索打开命令面板（`⌘/Ctrl + K`）可直达最近访问的笔记。
- 在「设置 → 整库备份与恢复」选择「创建整库备份」。自动备份默认关闭，选定周期、目录与保留份数后启用（手动备份不会被自动轮换清理）。请妥善保管整个 Fleeting-Backup 文件夹，内容未加密，包含历史、回收站、草稿、偏好和引用的图片。设置页还支持预览并安全清理未被引用的孤儿图片。
- 「校验并恢复到新文件夹」会核对数据库与图片，在所选位置创建独立的 Fleeting-Restored 资料目录。只使用可信来源。当前版本不会自动切换资料库，也不会覆盖正在使用的数据。Markdown 归档仍用于跨工具交换。

### 应用内更新

正式版启动约 3 秒后检查更新，主窗口在前台时约每 3 分钟检查一次，在后台时约每小时一次。回到主窗口时，如果距上次检查已过 1 分钟，会安排补查。离线时暂停，连续失败后降低检查频率。发现新版时会在主窗口提示。也可从「设置 → 软件更新」手动检查。只有点击「下载、安装并重启」才会安装；如果有窗口没能保存，Fleeting 会中止更新并保留编辑。

不含更新功能的旧版本需要先手动安装一次支持应用内更新的正式版。本地未配置签名的开发构建不检查更新。维护者请见[签名与发布说明](docs/UPDATES.md)。

### 卸载方式

- **macOS**：直接将 `/Applications/Fleeting.app` 移入废纸篓即可（笔记数据默认保留在 `~/Library/Application Support/com.fleeting.notes/`，如需彻底清除可一并删除）。
- **Windows**：在「系统设置 → 应用 → 已安装的应用」中卸载 **Fleeting**（笔记数据保留在 `%APPDATA%\com.fleeting.notes\`）。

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
