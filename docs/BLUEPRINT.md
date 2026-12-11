# Fleeting（闪念）— 产品与技术架构蓝图（Blueprint）

> **定位**：一款轻量、瞬时唤起、温润美观的开源跨平台桌面速记与轻量笔记软件（macOS & Windows）。  
> **核心理念**：灵感出现时 0.5 秒落笔、零分类负担；安静回顾时三栏沉浸整理、完全掌握本地数据主权。

---

## 1. 产品愿景与决策汇总

经过需求对齐，**Fleeting** v1.0 锁定以下核心设计决策：

| 维度 | 最终决策 |
| :--- | :--- |
| **软件名称** | **Fleeting（闪念）** |
| **开源协议** | **MIT License**（配完整双语文档与 GitHub Actions 跨平台自动构建） |
| **运行平台** | **macOS（Apple Silicon / Intel）** 与 **Windows（10 / 11）** |
| **核心形态** | 系统托盘常驻 + 全局快捷键悬浮速记窗 + 经典三栏主窗口 + 单条笔记「钉在桌面」独立置顶小窗 |
| **组织方式** | 零压时间流 + 多级嵌套 `#标签` 树 + 智能视图（全部 / 置顶 / 待办 / 回收站）+ 命令面板 (`Cmd/Ctrl+K`) |
| **编辑体验** | 实时渲染所见即所得轻量 Markdown + 剪贴板截图粘贴/拖拽图片 + 底层标准 Markdown |
| **数据存储** | 单文件本地 SQLite（WAL 模式 + 中英文 FTS5 全文检索）+ 哈希化本地图片附件 + 导入/导出标准 Markdown |
| **视觉美学** | **温润纸墨 / 现代原生质感**（Things 3 / Bear / Craft 路线），暖白/炭黑双主题跟随系统 |
| **技术栈** | **Tauri 2**（Rust 后端 + `rusqlite`）+ **React 19 / TypeScript / Vite / Tailwind CSS / Tiptap** |
| **v1.0 进阶能力** | 命令面板 (`Cmd/Ctrl+K`)、开机自启、多级嵌套 `#标签`、中英双语 (`i18n`)、回收站与历史版本快照、单条笔记「钉在桌面」 |

---

## 2. 窗口体系与核心交互流

Fleeting 采用 **「一核三窗」** 架构：同一套 Rust 数据引擎与事件总线驱动三种各司其职的窗口，关闭主窗口时不退出应用，而是静默驻留系统托盘随时待命。

```mermaid
flowchart LR
    Tray["系统托盘 / 菜单栏图标"] --> Quick["1. 悬浮速记窗 (Quick Capture)"]
    HotkeyQ["全局快捷键 A: 唤出/隐藏悬浮速记"] --> Quick
    HotkeyM["全局快捷键 B: 唤出/隐藏主窗口"] --> Main
    Tray --> Main["2. 主窗口 (Main Workspace)"]
    Quick -- "保存并收起 (Cmd/Ctrl+Enter)" --> DB[("SQLite + 事件总线")]
    Quick -- "展开到主窗口" --> Main
    Main -- "点击 '钉在桌面' (Opt+Cmd+P)" --> Pin["3. 置顶小窗 (Pinned Note)"]
    Main <--> DB
    Pin <--> DB
```

### 2.1 窗口一：悬浮速记窗（Quick Capture）
核心目标：**从产生念头到开始打字 < 0.3 秒，记完即走不打断当前工作流。**

- **全局一键唤出与隐藏（Toggle）**：
  - 窗口未显示时按下全局快捷键（默认 macOS `⌃ ⌥ N` / Windows `Ctrl + Alt + N`，可自定义）：瞬间弹出并**自动聚焦光标到输入区**。
  - 窗口已聚焦时再次按下同一全局快捷键（或按 `Esc`）：立即隐藏窗口并将焦点平滑归还给之前正在使用的应用程序。
- **窗口形态**：无系统标题栏的居中悬浮卡片（默认 `600 × 280px`，随内容自动温和增高至 `480px`），圆角 `14px`，柔和投影 + 轻毛玻璃背景，始终置顶显示在当前活跃显示器。
- **零摩擦操作**：
  - 输入 `#` 自动弹出已有标签补全浮层（方向键 / `Tab` / `Enter` 选择），输入新标签自动创建。
  - 直接 `Cmd/Ctrl + V` 粘贴截图或拖拽图片，立刻以紧凑缩略图内联展示。
  - `Cmd/Ctrl + Enter`：保存笔记 → 轻微「落墨」反馈动效 → 自动隐藏窗口并将焦点归还给之前的应用程序。
  - `Esc`、再次按全局快捷键或失焦隐藏：若输入框有未提交内容，**自动持久化为草稿（Draft）**，下次唤起时无缝接续，绝不丢字；提供一键「清空草稿」按钮。
  - 底部极简状态条：快捷插入 `#标签`、待办 `- [ ]`、图片按钮、字数提示、`⌘↵ 保存` 胶囊提示，以及「在主窗口打开」入口。

