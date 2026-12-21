import { useCallback, useEffect, useRef, useState } from "react";

import { useSessions, projectDirFor, tabTitle } from "./lib/store";
import { Sidebar, projectLabel } from "./components/Sidebar";
import { formatTokens } from "./components/Transcript";
import { ContextRing } from "./components/Composer";
import { ContextStats } from "./components/ContextStats";
import { SessionColumn } from "./components/SessionColumn";
import { Dock, type DockTab } from "./components/Dock";
import {
  IconCommand,
  IconDock,
  IconFolder,
  IconLaptop,
  IconSend,
  IconSettings,
  IconSidebar,
  IconTree,
} from "./components/Icons";
import {
  CommandPalette,
  ConfirmDialog,
  ForkDialog,
  Menu,
  RenameDialog,
  type MenuItem,
  SessionTreePanel,
  SearchDialog,
  SettingsDialog,
} from "./components/Panels";
import { api, onOpenRequest } from "./lib/api";
import {
  appendMention,
  formatMentionInsert,
  relativeToProject,
} from "./lib/fileMention";
import { revealInPreview } from "./components/Markdown";
import type { PiUpdateStatus, SearchHit } from "./lib/types";

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.round(value)));

/** Compact VS Code 2026 Light update status shown next to the toolbar. */
function PiUpdateBadge({
  update,
  onOpenSettings,
}: {
  update: PiUpdateStatus | null;
  onOpenSettings: () => void;
}) {
  if (!update) return null;
  let tone = "available";
  let label = "";
  let title = "";
  if (update.phase === "downloading") {
    tone = "working";
    label = `正在拉取 Pi${update.latestVersion ? ` v${update.latestVersion}` : ""}`;
    title = "正在从 npm 官方源下载并校验 Pi，新会话将使用新版本";
  } else if (update.phase === "installing") {
    tone = "working";
    label = update.currentVersion ? "正在更新 Pi…" : "正在安装 Pi…";
    title = update.message ?? "Pi 安装/更新任务正在进行";
  } else if (update.downloaded) {
    tone = "done";
    label = `Pi 已更新${update.currentVersion ? ` · v${update.currentVersion}` : ""}`;
    title = "新版 Pi 已就绪，新会话生效；点击查看设置";
  } else if (update.updateAvailable) {
    label = `Pi 有更新${update.latestVersion ? ` · v${update.latestVersion}` : ""}`;
    title = `当前 ${update.currentVersion ?? "未知版本"} → ${update.latestVersion ?? "新版本"}；点击查看设置`;
  } else {
    return null;
  }
  return (
    <button
      type="button"
      className={`pi-update-badge ${tone}`}
      title={title}
      aria-label={label}
      onClick={onOpenSettings}
    >
      <span className="pi-update-dot" aria-hidden="true" />
      <span className="pi-update-text">{label}</span>
    </button>
  );
}

