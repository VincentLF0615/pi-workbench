import { useEffect, useMemo, useRef, useState } from "react";
import { useDialogFocus } from "../../lib/useDialogFocus";
import type { SlashCommand } from "../../lib/types";

/** Ctrl/Cmd+K command palette over pi's slash commands. */
export function CommandPalette({
  open,
  commands,
  busy,
  error = null,
  onRun,
  onClose,
}: {
  open: boolean;
  commands: SlashCommand[] | null;
  busy: boolean;
  error?: string | null;
  onRun: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [runError, setRunError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const { requestClose, onKeyDown } = useDialogFocus({
    open,
    onClose,
    dialogRef,
    initialFocusRef: inputRef,
    pending,
  });

  useEffect(() => {
    if (open) {
      setQuery("");
      setIndex(0);
      setRunError(null);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const list = commands ?? [];
    const needle = query.trim().toLowerCase();
    if (!needle) return list;
    return list.filter(
      (command) =>
        command.name.toLowerCase().includes(needle) ||
        (command.description ?? "").toLowerCase().includes(needle),
    );
  }, [commands, query]);

  useEffect(() => {
    setIndex(0);
  }, [query]);

  if (!open) return null;

  const submit = async (name?: string) => {
    const commandName = name ?? filtered[index]?.name;
    if (!commandName || pending) return;
    setPending(true);
    setRunError(null);
    try {
      await onRun(commandName);
      onClose();
    } catch (cause) {
      setRunError(`命令运行失败：${String(cause)}`);
    } finally {
      setPending(false);
    }
  };

  return (
    <div
      className="palette-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div
        ref={dialogRef}
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Pi 命令面板"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <input
          ref={inputRef}
          className="palette-input"
          placeholder="搜索命令…（Enter 运行）"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setIndex((current) => Math.min(current + 1, filtered.length - 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setIndex((current) => Math.max(current - 1, 0));
            } else if (event.key === "Enter") {
              event.preventDefault();
              void submit();
            }
          }}
        />
        {(runError || error) && (
          <div className="palette-error" role="alert">
            {runError ?? error}
          </div>
        )}
        <div className="palette-list">
          {filtered.length === 0 && !error && !runError && (
            <div className="palette-empty">
              {commands === null ? "正在加载命令…" : "没有匹配的命令"}
            </div>
          )}
          {filtered.map((command, at) => (
            <button
              key={`${command.source}:${command.name}`}
              type="button"
              className={`palette-item ${at === index ? "active" : ""}`}
              disabled={pending}
              onMouseEnter={() => setIndex(at)}
              onClick={() => void submit(command.name)}
            >
              <span className="palette-name">/{command.name}</span>
              {command.description && (
                <span className="palette-desc">{command.description}</span>
              )}
              <span className={`palette-source source-${command.source}`}>
                {sourceLabel(command.source)}
              </span>
            </button>
          ))}
        </div>
        <div className="palette-footer">
          <span>↑↓ 选择 · Enter 运行 · Esc 关闭</span>
          <span>
            {pending
              ? "正在运行命令…"
              : busy
                ? "pi 正在运行"
                : `${filtered.length} 个命令`}
          </span>
        </div>
      </div>
    </div>
  );
}

function sourceLabel(source: string): string {
  switch (source) {
    case "extension":
      return "扩展";
    case "prompt":
      return "模板";
    case "skill":
      return "技能";
    default:
      return source;
  }
}