### 2.2 窗口二：主窗口（Main Workspace）
核心目标：**安静、流畅地回顾时间流、按标签梳理想法、润色长笔记，且全程可通过快捷键秒唤、秒藏、自由展开/折叠各栏。**

- **全局一键唤出与隐藏（Toggle）**：
  - 支持独立的全局快捷键（默认 macOS `⌃ ⌥ M` / Windows `Ctrl + Alt + M`，可自定义）：隐藏或在后台时一键唤出并聚焦；当前处于活跃前台时再按一次（或按 `Cmd/Ctrl + W`）立即隐藏回系统托盘，不打断常驻运行。
- **经典三栏 + 可折叠右侧辅助栏布局**（所有侧栏均支持快捷键顺滑展开/折叠，并记忆上次折叠状态）：

```text
+---------------------------------------------------------------------------------------------------+
| [● ● ●] [◧ ⌘B] Fleeting         [ 🔍 搜索 / ⌘K ]          [ + 新建 ] [ 📌 ] [ ◨ ⌥⌘B ] [ ⚙ ]      |
+------------------+-------------------------+----------------------------------+-------------------+
| 左栏 (⌘B 展开/收起)| 中栏: 笔记流 (⌘⇧L 收起)  | 核心纸墨编辑区                     | 右栏 (⌥⌘B 展开/收起)|
|  智能视图         |  全部笔记 (42)   [排序 v] |  2026-12-07 · 186 字  [📌][⋯]   |  [大纲] [信息] [历史]|
|  ● 全部笔记  42  | +---------------------+ |                                  |                   |
|  ★ 已置顶     3  | | 📌 产品架构灵感      | |  # 产品架构灵感                   |  目录大纲          |
|  ☑ 待办事项   7  | | 用 Tauri 2 + SQLite.| |                                  |  · 产品架构灵感    |
|  🗑 回收站    2  | | #产品/架构   刚刚    | |  灵感闪现时应该 0.5 秒落笔，不要  |    · 核心目标      |
|                  | +---------------------+ |  先让我选文件夹。                  |  ───────────────  |
|  标签            | | 晚饭买菜清单         | |                                  |  历史版本快照 (4)  |
|  ▾ #工作     18  | | ☐ 番茄  ☐ 鸡蛋       | |  - [x] 确定核心交互形态           |  · 17:40 (当前)   |
|    #工作/架构 6  | | #生活        2小时前 | |  - [ ] 完成 SQLite 中文检索设计   |  · 17:25  [恢复]  |
|    #工作/会议 5  | +---------------------+ |                                  |  · 16:50  [恢复]  |
|  ▸ #灵感     14  | | [🖼 截图] 配色参考   | |  #产品/架构  #灵感                |  ───────────────  |
|  #生活       10  | | 暖白纸面搭配深墨灰...| |                                  |  字数 186 · 2待办 |
|                  | +---------------------+ |  [B][I][H][☑][</>][🖼]    已保存 |  创建于 今天 16:40 |
+------------------+-------------------------+----------------------------------+-------------------+
```

- **左栏（Navigation Sidebar，`210px`，`⌘B` / `Ctrl+B` 展开/折叠）**：
  - 智能视图：全部笔记、已置顶、含未完成待办、回收站（每项带实时计数）。
  - 多级嵌套 `#标签` 树：自动根据 `/` 拆分层级（如 `#工作/架构`），支持折叠/展开、右键重命名或筛选。
  - 底部快捷入口：设置中心、快捷键速查 (`⌘/`)、语言/主题快速切换。
- **中栏（Note Stream List，`270px`，`⌘⇧L` / `Ctrl+Shift+L` 展开/折叠）**：
  - 置顶笔记固定分组在顶部，其余按更新时间/创建时间倒序（可切换排序）。
  - 每张预览卡片展示：自动提取的首行标题、2 行正文摘要、待办完成进度（如 `2/5`）、首张图片缩略角标、标签小胶囊、相对时间。
  - 支持右键快捷操作：置顶、钉在桌面、导出为 `.md`、移入回收站。
- **核心编辑区（Immersive Editor，`flex: 1`）**：
  - 顶部元信息栏：创建/修改时间、字数统计、操作组（置顶、**钉在桌面**、导出 Markdown、更多/删除）。
  - 沉浸式实时 Markdown 编辑区：大留白舒适阅读行宽（`max-width: 720px` 居中）、实时防抖自动保存（`300ms`），底部可选柔和的轻量格式栏（默认极简，不抢视觉）。
- **右栏（Inspector / Auxiliary Sidebar，`260px`，`⌥⌘B` / `Ctrl+Alt+B` 展开/折叠，默认收起保持界面通透）**：
  - 聚合三大高频辅助面板（顶部分段 Tab 切换）：**标题大纲（TOC 快速跳转）**、**历史版本快照（预览与一键恢复）**、**笔记元信息与关联标签/附件**。
