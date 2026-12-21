# pi Workbench 0.1.5 验证记录（2026-12-20）

> **状态：未发布。** 安装包已构建并通过下列检查，但发布前发现一个既有缺陷（工作台自带的两种 Pi 副本开不了会话，见「待决问题」），暂缓发布，代码未再改动。

## 范围与边界

- 基于本地未提交的工作树，版本号已改为 0.1.5；未提交、未推送、未打标签。
- 本版内容：Git 暂存 / 取消暂存 / 本地提交；预览区编辑与保存；设置页 Pi 配置卡片（只读、后端脱敏）；渲染进程 CSP；锁中毒恢复；版本号动态显示。内置终端（PTY）、分支切换与推送不在本版。
- Rust 与 npm 均未新增依赖。
- GUI 验证使用离线 mock Pi、独立的 `PI_WORKBENCH_DATA_DIR` 与 `PI_CODING_AGENT_DIR`；样例配置里的密钥是假的，没有读取用户自己的 Pi 配置与会话。

## 自动化

- Rust 测试 109 项通过，基线 103；本轮新增 6 项（git 暂存 / 提交 / 取消暂存、`write_text` 的冲突拒绝与 CRLF 保持、pi 配置的脱敏与白名单）。
- 前端测试 121 项通过，基线 109；本轮新增 12 项。
- `cargo fmt --check`、严格 Clippy、`tsc` 通过。本轮改动的前端文件逐个通过 Prettier 检查（与换行符无关）；仓库的 `format:check` 在本机因 `core.autocrlf` 带来的换行差异即使没有改动也会失败，属既有现象。
- 新增 `tools\verify-gui.mjs`：对构建产物做 52 项端到端检查，自己创建临时 git 仓库与样例配置，只依赖 Node.js 22+ 自带的 WebSocket 和本机 git。

## 真实 Windows / WebView 验证

`tools\verify-gui.mjs` 通过 WebView2 调试端口驱动真实的应用窗口，再回到磁盘核对结果。页面来源为 `http://tauri.localhost/`，不是 dev server。

| 运行 | 结果 |
| --- | --- |
| release exe，带一次页面重载 | 52 / 52 |
| release exe，`NO_RELOAD=1` | 52 / 52 |
| MSI 管理展开出的 exe + mock Pi | 52 / 52 |
| 脚本格式化并调整样例配置后，release exe | 52 / 52 |

检查内容：

- **CSP**：策略以 HTTP 响应头下发（不是 meta 标签），`tauri build` 的产物都会应用，`tauri dev` 不应用。允许 Tauri IPC 来源，没有 `unsafe-eval` 与通配符，`object-src 'none'`；启动与全程无违规；IPC、内置字体、`data:` 与 `blob:` 图片正常；远程图片被拦截并留下策略报告。
- **Git**：改动按「已暂存 / 未暂存」分组；勾选即暂存、取消勾选即取消暂存，「全部暂存」后全部进入已暂存区；已暂存的行显示 `--cached` 差异；无提交信息时按钮禁用；提交信息去空白后进入 git，工作区干净，提交框清空，无错误横幅。
- **预览**：纯文本文件提供「编辑」；未改动时「保存」禁用；Ctrl+S 写盘；CRLF 文件保存后仍是 CRLF；文件被外部改过后保存被拒绝并说明，磁盘上的版本不被覆盖，草稿保留；「重新加载」显示磁盘内容；未保存的草稿在切换右侧标签后仍在，请求打开其他文件时会等待，放弃后未写盘；预览里的改动出现在 Git 面板。
- **设置**：三张配置卡片，显示当前 agent 目录；按服务商统计模型数、已配置凭据的服务商、各项设置；设置窗口里不出现任何密钥文本；后端对键名含 key / token / secret 等的字符串脱敏为 `••••` 加末 4 位，非白名单文件被拒绝；`write_text_file` 对过期快照的保存被拒绝；版本号显示 v0.1.5 并与后端一致；应用图标正常加载。
- **控制台**：release 构建两种模式下全程没有错误、警告或异常。

