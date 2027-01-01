# pi Workbench

> By [LuoFeng (VincentLF0615)](https://github.com/VincentLF0615) · MIT License · [中文说明](README.md)

A small, native desktop workbench for the [pi coding agent](https://github.com/earendil-works/pi), built with Rust + Tauri 2. Windows first.

**Credits**: this project stands entirely on [earendil-works/pi](https://github.com/earendil-works/pi) (MIT License, © 2026 Earendil Inc.) — a minimal, extensible agent harness with a clean RPC protocol. The installer ships a copy of pi (see [Bundled pi](#bundled-pi)); its MIT license travels with it as `vendor-pi/LICENSE`.

## What it is

pi Workbench does **not** re-implement the agent. The UI drives `pi` through its official RPC mode, so models, extensions, skills, logins and session files are exactly the ones your terminal uses. No prompt is injected: a session started here can be resumed in the `pi` CLI, and the other way round.

```
┌────────────────────────── React frontend ─────────────────────────┐
│ sidebar (projects/sessions) │ session tabs │ transcript │ composer │
└───────────────┬───────────────────────────────────────┬────────────┘
                │ invoke(cmd)                           │ listen("pi://event")
┌───────────────▼───────────────────────────────────────▼────────────┐
│                      Tauri backend (src-tauri)                      │
│  SessionState: one pi process per open session                      │
│  pump thread: forwards events in 16 ms batches                      │
└───────────────┬─────────────────────────────────────────────────────┘
                │ depends on (pure Rust, unit-tested)
┌───────────────▼─────────────────────────────────────────────────────┐
│                          crates/pi-rpc                               │
│  discover → spawn(node pi-launcher.js --mode rpc, CREATE_NO_WINDOW)  │
│  JSONL framing · request/response correlation · event queue          │
│  extension-UI sub-protocol · stderr ring buffer · graceful shutdown  │
└─────────────────────────────────────────────────────────────────────┘
```

## Why another pi GUI

- **Light.** A Tauri shell on the system WebView2 runtime: a small installer and no bundled Chromium.
- **Boring on purpose.** One session is one `pi --mode rpc` process. The protocol client lives in its own crate with no UI dependency, so framing, batching and shutdown are unit-tested on their own.
- **Nothing leaves the machine.** No telemetry, no analytics.
- **Session tree.** Browse pi's entry tree, fork from any message, or rewind the session to an earlier one — the rest stays on the tree.
- **Windows detail.** Chinese and space-containing paths, IME composition, per-user NSIS and MSI installers, tray, single instance.

## Features

**Conversations**

- Streaming Markdown with GFM tables, nested lists, collapsible thinking blocks and per-tool cards for `bash` / `read` / `edit`
- Model picker grouped by provider, thinking level, context ring and accumulated cost
- Enter to send, Shift+Enter for a newline, with IME composition handled; while a turn is running, choose **steer** (interrupt) or **follow-up** (queue)
- Esc returns the queued text to the composer before it aborts the turn
- Paste or drag images (PNG/JPEG/WebP/GIF, up to 32 per message)
- Extension dialogs (`select`, `confirm`, `input`, `editor`) render inline and answer over RPC

**Sessions**

- Multi-tab: every tab is its own pi process, so sessions never block each other
- Projects grouped from pi's own session files; full-text search across sessions
- Rename, fork from a message, clone, compact, export to HTML, delete to the recycle bin
- **Edit** an earlier message to rewind to it with its text back in the composer, or **continue from here** on any answer; the later entries stay on the tree
- Read-only session tree panel with a fork button on every message
- Command palette (Ctrl+K) over pi's extension commands, prompt templates and skills

**Code workbench**

- **Files**: project tree that skips generated directories
- **Changes**: `git status` split into staged and unstaged; tick a file to stage or unstage it, stage or unstage a single diff hunk, switch or create a local branch, see the staged or worktree diff, and commit with a message — all through plain `git`, nothing staged or committed without a click
- **`@` file mentions** in the composer, and an `@` button on each file-tree row
- **Split view** for two open sessions side by side
- **Usage breakdown** from pi's `get_session_stats`
- **Terminal**: a local PTY in the current project directory (`Ctrl+\``)
- **Preview**: read any project file, or edit and save it with Ctrl+S. A save is refused when the file changed on disk since it was opened, so an agent's fresh edit is never overwritten; line endings are preserved
- **Logs**: pi's recent stderr
- Paths in tool cards open straight in the preview

**Settings**

- Light, parchment and dark themes, font size and family, panel widths
- Cards for pi's own `models.json`, `auth.json` and `settings.json` (read-only; key-like values are masked), with one click to open the file in your editor
- Named pi installations, each bound to its own projects and `PI_CODING_AGENT_DIR`

**Desktop**

- System tray, single instance, restore the last sessions on launch
- `pi-workbench <dir>` opens a session in that directory; `--session <file>` resumes a session file

## Install

Grab the installer from [Releases](https://github.com/VincentLF0615/pi-workbench/releases):

- `Pi Workbench_<version>_x64-setup.exe` — per-user NSIS installer (English / 简体中文)
- `Pi Workbench_<version>_x64_en-US.msi` — MSI

Requirements: Windows 10/11 x64 with the WebView2 Runtime (preinstalled on Windows 11; the installer fetches it when missing), and Node.js 22.19 or newer to run pi.

### Bundled pi

The installer carries an official release of [`@earendil-works/pi-coding-agent`](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) (MIT). pi Workbench looks for pi in this order: an explicit path → `PI_EXECUTABLE` → the managed install at `~/.pi/agent` → the copy managed by pi Workbench → the bundled copy → `PATH`. It never overwrites an install it does not own; for those it only shows when a newer version is on npm and runs the official `pi update` when you click.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+K` | Command palette |
| `Ctrl+Shift+M` | Model picker |
| `Ctrl+B` | Show or hide the workbench dock |
| `Ctrl+\` | Show or hide the sidebar |
| `Ctrl+Tab`, `Ctrl+1`…`9` | Switch session tabs |
| `Ctrl+W` | Close the current tab |
| `Ctrl+Shift+F` | Search sessions |
| `Ctrl+S` | Save the file being edited in the preview |
| `Ctrl+Enter` | Commit (in the commit box) |

## Build from source

```powershell
pwsh -File tools\dev.ps1 build     # cargo build
pwsh -File tools\dev.ps1 test      # Rust + frontend tests
pwsh -File tools\dev.ps1 lint      # cargo fmt --check + clippy
pwsh -File tools\dev.ps1 app       # run the desktop app in dev mode
pwsh -File tools\dev.ps1 bundle    # NSIS + MSI installers
```

You need Rust (stable, `x86_64-pc-windows-msvc`), Visual Studio Build Tools with the Windows SDK, and Node.js. See the [中文说明](README.md) for the build notes.

### Building on another machine

The Rust build is the slow part, so it can run on an Ubuntu box on the LAN that cross-compiles the same Windows target. Prepare the server once, then build and fetch:

```powershell
pwsh -File tools\dev.ps1 remote -- --setup                    # opens a terminal window for the sudo prompt
pwsh -File tools\dev.ps1 remote -- --host user@box --verify   # sync, build, fetch, run the 52 GUI checks
```

The working tree is sent as it stands, uncommitted changes included. The server only needs rust-lang, crates.io, npm, nodejs.org and Microsoft's SDK downloads — not GitHub. It produces the exe and the NSIS installer; an MSI needs WiX, which only runs on Windows, so that stays a local `dev.ps1 bundle`. Artifacts land in `E:\pi-workbench-remote\<version>\<target>\<profile>`.

## Scope and known limits

- Windows only for now; macOS and Linux are not packaged.
- pi's terminal-only `ctx.ui` calls such as `custom()` and `setFooter` show a "terminal only" notice instead of working.
- Git push and stash are not included, and pi's configuration files are shown read-only.
- The two pi copies pi Workbench owns — the bundled one and the managed copy it installs itself — ship without the extension loader (`jiti`). Before spawning, the workbench asks node to resolve `jiti` from the pi package directory; when it is missing the `--extension` bridge is not passed, so sessions open normally and only rewind ("edit / continue from here") is unavailable, with an explanation on click. A copy that later ships `jiti` gets the bridge back automatically. A full pi install (the official installer's `~/.pi/agent`, a global npm install) is not affected.
- Stopping a turn recovers queued text but not queued image attachments.
- Not an official pi client, and not endorsed by pi / Earendil. The app icon was drawn with ChatGPT.

## License

MIT — see [LICENSE](LICENSE). pi is MIT licensed by its own authors; see `docs/third-party/pi-agent-LICENSE.txt`.