- **专注写作模式（`⌘\` / `Ctrl+\`）**：一键同时折叠左栏、中栏与右栏，整个主窗口化为一张纯净居中的纸墨写作画布；再次按下恢复之前各栏的展开状态。

### 2.3 窗口三：单条笔记「钉在桌面」（Pinned Note）
核心目标：**将某条待办、会议提纲、临时代码片段拆出为始终置顶的小便签窗，边看边工作。**

- 独立轻量无边框小窗（默认 `340 × 380px`，可自由缩放与拖动），支持**不透明度滑块**（如 `75%–100%`）和一键取消置顶/回到主窗口。
- 允许同时钉住多条不同笔记（按 `pin-<noteId>` 命名窗口，重复点击同一笔记则聚焦已有小窗）。
- 与主窗口共享同一底层数据，通过 Tauri 事件总线实时同步：在置顶小窗勾选待办或修改文字，主窗口毫秒级同步更新。

### 2.4 命令面板（Command Palette，`Cmd/Ctrl + K`）
- 任意主窗口状态下按下 `Cmd/Ctrl + K` 弹出居中指令框：
  - 直接输入关键词：毫秒级全文搜索笔记（标题/正文/标签高亮片段），回车直达。
  - 输入 `>` 进入动作模式：新建笔记、展开/折叠左栏与右栏、切换深浅主题、切换中英文、导出全部 Markdown、打开设置、切换专注写作模式等。

### 2.5 键盘流与完整快捷键体系
为满足高频键盘操作习惯，Fleeting 内置一套符合 macOS / Windows 直觉的快捷键体系，并支持 `⌘ /`（`Ctrl + /`）随时唤出应用内**快捷键速查面板**；全局快捷键支持在设置页自由录制修改。

#### A. 全局唤出与隐藏（任意应用生效）

| 功能 | macOS 默认 | Windows 默认 | 说明 |
| :--- | :--- | :--- | :--- |
| **唤出 / 隐藏悬浮速记窗** | `⌃ ⌥ N` | `Ctrl + Alt + N` | 隐藏时唤起聚焦，已显示时再按即隐藏（可自定义） |
| **唤出 / 隐藏主窗口** | `⌃ ⌥ M` | `Ctrl + Alt + M` | 后台/隐藏时唤至前台，已在前台时再按隐藏回托盘（可自定义） |
| **隐藏当前窗口** | `⌘ W` / `Esc`（悬浮窗） | `Ctrl + W` / `Esc`（悬浮窗） | 仅隐藏回托盘，不退出应用 |

#### B. 窗口布局与三栏展开/折叠

| 功能 | macOS | Windows | 说明 |
| :--- | :--- | :--- | :--- |
| **展开 / 折叠左栏（导航与标签）** | `⌘ B` | `Ctrl + B` | 遵循现代效率工具习惯，带平滑宽度过渡动画 |
| **展开 / 折叠右栏（大纲/快照/信息）** | `⌥ ⌘ B` | `Ctrl + Alt + B` | 快速打开或收起右侧辅助面板 |
| **展开 / 折叠笔记列表栏** | `⌘ ⇧ L` | `Ctrl + Shift + L` | 隐藏中栏预览流，增大编辑视野 |
| **专注写作模式（一键全折叠）** | `⌘ \` | `Ctrl + \` | 一键收起所有侧栏，再次按下恢复原状 |
| **命令面板（全局检索与指令）** | `⌘ K` | `Ctrl + K` | 瞬时搜索笔记或执行应用动作 |
| **聚焦搜索框** | `⌘ F` | `Ctrl + F` | 快速定位到笔记列表搜索框 |
| **打开设置中心** | `⌘ ,` | `Ctrl + ,` | 原生设置快捷键 |
| **快捷键速查面板** | `⌘ /` | `Ctrl + /` | 弹出所有快捷键对照表 |

#### C. 笔记管理与导航

| 功能 | macOS | Windows | 说明 |
| :--- | :--- | :--- | :--- |
| **新建笔记** | `⌘ N` | `Ctrl + N` | 新建并自动聚焦编辑区 |
| **悬浮窗保存并收起** | `⌘ ↵` | `Ctrl + Enter` | 立刻落盘并隐藏悬浮窗 |
| **切换上一条 / 下一条笔记** | `⌥ ↑` / `⌥ ↓` | `Alt + ↑` / `Alt + ↓` | 无需鼠标快速浏览时间流 |
| **置顶 / 取消置顶** | `⌘ ⇧ P` | `Ctrl + Shift + P` | 列表顶部固定 |
| **钉在桌面（弹出置顶小窗）** | `⌥ ⌘ P` | `Ctrl + Alt + P` | 将当前笔记拆出为始终置顶小窗 |
| **导出当前笔记为 Markdown** | `⌘ ⇧ E` | `Ctrl + Shift + E` | 弹出保存对话框导出 `.md` |
| **移入回收站** | `⌘ ⌫` | `Ctrl + Delete` | 软删除至回收站（支持撤销还原） |

#### D. 实时 Markdown 编辑快捷键

> [!NOTE]
> **关于 `⌘ B` / `Ctrl + B` 防冲突约定**：由于 `⌘ B` 优先分配给高频的**左栏展开/折叠**，正文加粗采用 **`⌘ ⇧ B`（`Ctrl + Shift + B`）** 或直接输入 Markdown 语法 `**文字**` 实时渲染（底部格式栏亦可点击），避免光标在编辑区内按 `⌘ B` 时产生歧义。

| 功能 | macOS | Windows | Markdown 快捷输入 |
| :--- | :--- | :--- | :--- |
| **加粗** | `⌘ ⇧ B` | `Ctrl + Shift + B` | `**文字**` |
| **斜体** | `⌘ I` | `Ctrl + I` | `*文字*` |
| **删除线** | `⌘ ⇧ X` | `Ctrl + Shift + X` | `~~文字~~` |
| **行内代码** | `⌘ E` | `Ctrl + E` | `` `code` `` |
| **代码块** | `⌥ ⌘ C` | `Ctrl + Alt + C` | ` ``` ` + 回车 |
| **一至三级标题** | `⌘ 1` / `⌘ 2` / `⌘ 3` | `Ctrl + 1` / `2` / `3` | `# ` / `## ` / `### ` |
| **待办勾选框** | `⌘ ⇧ T` | `Ctrl + Shift + T` | `- [ ] ` |
| **引用块** | `⌘ ⇧ .` | `Ctrl + Shift + .` | `> ` |
| **插入 `#标签`** | 输入 `#` | 输入 `#` | 自动弹出已有标签补全列表 |
| **粘贴截图 / 图片** | `⌘ V` | `Ctrl + V` | 自动保存至本地 `attachments/` 并内联显示 |
| **撤销 / 重做** | `⌘ Z` / `⌘ ⇧ Z` | `Ctrl + Z` / `Ctrl + Y` | 标准编辑撤销栈 |

