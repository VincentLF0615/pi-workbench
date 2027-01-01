# pi Workbench

> 作者：[LuoFeng (VincentLF0615)](https://github.com/VincentLF0615) · MIT License · [English](README.en.md)

用 Rust + Tauri 2 给 [pi coding agent](https://github.com/earendil-works/pi) 写一个桌面工作台（Windows 优先）。

本项目**不重写 agent**：界面通过 pi 官方 RPC 模式驱动 `pi`，模型、扩展、技能、登录态、会话文件全部复用终端里的那一套。

**致谢**：本项目的存在完全建立在 [earendil-works/pi](https://github.com/earendil-works/pi)（MIT License，© 2026 Earendil Inc.）之上——它是一个极简、可扩展的 agent harness，RPC 协议设计得干净漂亮，才有了这个桌面壳。安装包内附一份 pi（见下方「内置 pi」），其 MIT 许可证原文随包分发（`vendor-pi/LICENSE`，另存于 `docs/third-party/pi-agent-LICENSE.txt`）。

```
┌────────────────────────── React 前端 ──────────────────────────┐
│ 侧栏(项目/会话) │ 会话标签 │ 转录区(消息/工具卡片) │ 输入框 │ 工具栏 │
└───────────────┬───────────────────────────────┬────────────────┘
                │ invoke(cmd)                    │ listen("pi://event")
┌───────────────▼───────────────────────────────▼────────────────┐
│                    Tauri 后端 (src-tauri)                       │
│  SessionState: 每个打开的会话一个 pi 进程                        │
│  commands: 66 个 Tauri 命令（会话/模型/导出/Git/文件/终端/扩展 UI） │
│  pump 线程: 按 16ms 窗口批量转发事件                             │
└───────────────┬────────────────────────────────────────────────┘
                │ 依赖（纯 Rust，可单测）
┌───────────────▼────────────────────────────────────────────────┐
│                     crates/pi-rpc                               │
│  discover → spawn(node + pi-launcher.js, CREATE_NO_WINDOW)      │
│  JsonlCodec(只在 \n 分帧, 去 \r)                                │
│  RpcClient(id ↔ oneshot 关联) + 事件队列                        │
│  ExtensionUi 子协议 + stderr 环形缓冲 + 优雅关闭 + 杀进程树       │
└───────────────┬────────────────────────────────────────────────┘
                │ JSONL over pipes
        pi 子进程：node pi-launcher.js --mode rpc [--session ...]
```

## 当前版本：0.1.8

- **会话归档与恢复**：历史会话可从右键或 `⋯` 菜单归档，默认列表隐藏但保留原文件；「已归档」分组支持恢复，删除仍经确认并优先进入回收站。
- **侧栏与布局**：项目名使用文件夹图标和更醒目的加粗标题；字号设置覆盖用户与助手正文，窄窗口保留面板最小宽度和可用的对话留白。
- **内置 pi 升为 1.12.0**：安装包随附的 pi 与当前 npm 正式版一致（此前 0.1.8 的首个安装包仍带 1.6.0，现已重新打包）；vendoring 的 SHA-512 校验、版本校验与许可证同步更新。

2026-12-24 **0.1.7 开箱即用与可维护性**：

- **内置/托管副本也能开会话了**：启动会话前用 node 从 pi 的包目录解析扩展加载器 `jiti`（官方安装器的 `bin/pi-launcher.js` 会按 `install/current-version` 找到真实包目录再解析）；解析不到就不传 `--extension` 桥。精简副本的会话照常打开，仅「编辑 / 从这里继续」不可用并在点击时说明原因；完整安装照常传桥，副本日后带上 `jiti` 会自动恢复。显式路径 / `PI_EXECUTABLE` / 项目设置指向精简副本时同样生效。
- **移除转录区挂载时手动回收同级 DOM 的兜底**（0.1.4 的 workaround）：会话切换完全交给带 key 的 React 卸载，新增「连续 7 次切换只保留一个转录外壳且内容不串」回归测试，并在真实 WebView2 上以 CDP 验收。
- **文件树隐藏 worktree 的 `.git` 指针文件**：此前只跳过目录，worktree / submodule 项目里 `.git` 文件会漏进文件树。
- **拆分巨型文件**：`reliability.test.tsx` 按功能拆成多个测试文件；`Panels.tsx` 每个对话框一个文件，原导入路径不变。
- **一致性修复**：`pi_updates` 里最后一处裸 `lock().unwrap()` 改为中毒恢复；`debug.log` 上限 1 MiB 并保留上一代；prettier 检查覆盖整个 `src` 并进入 CI。

2026-12-21 **0.1.7 界面美化**：整体换成更柔和、留白更多的桌面风格，逻辑不变。

- **浅色主题改为 GitHub Light Fusion**：白色画布、`#EFF2F5` 侧栏与面板、GitHub 蓝强调色，diff 增删色与 Zed 同名主题一致。羊皮纸与深色改为暖色调。
- **对话区更像聊天**：用户消息为圆角气泡，回答正文加大行距，工具卡片、代码块、空状态重新排版；输入框为大圆角卡片，主按钮为墨色。
- **标签与面板**：顶部标签、右侧面板标签改为浮起的胶囊样式；会话列表当前项浮起显示；分屏用顶部小色条标出当前一侧，分屏或小窗口下自动收窄对话留白；思考过程与工具卡之间更紧凑；`@` 下拉不再对根目录文件重复显示路径。
- **弹层与终端**：`@` 下拉、用量弹层改为圆角阴影卡片；终端跟随主题配色，浅色下使用 GitHub Light Fusion 的 ANSI 16 色，切换主题即时生效。

2026-12-21 **0.1.6 对照社区 GUI 的日常交互**：继续只驱动官方 `pi --mode rpc`、不注入提示词。对照 PiDeck 与 oh-my-pi-gui 补上输入引用、分屏、按块暂存、用量拆解和项目终端。

- **`@` 引用项目文件**：输入框键入 `@` 列出项目文件；选中后写入 `@相对路径`，带空格的路径写成 `@"path with space"`。目录写成 `@dir/` 并可继续往下找。文件树每行的 `@` 可把该路径插进当前草稿。
- **双会话分屏**：工具栏「分屏」或会话菜单「在右侧分屏」并排显示两个已打开会话，各自保留转录、输入和模型选择。点某一侧即把它设为当前会话，右侧面板跟随该侧项目。
- **按块暂存与分支**：改动面板的 diff 可对单个 hunk「暂存此块 / 取消暂存此块」。分支下拉可切换本地分支，也可从当前 HEAD 创建并切换。推送与 stash 仍不包含。
- **用量拆解**：点击上下文用量环，展示 `get_session_stats` 已报告的上下文、输入/输出/缓存 token、消息与工具次数、费用。不编造 Pi RPC 没有提供的系统提示/技能拆分。
- **项目终端**：右侧新增「终端」页（Ctrl+`），在当前项目目录启动本机 shell。这是给用户用的 PTY，不包装、不替代 pi 进程。

### 历史记录（0.1.5）

2026-12-20 **0.1.5 工作台补齐与安全加固**：保持纯原生 `pi --mode rpc`、零额外提示词注入的架构不变，补上日常工作流里缺口最大的三块能力，并收紧渲染进程的安全边界。

- **Git 暂存与提交**：「改动」面板按「冲突 / 已暂存 / 未暂存」分组，勾选即暂存、取消勾选即取消暂存，也有「全部暂存 / 全部取消暂存」；已暂存的行查看 `--cached` 差异；底部提交条（Ctrl+Enter）提交到本地仓库。全部通过本机 `git` 命令完成，不点击就不会改动索引。合并冲突的文件单独列出且不能提交；未配置提交身份时在 git 的报错后附上设置指引。
- **预览区编辑与保存**：「预览」面板新增「编辑」，Ctrl+S 保存。保存时带上打开那一刻的内容快照，文件在此期间被 Pi 或其他程序改过就拒绝写入，并提供「重新加载（放弃修改）」；文件原有的 CRLF / LF 保持不变。未保存的修改在切换右侧标签、请求打开其他文件时都不会丢，后者会等到保存或放弃后再打开。超过预览上限（编辑会丢尾部）或非 UTF-8 文本的文件不允许编辑。
- **Pi 配置卡片**：设置页只读展示当前项目所用 Pi 的 `models.json` / `auth.json` / `settings.json`：按服务商统计模型数、已配置凭据的服务商、各项全局设置。键名含 key / token / secret / password / authorization / cookie / credential / signature 的字符串字段在后端脱敏，只保留末 4 位。每张卡片可用默认程序打开、在资源管理器中显示，有会话时还能在预览中打开；Workbench 自身不改写这些文件。
- **内容安全策略（CSP）**：`security.csp` 从 `null` 收紧为 `default-src 'self'`，脚本仅限自身（不允许 `unsafe-eval`）、`object-src 'none'`，图片限自身与 `data:` / `blob:`，连接仅限自身与 Tauri IPC。`tauri build` 的产物都会应用（`tauri dev` 不受影响）；Tauri 2.13 通过 HTTP 响应头下发，而不是 meta 标签。
- **健壮性**：非测试代码里的 48 处锁 `unwrap()` 改为中毒后恢复。发布构建启用了 `panic = "abort"`，此前只要有一个线程持锁时 panic，整个应用就会直接退出；现在受保护的普通数据结构仍可继续使用。Git 写操作在后端串行化，避免连续点击时撞上 `.git/index.lock`。
- 设置页「关于」的版本号改为读取运行中的应用版本，不再手写。
- 新增英文说明 [README.en.md](README.en.md)。

验证数据与实机验收记录见 [docs/verification-2026-12-20.md](docs/verification-2026-12-20.md)。发布暂缓：工作台自带的两种 Pi 副本目前加载不了 `--extension` 桥、开不了会话，见「已知限制」与验收记录里的「待决问题」。

### 历史记录（0.1.4）

2026-12-15 **0.1.4 会话切换残留修复**：

- 修复切换会话标签后聊天区堆叠多份对话：旧转录区的 DOM 在切换时没有被移除，每切一次就多叠一层，表现为回答重复、文字被拦腰截断、并排出现多个「回到最新」、内容中间横着滚动条、表格看似空白。
- 转录区挂载时回收同级残留外壳，保证任何时刻只有一个会话在渲染（`Transcript.tsx`）。
- 持续运行的窗口连续切换 7 次后转录区仍为单实例，各标签文本不再串味。

### 历史记录（0.1.3）

2026-11-22 **0.1.3 输入区与中栏对齐修复**：

- 将底部输入卡片（Composer）移入中栏 `.body-main` 与转录区 1:1 严格对齐，右侧工作台 Dock 贯通到底部状态栏。
- 输入卡片启用 CSS Container Query 自适应与弹性换行，右侧 Dock 限制最大占比（`44%`），彻底解决 1080p / 窄屏下输入栏右偏或按钮被截断的问题。

### 历史记录（0.1.2）

2026-11-21 **0.1.2 视觉美学与工作台体验升级**：在保持纯原生 `pi --mode rpc` 零额外提示词注入架构的前提下，重构视觉设计系统与高频代码工作台交互：

- **设计系统与四档主题**：新增原生 **羊皮纸（Parchment）** 主题并精修亮色/暗色 Token，统一细窄无箭头滚动条、自定义主题滑块与现代 Toggle 开关。
- **空间与布局重塑**：压缩顶栏并配齐极简线性 SVG 图标；新增左侧栏一键折叠（`Ctrl+\`）及左侧栏 / 右侧 Dock 双边可拖拽分隔条（宽度持久化至设置，双击复位）；输入区升级为一体化圆角卡片（模型选择、添加图片按钮、`/` 斜杠命令按钮收入卡片底栏，输入框随内容自适应增高）；欢迎页增加最近项目快捷卡片。
- **阅读与代码工作台**：零依赖 Markdown 渲染补齐 **GFM 表格**、**斜体**、**删除线**与**嵌套列表**；右侧 Git 改动 Diff 支持逐行红绿/Hunk 语法着色；文件预览补齐行号槽、自动换行开关、复制内容与在资源管理器中显示；回合结束后自动同步 Git 改动角标。

### 历史记录（0.1.1）

本轮修复会话锁、分叉/克隆归属、扩展 UI 回复、会话树循环、图片发送、JSONL 长度限制、断连等待和 Git 特殊路径；补上统计字段与会话索引缓存。界面风格和官方 pi RPC 架构保持不变。

- 注册表锁只用于查找和更新；既有会话的 RPC 与停止操作不会等待其他会话的长命令。
- 分叉/克隆先恢复原会话，再打开新分支；失败后恢复原进程或重建它。首条消息之前的空分支会保留官方 RPC 条目快照。
- 纯图片和图文消息支持 PNG/JPEG/WebP/GIF，单张 10 MiB、合计 20 MiB、最多 32 张；发送失败保留各标签自己的草稿。
- stdout 以固定块读取，单条 JSONL 上限 64 MiB；stderr 最多 200 行、每行 64 KiB、合计 1 MiB。
- 使用同一份 Windows 清单构建应用和测试，避免测试程序缺失 Common Controls v6 / TaskDialogIndirect。

2026-11-16 验证：Rust 默认测试 81 项通过，2 项 opt-in 测试默认忽略；前端 14 项通过，类型检查、生产构建、fmt 和 Clippy 通过。本机 pi 1.5.2 的独立本地协议测试另外通过 1 项，覆盖恢复、克隆、分叉及空分支，不调用模型。真实模型网络冒烟未执行。

详细修改及复现命令见 `docs/reliability-0.1.1.md`。

2026-11-18 交互补充：运行中区分 steer/follow-up、显示权威队列快照、停止前取回排队文字；统一对话框焦点与 Esc 行为，移除新会话的开发机目录 fallback。84 项 Rust 测试和 25 项前端测试通过，2 项 opt-in 测试默认忽略；fmt、Clippy、TypeScript、前端生产构建通过。另用隔离设置和离线 Pi 在真实 Tauri 窗口验证了队列、停止恢复、Esc、中文/空格路径、最小窗口及压缩取消。真实模型网络冒烟、150% 缩放和真实输入法人工测试未执行。

2026-11-19 第二轮：加入原生目录选择（保留手动路径）、可键盘操作的会话菜单、应用内重命名/删除确认、回到最新、Bash 折叠、工具栏分级和减少动画支持。35 项前端测试与 84 项 Rust 测试通过，fmt、Clippy、TypeScript 和构建通过。真实 Tauri 窗口已完成原生目录选择及中文/空格路径打开；系统进入锁屏后未继续完整菜单 GUI 验收，相关行为由组件测试覆盖。真实模型、150% 缩放和真实输入法人工测试仍未覆盖。

2026-11-19 第三轮与验收：接入扩展通知级别、状态栏、窗口标题和 dock widget；增加代码复制、安全 http/https 外链和 `Row` memo。40 项前端测试与 84 项 Rust 测试通过。CDP 验收补齐菜单、重命名、删除取消、扩展、IME 组合输入与 DPR=1.5 的 960×600 渲染；真实模型备用线路 `stepfun-cn/step-3.7-flash` 通过，默认模型的超时现象另行记录。NSIS/MSI 构建完成，MSI 隔离展开后的生产应用已通过离线会话和原生目录选择 smoke，未覆盖正式安装。详细数据见 `docs/verification-2026-11-19.md`。

2026-11-21 细节与 Pi 1.6.0：修复欢迎页首条发送、文件预览 reveal、后台完成通知、标签邻居选择和命令错误反馈；家目录文件树按需读取并隐藏根节点私有/系统项，长工具参数不再撑宽转录。内置 Pi 升为 1.6.0，vendoring 增加 SHA-512 完整性、精确版本和许可证校验。86 项 Rust 测试与 63 项前端测试通过，真实 1.6.0 离线协议和最小真实模型 smoke 通过；NSIS/MSI 及包内 1.6.0 的隔离生产 smoke 通过，未覆盖正式安装。完整实机对比与产物哈希见 `docs/verification-2026-11-21.md`。

## 目录结构

```
pi-workbench/
  Cargo.toml                  workspace
  crates/pi-rpc/              协议客户端（无 UI 依赖，阻塞 IO + 线程）
    src/framer.rs             JSONL 分帧（只按 \n 切，去 \r，超长行保护）
    src/events.rs             PiEvent 枚举 + 流式增量辅助
    src/pump.rs               事件批处理（16ms 窗口，上限 64 条）
    src/wire.rs               response / event / extension_ui 分类
    src/ui.rs                 扩展 UI 请求与回复
    src/client.rs             进程、命令关联、事件队列、关闭与杀树
    src/discover.rs           pi 安装位置发现
    tests/real_pi.rs          对真实 pi 的 opt-in 冒烟测试
  apps/pi-probe/              命令行探针（协议验收工具）
  apps/desktop/               Tauri 2 + React 19 桌面应用
    src/lib/{types,api,store}.ts   协议类型 / IPC 封装 / 会话状态与事件归约
    src/components/           Markdown、Transcript、Composer（模型选择/上下文环/扩展对话框）
    src-tauri/src/            session（会话注册表）、commands（66 个命令）、sessions（会话索引）、settings（app 设置）、git（porcelain v2、暂存与提交、按块与分支）、pty（项目终端）、files（文件树、预览与保存）、pi_config（Pi 配置只读视图）
  tools/dev.ps1               构建/测试/lint/打包/探针/启动应用脚本
  tools/bundle.ps1             NSIS + MSI 打包（带日志与 CARGO_TARGET_DIR）
  tools/run-app.ps1            带日志启动桌面应用
  tools/install-msvc.ps1      MSVC + Windows SDK 安装脚本
  tools/make-icons.py          应用图标生成
  tools/verify-gui.mjs         对构建产物做 52 项端到端检查（WebView2 调试端口）
  tools/remote-build.mjs       交给局域网 Ubuntu 交叉编译并取回产物；tools/remote/ 是服务器端脚本
  tools/rpc-smoke.ps1          .NET 管道版协议冒烟（备用诊断）
  docs/protocol-notes.md      pi 1.12.0 RPC 协议笔记
```

## 快速开始

```powershell
# 构建 / 测试 / lint / 打包
pwsh -File tools\dev.ps1 build
pwsh -File tools\dev.ps1 test
pwsh -File tools\dev.ps1 lint
pwsh -File tools\dev.ps1 bundle     # NSIS + MSI，产物在 E:\pi-workbench-build\release\bundle
pwsh -File tools\dev.ps1 smoke
pwsh -File tools\dev.ps1 web           # vite dev server only
pwsh -File tools\dev.ps1 app          # full Tauri desktop app
pwsh -File tools\dev.ps1 clean        # 手动清理 Cargo 编译中间产物
pwsh -File tools\dev.ps1 remote -- --host user@box   # 交给局域网 Ubuntu 编译，见下方「远程构建」
```

`build`、`test` 和 `bundle` **成功后**默认删除 `E:\pi-workbench-build` 中的 `build`、`deps`、`incremental`、`.fingerprint` 等可再生中间目录，保留目标目录根部的可执行文件以及 `release\bundle` 下的 NSIS/MSI 安装包。这样代价是下次编译需要重新生成依赖对象；调试 `app` 时不自动清理。

Windows 下构建脚本默认将 Cargo 编译输出放到 `E:\pi-workbench-build`，将 Cargo 下载缓存放到 `E:\pi-workbench-cargo`，不再占用 C 盘的编译读写。可用 `CARGO_TARGET_DIR`、`CARGO_HOME` 显式覆盖；Rust 工具链、Workbench 安装目录和 Pi 用户数据不属于编译产物，仍由各自安装位置管理。

清理不会删除源码、`node_modules`、内置 `vendor-pi`、已安装的 Workbench、Pi 配置/会话或自动更新缓存。设置 `PI_WORKBENCH_KEEP_BUILD_ARTIFACTS=1` 可暂时保留 Cargo 缓存以加速连续编译；也可单独运行 `pwsh -File tools\clean-build.ps1 -WhatIf` 预览释放空间。

`pi-probe` 参数：`--cwd`、`--prompt`、`--session`、`--executable`、`--no-session`、`--json`、`--timeout`、`--arg`。

### 远程构建（局域网 Ubuntu）

Rust 编译是发版时最慢、最吃机器的一步，可以交给局域网里的一台 Ubuntu 去交叉编译 Windows 目标，本机只负责取回产物：

```powershell
pwsh -File tools\dev.ps1 remote -- --setup                      # 首次：准备服务器，会弹出一个终端窗口输入 sudo 密码
pwsh -File tools\dev.ps1 remote -- --host user@box --verify     # 同步工作树 → 远程构建 → 取回 → 跑 52 项验收
```

`--host` 也可以用环境变量 `PI_WORKBENCH_BUILD_HOST` 固定下来。其余参数：`--debug`（带生产前端的调试版，不打安装包）、`--no-sync`（直接构建服务器上已有的源码）。

- **服务器需要什么**：能访问 rust-lang、crates.io、npm、nodejs.org 和微软的 SDK 下载地址；不需要 GitHub。官方 Rust 源很慢的网络下，`--setup` 加上 `--rsproxy`，让工具链和 crates 走 rsproxy.cn（实测 6.7 MB/s 对 42 KB/s）。首次准备安装系统包 `clang lld llvm nsis`（sudo），其余都装在用户目录：Rust、cargo-xwin 在 `~/.cargo`，Node.js 在 `~/pi-workbench-toolchain`，编译缓存在 `~/pi-workbench-build`。Tauri 每次打包都会从 GitHub 下载 NSIS 插件，`--setup` 把本机缓存里的那份连同 `NSIS.exe` 一起送过去，服务器的 `~/.cache/tauri` 因此不再需要联网取它。
- **发过去的是什么**：工作树按现状发送，未提交的改动也算在内。经 git 的临时索引导出，换行按 git 的规则规范化，不产生提交或贮藏；`vendor-pi/` 被 git 忽略，随源码一起发送。
- **和本机构建一致**：目标与本机测试用的是同一个三元组 `x86_64-pc-windows-msvc`，链接器换成 lld-link，CRT 与 Windows SDK 由 cargo-xwin 提供；Rust 版本钉在本机 `rustc -V` 的版本，前端用本机 Node 的同一大版本。
- **只出 exe 和 NSIS**：MSI 的 WiX 工具链只能在 Windows 上运行，需要 MSI 时仍在本机执行 `dev.ps1 bundle`。
- **测试仍在本机**：Rust 测试是 Windows 专属的；类型检查随远程构建一起执行。
- 产物在 `E:\pi-workbench-remote\<版本>\<目标>\<profile>\`，旁边的 `build-info.json` 记录主机、工具链和时间；可用 `PI_WORKBENCH_REMOTE_DIR` 改位置。

## M1 界面功能

- **侧栏**：项目分组（按 pi 会话文件扫描）、会话预览、搜索；原生目录选择器与手动路径输入。左键点击历史会话是**切换**（同项目原地复用进程，跨项目替换当前标签），`Ctrl`/中键或「+ 新会话」才新开标签
- **多标签**：每个标签一个独立 pi 进程，运行状态点；「⋯」和独立关闭按钮均可键盘操作
- **转录区**：流式 Markdown（代码块/列表/引用/行内代码）、思考块折叠、工具卡片（bash/read/edit 专用摘要）、Bash 输出折叠、离开底部后显示「回到最新」、压缩横幅、重试/错误提示
- **工具栏**：模型下拉（按 provider 分组）、思考档位、上下文用量环、累计费用；命令/会话树/面板/设置保留在工具栏，刷新/压缩/重命名/导出等集中在会话菜单
- **输入框**：Enter 发送 / Shift+Enter 换行（正确处理中文输入法）；运行中可选「追加指令」(steer) 或「稍后跟进」(followUp)，队列摘要可展开；Esc 先清空队列再中断，并把排队文字恢复到输入框；图片粘贴与拖拽
- **扩展对话框**：`select` / `confirm` / `input` / `editor` 内联渲染并回包
- **错误提示**：toast + 会话标签记录 lastError

## M2 工作台功能

- **标签「⋯」/右键菜单**：重命名 / 从某条消息分叉 / 克隆为新会话 / 压缩 / 导出 HTML / 删除会话文件（优先走回收站）；支持 ↑↓、Home/End、Esc，重命名和删除使用应用内对话框
- **分叉对话框**：列出会话里所有用户消息，选一条即开新标签
- **会话树面板**：只读展示 pi 的 entry 树（message / compaction / model_change / thinking_level_change），每条消息旁有「分叉」按钮
- **消息行操作**：用户消息上的「编辑」把会话退回这条消息之前，并把文字放回输入框；任意回答上的「从这里继续」把会话移到这个回答，后面的记录留在树上。两者都通过随应用下发的 `--extension` 桥调用 Pi 的扩展 API（`navigateTree`），不打开新标签
- **命令面板**（Ctrl+K）：pi 的扩展命令 / 提示模板 / 技能，按来源标注，↑↓ 选择、Enter 即作为 `/name` 发送
- **设置页**：主题（跟随系统/亮/羊皮纸/暗）、字号、字体、侧栏与右侧面板宽度、是否默认展开工具详情、日志级别、托盘与 Pi 自动更新；写入 `%APPDATA%\pi-workbench\settings.json`，原子保存。另有只读的 **Pi 配置卡片**：当前项目所用 Pi 的 `models.json` / `auth.json` / `settings.json` 摘要，密钥类字段在后端脱敏，可一键用默认程序打开
- **侧栏宽度**可拖动调节，设置即时生效

## M3 代码工作台

- **右侧 dock**（Ctrl+B 或工具栏「面板」开关），五个标签页：
  - **文件**：项目文件树，目录可展开，自动跳过 `.git`/`node_modules`/`target` 等生成目录；目录在前、文件在后按名排序
  - **改动**：`git status --porcelain=v2` 实时状态，按「冲突 / 已暂存 / 未暂存」分组，M/A/D/R/? 着色，显示分支名与改动数。勾选即暂存、取消勾选即取消暂存（也有「全部暂存 / 全部取消暂存」）；点文件看对应的已暂存或工作区 diff，双击在预览中打开；底部提交条写信息后提交（Ctrl+Enter）。全部通过本机 `git` 命令完成
  - **预览**：文件内容（默认 512KB 上限，超限截断并提示），带行号与语言标注；从文件树、改动列表或工具卡片点击均可打开。点「编辑」可直接改，Ctrl+S 保存：带上打开时的内容快照，文件在磁盘上被改过就拒绝写入；保持原有换行符，未保存的修改不会因为切换标签或打开别的文件而丢失
  - **日志**：pi 的 stderr 环形缓冲（最近 200 行），可刷新
  - **终端**：当前项目目录里的本机 shell（Ctrl+`），可重启
- **工具卡片跳转**：`read`/`edit`/`write` 等带 `path` 参数的工具，路径显示为可点链接，点击即在预览面板打开
- **git diff 渲染**：等宽字体、保留原始 diff 格式，不含 ANSI 颜色转义

## M4 打包与打磨

- **应用图标**：由 **ChatGPT 绘制**的石墨灰「π + 工作台」标志（π 的右腿折成台面，配淡蓝紫笔记本与紫蓝圆点）。`tools/make-icons.py` 从 `docs/icon-reference/pi-workbench-logo-source.png` 只裁切上方图形、丢弃下方 `pi Workbench` 字样，再把白底重抠为 alpha：应用内 `pi-mark.png` 保持透明底，桌面 / 快捷方式 / Store 图标则为白色圆角方砖 + 冷灰发丝描边，保证 16px 标题栏与暗色任务栏都清晰；含多尺寸 `.ico` 与 `.icns`，`tools/preview-icons.py` 生成浅/深底检视图
- **亮色主题对齐 VS Code 2026 Light**：主画布 / 对话区 / 卡片纯白 `#FFFFFF`，侧栏 / Dock / 标签条 / 状态栏冷调近白 `#FAFAFD`，分隔线改为 `#F0F1F2` 发丝线、卡片边框 `#E4E5E6`、输入框 `#D8D8D8`，主色换成 VS Code 蓝 `#0069CC`，文本 `#202020` / `#606060` / 占位符 `#999999`；暗色与羊皮纸主题保持原样
- **单实例**：`tauri-plugin-single-instance`；第二次启动自动退出并把参数转交给已运行的实例，同时 `show` + `unminimize` + `set_focus` 把窗口带到前台
- **命令行参数**：
  ```text
  pi-workbench                      恢复上次的会话
  pi-workbench E:\project           在该目录开新会话
  pi-workbench --session <file>     恢复指定会话文件
  ```
  未知参数被忽略，`--help` / `--version` 不触发打开行为
- **启动恢复**：`%APPDATA%\pi-workbench\settings.json` 记录 `last_project` 与 `open_sessions`；启动时优先命令行意图，否则重开上次的会话。关闭标签会同步移除记录
- **Pi 更新提示**：不显示「测试版本未验证」横幅；仅当 npm 官方源确有新版本、正在拉取/安装或已下载待新会话生效时，在顶栏显示可点击的小胶囊徽标。设置页展示当前来源、当前版本与 npm 最新版
- **内置 pi 与首次安装**：安装包附带一份 [pi coding agent](https://www.npmjs.com/package/@earendil-works/pi-coding-agent)（MIT）。非静默安装时，若检测不到本机 pi（`~/.pi/agent`、npm 全局、工作台托管副本或 PATH），会询问并调用官方 `https://pi.dev/install.ps1` 在独立终端安装；静默安装跳过。运行中没有可用 pi 且有 Node.js 时，会从 npm 官方源拉取并校验正式版。查找顺序：显式路径 → `PI_EXECUTABLE` → 本机官方托管安装（`~/.pi/agent`）→ 工作台托管副本 → 安装包内置副本 → PATH
- **更新安全**：工作台副本放在 `%LOCALAPPDATA%\pi-workbench\pi`；验证 npm SHA-512、包名/版本和入口，运行 `cli.js --version` 烟测后再原子切换。失败时继续使用原副本并保留最近一个旧版本（工作台自己的这两种副本没有扩展加载器，工作台启动它们时不传桥：会话可开，仅回退不可用，见「已知限制」）。现有会话不中途换进程，新会话使用新版。官方/PATH/npm 等外部安装只检查并展示 npm latest，绝不由工作台覆写文件；用户明确点击更新时通过可见终端运行 `pi update`。
- **打包**：`tools\bundle.ps1` 产出 NSIS（当前用户安装，含简体中文）与 MSI

## 关键设计

- **一个打开的会话 = 一个 pi 进程**，会话之间互不阻塞；关闭标签时等待进程退出，必要时回收进程树。
- **阻塞 IO + 线程**，不引入 async 运行时：写线程管 stdin，读线程管 stdout，stderr 线程留诊断尾巴，等待线程收尸。
- **事件批处理在 pi-rpc 里**（`pump.rs`）：16ms 窗口、上限 64 条，减少 UI 更新次数；这部分可单测，不依赖 Tauri。
- **只按 `\n` 分帧**，绝不用会按 `U+2028/U+2029` 切分的通用行读取；单行上限 64 MiB，超限丢弃并重新同步。
- **命令用 `id` 关联响应**；无 id 的 `parse` 错误走全局错误事件。
- **协议容错**：未知事件、未知字段一律忽略/记日志，不崩。
- **锁中毒后恢复**：发布构建是 `panic = "abort"`，一个线程持锁时 panic 就是整个应用退出。非测试代码里的锁一律 `lock().unwrap_or_else(PoisonError::into_inner)`——它们保护的都是普通数据结构，中毒标记只会把一次可恢复的失败放大成崩溃。唯一保留的 `expect` 是 Tauri 引导（此时还没有窗口，无从降级）。
- **渲染进程 CSP**：`security.csp` 收紧为 `default-src 'self'`，脚本仅限自身、不允许 `unsafe-eval`、`object-src 'none'`，图片限自身与 `data:` / `blob:`，连接仅限自身与 Tauri IPC。`tauri build` 的产物都会应用，`tauri dev` 不应用（见下方第 13 条）。
- 关闭顺序：`abort`（可选）→ 关 stdin → 等 5s → 杀进程树。

## Windows 环境结论（踩过的坑，重要）

1. **DSH 工作区是 Low 完整性标签**：`E:\default-workspace`（以及在里面新建的文件）带 `Mandatory Label\Low`。Windows 会把从这种文件启动的进程降到 Low 完整性，于是 pi 无法写 `%USERPROFILE%\.pi\agent`，启动时直接 `EPERM: mkdir ...\trust.json.lock`。
   **解决**：构建产物放普通目录 —— `tools/dev.ps1` 已把 `CARGO_TARGET_DIR` 指到 `E:\pi-workbench-build`。打包后的应用从普通目录运行，不受影响。
2. **MSVC 是必须的**：Tauri 2 在 Windows 只支持 MSVC。本机已装：
   - VS BuildTools 2022（17.14）+ VCTools 14.44 + Win11 SDK 10.0.26100
   - `rustup default stable-x86_64-pc-windows-msvc`（rustc 1.100.0）
   - `tools/dev.ps1` 的 `Import-BuildEnvironment` 会调 `vcvars64.bat` 把 `link.exe` 加进 PATH
3. **Windows GNU 工具链编译不了依赖 Windows API 的 crate**：rustup 自带的 `as.exe` 是残缺的，任何需要 `windows-sys` 的 crate 都卡在 `dlltool/as exited with status 53`。`pi-rpc` 是纯 Rust 所以 GNU 下能编，但 Tauri 不行。
4. **受限沙箱里命名管道不可用**：.NET/Node 的管道式 stdio 在 DSH 受限沙箱里会 `EPERM`；Rust 的匿名管道可用，所以客户端用 Rust 是合适的。
5. **winget 安装 VS 会被后台任务回收**：必须把安装程序脱离会话树独立提权运行（见 `tools/install-msvc.ps1`）。
6. **pi 的发现顺序**：显式路径 → `PI_EXECUTABLE` → `%USERPROFILE%\.pi\agent\bin\pi-launcher.js`（经 node 启动，跟随 `install/current-version`）→ PATH 上的 `pi.exe` → `pi.cmd` → npm 全局。走 launcher 可自动跟随 pi 升级，不要硬编码版本目录。
7. **会话目录名是有损编码**：pi 把 `/`、`\`、`:` 都换成 `-`，无法反解回路径。界面的项目分组一律用会话头里的 `cwd`，只在缺失时把目录名当标签显示（见 `sessions.rs` 的注释与测试）。
8. **vite 要绑 127.0.0.1 而不是 localhost**：这台机器上 `localhost` 先解析到 IPv6 (`::1`)，而 Tauri 探测的是 `127.0.0.1`，只绑 localhost 会让 `tauri dev` 一直等不到 dev server。
9. **npm/npx 是 .cmd**：父进程不是控制台宿主时必须经 `cmd.exe` 调用，否则报「%1 不是有效的 Win32 应用程序」。`dev.ps1` 的 `Invoke-Npm` 处理了这点。
10. **端口 1420 会被残留 vite 占用**：`tauri dev` 会因此起不来；先 `Get-NetTCPConnection -LocalPort 1420` 找到占用进程并结束。
11. **`GIT_CONFIG_PARAMETERS` 必须带引号**：写成 `color.ui=false` 会让 git 报 `bogus format` 并中止所有命令；正确形式是 `'color.ui=false'`。
12. **porcelain v2 的字段数是 9 段**：`1 <XY> <sub> <mH> <mI> <mW> <hH> <path>`，其中三个 mode 列加两个对象 id 共 5 个，rename（`2`）再多一个 score 字段。用 `splitn` 只切固定前缀，剩下的整段当 path，这样路径里带空格也不会被切碎。
13. **CSP 是通过响应头下发的，不是 `<meta>` 标签**：`document.querySelector('meta[http-equiv=...]')` 查不到是正常的，要用 `fetch(location.href)` 读响应头，或直接用一张远程图片探测是否被拦截。`tauri build`（包括 `--debug --no-bundle`）都会应用 `security.csp`；`tauri dev` 不应用。要快速拿到带策略的生产前端做验收，用 `npm run tauri build -- --debug --no-bundle`，不必等 release 的 LTO。
14. **直接 `cargo build` / `cargo test` 产出的调试二进制不能单独运行**：它内嵌的是 dev server 地址（`http://127.0.0.1:1420/`），没有 `tauri dev` 在跑时会显示 `chrome-error://chromewebdata/`。脱离 `tauri dev` 启动请用 `tauri build` 的产物。
14. **WebView2 的调试端口用环境变量开**：启动前设置 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<端口>`，再用 CDP 连 `http://127.0.0.1:<端口>/json`，就能在生产构建上读控制台、执行脚本和截图；不需要开 devtools 功能。

## 交付物

```powershell
# 打包（NSIS + MSI）
pwsh -File tools\bundle.ps1
```

产物位于 `E:\pi-workbench-build\release\bundle\`（可通过 `CARGO_TARGET_DIR` 覆盖）：

- `nsis/Pi Workbench_0.1.8_x64-setup.exe`
- `msi/Pi Workbench_0.1.8_x64_en-US.msi`

安装后可从命令行或开始菜单启动，支持 `pi-workbench <目录>` 与 `pi-workbench --session <文件>`。

## 明确不做（本版范围外）

插件 / live view 系统、内置 agent 逻辑、macOS / Linux 打包、Workbench 自身自动更新、应用内直接改写 Pi 的配置文件。

Git 推送与 stash 仍不包含。

## 已知限制

- pi 的 `ctx.ui` 中 `custom()`、`setFooter` 等终端专属能力在 RPC 模式下不可用，界面显示「终端专属」提示而非功能
- pi 的 RPC 没有「移动会话 leaf」的命令，「编辑」与「从这里继续」依赖随应用下发的 `--extension` 桥；桥文件写不出来时这两个操作会说明缺口，其余功能不受影响。会话树面板本身仍是只读（可分叉）
- 工作台自己的两种 pi 副本——安装包内置副本，以及应用从 npm 装到 `%LOCALAPPDATA%\pi-workbench\pi` 的托管副本——只带 `dist` 与 `package.json`，没有扩展加载器（`jiti`）。启动会话前工作台会用 node 从 pi 的包目录解析 `jiti`：解析不到就不传 `--extension` 桥，会话照常打开，仅「编辑 / 从这里继续」（会话树回退）不可用，点击时会说明原因；副本日后带上 `jiti` 则自动恢复传桥。完整安装的 pi（官方安装器的 `~/.pi/agent`、npm 全局、PATH）不受影响，回退照常可用
- 预览区只能编辑不超过预览上限的 UTF-8 文本文件；其他文件只读
- Git 面板支持按文件/按块暂存、本地提交与本地分支切换/创建；没有推送或 stash
- Pi 配置卡片是只读的，改动要在外部编辑器里完成，并在新会话中生效
- 未做 pi 版本的功能矩阵测试，仅做主/次版本号提示
- 停止时只能恢复排队文字；`clear_queue` 不返回排队图片附件，图片需重新添加

## 参考

- [pi RPC 模式](https://pi.dev/docs/latest/rpc)、[RPC 命令](https://pi.dev/docs/latest/rpc-commands)、[JSON 事件流](https://pi.dev/docs/latest/json)、[扩展 UI](https://pi.dev/docs/latest/rpc-extension-ui)
- 本机同版本文档：`~/.pi/agent/install/releases/1.12.0/node_modules/@earendil-works/pi-coding-agent/docs/`
- [pi-gpui（Rust + GPUI 的同类实现，macOS/Linux）](https://github.com/bytesbay/pi-gpui)
- [Tauri 2 前置依赖](https://v2.tauri.app/start/prerequisites/)
