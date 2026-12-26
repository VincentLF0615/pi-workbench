import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api } from "../lib/api";
import { copyText } from "../lib/clipboard";
import { parseDiffHunks } from "../lib/diffHunks";
import type { FileNode, GitFile, GitStatus, TextFile } from "../lib/types";
import { TerminalPane } from "./TerminalPane";
import {
  IconCheck,
  IconCopy,
  IconExternal,
  IconRefresh,
  IconWrap,
} from "./Icons";

/** Which panel the right dock is showing. */
export type DockTab = "files" | "changes" | "preview" | "logs" | "terminal";
export interface PreviewRequest {
  path: string;
  requestId: number;
}

/**
 * The right-hand workbench dock: file tree, git changes, file preview and
 * pi's stderr log. Each tab loads on demand and caches its result.
 */
export function Dock({
  projectDir,
  sessionId,
  tab,
  onTab,
  onReveal,
  onMention,
  previewRequest,
  width,
  refreshTick = 0,
}: {
  projectDir: string | null;
  sessionId: string | null;
  tab: DockTab;
  onTab: (tab: DockTab) => void;
  onReveal: (path: string) => void;
  onMention?: (path: string, isDir: boolean) => void;
  previewRequest: PreviewRequest | null;
  widgets?: Record<string, string[]>;
  width?: number;
  refreshTick?: number;
}) {
  const [git, setGit] = useState<GitStatus | null>(null);
  const [files, setFiles] = useState<FileNode[] | null>(null);
  const [logs, setLogs] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [terminalEpoch, setTerminalEpoch] = useState(0);

  // Files and changes depend only on the project, so switching tabs inside one
  // project never rescans the tree or re-runs `git status`.
  const loadFiles = useCallback(async () => {
    if (!projectDir) return;
    setError(null);
    try {
      setFiles(await api.listFiles(projectDir, null, 1));
    } catch (cause) {
      setError(String(cause));
    }
  }, [projectDir]);

  const loadChanges = useCallback(async () => {
    if (!projectDir) return;
    setError(null);
    try {
      setGit(await api.gitStatus(projectDir));
    } catch (cause) {
      setError(String(cause));
    }
  }, [projectDir]);

  // Logs belong to the active session and refresh when it changes.
  const loadLogs = useCallback(async () => {
    if (!sessionId) return;
    setError(null);
    try {
      const result = await api.sessionLogs(sessionId);
      setLogs(result.lines ?? []);
    } catch (cause) {
      setError(String(cause));
    }
  }, [sessionId]);

  const load = useCallback(
    async (which: DockTab) => {
      if (which === "files") await loadFiles();
      else if (which === "changes") await loadChanges();
      else if (which === "logs") await loadLogs();
      else if (which === "terminal") setTerminalEpoch((epoch) => epoch + 1);
    },
    [loadFiles, loadChanges, loadLogs],
  );

  // A tab switch to another project must not keep the previous repo's badge,
  // file tree or preview. Drop the cache first, then reload git status so the
  // 改动 count is right even before that panel is opened.
  useEffect(() => {
    setGit(null);
    setFiles(null);
    setLogs(null);
    setError(null);
    if (projectDir) void loadChanges();
  }, [projectDir, loadChanges]);

  // Load the panel the user is looking at; switching back reuses the cache.
  useEffect(() => {
    if (tab === "files") void loadFiles();
  }, [tab, loadFiles]);

  useEffect(() => {
    if (tab === "changes") void loadChanges();
  }, [tab, loadChanges]);

  useEffect(() => {
    if (tab === "logs") void loadLogs();
  }, [tab, loadLogs]);

  // Refresh git badge passively after turns settle so the count stays accurate.
  useEffect(() => {
    if (!projectDir || refreshTick === 0) return;
    let alive = true;
    void api
      .gitStatus(projectDir)
      .then((status) => {
        if (alive) setGit(status);
      })
      .catch(() => {
        // Non-repo or transient git error is ignored during background refresh.
      });
    return () => {
      alive = false;
    };
  }, [projectDir, refreshTick]);

  const counts = useMemo(() => {
    const changed = git?.files.length ?? 0;
    return { changed };
  }, [git]);

  // One reload control for the active panel, pinned to the tab strip's end:
  // a per-tab button used to make the tabs jump in width as the active tab
  // changed, and the always-on logs button read as a second refresh icon.
  const reloadLabel =
    tab === "files"
      ? "刷新文件"
      : tab === "changes"
        ? "刷新改动"
        : tab === "logs"
          ? "刷新日志"
          : tab === "terminal"
            ? "重启终端"
            : null;

  return (
    <aside className="dock" style={width ? { width } : undefined}>
      <div className="dock-tabs">
        <DockButton
          active={tab === "files"}
          onClick={() => onTab("files")}
          title="项目文件"
        >
          文件
        </DockButton>
        <DockButton
          active={tab === "changes"}
          onClick={() => onTab("changes")}
          title="Git 改动"
          badge={counts.changed || undefined}
        >
          改动
        </DockButton>
        <DockButton
          active={tab === "preview"}
          onClick={() => onTab("preview")}
          title="文件预览"
        >
          预览
        </DockButton>
        <DockButton
          active={tab === "logs"}
          onClick={() => onTab("logs")}
          title="pi 日志"
        >
          日志
        </DockButton>
        <DockButton
          active={tab === "terminal"}
          onClick={() => onTab("terminal")}
          title="项目终端（Ctrl+`）"
        >
          终端
        </DockButton>
        {reloadLabel && (
          <button
            type="button"
            className="dock-reload"
            onClick={() => void load(tab)}
            title={reloadLabel}
            aria-label={reloadLabel}
          >
            <IconRefresh size={13} />
          </button>
        )}
      </div>

      {error && <div className="dock-error">{error}</div>}

      <div className="dock-body">
        {tab === "files" && (
          <FileTree
            nodes={files}
            onOpen={onReveal}
            onPick={onReveal}
            onMention={onMention}
          />
        )}
        {tab === "changes" && (
          <ChangesPanel
            git={git}
            projectDir={projectDir}
            onOpen={onReveal}
            onReload={loadChanges}
          />
        )}
        {/* Kept mounted while another tab shows: an open edit and its unsaved
            draft must survive a look at the file tree or the git panel. */}
        <div className="dock-pane" hidden={tab !== "preview"}>
          <PreviewPane
            request={previewRequest}
            onSaved={() => void loadChanges()}
          />
        </div>
        <div className="dock-pane" hidden={tab !== "terminal"}>
          <TerminalPane
            key={`${projectDir ?? "none"}:${terminalEpoch}`}
            projectDir={projectDir}
            active={tab === "terminal"}
          />
        </div>
        {tab === "logs" && <LogPane lines={logs} />}
      </div>
    </aside>
  );
}