截图（01 改动已暂存、02 预览已保存、03 保存冲突、04 未保存保护、05 配置卡片、06 关于）：`%LOCALAPPDATA%\pi-workbench-test\verify-gui\shots\`。

说明：页面重载不是用户流程，只是为了在监听已挂上的情况下看一遍完整启动。`tauri build --debug --no-bundle` 的产物在强制重载后出现过一次 `IPC custom protocol failed, Tauri will now use the postMessage interface instead` 警告；没有在该 debug 构建上做无重载复测。直接 `cargo build` 出来的调试二进制指向 dev server，无法独立运行，也不在这项检查之列。

## 发布包（已构建，未发布）

前端生产构建与 Rust release 构建通过，release 编译约 4m36s；NSIS 与 MSI 均产出。

| 产物 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `nsis/Pi Workbench_0.1.5_x64-setup.exe` | 4,621,519 | `7A789D72D7011F2B305F5D8C1726DAB2C446422F1319B358A1E98D45E7D36898` |
| `msi/Pi Workbench_0.1.5_x64_en-US.msi` | 6,508,544 | `5232BD4B7B9A9619201246648BB37A7A3FB42F0A96C43F6595829B61CBB148EA` |

- 使用 `msiexec /a` 将 MSI 管理展开到全新的临时目录，退出码 0，共 92 个文件；没有执行正式安装。
- 包内 `pi-workbench.exe` 与构建目录里的 exe 只差 3 个字节：Tauri 写入的 bundle 类型标记（`MSI` 对 `UNK`），其余完全一致。
- 包内 Pi 的 manifest 为 1.6.0，直接执行 `cli.js --version` 也返回 1.6.0；`cli.js` 的 SHA-256 与仓库 vendored 的副本一致（`E79626F2…926774`）。
- 包内 Pi 1.6.0 以纯 RPC 方式启动正常（`get_state` 成功）；带上工作台的 `--extension` 桥则启动失败，见下。

## 待决问题：工作台自带的 Pi 副本开不了会话

v0.1.4 起工作台每次启动都带上 `--extension pi-workbench-bridge.ts`。Pi 加载任何格式的扩展都需要运行时模块 `jiti`，而工作台自己的两种 Pi 副本都是只保留 `dist` 与 `package.json` 的精简布局，没有 `jiti`：

| Pi 来源 | 有 `jiti` | 工作台能否开会话 |
| --- | --- | --- |
| 官方安装器 `~/.pi/agent` | 有 | 能 |
| npm 全局 / PATH 上的完整安装 | 有 | 能 |
| 安装包内置副本（1.6.0） | 无 | 不能 |
| 工作台托管副本 `%LOCALAPPDATA%\pi-workbench\pi` | 无 | 不能 |

证据：

- 直接运行包内 Pi 1.6.0：`--extension` 指向 `.ts`、`.js`、`.mjs` 均报 `Failed to load extension: Cannot find module 'jiti'` 并以退出码 1 结束；不带扩展则正常。
- 本机的工作台托管副本（1.10.0）同样：不带扩展 `get_state` 成功，带上工作台的桥接即失败。
- 通过应用本身：用 `PI_EXECUTABLE` 指向包内 Pi 时，界面显示「会话启动失败：the pi connection is closed」。
- 托管安装的 `unpack_verified` 只保留 `dist/bundle`、三个入口、`package.json` 与许可证，`verify_runtime` 只运行 `cli.js --version`，所以安装校验能通过。

影响：本机已有完整安装的 Pi 时不受影响（发现顺序里 `~/.pi/agent` 与 npm 全局优先于工作台副本）。受影响的是最后落到工作台副本的用户，例如不会引导官方安装器的安装方式：会话起不来，重开也无效。`jiti` 本身是 MIT 许可、无依赖、解压后约 1.75 MB（官方安装里为 2.7.0）。

处理方式待定，本轮没有改动代码。可选方向：工作台自己的两种副本不传 `--extension`（会话可开，仅会话树回退不可用，需同时调整 `session.rs` 里回退不可用时的提示文案）；或在 vendoring 与托管安装中一并带上 `jiti`。

## 未覆盖项

- 没有执行正式安装（NSIS 交互安装、MSI 安装、静默安装）。
- 干净机器上「内置副本 → 引导托管副本 → 打开会话」的首次启动路径没有跑完。
- 没有调用真实模型；没有用真实 Pi 跑完整的 52 项检查。
- 中文输入法、系统通知等没有做人工验收。