/** The whole app: sidebar + session tabs + transcript + composer. */
export default function App() {
  const store = useSessions();
  const { active, sessions, activeId, install, loading, error, piUpdate } =
    store;

  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    sessionId: string;
  } | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteError, setPaletteError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [focusEntry, setFocusEntry] = useState<string | null>(null);
  const [forkOpen, setForkOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [deletePath, setDeletePath] = useState<string | null>(null);
  const [forkMessages, setForkMessages] = useState<
    { entryId: string; text: string }[] | null
  >(null);
  const [treeOpen, setTreeOpen] = useState(false);
  const [splitId, setSplitId] = useState<string | null>(null);
  const [statsOpen, setStatsOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [dockOpen, setDockOpen] = useState(true);
  const [dockTab, setDockTab] = useState<DockTab>("files");
  const [sidebarDragWidth, setSidebarDragWidth] = useState<number | null>(null);
  const [dockDragWidth, setDockDragWidth] = useState<number | null>(null);
  const [gitRefreshTick, setGitRefreshTick] = useState(0);
  const prevBusyRef = useRef<{ id: string | null; busy: boolean }>({
    id: null,
    busy: false,
  });
  const [previewRequest, setPreviewRequest] = useState<{
    path: string;
    requestId: number;
  } | null>(null);
  const previewSequence = useRef(0);
  const previewProjectRef = useRef<string | null>(null);
  const [welcomeText, setWelcomeText] = useState("");
  const [startingHome, setStartingHome] = useState(false);
  const [welcomeError, setWelcomeError] = useState<string | null>(null);
  const [newTabPending, setNewTabPending] = useState(false);
  const tabsRef = useRef<HTMLDivElement>(null);

  const sidebarWidth = sidebarDragWidth ?? store.settings?.sidebarWidth ?? 300;
  const dockWidth = dockDragWidth ?? store.settings?.dockWidth ?? 320;

  // Refresh the right dock's git status badge automatically when a turn settles.
  useEffect(() => {
    const prev = prevBusyRef.current;
    const currentId = active?.info.id ?? null;
    const currentBusy = Boolean(active?.busy);
    if (prev.id === currentId && prev.busy && !currentBusy) {
      setGitRefreshTick((tick) => tick + 1);
    }
    prevBusyRef.current = { id: currentId, busy: currentBusy };
  }, [active?.info.id, active?.busy]);

  const startResizeSidebar = (event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    let latest = startWidth;
    document.body.classList.add("resizing-cols");
    const onMove = (moveEvent: MouseEvent) => {
      latest = clamp(startWidth + (moveEvent.clientX - startX), 220, 480);
      setSidebarDragWidth(latest);
    };
    const onUp = () => {
      document.body.classList.remove("resizing-cols");
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setSidebarDragWidth(null);
      if (latest !== startWidth) {
        void store.updateSettings({ sidebarWidth: latest });
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startResizeDock = (event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = dockWidth;
    let latest = startWidth;
    document.body.classList.add("resizing-cols");
    const onMove = (moveEvent: MouseEvent) => {
      latest = clamp(startWidth - (moveEvent.clientX - startX), 240, 620);
      setDockDragWidth(latest);
    };
    const onUp = () => {
      document.body.classList.remove("resizing-cols");
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setDockDragWidth(null);
      if (latest !== startWidth) {
        void store.updateSettings({ dockWidth: latest });
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  /** Start chatting without picking a project: open a session in the
   * user's home directory ("此计算机") and send the first message. */
  const startHomeSession = async (text: string) => {
    if (!text.trim() || startingHome) return;
    setStartingHome(true);
    setWelcomeError(null);
    let sessionId: string | null = null;
    try {
      const home = await api.defaultProjectDir();
      sessionId = await store.openProject(home);
      if (!sessionId) {
        setWelcomeError("无法打开默认工作目录，请从左侧选择具体项目。");
        return;
      }
      await store.sendTo(sessionId, text.trim());
      setWelcomeText("");
    } catch (cause) {
      if (sessionId) {
        store.setDraft(sessionId, { text: text.trim(), images: [] });
      }
      setWelcomeError(`无法开始对话：${String(cause)}`);
    } finally {
      setStartingHome(false);
    }
  };

  // A reveal can originate before the preview tab (or the whole dock) mounts.
  // Keep the request in App so no component has to be mounted to receive it.
  useEffect(() => {
    const onReveal = (event: Event) => {
      const path = (event as CustomEvent<{ path?: string }>).detail?.path;
      if (!path) return;
      previewSequence.current += 1;
      setPreviewRequest({ path, requestId: previewSequence.current });
      setDockOpen(true);
      setDockTab("preview");
    };
    window.addEventListener("pi-workbench:reveal", onReveal);
    return () => window.removeEventListener("pi-workbench:reveal", onReveal);
  }, []);

  // Preview is global, so a tab in another project would otherwise keep the
  // previous file (and its unsaved edit) on screen.
  useEffect(() => {
    const dir = active?.info.projectDir ?? null;
    const previous = previewProjectRef.current;
    previewProjectRef.current = dir;
    if (previous === dir || !previewRequest) return;
    if (dir && pathBelongsToProject(previewRequest.path, dir)) return;
    setPreviewRequest(null);
  }, [active?.info.projectDir, previewRequest]);

  const openPalette = useCallback(() => {
    if (!activeId) return;
    setPaletteError(null);
    setPaletteOpen(true);
    void store.loadCommands().catch((cause) => {
      setPaletteError(`无法加载命令：${String(cause)}`);
    });
  }, [activeId, store.loadCommands]);

  const searchSessions = useCallback(
    (request: {
      query: string;
      caseSensitive: boolean;
      wholeWord: boolean;
      regex: boolean;
    }) => api.searchSessions(request),
    [],
  );

  const openSearchHit = useCallback(
    async (hit: SearchHit) => {
      const dir = hit.cwd || projectDirFor(hit.sessionPath, store.projects);
      if (!dir) return;
      setSearchOpen(false);
      setFocusEntry(hit.entryId);
      await store.openProject(dir, hit.sessionPath);
    },
    [store],
  );

  /** A new session tab in the current (or default) project. */
  const newSessionTab = useCallback(async () => {
    if (newTabPending) return null;
    setNewTabPending(true);
    try {
      const projectDir =
        store.active?.info.projectDir ??
        store.sessions[store.sessions.length - 1]?.info.projectDir ??
        store.settings?.lastProject ??
        (await api.defaultProjectDir());
      return await store.openProject(projectDir);
    } catch (cause) {
      console.error("Unable to create a new session tab", cause);
      return null;
    } finally {
      setNewTabPending(false);
    }
  }, [
    newTabPending,
    store.active?.info.projectDir,
    store.openProject,
    store.sessions,
    store.settings?.lastProject,
  ]);

  // Keep the active tab in view and let the wheel scroll the strip sideways.
  useEffect(() => {
    const element = tabsRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (element.scrollWidth <= element.clientWidth) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      event.preventDefault();
      element.scrollLeft += event.deltaY;
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [sessions.length]);

  useEffect(() => {
    if (!activeId) return;
    const node = tabsRef.current?.querySelector(
      `[data-tab-id="${CSS.escape(activeId)}"]`,
    );
    if (
      node instanceof HTMLElement &&
      typeof node.scrollIntoView === "function"
    )
      node.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeId, sessions.length]);

  // Ctrl/Cmd+K opens the command palette, Ctrl+B toggles the right dock.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const tabs = store.sessions;
      const activeIndex = tabs.findIndex(
        (runtime) => runtime.info.id === store.activeId,
      );
      const selectTab = (offset: number) => {
        if (tabs.length === 0) return;
        const next = (activeIndex + offset + tabs.length) % tabs.length;
        store.setActiveId(tabs[next].info.id);
      };
      const overlayOpen =
        settingsOpen ||
        paletteOpen ||
        searchOpen ||
        forkOpen ||
        renameOpen ||
        deletePath !== null ||
        menu !== null ||
        treeOpen;
      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        if (event.key === "Tab") {
          event.preventDefault();
          selectTab(event.shiftKey ? -1 : 1);
        } else if (event.key === "w" || event.key === "W") {
          if (!overlayOpen && store.activeId) {
            event.preventDefault();
            void store.closeSession(store.activeId);
          }
        } else if (/^[1-9]$/.test(event.key) && !event.shiftKey) {
          const index = Number(event.key) - 1;
          if (index < tabs.length) {
            event.preventDefault();
            store.setActiveId(tabs[index].info.id);
          }
        }
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (paletteOpen) setPaletteOpen(false);
        else openPalette();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "b") {
        event.preventDefault();
        setDockOpen((open) => !open);
      }
      if ((event.ctrlKey || event.metaKey) && event.key === "`") {
        event.preventDefault();
        setDockOpen(true);
        setDockTab("terminal");
      }
      if ((event.ctrlKey || event.metaKey) && event.key === "\\") {
        event.preventDefault();
        setSidebarOpen((open) => !open);
      }
      if (
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === "f"
      ) {
        event.preventDefault();
        setSearchOpen((open) => !open);
      }
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !menu &&
        !paletteOpen &&
        !settingsOpen &&
        !searchOpen &&
        !forkOpen &&
        !renameOpen &&
        !deletePath &&
        active?.busy &&
        !active.stopping
      ) {
        if (
          event.target instanceof HTMLElement &&
          event.target.closest('[aria-modal="true"], [role="menu"]')
        ) {
          return;
        }
        event.preventDefault();
        void store.abort();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    store,
    openPalette,
    paletteOpen,
    searchOpen,
    settingsOpen,
    forkOpen,
    renameOpen,
    deletePath,
    menu,
    treeOpen,
  ]);

  const loadTree = store.loadTree;
  // Load the tree when its panel opens.
  useEffect(() => {
    if (treeOpen) void loadTree();
  }, [treeOpen, loadTree]);

  // A second launch forwards its arguments here; open them immediately.
  //
  // Rust emits through Tauri's event system, so this must use a Tauri listener:
  // `window.addEventListener` only sees events dispatched inside the webview.
  useEffect(() => {
    return onOpenRequest(() => {
      void (async () => {
        const intent = await api.takeStartupIntent();
        if (intent?.session_path) {
          const dir = projectDirFor(intent.session_path, store.projects);
          if (dir) await store.openProject(dir, intent.session_path);
          return;
        }
        if (intent?.project_dir) {
          await store.openProject(intent.project_dir);
        }
      })().catch((cause) =>
        console.error("Unable to open launch request", cause),
      );
    });
  }, [store.openProject, store.projects]);

  // Remember the last project so a restart can offer it again.
  useEffect(() => {
    if (
      active?.info.projectDir &&
      store.settings?.lastProject !== active.info.projectDir
    ) {
      void store.updateSettings({ lastProject: active.info.projectDir });
    }
  }, [
    active?.info.projectDir,
    store.settings?.lastProject,
    store.updateSettings,
  ]);

  useEffect(() => {
    const title = active?.windowTitle?.trim() || "Pi Workbench";
    void api
      .setWindowTitle(title)
      .catch((cause) => console.error("Unable to set window title", cause));
  }, [active?.info.id, active?.windowTitle]);

  const runCommand = useCallback(
    async (name: string) => {
      if (!activeId) throw new Error("请先打开一个会话");
      // Slash commands are sent as a normal prompt, prefixed with `/`.
      await api.sendPrompt(activeId, `/${name}`);
    },
    [activeId],
  );

  const openFork = useCallback(async () => {
    if (!activeId) return;
    setForkOpen(true);
    setForkMessages(null);
    try {
      const result = await api.getForkMessages(activeId);
      setForkMessages(result.messages ?? []);
    } catch {
      setForkMessages([]);
    }
  }, [activeId]);

  const handleFork = useCallback(
    (entryId: string) => {
      void store.fork(entryId);
    },
    [store.fork],
  );

  const splitRuntime =
    splitId && splitId !== activeId
      ? (sessions.find((runtime) => runtime.info.id === splitId) ?? null)
      : null;

  useEffect(() => {
    if (!splitId) return;
    if (!sessions.some((runtime) => runtime.info.id === splitId)) {
      setSplitId(null);
    }
  }, [sessions, splitId]);

  const toggleSplit = async () => {
    if (splitId) {
      setSplitId(null);
      return;
    }
    if (!activeId) return;
    const other = sessions.find((runtime) => runtime.info.id !== activeId);
    if (other) {
      setSplitId(other.info.id);
      return;
    }
    const previous = activeId;
    const created = await newSessionTab();
    if (created && previous && created !== previous) setSplitId(previous);
  };

  const focusPane = (id: string) => {
    if (id === activeId) return;
    if (splitId === id) {
      setSplitId(activeId);
    }
    store.setActiveId(id);
  };

  const openSessionMenu = (sessionId: string, x: number, y: number) => {
    store.setActiveId(sessionId);
    setMenu({ x, y, sessionId });
  };

  const menuItems: MenuItem[] = activeId
    ? [
        {
          label: "刷新状态与用量",
          onSelect: () => void store.refreshState(),
        },
        {
          label: "最小化到托盘",
          onSelect: () => {
            void api
              .minimizeToTray()
              .catch((cause) =>
                console.error("Unable to minimize to tray", cause),
              );
          },
        },
        { kind: "separator" },
        {
          label: "重命名",
          onSelect: () => setRenameOpen(true),
        },
        { label: "从这里分叉…", onSelect: () => void openFork() },
        { label: "克隆为新会话", onSelect: () => void store.clone() },
        {
          label: splitId ? "取消分屏" : "在右侧分屏",
          onSelect: () => void toggleSplit(),
        },
        { kind: "separator" },
        {
          label: "压缩上下文",
          onSelect: () => void store.compact(),
        },
        {
          label: "导出 HTML",
          onSelect: () => {
            void api.exportHtml(activeId).then((result) => {
              if (result?.path) void openPath(result.path);
            });
          },
        },
        { kind: "separator" },
        {
          label: "删除会话文件",
          tone: "danger",
          disabled: !active?.info.sessionPath,
          hint: active?.info.sessionPath ? undefined : "尚未保存",
          onSelect: () => {
            const path = active?.info.sessionPath;
            if (path) setDeletePath(path);
          },
        },
      ]
    : [];

  const extensionStatuses = active
    ? Object.values(active.extensionStatuses).filter((text) => text.trim())
    : [];

  return (
    <div
      className={`app ${sidebarOpen ? "" : "sidebar-collapsed"}`}
      style={{
        gridTemplateColumns: sidebarOpen ? `${sidebarWidth}px 1fr` : "1fr",
      }}
    >
      {sidebarOpen && (
        <div className="sidebar-wrap">
          <Sidebar
            projects={store.projects}
            sessions={sessions}
            activeId={activeId}
            onSelect={store.setActiveId}
            onOpen={(projectDir, sessionPath, preview) =>
              void store.openHistorySession(projectDir, sessionPath, preview)
            }
            onClose={(id) => void store.closeSession(id)}
            newSessionProjectDir={
              active?.info.projectDir ??
              sessions[sessions.length - 1]?.info.projectDir ??
              store.settings?.lastProject ??
              null
            }
            onNewSession={(projectDir) => void store.openProject(projectDir)}
          />
          <div
            className="resizer resizer-sidebar"
            role="separator"
            aria-orientation="vertical"
            aria-label="调整侧栏宽度"
            title="拖动调整侧栏宽度，双击重置"
            onMouseDown={startResizeSidebar}
            onDoubleClick={() =>
              void store.updateSettings({ sidebarWidth: 300 })
            }
          />
        </div>
      )}

      <main className="main">
        {!install?.found && !loading && (
          <div className="banner warn install-banner">
            <span className="install-banner-text">
              {piUpdate?.phase === "installing"
                ? "正在从官网安装 Pi，请在弹出的终端中完成安装…"
                : piUpdate?.phase === "downloading"
                  ? "未检测到本机 Pi，正在从官方源拉取并校验…"
                  : `没有找到 pi：${install?.error ?? "未知原因"}。可从官网安装，或设置 PI_EXECUTABLE。`}
            </span>
            <button
              type="button"
              className="btn secondary install-banner-btn"
              disabled={piUpdate?.phase === "installing"}
              onClick={() => void store.installPi()}
            >
              {piUpdate?.phase === "installing" ? "安装中…" : "从官网安装 Pi"}
            </button>
          </div>
        )}
        {error && <div className="banner error">{error}</div>}

        {sessions.length > 0 && (
          <div className="tabs" ref={tabsRef}>
            {sessions.map((runtime) => {
              const title = tabTitle(runtime);
              return (
                <div
                  key={runtime.info.id}
                  data-tab-id={runtime.info.id}
                  className={`tab ${runtime.info.id === activeId ? "active" : ""}${runtime.opening ? " opening" : ""}`}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    openSessionMenu(
                      runtime.info.id,
                      event.clientX,
                      event.clientY,
                    );
                  }}
                  onAuxClick={(event) => {
                    if (event.button === 1) {
                      event.preventDefault();
                      void store.closeSession(runtime.info.id);
                    }
                  }}
                >
                  <button
                    type="button"
                    className="tab-select"
                    onClick={() => store.setActiveId(runtime.info.id)}
                    title={`${title}\n${runtime.info.projectDir}`}
                    aria-current={
                      runtime.info.id === activeId ? "page" : undefined
                    }
                  >
                    <span
                      className={`tab-dot ${runtime.busy ? "busy" : ""}${runtime.opening ? " opening" : ""}`}
                    />
                    <span className="tab-label">{title}</span>
                  </button>
                  <button
                    type="button"
                    className="tab-action"
                    aria-label={`会话操作：${title}`}
                    aria-haspopup="menu"
                    title="会话操作"
                    onClick={(event) => {
                      const rect = event.currentTarget.getBoundingClientRect();
                      openSessionMenu(runtime.info.id, rect.right, rect.bottom);
                    }}
                  >
                    ⋯
                  </button>
                  <button
                    type="button"
                    className="session-close"
                    aria-label={`关闭会话：${title}`}
                    onClick={() => void store.closeSession(runtime.info.id)}
                    title="关闭会话（Ctrl+W）"
                  >
                    ×
                  </button>
                </div>
              );
            })}
            <button
              type="button"
              className="tab-new"
              aria-label="新建会话标签"
              title="新建会话（当前项目）"
              onClick={() => void newSessionTab()}
              disabled={newTabPending}
            >
              +
            </button>
          </div>
        )}

        {active ? (
          <>
            <header className="toolbar">
              <div className="toolbar-left">
                <button
                  type="button"
                  className={`btn ghost toolbar-icon-btn ${sidebarOpen ? "active" : ""}`}
                  onClick={() => setSidebarOpen((open) => !open)}
                  aria-pressed={sidebarOpen}
                  aria-label={sidebarOpen ? "收起侧栏" : "展开侧栏"}
                  title="切换侧栏（Ctrl+\）"
                >
                  <IconSidebar size={15} />
                </button>
                <ContextRing
                  percent={active.stats?.percent}
                  tokens={active.stats?.tokens}
                  contextWindow={active.stats?.contextWindow}
                  onClick={() => {
                    setStatsOpen((open) => {
                      if (!open) void store.refreshState();
                      return !open;
                    });
                  }}
                />
                {statsOpen && active.sessionStats && (
                  <ContextStats
                    stats={active.sessionStats}
                    onClose={() => setStatsOpen(false)}
                  />
                )}
                {active.stats?.cost != null && (
                  <span className="toolbar-cost" title="本次会话累计费用">
                    ${active.stats.cost.toFixed(4)}
                  </span>
                )}
              </div>
              <div className="toolbar-right">
                <PiUpdateBadge
                  update={piUpdate}
                  onOpenSettings={() => setSettingsOpen(true)}
                />
                <button
                  type="button"
                  className="btn ghost btn-icon-text"
                  onClick={openPalette}
                  title="命令面板（Ctrl+K）"
                >
                  <IconCommand size={14} />
                  命令
                </button>
                <button
                  type="button"
                  className={`btn ghost btn-icon-text ${treeOpen ? "active" : ""}`}
                  onClick={() => setTreeOpen(!treeOpen)}
                  aria-pressed={treeOpen}
                  title="会话树"
                >
                  <IconTree size={14} />
                  会话树
                </button>
                <button
                  type="button"
                  className={`btn ghost btn-icon-text ${splitRuntime ? "active" : ""}`}
                  onClick={() => void toggleSplit()}
                  aria-pressed={Boolean(splitRuntime)}
                  title={splitRuntime ? "取消分屏" : "双会话分屏"}
                >
                  分屏
                </button>
                <button
                  type="button"
                  className={`btn ghost btn-icon-text ${dockOpen ? "active" : ""}`}
                  onClick={() => setDockOpen(!dockOpen)}
                  aria-pressed={dockOpen}
                  title="右侧工作台（Ctrl+B）"
                >
                  <IconDock size={14} />
                  面板
                </button>
                <button
                  type="button"
                  className="btn ghost btn-icon-text"
                  onClick={() => setSearchOpen(true)}
                  title="搜索会话（Ctrl+Shift+F）"
                >
                  搜索
                </button>
                <button
                  type="button"
                  className="btn ghost btn-icon-text"
                  onClick={() => setSettingsOpen(true)}
                  title="设置"
                >
                  <IconSettings size={14} />
                  设置
                </button>
              </div>
            </header>

            <div className="body">
              <div className={`session-split ${splitRuntime ? "open" : ""}`}>
                {(splitRuntime ? [active, splitRuntime] : [active]).map(
                  (runtime) => (
                    <SessionColumn
                      key={runtime.info.id}
                      runtime={runtime}
                      focused={runtime.info.id === active.info.id}
                      expandTools={store.settings?.expandTools ?? false}
                      treeOpen={treeOpen}
                      focusEntryId={focusEntry}
                      onFocus={() => focusPane(runtime.info.id)}
                      onNavigate={(entryId, editorText) => {
                        focusPane(runtime.info.id);
                        void store.navigateTo(
                          runtime.info.id,
                          entryId,
                          editorText,
                        );
                      }}
                      onFork={(entryId) => {
                        focusPane(runtime.info.id);
                        void store.forkTo(runtime.info.id, entryId);
                      }}
                      onOpenCommands={openPalette}
                      onDraftChange={(draft) =>
                        store.setDraft(runtime.info.id, draft)
                      }
                      onSend={(text, images) =>
                        store.sendTo(runtime.info.id, text, images)
                      }
                      onSteer={(text, images) =>
                        store.steerTo(runtime.info.id, text, images)
                      }
                      onFollowUp={(text, images) =>
                        store.followUpTo(runtime.info.id, text, images)
                      }
                      onAbort={() => void store.abortTo(runtime.info.id)}
                      onAnswer={(requestId, reply) =>
                        store.answerUiTo(runtime.info.id, requestId, reply)
                      }
                      onConfigureModel={(provider, modelId, thinkingLevel) =>
                        store.configureModelTo(
                          runtime.info.id,
                          provider,
                          modelId,
                          thinkingLevel,
                        )
                      }
                      treePanel={
                        <SessionTreePanel
                          tree={runtime.tree}
                          onFork={handleFork}
                          onClose={() => setTreeOpen(false)}
                        />
                      }
                    />
                  ),
                )}
              </div>
              {dockOpen && (
                <>
                  <div
                    className="resizer resizer-dock"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="调整右侧面板宽度"
                    title="拖动调整右侧面板宽度，双击重置"
                    onMouseDown={startResizeDock}
                    onDoubleClick={() =>
                      void store.updateSettings({ dockWidth: 320 })
                    }
                  />
                  <Dock
                    projectDir={active.info.projectDir}
                    sessionId={active.info.id}
                    widgets={active.extensionWidgets}
                    tab={dockTab}
                    onTab={setDockTab}
                    onReveal={revealInPreview}
                    onMention={(path, isDir) => {
                      const relative = relativeToProject(
                        path,
                        active.info.projectDir,
                      );
                      if (!relative) return;
                      store.setDraft(active.info.id, {
                        ...active.draft,
                        text: appendMention(
                          active.draft.text,
                          formatMentionInsert(relative, isDir),
                          isDir,
                        ),
                      });
                    }}
                    previewRequest={previewRequest}
                    width={dockWidth}
                    refreshTick={gitRefreshTick}
                  />
                </>
              )}
            </div>

            {active.stats?.totalTokens != null && (
              <footer
                className="statusbar"
                title={`pid ${active.info.pid} · ${active.info.launchSource}${
                  active.state?.sessionFile
                    ? `\n${active.state.sessionFile}`
                    : ""
                }`}
              >
                <span className="status-project">{active.info.projectDir}</span>
                {extensionStatuses.length > 0 && (
                  <span
                    className="status-extension"
                    title={extensionStatuses.join("\n")}
                  >
                    {extensionStatuses[0]}
                    {extensionStatuses.length > 1
                      ? ` +${extensionStatuses.length - 1}`
                      : ""}
                  </span>
                )}
                <span className="status-tokens">
                  tokens {formatTokens(active.stats.totalTokens!)}
                  {active.stats.contextWindow
                    ? ` / ${formatTokens(active.stats.contextWindow)}`
                    : ""}
                </span>
              </footer>
            )}
          </>
        ) : (
          <div className="placeholder">
            {!sidebarOpen && (
              <div className="welcome-topbar">
                <button
                  type="button"
                  className="btn ghost toolbar-icon-btn"
                  onClick={() => setSidebarOpen(true)}
                  aria-label="展开侧栏"
                  title="展开侧栏（Ctrl+\）"
                >
                  <IconSidebar size={15} />
                </button>
              </div>
            )}
            {loading ? (
              <p>正在加载…</p>
            ) : (
              <>
                <div className="welcome-card">
                  <div className="welcome-status">
                    <div className="welcome-pill">
                      <span className="welcome-pill-dot" aria-hidden="true" />
                      {install?.found
                        ? `Pi ${install.version ?? ""} 已就绪`
                        : piUpdate?.phase === "installing"
                          ? "正在从官网安装 Pi…"
                          : "未检测到 Pi"}
                    </div>
                    <PiUpdateBadge
                      update={piUpdate}
                      onOpenSettings={() => setSettingsOpen(true)}
                    />
                  </div>
                  <h1 className="welcome-title">我们要构建什么？</h1>
                  <p className="welcome-sub">
                    {install?.found
                      ? "直接输入即可开始，默认在你的用户目录工作；也可从下方快速切入最近项目"
                      : piUpdate?.phase === "installing"
                        ? "安装完成后会自动刷新，无需重启工作台"
                        : "可从上方一键从官网安装，或设置 PI_EXECUTABLE"}
                  </p>
                  <form
                    className="welcome-composer"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void startHomeSession(welcomeText);
                    }}
                  >
                    <textarea
                      value={welcomeText}
                      rows={2}
                      placeholder="随心输入，Enter 开始，Shift+Enter 换行…"
                      aria-label="开始新对话"
                      onChange={(event) => setWelcomeText(event.target.value)}
                      onKeyDown={(event) => {
                        if (
                          event.key === "Enter" &&
                          !event.shiftKey &&
                          !event.nativeEvent.isComposing
                        ) {
                          event.preventDefault();
                          void startHomeSession(welcomeText);
                        }
                      }}
                      disabled={startingHome}
                    />
                    <div className="welcome-composer-bar">
                      <span
                        className="welcome-context"
                        title="默认在你的用户目录开始；左侧可选具体项目"
                      >
                        <IconLaptop size={13} />
                        此计算机
                      </span>
                      <button
                        type="submit"
                        className="btn primary btn-icon-text"
                        disabled={!welcomeText.trim() || startingHome}
                      >
                        <IconSend size={13} />
                        {startingHome ? "启动中…" : "开始"}
                      </button>
                    </div>
                  </form>
                  {welcomeError && (
                    <p className="welcome-error" role="alert">
                      {welcomeError}
                    </p>
                  )}
                  {store.projects.length > 0 && (
                    <div className="welcome-recent" aria-label="最近项目">
                      <div className="welcome-recent-title">最近项目</div>
                      <div className="welcome-recent-grid">
                        {store.projects.slice(0, 4).map((group) => (
                          <button
                            key={group.cwd}
                            type="button"
                            className="welcome-project-chip"
                            title={group.cwd}
                            onClick={() => void store.openProject(group.cwd)}
                          >
                            <IconFolder size={13} />
                            <span className="truncate">
                              {projectLabel(group.cwd)}
                            </span>
                            <span className="welcome-project-count">
                              {group.sessions.length}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <p className="muted welcome-footer-links">
                    左侧「打开项目…」可选择具体项目目录 ·{" "}
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => setSettingsOpen(true)}
                    >
                      设置
                    </button>
                  </p>
                </div>
              </>
            )}
          </div>
        )}

        <Menu anchor={menu} items={menuItems} onClose={() => setMenu(null)} />

        <CommandPalette
          open={paletteOpen}
          commands={active?.commands ?? null}
          busy={active?.busy ?? false}
          error={paletteError}
          onRun={runCommand}
          onClose={() => setPaletteOpen(false)}
        />

        <ForkDialog
          open={forkOpen}
          messages={forkMessages}
          onPick={(entryId) => void store.fork(entryId)}
          onClose={() => setForkOpen(false)}
        />

        <SearchDialog
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          onSearch={searchSessions}
          onOpenHit={(hit) => void openSearchHit(hit)}
        />

        <SettingsDialog
          open={settingsOpen}
          settings={
            store.settings ?? {
              theme: "light",
              fontSize: 14,
              fontFamily: "",
              sidebarWidth: 300,
              dockWidth: 320,
              expandTools: false,
              logLevel: "info",
              minimizeToTray: true,
              autoUpdatePi: true,
              piSetups: [],
            }
          }
          settingsPath={store.settingsPath}
          piVersion={install?.version}
          piUpdate={store.piUpdate}
          onCheckPiUpdates={() => void store.checkPiUpdates()}
          onApplyPiUpdate={() => void store.applyPiUpdate()}
          onChange={(patch) => void store.updateSettings(patch)}
          onClose={() => setSettingsOpen(false)}
          configProjectDir={active?.info.projectDir ?? null}
          onReveal={
            // The preview dock only exists with an open session.
            active
              ? (path) => {
                  revealInPreview(path);
                  setSettingsOpen(false);
                }
              : undefined
          }
        />

        <RenameDialog
          open={renameOpen}
          current={active?.info.label ?? ""}
          onSubmit={async (name) => {
            await store.rename(name);
          }}
          onClose={() => setRenameOpen(false)}
        />

        <ConfirmDialog
          open={deletePath !== null}
          title="删除会话文件？"
          message={`此操作会关闭对应会话，并将文件移到回收站（若系统支持）。\n${deletePath ?? ""}`}
          confirmLabel="删除会话"
          pendingLabel="正在删除…"
          danger
          onConfirm={async () => {
            if (deletePath) await store.deleteSession(deletePath);
          }}
          onClose={() => setDeletePath(null)}
        />

        <div className="toast-stack">
          {sessions.flatMap((runtime) =>
            runtime.toasts.map((toast) => (
              <div
                key={`${runtime.info.id}-${toast.id}`}
                className="toast"
                role="alert"
                title={`会话：${runtime.info.label}`}
              >
                {runtime.info.id !== activeId && (
                  <span className="toast-session">{tabTitle(runtime)}</span>
                )}
                <span>{toast.message}</span>
                <button
                  type="button"
                  className="toast-close"
                  aria-label={`关闭${runtime.info.label}的错误提示`}
                  onClick={() => store.dismissToast(toast.id)}
                >
                  ×
                </button>
              </div>
            )),
          )}
        </div>
      </main>
    </div>
  );
}

function pathBelongsToProject(path: string, projectDir: string): boolean {
  const norm = (value: string) =>
    value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const file = norm(path);
  const root = norm(projectDir);
  return file === root || file.startsWith(`${root}/`);
}

/** Ask the OS to open an exported file. */
async function openPath(path: string) {
  try {
    const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
    revealItemInDir(path);
  } catch {
    // The opener plugin is optional; ignore failures.
  }
}
