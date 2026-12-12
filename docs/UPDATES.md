# Fleeting 更新发布

从 v0.3.1 起，正式版启动约 3 秒后检查更新。主窗口可见且有焦点时约每 3 分钟一次，失焦或隐藏时约每小时一次。回到前台或恢复联网时，如果距上次检查已满 1 分钟且未处于失败退避期，约 0.5 秒后补查。离线时暂停，前台连续失败时按 6、12、24、48、60 分钟退避，恢复联网后重置。系统休眠、网络状况和 GitHub 缓存可能延迟提示。v0.3.0 及更早的支持更新版本仍按原周期运行，可在「设置 → 软件更新」手动检查。

主窗口使用单个定时器，速记窗与钉窗不重复请求。正式版的官方地址使用三分钟内所有客户端共用的时间参数，减少旧跳转缓存造成的延迟。自动检查先向官方更新地址发出不跟随重定向的 HTTPS HEAD 请求。只有返回的跳转地址与已安装版本或上次从更新清单确认的版本完全一致时才复用结果。出现其他跳转地址或服务器不支持 HEAD 时，交由 Tauri 读取完整更新清单。手动检查直接读取完整清单，已有检查在运行时共用该请求。安装前始终重新检查清单并验签。

应用只提示版本更高的正式版；用户选择安装后，先验签，再等待主窗口、隐藏的快记窗口和每个钉窗确认保存。保存失败、编辑冲突或等待超时会中止安装。旧版必须先手动安装一次带此功能的正式版。

## 首次配置签名（维护者）

1. 在仓库之外生成一对长期使用的 **Tauri updater** 密钥。CLI 会交互询问密码，设置高强度密码，并在安全的地方备份私钥及密码：

   ```bash
   (umask 077; mkdir -p "$HOME/.config/fleeting-signing" &&
     pnpm tauri signer generate -w "$HOME/.config/fleeting-signing/updater.key")
   ```

   不要使用 `--force` 覆盖现有密钥。现有安装包只信任它内嵌的公钥；丢失密钥后，不能靠换一对密钥让老客户端继续自动更新。
2. 在 [`LovelyYuumi/fleeting` 的 Actions secrets and variables](https://github.com/LovelyYuumi/fleeting/settings/secrets/actions) 设置：

   | 类型 | 名称 | 内容 |
   | --- | --- | --- |
   | Repository variable | `TAURI_UPDATER_PUBLIC_KEY` | `updater.key.pub` 的完整内容 |
   | Repository secret | `TAURI_SIGNING_PRIVATE_KEY` | `updater.key` 的完整内容（不是本机路径） |
   | Repository secret | `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 生成私钥时输入的密码 |

   私钥与密码不进仓库、日志或聊天。Tauri 更新签名用于验证安装包和版本。v0.3.1 起，CI 还会对整个 macOS 应用执行 ad hoc 签名，便于校验资源完整性。它不提供 Apple Developer ID 身份或公证，Windows 包也未做 Authenticode 签名。系统仍可能显示 Gatekeeper、SmartScreen 或权限提示。

## 发布和验证

- 同步 `package.json`、`src-tauri/Cargo.toml` 和 `src-tauri/tauri.conf.json` 的版本，再按发布流程推送与版本相同的稳定标签 `vX.Y.Z`。手动运行 Release 工作流仅构建草稿，不会发布。
- Release 工作流生成仅在 CI 使用的 Tauri 配置，构建 macOS Apple Silicon、macOS Intel、Windows x64 MSI 和 NSIS 更新包。所有包和签名上传后，由最后一个任务校验下载内容与签名绑定的版本，生成并回读 `latest.json`；失败则保留草稿。
- 客户端读取 `https://github.com/LovelyYuumi/fleeting/releases/latest/download/latest.json`。不要手动发布资产不完整的草稿、覆盖已发布资产或单独更换公钥。如果没有新版本，应用不会下载或安装任何内容。
- 干净的本地开发构建默认关闭 updater；`node --test scripts/verify-updater-release.fixtures.mjs` 可离线验证发布守卫。正式对外启用前，用同一对**测试**密钥和独立的 HTTPS 更新源，分别验证 macOS Apple Silicon、Intel 和 Windows 的 MSI/NSIS 安装实例从 N 升级至 N+1，包括笔记与快记草稿保留、损坏包被拒绝，以及保存失败时不重启。