---

## 3. 视觉设计系统（「温润纸墨」Warm Editorial Native）

遵循 Things 3 / Bear / Craft 的克制美学：**低饱和暖纸底色、高对比清晰排版、柔和层次边界、克制而有温度的朱砂/暖琥珀强调色。**

### 3.1 色彩 Token 体系（浅色 / 深色双主题）

| Token | 浅色模式（Warm Paper） | 深色模式（Warm Charcoal） | 用途 |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#FAF8F5` | `#1C1B19` | 主编辑区纸面背景 |
| `--bg-sidebar` | `#F3EFEA` | `#171614` | 左侧栏与弱视觉区域（带原生毛玻璃层次） |
| `--bg-list` | `#F7F4EF` | `#191816` | 中栏笔记流背景 |
| `--bg-elevated` | `#FFFFFF` | `#242320` | 悬浮速记窗、卡片选中态、弹窗、命令面板 |
| `--border-subtle` | `rgba(38, 34, 28, 0.08)` | `rgba(245, 240, 232, 0.08)` | 栏间分隔线、卡片边框 |
| `--text-primary` | `#23201C` | `#ECE7DF` | 标题与正文主墨色 |
| `--text-secondary` | `#6E675F` | `#A0988E` | 摘要、时间戳、次级图标 |
| `--text-muted` | `#9E968C` | `#6F6962` | 占位符、快捷键提示 |
| `--accent` | `#C85A32` | `#E07A52` | 朱砂暖赤：活跃光标、选中标识、主按钮、待办勾选 |
| `--accent-soft` | `rgba(200, 90, 50, 0.11)` | `rgba(224, 122, 82, 0.16)` | 标签背景、选中高亮、搜索命中底色 |
| `--danger` | `#C93B3B` | `#E56B6B` | 永久删除、警示操作 |

### 3.2 字体与排版规范
- **正文 UI 字体栈**：优先调用系统最精致的原生字体，零网络字体加载闪烁，兼顾中英文混排美观：
  - macOS: `-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", sans-serif`
  - Windows: `"Segoe UI Variable", "Segoe UI", "Microsoft YaHei UI", sans-serif`
- **等宽代码字体栈**：`"JetBrains Mono", "SF Mono", "Cascadia Code", ui-monospace, monospace`
- **编辑区排版**：字号默认 `15px`（设置页支持 `14px / 15px / 16px / 17px`），行高 `1.75`，段落间距 `0.75em`，标题具备清晰阶梯对比，待办 checkbox 采用定制圆角方框 + 勾选划去微动效。

### 3.3 跨平台原生窗口外观细节
- **macOS**：主窗口使用 `titleBarStyle: "Overlay"`，红黄绿交通灯优雅融入左侧栏顶部；悬浮窗支持原生 Vibrancy/圆角与多桌面空间跟随。
- **Windows**：采用自定义精致顶部标题栏（融合搜索框与右侧原生风格的最小化/最大化/关闭按钮），无边框悬浮窗保留系统 DWM 阴影与高 DPI 清晰缩放。

