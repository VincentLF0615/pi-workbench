import { useRef, useState } from "react";
import { open as openDirectory } from "@tauri-apps/plugin-dialog";

import { api } from "../lib/api";
import type { ProjectGroupInfo, SessionFileInfo } from "../lib/types";
import { sessionPathKey, tabTitle, type SessionRuntime } from "../lib/store";
import piMark from "../assets/pi-mark.png";
import { IconFolder, IconPathInput, IconPlus, IconSearch } from "./Icons";

/** A friendly project name: the path's last segment, falling back to the
 * whole path for drive roots like `E:\`. */
export function projectLabel(cwd: string): string {
  const trimmed = cwd.replace(/[\\/]+$/, "");
  const base = trimmed.split(/[\\/]/).pop() ?? trimmed;
  // `E:\` trims to `E:` whose base is a bare drive; keep the original.
  return /^[A-Za-z]:$/.test(base) ? cwd : base.length > 0 ? base : cwd;
}

/** Left sidebar: projects, their sessions, and the sessions open in this app. */
export function Sidebar({
  projects,
  sessions,
  activeId,
  onSelect,
  onOpen,
  onClose,
  newSessionProjectDir,
  onNewSession,
}: {
  projects: ProjectGroupInfo[];
  sessions: SessionRuntime[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onOpen: (projectDir: string, sessionPath: string, preview?: string) => void;
  onClose: (id: string) => void;
  newSessionProjectDir: string | null;
  onNewSession: (projectDir: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [adding, setAdding] = useState(false);
  const [newPath, setNewPath] = useState("");
  const [picking, setPicking] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const projectInput = useRef<HTMLInputElement>(null);

  const revealProjectInput = () => {
    setPickError(null);
    setAdding(true);
    window.setTimeout(() => projectInput.current?.focus(), 0);
  };

  const chooseProject = async () => {
    if (picking) return;
    setPicking(true);
    setPickError(null);
    try {
      const selected = await openDirectory({
        directory: true,
        multiple: false,
        title: "选择 Pi 项目目录",
        defaultPath: newSessionProjectDir ?? undefined,
      });
      if (typeof selected === "string" && selected.trim()) {
        setAdding(false);
        setNewPath("");
        onNewSession(selected);
      }
    } catch (cause) {
      setPickError(`目录选择器不可用：${String(cause)}。请手动输入路径。`);
      setAdding(true);
      window.setTimeout(() => projectInput.current?.focus(), 0);
    } finally {
      setPicking(false);
    }
  };

  // Tabs already showing a history file, keyed the way Windows compares paths.
  const openByPath = new Map(
    sessions.map((runtime) => [
      sessionPathKey(runtime.info.sessionPath),
      runtime,
    ]),
  );

  const filtered = projects
    .map((group) => ({
      ...group,
      sessions: group.sessions.filter(
        (session) =>
          !query.trim() ||
          session.preview.toLowerCase().includes(query.toLowerCase()) ||
          group.cwd.toLowerCase().includes(query.toLowerCase()),
      ),
    }))
    .filter((group) => group.sessions.length > 0 || !query.trim());

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <img src={piMark} alt="" />
        <div>
          <strong>Pi Workbench</strong>
          <small>你的编程工作台</small>
        </div>
      </div>
      <div className="sidebar-top">
        <button
          type="button"
          className="btn primary block btn-icon-text"
          onClick={() => {
            if (newSessionProjectDir) onNewSession(newSessionProjectDir);
            else void chooseProject();
          }}
          disabled={picking}
        >
          <IconPlus size={14} />
          新会话
        </button>
        <button
          type="button"
          className="btn ghost block btn-icon-text"
          onClick={() => void chooseProject()}
          disabled={picking}
        >
          <IconFolder size={14} />
          {picking ? "选择中…" : "打开项目…"}
        </button>
        <button
          type="button"
          className={`btn ghost sidebar-manual-btn ${adding ? "active" : ""}`}
          onClick={() => {
            if (adding) {
              setAdding(false);
              setPickError(null);
            } else {
              revealProjectInput();
            }
          }}
          disabled={picking}
          title="手动输入路径"
          aria-label="手动输入路径"
          aria-pressed={adding}
        >
          <IconPathInput size={14} />
        </button>
      </div>

      {adding && (
        <div className="sidebar-add">
          {pickError && (
            <div className="sidebar-error" role="alert">
              {pickError}
            </div>
          )}
          <input
            ref={projectInput}
            className="input"
            placeholder="项目目录，例如 E:\project"
            value={newPath}
            onChange={(event) => setNewPath(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && newPath.trim()) {
                onNewSession(newPath.trim());
                setAdding(false);
                setNewPath("");
              } else if (event.key === "Escape") {
                setAdding(false);
              }
            }}
            autoFocus
          />
          <button
            type="button"
            className="btn secondary"
            onClick={() => {
              if (newPath.trim()) {
                onNewSession(newPath.trim());
                setAdding(false);
                setNewPath("");
              }
            }}
          >
            打开
          </button>
        </div>
      )}

      <div className="sidebar-search-wrap">
        <IconSearch size={13} className="sidebar-search-icon" />
        <input
          className="input search"
          placeholder="搜索会话…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {query && (
          <button
            type="button"
            className="sidebar-search-clear"
            aria-label="清空搜索"
            onClick={() => setQuery("")}
          >
            ×
          </button>
        )}
      </div>

      <div className="sidebar-scroll">
        {sessions.length > 0 && (
          <Section title="已打开" count={sessions.length}>
            {sessions.map((runtime) => (
              <div
                key={runtime.info.id}
                className={`session-row ${runtime.info.id === activeId ? "active" : ""}`}
              >
                <button
                  type="button"
                  className="session-select"
                  onClick={() => onSelect(runtime.info.id)}
                  title={tabTitle(runtime)}
                  aria-current={
                    runtime.info.id === activeId ? "page" : undefined
                  }
                >
                  <span
                    className={`session-dot ${runtime.busy ? "busy" : ""}`}
                  />
                  <span className="session-label">{tabTitle(runtime)}</span>
                  {runtime.info.closed && (
                    <span className="session-flag">已断开</span>
                  )}
                </button>
                <button
                  type="button"
                  className="session-close"
                  onClick={() => onClose(runtime.info.id)}
                  title="关闭会话"
                  aria-label={`关闭会话：${tabTitle(runtime)}`}
                >
                  ×
                </button>
              </div>
            ))}
          </Section>
        )}

        {filtered.length === 0 && (
          <div className="sidebar-empty">
            {query.trim() ? "没有匹配的会话" : "还没有历史会话"}
          </div>
        )}

        {filtered.map((group) => {
          const isOpen = expanded[group.cwd] ?? group.sessions.length <= 6;
          const label = projectLabel(group.cwd);
          return (
            <Section
              key={group.cwd}
              title={label}
              fullTitle={group.cwd}
              count={group.sessions.length}
              collapsible
              open={isOpen}
              onToggle={() =>
                setExpanded((current) => ({ ...current, [group.cwd]: !isOpen }))
              }
              onQuickNew={() => onNewSession(group.cwd)}
            >
              {isOpen &&
                group.sessions.map((session) => {
                  const opened = openByPath.get(sessionPathKey(session.path));
                  return (
                    <SessionRow
                      key={session.path}
                      session={session}
                      opened={Boolean(opened)}
                      active={opened?.info.id === activeId}
                      onOpen={() =>
                        onOpen(group.cwd, session.path, session.preview)
                      }
                    />
                  );
                })}
            </Section>
          );
        })}
      </div>
    </aside>
  );
}

