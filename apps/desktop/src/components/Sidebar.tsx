import { useRef, useState } from "react";
import { open as openDirectory } from "@tauri-apps/plugin-dialog";

import { api } from "../lib/api";
import type { ProjectGroupInfo, SessionFileInfo } from "../lib/types";
import { sessionPathKey, type SessionRuntime } from "../lib/store";
import piMark from "../assets/pi-mark.png";
import {
  IconArchive,
  IconFolder,
  IconPathInput,
  IconPlus,
  IconSearch,
} from "./Icons";
import { Menu, type MenuItem } from "./Panels";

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
  archivedSessions,
  onOpen,
  onArchive,
  onUnarchive,
  onDelete,
  newSessionProjectDir,
  onNewSession,
}: {
  projects: ProjectGroupInfo[];
  sessions: SessionRuntime[];
  activeId: string | null;
  archivedSessions: string[];
  onSelect: (id: string) => void;
  onOpen: (projectDir: string, sessionPath: string, preview?: string) => void;
  onArchive: (sessionPath: string) => void;
  onUnarchive: (sessionPath: string) => void;
  onDelete: (sessionPath: string) => void;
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
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    session: SessionFileInfo;
    archived: boolean;
  } | null>(null);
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

  const activeProjectDir = sessions.find(
    (session) => session.info.id === activeId,
  )?.info.projectDir;

  const archived = new Set(archivedSessions.map(sessionPathKey));
  const needle = query.trim().toLowerCase();
  const matches = (group: ProjectGroupInfo, session: SessionFileInfo) =>
    !needle ||
    session.preview.toLowerCase().includes(needle) ||
    group.cwd.toLowerCase().includes(needle);

  const filtered = projects
    .map((group) => ({
      ...group,
      sessions: group.sessions.filter(
        (session) =>
          !archived.has(sessionPathKey(session.path)) &&
          matches(group, session),
      ),
    }))
    .filter((group) => group.sessions.length > 0 || !needle);
  const archivedItems = projects.flatMap((group) =>
    group.sessions
      .filter(
        (session) =>
          archived.has(sessionPathKey(session.path)) && matches(group, session),
      )
      .map((session) => ({ group, session })),
  );
  const menuItems: MenuItem[] = menu
    ? [
        {
          label: menu.archived ? "取消归档" : "归档",
          onSelect: () => {
            if (menu.archived) onUnarchive(menu.session.path);
            else onArchive(menu.session.path);
          },
        },
        {
          label: "删除会话文件",
          tone: "danger",
          onSelect: () => onDelete(menu.session.path),
        },
      ]
    : [];

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <img src={piMark} alt="" />
        <strong>Pi</strong>
      </div>
      <div className="sidebar-top">
        <button
          type="button"
          className="btn ghost sidebar-new-btn"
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
          className="btn ghost sidebar-folder-btn"
          onClick={() => void chooseProject()}
          disabled={picking}
          aria-label="打开项目…"
          title={picking ? "选择中…" : "打开项目…"}
        >
          <IconFolder size={14} />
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
          placeholder="搜索"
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
        {filtered.length === 0 && archivedItems.length === 0 && (
          <div className="sidebar-empty">
            {needle ? "没有匹配" : "暂无会话"}
          </div>
        )}

        {filtered.map((group, index) => {
          const isOpen =
            expanded[group.cwd] ??
            (activeProjectDir ? group.cwd === activeProjectDir : index === 0);
          const label = projectLabel(group.cwd);
          return (
            <Section
              key={group.cwd}
              title={label}
              fullTitle={group.cwd}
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
                      onMenu={(x, y) =>
                        setMenu({ x, y, session, archived: false })
                      }
                    />
                  );
                })}
            </Section>
          );
        })}
        {archivedItems.length > 0 && (
          <Section
            title={`已归档 ${archivedItems.length}`}
            icon="archive"
            open={archiveOpen}
            onToggle={() => setArchiveOpen((open) => !open)}
          >
            {archiveOpen &&
              archivedItems.map(({ group, session }) => {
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
                    onMenu={(x, y) =>
                      setMenu({ x, y, session, archived: true })
                    }
                  />
                );
              })}
          </Section>
        )}
      </div>
      <Menu anchor={menu} items={menuItems} onClose={() => setMenu(null)} />
    </aside>
  );
}

function Section({
  title,
  fullTitle,
  children,
  open,
  onToggle,
  onQuickNew,
  icon = "folder",
}: {
  title: string;
  /** Optional full path shown on hover when `title` is a shortened name. */
  fullTitle?: string;
  children: React.ReactNode;
  open?: boolean;
  onToggle?: () => void;
  onQuickNew?: () => void;
  icon?: "folder" | "archive";
}) {
  const hoverTitle = fullTitle ?? title;
  return (
    <div className="sidebar-section">
      <div className="sidebar-section-head">
        <div className="sidebar-section-row">
          <button
            type="button"
            className="sidebar-section-title"
            onClick={onToggle}
            aria-expanded={open}
          >
            <span className="project-icon" aria-hidden="true">
              {icon === "archive" ? (
                <IconArchive size={15} />
              ) : (
                <IconFolder size={15} />
              )}
            </span>
            <span className="truncate" title={hoverTitle}>
              {title}
            </span>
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
  onMenu,
}: {
  session: SessionFileInfo;
  /** A tab already shows this file; clicking only focuses it. */
  opened: boolean;
  /** That tab is the one on screen. */
  active: boolean;
  onOpen: () => void;
  onMenu: (x: number, y: number) => void;
}) {
  const date = new Date(session.modifiedAt);
  const when = Number.isFinite(date.getTime()) ? formatWhen(date) : "";
  const label = session.preview || "（空会话）";
  return (
    <div
      className={`session-row file${opened ? " open" : ""}${active ? " active" : ""}`}
      onContextMenu={(event) => {
        event.preventDefault();
        onMenu(event.clientX, event.clientY);
      }}
    >
      <button
        type="button"
        className="session-open"
        onClick={onOpen}
        onAuxClick={(event) => {
          if (event.button === 1) {
            event.preventDefault();
            onOpen();
          }
        }}
        title={`${session.path}\n点击在新标签打开 · 已打开则直接切换`}
      >
        <span className="session-label truncate">{label}</span>
        {when && (
          <span className="session-meta" title={session.path}>
            {when}
          </span>
        )}
      </button>
      <button
        type="button"
        className="session-menu"
        aria-label={`会话操作：${label}`}
        aria-haspopup="menu"
        title="会话操作"
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          onMenu(rect.right, rect.bottom);
        }}
      >
        ⋯
      </button>
    </div>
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