---

## 4. 编辑器与内容规范

### 4.1 编辑器内核选型：Tiptap 2 (ProseMirror) + Markdown 双向桥接
为何选择 **Tiptap** 而非裸 `textarea` 或纯代码高亮框：
- 天然支持**实时所见即所得**（输入 `# ` 立刻变一级标题、`- [ ] ` 立刻变可点击待办勾选框、` ``` ` 立刻变代码块、`**文字**` 实时加粗），完全契合「温润纸墨 + Bear/Craft 体验」。
- 支持内联渲染粘贴的截图（带圆角、点击放大灯箱、Hover 删除），无需在源码里看一堆乱码路径。
- 通过双向 Markdown 序列化/解析层（`tiptap-markdown` + 自定义 `#标签` 扩展），数据库 `content_md` 字段始终保存**干净、标准的纯 Markdown 文本**，确保导出 `.md` 文件在任何外部编辑器（Obsidian / Typora / VS Code / GitHub）都能完美打开。

### 4.2 标签与待办自动提取规则
每次保存笔记时，由 **Rust 后端统一解析** Markdown 文本（单一真相源，前后端不分裂）：
1. **自动标题提取**：取首个非空行去除 Markdown 符号（`#`、`*`、`- [ ]` 等），截断前 80 字作为 `title`；纯图片笔记自动命名为「图片笔记 / Image Note」。
2. **多级 `#标签` 提取**：识别正文中的 `#标签`（忽略代码块、行内代码、URL 锚点如 `https://a.com#top`、以及标题 `# `），支持中英文、数字、下划线、连字符及 `/` 层级（如 `#工作/项目A`）。
   - 解析 `#工作/项目A` 时，关联该标签并可在前端树形渲染父节点 `工作` → 子节点 `项目A`。
3. **待办状态统计**：扫描 `- [ ]` 与 `- [x]`（忽略代码块内），更新 `todo_total` 和 `todo_done`，驱动「待办事项」智能视图和列表进度标识。
4. **附件引用管理**：图片粘贴后保存至 `<app_data_dir>/attachments/<sha256前16位>.<ext>`，Markdown 中使用稳定协议路径 `fleeting-asset://<filename>`，前端通过 Tauri 自定义资产协议或 `convertFileSrc` 零拷贝渲染；导出时自动转换为标准相对路径：单篇为 `./assets/<filename>`，ZIP 归档中的 `notes/` 文件为 `../assets/<filename>`。

---

## 5. 数据层与 SQLite 引擎设计

### 5.1 本地文件布局
应用数据统一存储在平台标准应用数据目录（macOS: `~/Library/Application Support/com.fleeting.notes/`；Windows: `%APPDATA%\com.fleeting.notes\`），并支持在设置页一键打开目录查看或备份：

```text
com.fleeting.notes/
├── fleeting.db          # SQLite 主库（WAL 模式）
├── fleeting.db-wal      # WAL 事务日志
├── fleeting.db-shm      # 共享内存索引
└── attachments/         # 内容哈希去重后的图片附件
    ├── a3f91c2b8e041d7a.png
    └── ...