function Section({
  title,
  fullTitle,
  count,
  children,
  collapsible,
  open,
  onToggle,
  onQuickNew,
}: {
  title: string;
  /** Optional full path shown on hover when `title` is a shortened name. */
  fullTitle?: string;
  count: number;
  children: React.ReactNode;
  collapsible?: boolean;
  open?: boolean;
  onToggle?: () => void;
  onQuickNew?: () => void;
}) {
  const hoverTitle = fullTitle ?? title;
  return (
    <div className="sidebar-section">
      <div className="sidebar-section-head">
        {collapsible ? (
          <div className="sidebar-section-row">
            <button
              type="button"
              className="sidebar-section-title"
              onClick={onToggle}
              aria-expanded={open}
            >
              <span className="caret">{open ? "▾" : "▸"}</span>
              <span className="truncate" title={hoverTitle}>
                {title}
              </span>
              <span className="count">{count}</span>
            </button>
            {onQuickNew && (
              <button
                type="button"
                className="sidebar-section-new"
                onClick={onQuickNew}
                title={`在 ${title} 中新建会话`}
                aria-label={`在 ${title} 中新建会话`}
              >
                <IconPlus size={12} />
              </button>
            )}
          </div>
        ) : (
          <div className="sidebar-section-title">
            <span className="truncate" title={hoverTitle}>
              {title}
            </span>
            <span className="count">{count}</span>
          </div>
        )}
      </div>
      {children}
    </div>
  );
}

function SessionRow({
  session,
  opened,
  active,
  onOpen,
}: {
  session: SessionFileInfo;
  /** A tab already shows this file; clicking only focuses it. */
  opened: boolean;
  /** That tab is the one on screen. */
  active: boolean;
  onOpen: () => void;
}) {
  const date = new Date(session.modifiedAt);
  const when = Number.isFinite(date.getTime()) ? formatWhen(date) : "";
  return (
    <button
      type="button"
      className={`session-row file${opened ? " open" : ""}${active ? " active" : ""}`}
      onClick={onOpen}
      onAuxClick={(event) => {
        if (event.button === 1) {
          event.preventDefault();
          onOpen();
        }
      }}
      title={`${session.path}\n点击在新标签打开 · 已打开则直接切换`}
    >
      <span className="session-label truncate">
        {session.preview || "（空会话）"}
      </span>
      <span className="session-meta">
        {opened && (
          <span className="session-open-flag" title="已在标签栏打开">
            已打开
          </span>
        )}
        {session.messageCount > 0 && <span>{session.messageCount} 条</span>}
        {when && <span>{when}</span>}
      </span>
    </button>
  );
}

function formatWhen(date: Date): string {
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) {
    return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  }
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export { api };