export function ExtensionWidgets({
  widgets,
}: {
  widgets: Record<string, string[]>;
}) {
  const entries = Object.entries(widgets).filter(
    ([, lines]) => lines.length > 0,
  );
  if (entries.length === 0) return null;
  return (
    <section className="extension-widgets" aria-label="扩展组件">
      {entries.map(([key, lines]) => (
        <div className="extension-widget" key={key} title={`扩展：${key}`}>
          {lines.map((line, index) => (
            <div className="extension-widget-line" key={`${index}:${line}`}>
              {line}
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}

function DockButton({
  active,
  onClick,
  badge,
  title,
  children,
}: {
  active: boolean;
  onClick: () => void;
  badge?: number;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`dock-tab ${active ? "active" : ""}`}>
      <button
        type="button"
        onClick={onClick}
        title={title}
        aria-pressed={active}
      >
        {children}
        {badge != null && badge > 0 && (
          <span className="dock-badge">{badge}</span>
        )}
      </button>
    </div>
  );
}

/** File tree with expandable directories. */
export function FileTree({
  nodes,
  onOpen,
  onPick,
  onMention,
  depth = 0,
}: {
  nodes: FileNode[] | null;
  onOpen: (path: string) => void;
  onPick: (path: string) => void;
  onMention?: (path: string, isDir: boolean) => void;
  depth?: number;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [children, setChildren] = useState<Record<string, FileNode[]>>({});

  const toggle = useCallback(
    async (node: FileNode) => {
      setExpanded((current) => {
        const next = new Set(current);
        if (next.has(node.path)) {
          next.delete(node.path);
        } else {
          next.add(node.path);
        }
        return next;
      });
      if (!children[node.path] && node.is_dir) {
        try {
          const loaded = await api.listFiles(node.path, null, 1);
          setChildren((current) => ({ ...current, [node.path]: loaded }));
        } catch {
          // A directory we cannot read simply stays collapsed.
        }
      }
    },
    [children],
  );

  if (nodes === null) return <div className="dock-empty">正在加载…</div>;
  if (nodes.length === 0) return <div className="dock-empty">没有文件</div>;

  return (
    <div className="file-tree" style={{ paddingLeft: depth * 12 }}>
      {nodes.map((node) => {
        const isOpen = expanded.has(node.path);
        return (
          <div key={node.path}>
            <div
              className={`file-row ${node.is_dir ? "dir" : ""}`}
              title={node.path}
            >
              <button
                type="button"
                className="file-open"
                aria-expanded={node.is_dir ? isOpen : undefined}
                onClick={() =>
                  node.is_dir ? void toggle(node) : onPick(node.path)
                }
                onDoubleClick={() => !node.is_dir && onOpen(node.path)}
              >
                <span className="file-caret" aria-hidden="true">
                  {node.is_dir ? (isOpen ? "▾" : "▸") : ""}
                </span>
                <span className="file-name">{node.name}</span>
              </button>
              {onMention && (
                <button
                  type="button"
                  className="file-mention"
                  aria-label={`引用 ${node.name}`}
                  title="插入到输入框"
                  onClick={(event) => {
                    event.stopPropagation();
                    onMention(node.path, node.is_dir);
                  }}
                >
                  @
                </button>
              )}
            </div>
            {node.is_dir && isOpen && (
              <FileTree
                nodes={children[node.path] ?? []}
                onOpen={onOpen}
                onPick={onPick}
                onMention={onMention}
                depth={depth + 1}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function diffLineClass(line: string): string {
  if (line.startsWith("@@")) return "diff-line diff-hunk";
  if (
    line.startsWith("diff --git") ||
    line.startsWith("index ") ||
    line.startsWith("--- ") ||
    line.startsWith("+++ ")
  ) {
    return "diff-line diff-meta";
  }
  if (line.startsWith("+")) return "diff-line diff-add";
  if (line.startsWith("-")) return "diff-line diff-del";
  return "diff-line";
}

/** The text of an error thrown by an API call, whatever shape it has. */
function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** How a git error reads in the panel: git's own words, plus what to do. */
export function describeGitError(message: string): string {
  // The hint lines of a localized git still spell the config keys, so
  // `user.name` matches whatever language git reports in.
  if (
    /tell me who you are|auto-detect|请告诉我你是谁|user\.name|user\.email/i.test(
      message,
    )
  ) {
    return `${message}\n尚未配置提交身份：在终端运行 git config --global user.name "你的名字" 和 git config --global user.email "邮箱" 后重试。`;
  }
  if (/nothing (to commit|added to commit)/i.test(message)) {
    return "没有已暂存的改动可提交";
  }
  return message;
}

/** Non-repo folders should read as a normal empty state, not git's fatal line. */
function describeNonRepo(error: string | null): string {
  if (
    !error ||
    /not a git repository|不是 git 仓库|不是一个 git 仓库/i.test(error)
  ) {
    return "不是 git 仓库";
  }
  return error;
}

/** Whether git's index differs from HEAD for this file. `?` is untracked. */
function isStaged(file: GitFile): boolean {
  return file.status !== "." && file.status !== "?";
}

/** Why a selected file has no textual diff to show. */
function diffPlaceholder(
  selected: { path: string; staged: boolean },
  git: GitStatus,
): string {
  const file = git.files.find((entry) => entry.path === selected.path);
  if (file?.status === "U") return "存在合并冲突，请先在 git 中解决";
  if (!selected.staged && file?.status === "?") {
    return "新文件：暂存后可查看完整差异";
  }
  return selected.staged ? "没有已暂存的文本差异" : "没有未暂存的文本差异";
}

/** Git changes panel: stage, unstage and commit. */
export function ChangesPanel({
  git,
  projectDir,
  onOpen,
  onReload,
}: {
  git: GitStatus | null;
  projectDir: string | null;
  onOpen: (path: string) => void;
  /** Refetches the status once the index changed. */
  onReload?: () => Promise<void>;
}) {
  const [diff, setDiff] = useState<string | null>(null);
  const [selected, setSelected] = useState<{
    path: string;
    staged: boolean;
  } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Checkbox states shown as soon as they are clicked, before the reloaded
  // status confirms them.
  const [pending, setPending] = useState<Map<string, boolean>>(() => new Map());
  const [branches, setBranches] = useState<string[]>([]);
  const [newBranch, setNewBranch] = useState("");
  const [branchFormOpen, setBranchFormOpen] = useState(false);
  const diffRequest = useRef(0);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // A selected diff belongs to the previous project; drop it on a tab switch.
  useEffect(() => {
    setDiff(null);
    setSelected(null);
    setMessage("");
    setError(null);
    setNotice(null);
    setPending(new Map());
    setBranches([]);
    setNewBranch("");
    diffRequest.current += 1;
  }, [projectDir]);

  useEffect(() => {
    if (!projectDir || !git?.is_repo) {
      setBranches([]);
      return;
    }
    let alive = true;
    void api
      .gitBranches(projectDir)
      .then((names) => {
        if (alive) setBranches(names);
      })
      .catch(() => {
        if (alive) setBranches([]);
      });
    return () => {
      alive = false;
    };
  }, [projectDir, git?.branch, git?.is_repo]);

  if (!projectDir) return <div className="dock-empty">请先打开一个项目</div>;
  if (git === null) return <div className="dock-empty">正在加载…</div>;
  if (!git.is_repo) {
    return <div className="dock-empty">{describeNonRepo(git.error)}</div>;
  }
  const dir = projectDir;

  const conflicts = git.files.filter((file) => file.status === "U");
  const staged = git.files.filter(
    (file) => file.status !== "U" && isStaged(file),
  );
  const unstaged = git.files.filter((file) => !isStaged(file));
  const canCommit = staged.length > 0 && conflicts.length === 0;

  const show = async (file: GitFile, viewStaged: boolean) => {
    setSelected({ path: file.path, staged: viewStaged });
    const request = ++diffRequest.current;
    setDiff(null);
    try {
      const text = await api.gitDiff(dir, file.path, viewStaged);
      if (request === diffRequest.current) setDiff(text);
    } catch (cause) {
      if (request === diffRequest.current) setDiff(messageOf(cause));
    }
  };

  /** Run one index or HEAD change, then reload. Resolves to whether it held. */
  const run = async (
    action: Promise<unknown>,
    checkboxes: Map<string, boolean>,
  ) => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    setNotice(null);
    setPending(checkboxes);
    try {
      await action;
      await onReload?.();
      return true;
    } catch (cause) {
      setError(describeGitError(messageOf(cause)));
      return false;
    } finally {
      setPending(new Map());
      setBusy(false);
    }
  };

  const toggle = (file: GitFile, stageNow: boolean) =>
    run(
      stageNow
        ? api.gitStage(dir, [file.path])
        : api.gitUnstage(dir, [file.path]),
      new Map([[file.path, stageNow]]),
    );
  const stageAll = () =>
    run(
      api.gitStage(
        dir,
        unstaged.map((file) => file.path),
      ),
      new Map(unstaged.map((file): [string, boolean] => [file.path, true])),
    );
  const unstageAll = () =>
    run(
      api.gitUnstage(
        dir,
        staged.map((file) => file.path),
      ),
      new Map(staged.map((file): [string, boolean] => [file.path, false])),
    );
  const submit = async () => {
    const text = message.trim();
    if (!text || !canCommit || busy) return;
    if (await run(api.gitCommit(dir, text), new Map())) {
      setMessage("");
      setNotice("已提交");
    }
  };

  const diffLines =
    diff !== null ? diff.replace(/\r\n/g, "\n").split("\n") : null;
  const hunks = diff ? parseDiffHunks(diff) : [];
  const placeholder =
    selected && diff === "" ? diffPlaceholder(selected, git) : null;

  const applyHunk = async (patch: string) => {
    if (!selected || busy) return;
    const ok = await run(
      api.gitApplyPatch(dir, patch, selected.staged),
      new Map(),
    );
    if (ok) await show({ path: selected.path } as GitFile, selected.staged);
  };

  const switchBranch = async (name: string) => {
    if (!name || name === git.branch || busy) return;
    await run(api.gitCheckout(dir, name), new Map());
  };

  const makeBranch = async () => {
    const name = newBranch.trim();
    if (!name || busy) return;
    if (await run(api.gitCreateBranch(dir, name), new Map())) {
      setNewBranch("");
      setBranchFormOpen(false);
      setNotice(`已切换到 ${name}`);
    }
  };

  return (
    <div className="changes">
      <div className="changes-head">
        <label className="changes-branch-label">
          <span className="sr-only">当前分支</span>
          <select
            className="changes-branch"
            aria-label="当前分支"
            value={git.branch ?? ""}
            disabled={busy || branches.length === 0}
            onChange={(event) => void switchBranch(event.target.value)}
          >
            {(git.branch ? branches : ["", ...branches]).map((name) => (
              <option key={name || "detached"} value={name}>
                {name || "detached"}
              </option>
            ))}
          </select>
        </label>
        <span className="changes-head-actions">
          {git.files.length > 0 && (
            <span className="changes-count">{git.files.length}</span>
          )}
          <button
            type="button"
            className="dock-icon-btn"
            aria-label="新建分支"
            title="新建分支"
            onClick={() => setBranchFormOpen((open) => !open)}
          >
            +
          </button>
        </span>
      </div>
      {branchFormOpen && (
        <form
          className="changes-new-branch"
          onSubmit={(event) => {
            event.preventDefault();
            void makeBranch();
          }}
        >
          <input
            aria-label="新分支名"
            placeholder="分支名称"
            value={newBranch}
            disabled={busy}
            onChange={(event) => setNewBranch(event.target.value)}
            autoFocus
          />
          <button
            type="submit"
            className="btn ghost"
            disabled={busy || !newBranch.trim()}
          >
            创建
          </button>
        </form>
      )}
      {error && (
        <div className="dock-error changes-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="changes-notice" role="status">
          {notice}
        </div>
      )}
      <div className="changes-list">
        {git.files.length === 0 && <div className="dock-empty">工作区干净</div>}
        {conflicts.length > 0 && (
          <ChangeGroup title="冲突" count={conflicts.length}>
            {conflicts.map((file) => (
              <ChangeRow
                key={`conflict-${file.path}`}
                file={file}
                letter="U"
                active={selected?.path === file.path}
                onShow={() => void show(file, true)}
                onOpen={() => onOpen(file.path)}
              />
            ))}
          </ChangeGroup>
        )}
        {staged.length > 0 && (
          <ChangeGroup
            title="已暂存"
            count={staged.length}
            action={{ label: "全部取消暂存", run: () => void unstageAll() }}
            disabled={busy}
          >
            {staged.map((file) => (
              <ChangeRow
                key={`staged-${file.path}`}
                file={file}
                letter={file.status}
                active={selected?.path === file.path && selected.staged}
                checked={pending.get(file.path) ?? true}
                toggleLabel={`取消暂存 ${file.path}`}
                disabled={busy}
                onToggle={() => void toggle(file, false)}
                onShow={() => void show(file, true)}
                onOpen={() => onOpen(file.path)}
              />
            ))}
          </ChangeGroup>
        )}
        {unstaged.length > 0 && (
          <ChangeGroup
            title="未暂存"
            count={unstaged.length}
            action={{ label: "全部暂存", run: () => void stageAll() }}
            disabled={busy}
          >
            {unstaged.map((file) => (
              <ChangeRow
                key={`unstaged-${file.path}`}
                file={file}
                letter={file.sub_status ?? file.status}
                active={selected?.path === file.path && !selected.staged}
                checked={pending.get(file.path) ?? false}
                toggleLabel={`暂存 ${file.path}`}
                disabled={busy}
                onToggle={() => void toggle(file, true)}
                onShow={() => void show(file, false)}
                onOpen={() => onOpen(file.path)}
              />
            ))}
          </ChangeGroup>
        )}
      </div>
      <div className="changes-commit">
        <textarea
          className="commit-input"
          rows={2}
          aria-label="提交信息"
          placeholder="提交信息"
          title="Ctrl+Enter 提交"
          value={message}
          disabled={busy}
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={(event) => {
            // Left alone, Escape would reach the window handler that aborts
            // a running agent (App.tsx).
            if (event.key === "Escape") {
              event.preventDefault();
            } else if (
              event.key === "Enter" &&
              (event.ctrlKey || event.metaKey) &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              void submit();
            }
          }}
        />
        <div className="changes-commit-row">
          {conflicts.length > 0 && (
            <span className="changes-commit-hint">
              存在合并冲突，解决后才能提交
            </span>
          )}
          <button
            type="button"
            className="btn primary"
            disabled={busy || !canCommit || !message.trim()}
            onClick={() => void submit()}
          >
            {busy ? "处理中…" : "提交"}
          </button>
        </div>
      </div>
      {selected && (
        <div className="changes-diff">
          <div className="changes-diff-head">
            <span className="truncate" title={selected.path}>
              {selected.path}
            </span>
            <button
              type="button"
              className="dock-icon-btn"
              title="在预览中打开"
              aria-label="在预览中打开"
              onClick={() => onOpen(selected.path)}
            >
              <IconExternal size={12} />
            </button>
          </div>
          {diffLines === null ? (
            <div className="dock-empty">加载中…</div>
          ) : placeholder ? (
            <div className="dock-empty">{placeholder}</div>
          ) : hunks.length > 0 ? (
            <div className="diff-view">
              {diffLines
                ?.slice(
                  0,
                  Math.max(
                    0,
                    diffLines.findIndex((line) => line.startsWith("@@")),
                  ),
                )
                .map((line, index) => (
                  <span key={`meta-${index}`} className={diffLineClass(line)}>
                    {line || " "}
                    {"\n"}
                  </span>
                ))}
              {hunks.map((hunk, hunkIndex) => (
                <div
                  key={`${hunk.header}:${hunkIndex}`}
                  className="diff-hunk-block"
                >
                  <div className="diff-hunk-bar">
                    <span className="diff-line diff-hunk">{hunk.header}</span>
                    <button
                      type="button"
                      className="btn ghost"
                      disabled={busy}
                      onClick={() => void applyHunk(hunk.patch)}
                    >
                      {selected.staged ? "取消暂存此块" : "暂存此块"}
                    </button>
                  </div>
                  {hunk.lines.slice(1).map((line, index) => (
                    <span key={index} className={diffLineClass(line)}>
                      {line || " "}
                      {"\n"}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <pre className="diff-view">
              {diffLines.map((line, index) => (
                <span key={index} className={diffLineClass(line)}>
                  {line || " "}
                  {"\n"}
                </span>
              ))}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

/** One titled section of the changes list, with an optional group action. */
function ChangeGroup({
  title,
  count,
  action,
  disabled = false,
  children,
}: {
  title: string;
  count: number;
  action?: { label: string; run: () => void };
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="changes-group">
      <div className="changes-group-head">
        <span className="changes-group-title">
          {title}
          <span className="changes-group-count">{count}</span>
        </span>
        {action && (
          <button
            type="button"
            className="changes-group-action"
            disabled={disabled}
            onClick={action.run}
          >
            {action.label}
          </button>
        )}
      </div>
      {children}
    </div>
  );
}

/** One file row. Without `onToggle` it cannot be staged or unstaged. */
function ChangeRow({
  file,
  letter,
  active,
  checked,
  toggleLabel,
  disabled = false,
  onToggle,
  onShow,
  onOpen,
}: {
  file: GitFile;
  /** The status letter to show: the staged or the worktree column. */
  letter: string;
  active: boolean;
  checked?: boolean;
  toggleLabel?: string;
  disabled?: boolean;
  onToggle?: () => void;
  onShow: () => void;
  onOpen: () => void;
}) {
  return (
    <div className={`change-row ${active ? "active" : ""}`}>
      {onToggle ? (
        <input
          type="checkbox"
          className="change-check"
          checked={checked}
          disabled={disabled}
          aria-label={toggleLabel}
          title={toggleLabel}
          onClick={(event) => event.stopPropagation()}
          onChange={onToggle}
        />
      ) : (
        <span className="change-check change-check-none" aria-hidden="true" />
      )}
      <button
        type="button"
        className="change-open"
        onClick={onShow}
        onDoubleClick={onOpen}
        title={file.path}
      >
        <span className={`change-status st-${letter}`}>{letter}</span>
        <span className="change-path">{file.path}</span>
        {file.old_path && <span className="change-old">← {file.old_path}</span>}
      </button>
    </div>
  );
}

async function revealInExplorer(path: string) {
  try {
    const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
    await revealItemInDir(path);
  } catch {
    // Opener plugin unavailable in test/browser environments.
  }
}

/** The text with every line ending reduced to LF, as a textarea reports it. */
function toLf(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

/** A saved draft as it lies on disk: a file keeps the endings it was opened with. */
function onDiskText(draft: string, original: string): string {
  return original.includes("\r\n") ? toLf(draft).replace(/\n/g, "\r\n") : draft;
}

/** Why the preview refuses to edit a file, or `null` when editing is allowed. */
function editBlocker(file: TextFile): string | null {
  if (file.truncated) return "文件超过预览上限，编辑会丢失未显示的部分";
  if (file.utf8 === false) return "不是 UTF-8 文本文件，无法在这里编辑";
  return null;
}

/** Indent the caret or selection by two spaces, keeping the caret in place. */
function insertTab(
  field: HTMLTextAreaElement,
  replace: (draft: string) => void,
) {
  // The editing command keeps the browser's own undo stack; the fallback is
  // for a host without it.
  if (
    typeof document.execCommand === "function" &&
    document.execCommand("insertText", false, "  ")
  ) {
    return;
  }
  const { selectionStart, selectionEnd, value } = field;
  replace(`${value.slice(0, selectionStart)}  ${value.slice(selectionEnd)}`);
  window.requestAnimationFrame(() => {
    field.selectionStart = selectionStart + 2;
    field.selectionEnd = selectionStart + 2;
  });
}

/** File preview pane, with an in-place editor for text files. */
export function PreviewPane({
  request,
  onSaved,
}: {
  request: PreviewRequest | null;
  /** Called after a save, so the git panel can show the new change. */
  onSaved?: () => void;
}) {
  const [file, setFile] = useState<TextFile | null>(null);
  const [language, setLanguage] = useState("text");
  const [error, setError] = useState<string | null>(null);
  const [wrap, setWrap] = useState(false);
  const [copied, setCopied] = useState(false);
  // While editing, `draft` is what the textarea shows and `base` the text it
  // started from (both LF): a differing draft means unsaved changes.
  const [edit, setEdit] = useState<{ draft: string; base: string } | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  // A file asked for while unsaved edits were open, opened once they settle.
  const [queued, setQueued] = useState<string | null>(null);
  const loadSequence = useRef(0);
  // The current values for callbacks that outlive the render that made them.
  const live = useRef({ edit, queued, saving, file });
  live.current = { edit, queued, saving, file };
  const path = request?.path ?? null;

  const queue = (next: string | null) => {
    live.current = { ...live.current, queued: next };
    setQueued(next);
  };

  const load = useCallback((target: string) => {
    const sequence = ++loadSequence.current;
    setError(null);
    setSaveError(null);
    setSaved(false);
    setFile(null);
    setCopied(false);
    void Promise.all([api.readTextFile(target), api.fileLanguage(target)])
      .then(([loaded, lang]) => {
        if (sequence !== loadSequence.current) return;
        setFile(loaded);
        setLanguage(lang);
      })
      .catch((cause) => {
        if (sequence === loadSequence.current) setError(messageOf(cause));
      });
  }, []);

  useEffect(() => {
    if (path === null) {
      loadSequence.current += 1;
      setFile(null);
      setError(null);
      setEdit(null);
      queue(null);
      return;
    }
    const open = live.current.edit;
    if (open && open.draft !== open.base) {
      // Opening another file never drops unsaved edits: remember the request
      // and open it once the draft is saved or given up.
      queue(path === live.current.file?.path ? live.current.queued : path);
      return;
    }
    setEdit(null);
    load(path);
  }, [request, load]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 2000);
    return () => window.clearTimeout(timer);
  }, [saved]);

  if (!path) {
    return <div className="dock-empty">选择文件预览</div>;
  }
  if (error) return <div className="dock-error">{error}</div>;
  if (!file) return <div className="dock-empty">正在加载…</div>;

  const lines = file.text.replace(/\r\n/g, "\n").split("\n");
  const dirty = edit !== null && edit.draft !== edit.base;
  const blocker = editBlocker(file);

  const startEditing = () => {
    if (blocker) return;
    const base = toLf(file.text);
    setEdit({ draft: base, base });
    setSaveError(null);
    setSaved(false);
  };

  const save = async () => {
    const open = live.current.edit;
    if (!open || live.current.saving) return;
    setSaving(true);
    live.current = { ...live.current, saving: true };
    setSaveError(null);
    try {
      // The snapshot the file was opened with is sent along: the backend
      // refuses to write over content changed on disk since then.
      await api.writeTextFile(file.path, open.draft, file.text);
      const text = onDiskText(open.draft, file.text);
      setFile({ ...file, text });
      // Text typed while saving stays unsaved, relative to what was written.
      setEdit((latest) =>
        latest ? { draft: latest.draft, base: open.draft } : null,
      );
      setSaved(true);
      onSaved?.();
      const waiting = live.current.queued;
      if (waiting !== null) {
        queue(null);
        setEdit(null);
        load(waiting);
      }
    } catch (cause) {
      setSaveError(messageOf(cause));
    } finally {
      setSaving(false);
      live.current = { ...live.current, saving: false };
    }
  };

  /** Leave editing; with a file waiting, open that one instead. */
  const discard = () => {
    const waiting = live.current.queued;
    queue(null);
    setEdit(null);
    if (waiting !== null) load(waiting);
  };

  /** Drop the draft and read the file again after it changed on disk. */
  const reload = () => {
    queue(null);
    setEdit(null);
    load(file.path);
  };

  return (
    <div className="preview">
      <div className="preview-head">
        <span className="preview-path" title={file.path}>
          {file.path.split(/[\\/]/).pop()}
          {dirty && (
            <span className="preview-dirty" title="有未保存的修改">
              ●
            </span>
          )}
        </span>
        <span className="preview-lang" title={language}>
          {language}
        </span>
        {file.truncated && (
          <span
            className="preview-truncated"
            title={`共 ${(file.total_bytes / 1024).toFixed(0)} KB`}
          >
            截断
          </span>
        )}
        {edit ? (
          <>
            {saved && !dirty && (
              <span className="preview-saved" role="status">
                已保存
              </span>
            )}
            <button
              type="button"
              className={`preview-btn ${dirty ? "primary" : ""}`}
              disabled={saving || !dirty}
              title="保存（Ctrl+S）"
              onClick={() => void save()}
            >
              {saving ? "保存中…" : "保存"}
            </button>
            <button
              type="button"
              className="preview-btn"
              disabled={saving}
              onClick={discard}
            >
              {dirty ? "放弃修改" : "退出编辑"}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="preview-btn"
            disabled={blocker !== null}
            title={blocker ?? "编辑这个文件"}
            onClick={startEditing}
          >
            编辑
          </button>
        )}
        <div className="preview-actions">
          <button
            type="button"
            className={`dock-icon-btn ${wrap ? "active" : ""}`}
            aria-pressed={wrap}
            aria-label="自动换行"
            title={wrap ? "关闭自动换行" : "开启自动换行"}
            onClick={() => setWrap((current) => !current)}
          >
            <IconWrap size={13} />
          </button>
          {!edit && (
            <>
              <button
                type="button"
                className="dock-icon-btn"
                aria-label="复制文件内容"
                title={copied ? "已复制" : "复制文件内容"}
                onClick={() => {
                  void copyText(file.text)
                    .then(() => setCopied(true))
                    .catch(() => {});
                }}
              >
                {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
              </button>
              <button
                type="button"
                className="dock-icon-btn"
                aria-label="在资源管理器中显示"
                title="在资源管理器中显示"
                onClick={() => void revealInExplorer(file.path)}
              >
                <IconExternal size={13} />
              </button>
            </>
          )}
        </div>
      </div>
      {saveError && (
        <div className="preview-bar" role="alert">
          <span className="preview-bar-text">{saveError}</span>
          {saveError.includes("外部修改") && (
            <button type="button" className="preview-btn" onClick={reload}>
              重新加载（放弃修改）
            </button>
          )}
        </div>
      )}
      {!saveError && dirty && queued !== null && (
        // The header right above already carries the save and discard buttons.
        <div className="preview-bar" role="status">
          <span className="preview-bar-text">有未保存的修改</span>
        </div>
      )}
      {edit ? (
        <textarea
          className="preview-editor"
          value={edit.draft}
          autoFocus
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap={wrap ? "soft" : "off"}
          aria-label="编辑文件内容"
          onChange={(event) =>
            setEdit({ draft: event.target.value, base: edit.base })
          }
          onKeyDown={(event) => {
            // Left alone, Escape would reach the window handler that aborts
            // a running agent (App.tsx).
            if (event.key === "Escape") {
              event.preventDefault();
            } else if (
              event.key.toLowerCase() === "s" &&
              (event.ctrlKey || event.metaKey) &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              void save();
            } else if (
              event.key === "Tab" &&
              !event.shiftKey &&
              !event.ctrlKey &&
              !event.metaKey &&
              !event.altKey
            ) {
              event.preventDefault();
              insertTab(event.currentTarget, (draft) =>
                setEdit({ draft, base: edit.base }),
              );
            }
          }}
        />
      ) : (
        <div className={`preview-code ${wrap ? "wrap" : ""}`}>
          <div className="preview-lines" role="region" aria-label="文件内容">
            {lines.map((line, index) => (
              <div key={index} className="preview-line">
                <span className="preview-ln" aria-hidden="true">
                  {index + 1}
                </span>
                <span className="preview-text">{line || " "}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** pi's stderr log. */
export function LogPane({ lines }: { lines: string[] | null }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [lines]);

  if (lines === null) return <div className="dock-empty">正在加载…</div>;
  if (lines.length === 0)
    return <div className="dock-empty">pi 还没有输出日志</div>;

  return (
    <div className="logs" ref={ref}>
      {lines.map((line, index) => (
        <div key={index} className="log-line">
          {line}
        </div>
      ))}
    </div>
  );
}