```

### 5.2 核心数据库 Schema（含未来同步预留字段）

```mermaid
erDiagram
    notes ||--o{ note_tags : has
    tags ||--o{ note_tags : categorizes
    notes ||--o{ note_revisions : snapshots
    notes ||--o{ note_attachments : references
    attachments ||--o{ note_attachments : stored_as

    notes {
        TEXT id PK "UUIDv7"
        TEXT title "提取的首行标题"
        TEXT content_md "标准 Markdown 原文"
        TEXT plain_text "去除语法的纯文本"
        INTEGER is_pinned "是否列表置顶 (0/1)"
        INTEGER is_archived "预留归档位 (0/1)"
        INTEGER todo_total "待办总数"
        INTEGER todo_done "已完成待办数"
        INTEGER word_count "字数统计"
        TEXT content_hash "SHA-256 变更校验(同步预留)"
        INTEGER sync_version "乐观版本计数(同步预留)"
        INTEGER created_at "Unix ms"
        INTEGER updated_at "Unix ms"
        INTEGER deleted_at "软删除时间(NULL为正常)"
    }

    tags {
        INTEGER id PK
        TEXT name UK "如 工作/架构"
        INTEGER created_at
    }

    note_tags {
        TEXT note_id FK
        INTEGER tag_id FK
    }

    note_revisions {
        INTEGER id PK
        TEXT note_id FK
        TEXT content_md
        TEXT content_hash
        INTEGER created_at
    }

    attachments {
        TEXT id PK "SHA-256 前16位"
        TEXT filename "磁盘文件名"
        TEXT mime_type
        INTEGER byte_size
        INTEGER created_at
    }

    note_attachments {
        TEXT note_id FK
        TEXT attachment_id FK
    }
```

外加一张 `app_settings (key TEXT PK, value TEXT, updated_at INTEGER)` 表，存储快捷键、主题、语言、字号、悬浮窗未提交草稿 (`quick_capture_draft`)、开机自启开关等配置。

### 5.3 中英文毫秒级全文检索方案（解决 SQLite 中文分词痛点）
SQLite 原生 `FTS5` 的 `unicode61` 分词器按空格切分，直接搜中文子串（如搜「笔记」或单字「墨」）会漏检；而 `trigram` 分词器对 1–2 字中文查询无能为力。

**Fleeting 的零依赖高精准方案**：
- 建立 `notes_fts` 虚拟表：`CREATE VIRTUAL TABLE notes_fts USING fts5(note_id UNINDEXED, title_tokens, body_tokens, tags_tokens, tokenize='unicode61');`
- 在 Rust 写入/更新笔记时，通过轻量分词器将文本预处理为 `*_tokens`：
  - **CJK 汉字/假名/韩文**：逐字插入空格（例：`"闪念笔记 v1"` → `"闪 念 笔 记 v1"`）。
  - **英文/数字**：保持原词以支持前缀匹配（`tauri*`）。
- 查询时对用户输入做同样预处理：
  - 输入 `"笔记"` → 转为 FTS5 短语查询 `"笔 记"`，毫秒级精准命中相邻两字！
  - 输入 `"墨"` → 转为 `"墨"`，单字同样秒中！
  - 输入 `"tauri 笔记"` → 转为 `tauri* AND "笔 记"`，中英混合查询同样丝滑！
- 无需打包几十 MB 的中文词典库，万级笔记依然保持 `< 5ms` 响应，并且原生支持 `bm25()` 相关性排序。

### 5.4 历史版本快照策略（轻量、不膨胀）
- **智能节流快照**：当某条笔记距离上次快照超过 **5 分钟**且内容发生实质变化（`content_hash` 改变且字符变动 ≥ 15 字），或在关闭主窗口/切换笔记时自动写入一条快照。
- **单篇上限保留**：每条笔记默认保留最近 **30 条**历史快照，自动清理更早记录，避免数据库无限膨胀。
- **恢复体验**：在主窗口点击时钟图标打开右侧快照抽屉，可预览任意历史版本的正文并一键「恢复为此版本」（恢复前会先把当前内容也存为快照，确保可反悔）。

---

## 6. 跨平台技术架构（Tauri 2 + Rust + React）

### 6.1 分层架构图

```mermaid
flowchart TB
    subgraph Frontend["前端层 (React 19 + TypeScript + Tailwind CSS + Zustand)"]
        WinQuick["QuickCapture 入口 (/quick)"]
        WinMain["MainWorkspace 入口 (/main)"]
        WinPin["PinnedNote 入口 (/pin/:id)"]
        Editor["Tiptap 实时 Markdown 编辑器"]
        I18n["i18n 中英双语层"]
        IPCClient["Typed Tauri Invoke & Event 封装"]
    end

    subgraph Core["Rust 原生后端 (Tauri 2 Core)"]
        Commands["IPC Commands 接口层"]
        WinMgr["Window & Tray Manager (托盘/多窗/焦点管理)"]
        HotkeyMgr["Global Shortcut & Autostart"]
        Parser["Markdown / Tag / Todo / CJK 解析引擎"]
        Repo["SQLite Repository (rusqlite + WAL + FTS5)"]
        IO["Import/Export & Attachment Manager"]
        EventBus["跨窗口实时广播 (note:changed / settings:changed)"]
    end

    Frontend <--> IPCClient
    IPCClient <--> Commands
    Commands --> Repo
    Commands --> Parser
    Commands --> WinMgr
    Commands --> IO
    Commands --> EventBus
    EventBus -. "Tauri Emit" .-> IPCClient
```

### 6.2 代码仓库目录结构

```text
note-app/ (fleeting)
├── .github/
│   └── workflows/
│       ├── ci.yml                 # PR / Push 自动跑 Rust & 前端检查与测试
│       └── release.yml            # 打 Tag 自动构建 macOS (.dmg) & Windows (.msi/.exe) Release
├── src/                           # React + TypeScript 前端
│   ├── main.tsx                   # 多窗口路由分发 (main / quick / pin)
│   ├── styles/
│   │   ├── tokens.css             # 温润纸墨浅/深色 Design Tokens
│   │   └── editor.css             # Tiptap 纸墨排版样式
│   ├── i18n/
│   │   ├── index.ts
│   │   ├── zh-CN.json
│   │   └── en-US.json
│   ├── lib/
│   │   ├── tauri.ts               # 强类型 IPC 命令与事件订阅封装
│   │   ├── markdown.ts            # Tiptap <-> 标准 Markdown 桥接工具
│   │   └── tagTree.ts             # #a/b/c 多级标签树构建
│   ├── stores/
│   │   ├── useNotesStore.ts       # 笔记列表、筛选、选中态、跨窗同步
│   │   └── useSettingsStore.ts    # 主题、语言、快捷键、字体设置
│   ├── components/
│   │   ├── editor/                # Tiptap 编辑器、#标签补全浮层、图片粘贴处理、底栏
│   │   ├── sidebar/               # 智能视图 + 嵌套标签树
│   │   ├── note-list/             # 时间流卡片列表 + 右键菜单
│   │   ├── command-palette/       # Cmd/Ctrl+K 命令面板
│   │   ├── revisions/             # 历史快照抽屉与恢复
│   │   └── settings/              # 设置弹窗（快捷键录制、主题、导入导出、开机自启）
│   └── windows/
│       ├── MainWindow.tsx         # 三栏主窗口
│       ├── QuickCaptureWindow.tsx # 悬浮速记窗
│       └── PinnedNoteWindow.tsx   # 桌面置顶小窗
├── src-tauri/                     # Rust Tauri 2 后端
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   ├── capabilities/              # Tauri 2 最小权限声明
│   ├── icons/                     # macOS .icns / Windows .ico / 托盘模板图标
│   └── src/
│       ├── lib.rs                 # 应用启动、插件注册、托盘与窗口初始化
│       ├── error.rs               # 统一可序列化错误类型
│       ├── db/
│       │   ├── mod.rs             # 连接池、WAL 初始化、Schema Migration
│       │   ├── notes.rs           # 笔记 CRUD、置顶、软删、历史快照
│       │   ├── search.rs          # CJK 预处理 + FTS5 检索与高亮摘要
│       │   └── settings.rs        # 配置与草稿持久化
│       ├── parser.rs              # 标题/嵌套标签/待办统计/CJK 分词
│       ├── attachments.rs         # 图片哈希存储、读取与孤儿清理
│       ├── port.rs                # Markdown 导入、单篇导出及批量 ZIP 归档
│       ├── windows.rs             # 悬浮窗唤起/隐藏、置顶小窗管理
│       └── commands.rs            # 暴露给前端的全部 Tauri Commands
├── README.md                      # 英文开源主页（面向国际社区）
├── README.zh-CN.md                # 中文开源主页
├── CONTRIBUTING.md                # 贡献指南与本地开发说明
├── LICENSE                        # MIT License
└── package.json
```

### 6.3 核心 Tauri IPC 命令契约（摘要）
- **笔记管理**：`create_note`, `get_note`, `update_note`, `list_notes(filter)`, `toggle_pin_note`, `soft_delete_note`, `restore_note`, `permanent_delete_note`, `empty_trash`
- **检索与标签**：`search_notes(query, limit)`, `list_tags_with_counts`, `rename_tag(old_name, new_name)`
- **历史快照**：`list_note_revisions(note_id)`, `restore_note_revision(note_id, revision_id)`
- **附件管理**：`save_image_attachment(bytes, mime_type) -> attachment_url`, `cleanup_orphan_attachments`
- **窗口与快捷操作**：`toggle_quick_capture`, `hide_quick_capture`, `toggle_main_window`, `open_main_window(note_id?)`, `open_pinned_note(note_id)`, `close_pinned_note(note_id)`, `set_window_always_on_top`
- **配置与系统**：`get_settings`, `update_settings`, `update_global_shortcuts(quick_capture, main_window)`, `get_draft`, `save_draft`
- **导入导出**：`export_note_markdown(note_id)`, `export_all_markdown_zip()`, `import_markdown_files(paths)`
- **实时同步事件**：`fleeting://notes-changed`, `fleeting://settings-changed`, `fleeting://quick-capture-opened`

### 6.4 macOS 与 Windows 跨平台关键适配清单

| 适配点 | macOS 处理方案 | Windows 处理方案 |
| :--- | :--- | :--- |
| **全局快捷键** | 悬浮速记默认 `Control+Option+N` (`⌃⌥N`)，主窗口默认 `Control+Option+M` (`⌃⌥M`)，避开 Spotlight / Raycast / 浏览器常见热键，支持 Toggle 唤出/隐藏及自由录制 | 悬浮速记默认 `Ctrl+Alt+N`，主窗口默认 `Ctrl+Alt+M`，与 macOS 语义统一，支持 Toggle 唤出/隐藏及自由录制 |
| **菜单栏 / 托盘图标** | 使用单色模板图标（Template Icon），自动随浅/深色菜单栏反色 | 使用清晰彩色/高对比 `.ico`，左键单击切换主窗、右键弹菜单 |
| **关闭主窗行为** | 拦截 `CloseRequested` 事件改为 `hide()`，保持 Dock/托盘常驻；`Cmd+Q` 真正退出 | 拦截 `CloseRequested` 改为隐藏至系统托盘，任务栏不留残留；托盘右键「退出」真正退出 |
| **单实例保护** | 启用 `tauri-plugin-single-instance`，重复启动时唤醒已有主窗口 | 同左，避免多进程抢占 SQLite 与全局快捷键 |
| **窗口圆角与标题栏** | 原生 Overlay 标题栏 + 左上角留出 `72px` 交通灯安全区 | 自定义标题栏组件 + 右上角标准最小化/最大化/关闭按钮 |
| **快捷键文案** | 自动显示 `⌘`、`⌥`、`⇧`、`↵` | 自动显示 `Ctrl`、`Alt`、`Shift`、`Enter` |

---

## 7. 导入/导出与数据安全

- **单篇导出**：通过系统保存对话框导出为 `<标题>.md`（含 YAML Frontmatter），并在同级 `assets/` 中保存引用的附件。
- **批量 Markdown ZIP 归档**：将未删除笔记写入 `notes/`，连同其引用的附件 `assets/` 和归档信息 `metadata.json` 一起打包。不包含历史版本或回收站，并非完整备份，不支持直接从 ZIP 恢复。可解压后导入 Markdown 文件；保留解压后的目录结构以便导入相对路径附件。
- **附件错误**：单篇和批量导出遇到缺失或不可读的引用附件时，会报出文件名，不会发布不完整的文件或替换已有导出。
- **Markdown 导入**：支持多选 `.md` 文件；后端也支持遍历传入的目录。仅解析文件开头由独立 `---` 行包围的有效 YAML 元数据映射，保留正文中的分隔线和换行；读取创建/修改时间及标签，并将引用的本地相对路径图片迁移入库。

---

## 8. 开源工程化与质量保障

1. **MIT 开源标准文档**：提供排版精良的 `README.md`（英文）与 `README.zh-CN.md`（中文），包含产品特性图、快捷键速查、从源码构建指南、架构简介；附 `CONTRIBUTING.md` 与 `LICENSE`。
2. **GitHub Actions 自动化 CI/CD**：
   - `ci.yml`：在 `macos-latest` 与 `windows-latest` 双矩阵运行 `cargo test`、`cargo clippy`、`pnpm typecheck`、`pnpm test`、`pnpm build`。
   - `release.yml`：推送 `v*.*.*` 标签自动构建 macOS（`aarch64` / `x86_64` `.dmg`）与 Windows（`.msi` / NSIS `.exe`）安装包并生成 Draft Release。
3. **分层测试策略**：
   - **Rust 单元测试**：重点覆盖数据库迁移、CRUD、软删除/恢复、历史快照去重、嵌套 `#标签` 与待办解析、CJK 中英文 FTS5 检索边界用例、Markdown 导入导出往返一致性。
   - **前端单元测试**：覆盖嵌套标签树构建、快捷键平台格式化、Markdown 往返转换。
   - **应用实机构建与运行验证**：确保 `pnpm tauri build`（或完整 dev 启动）在当前 macOS 环境下零报错编译通过，并实际启动验证界面渲染、多窗口交互与读写落盘。

---

## 9. 分阶段开发实施路线

待 Yuumi 大人确认本蓝图后，将按以下 6 个清晰阶段稳步推进开发与自测：

1. **阶段一：工程初始化与 Tauri 2 骨架搭建**
   - 初始化 Vite + React + TypeScript + Tailwind CSS + Tauri 2 项目结构、自定义应用图标、权限 capabilities、单实例与托盘/多窗口框架。
2. **阶段二：Rust 数据引擎与核心算法（高单测覆盖）**
   - 实现 SQLite WAL 初始化与表结构、Markdown/标签/待办解析器、CJK+FTS5 全文检索引擎、历史快照、附件管理、Markdown 导入导出，并跑通全部 Rust 单元测试。
3. **阶段三：温润纸墨设计系统与实时 Markdown 编辑器**
   - 搭建浅/深双主题 Design Tokens、i18n 中英双语框架、Tiptap 实时 Markdown 编辑器（含待办勾选、`#标签` 实时补全、剪贴板截图粘贴与灯箱预览）。
4. **阶段四：核心三窗体验串联**
   - 完整实现三栏主窗口、全局快捷键悬浮速记窗（含草稿自动防丢与焦距优化）、单条笔记「钉在桌面」独立置顶小窗及跨窗口实时同步。
5. **阶段五：进阶体验、快捷键体系与设置中心**
   - 实现 `Cmd/Ctrl+K` 命令面板、左栏 (`⌘B`) / 右栏 (`⌥⌘B`) / 列表栏 (`⌘⇧L`) / 专注模式 (`⌘\`) 顺滑折叠、右侧大纲与历史快照面板、回收站管理、`⌘/` 快捷键速查卡片、双全局快捷键自定义录制、开机自启与导入导出 UI。
6. **阶段六：开源工程化打磨与全链路验证**
   - 完善 `README.md` / `README.zh-CN.md` / `CONTRIBUTING.md` / `LICENSE` / GitHub Actions 双端 CI & Release 工作流，运行全量类型检查、单测与本地编译打包验证。

---

> [!TIP]
> **待确认项**：请审阅以上蓝图。如果对默认全局快捷键、功能细节或任何设计有想调整的地方，随时告诉我；若确认无误，点击 **Proceed** 或直接回复确认，我将立即启动开发！
