import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  Markdown,
  ThinkingBlockView,
  ToolCard,
  revealInPreview,
  summarizeArgs,
} from "./Markdown";
import { copyText } from "../lib/clipboard";
import { deriveSessionTitle, isClipboardImageLine } from "../lib/transcript";
import type { AssistantBlock, TranscriptItem } from "../lib/types";

/**
 * Reading position per open tab, kept for the lifetime of the webview so
 * switching between already-open tabs never loses the reader's place.
 */
const scrollMemory = new Map<string, { scrollTop: number; pinned: boolean }>();

/** One conversation turn, as shown by the turn index rail. */
export interface TurnAnchor {
  index: number;
  itemId: string;
  prompt: string;
  reply: string;
  hasError: boolean;
}

const REPLY_PREVIEW_LIMIT = 120;
const PROMPT_PREVIEW_LIMIT = 60;
const TURN_TOP_OFFSET = 48;
const PREVIEW_HALF_HEIGHT = 64;
const TURN_HIGHLIGHT_MS = 1400;

function truncateText(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= limit) return flat;
  return `${flat.slice(0, limit).trimEnd()}…`;
}

/** A concise prompt preview that skips pasted clipboard screenshot paths. */
function promptPreview(
  item: Extract<TranscriptItem, { kind: "user" }>,
): string {
  const lines = item.text.split(/\r?\n/);
  const body = lines
    .filter((line) => !isClipboardImageLine(line))
    .join("\n")
    .trim();
  if (!body) {
    if (item.images > 0) return `图片消息 × ${item.images}`;
    const first = lines.find((line) => line.trim());
    return first ? truncateText(first, PROMPT_PREVIEW_LIMIT) : "（空消息）";
  }
  return (
    deriveSessionTitle(item.text) ?? truncateText(body, PROMPT_PREVIEW_LIMIT)
  );
}

function replyPreview(blocks: AssistantBlock[]): string {
  for (const block of blocks) {
    if (block.type === "text" && block.text.trim()) {
      return truncateText(block.text, REPLY_PREVIEW_LIMIT);
    }
  }
  return "";
}

/** Group transcript rows into turns, one per user message. */
export function extractTurns(items: TranscriptItem[]): TurnAnchor[] {
  const turns: TurnAnchor[] = [];
  let current: {
    item: Extract<TranscriptItem, { kind: "user" }>;
    reply: string;
    toolCalls: number;
    hasError: boolean;
  } | null = null;

  const commit = () => {
    if (!current) return;
    turns.push({
      index: turns.length,
      itemId: current.item.id,
      prompt: promptPreview(current.item),
      reply:
        current.reply ||
        (current.toolCalls > 0
          ? `执行了 ${current.toolCalls} 项工具调用`
          : "暂无回复"),
      hasError: current.hasError,
    });
    current = null;
  };

  for (const item of items) {
    if (item.kind === "user") {
      commit();
      current = { item, reply: "", toolCalls: 0, hasError: false };
      continue;
    }
    if (!current) continue;
    switch (item.kind) {
      case "assistant":
        if (item.errorMessage || item.stopReason === "error") {
          current.hasError = true;
        }
        if (!current.reply) current.reply = replyPreview(item.blocks);
        current.toolCalls += item.blocks.filter(
          (block) => block.type === "toolCall",
        ).length;
        break;
      case "bash":
        current.toolCalls += 1;
        if (item.exitCode != null && item.exitCode !== 0) {
          current.hasError = true;
        }
        break;
      case "tool":
        if (item.isError) current.hasError = true;
        break;
      case "info":
        if (item.tone === "error") current.hasError = true;
        break;
    }
  }
  commit();
  return turns;
}

function scheduleFrame(callback: FrameRequestCallback): number {
  if (typeof requestAnimationFrame === "function") {
    return requestAnimationFrame(callback);
  }
  return window.setTimeout(() => callback(performance.now()), 16);
}

function cancelScheduledFrame(id: number): void {
  if (typeof cancelAnimationFrame === "function") {
    cancelAnimationFrame(id);
  } else {
    window.clearTimeout(id);
  }
}

/**
 * Re-raster the conversation after its content is swapped for another's.
 *
 * WebView2 keeps stale compositor tiles when new content lands at the same
 * layout size as the old one, so switching tabs — or leaving the "正在打开会话…"
 * skeleton — could leave the column showing frames from the previous tab mixed
 * into the new rows (MicrosoftEdge/WebView2Feedback#5642). A change of painted
 * height in the same flush always forces a full raster, so this grows the
 * column's bottom padding by one pixel for a single frame and puts the original
 * back. Growing rather than replacing keeps the CSS padding intact, and the
 * extra pixel sits below the content, so nothing visibly moves.
 */
function useRepaintOnSwap(
  key: string,
  ref: React.RefObject<HTMLDivElement | null>,
): void {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const current = Number.parseFloat(
      window.getComputedStyle(element).paddingBottom,
    );
    const base = Number.isFinite(current) ? current : 0;
    element.style.paddingBottom = `${base + 1}px`;
    const frame = scheduleFrame(() => {
      element.style.paddingBottom = "";
    });
    return () => {
      cancelScheduledFrame(frame);
      element.style.paddingBottom = "";
    };
  }, [key, ref]);
}

/** The scrolling conversation view for one session. */
export function Transcript({
  sessionId,
  items,
  busy,
  opening = false,
  expandTools = false,
  focusEntryId,
  onNavigate,
  onFork,
}: {
  sessionId?: string;
  items: TranscriptItem[];
  busy: boolean;
  /** A placeholder tab is waiting for its session snapshot. */
  opening?: boolean;
  expandTools?: boolean;
  focusEntryId?: string | null;
  onNavigate?: (entryId: string, editorText: string | null) => void;
  onFork?: (entryId: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<number | null>(null);
  const highlightRef = useRef<number | null>(null);
  const pinnedRef = useRef(true);
  const restoredRef = useRef(false);
  const [pinned, setPinned] = useState(true);
  const [activeTurn, setActiveTurn] = useState(0);
  const [preview, setPreview] = useState<{ index: number; top: number } | null>(
    null,
  );
  const empty = items.length === 0;
  const memoryKey = sessionId ?? "default";
  const turns = extractTurns(items);
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const showRail = turns.length >= 2;
  const currentTurn = turns.length
    ? pinned
      ? turns.length - 1
      : Math.min(activeTurn, turns.length - 1)
    : 0;

  const trackActiveTurn = () => {
    frameRef.current = null;
    const element = scrollRef.current;
    if (!element) return;
    const list = turnsRef.current;
    if (list.length === 0) return;
    if (pinnedRef.current) {
      setActiveTurn(list.length - 1);
      return;
    }
    const threshold = element.getBoundingClientRect().top + TURN_TOP_OFFSET;
    const nodes = element.querySelectorAll<HTMLElement>("[data-turn-id]");
    let next = 0;
    for (let index = 0; index < nodes.length; index++) {
      if (nodes[index].getBoundingClientRect().top <= threshold) next = index;
      else break;
    }
    setActiveTurn(next);
  };

  const scheduleActiveTurn = () => {
    if (frameRef.current !== null) return;
    frameRef.current = scheduleFrame(trackActiveTurn);
  };

  const showPreview = (index: number, target: HTMLElement) => {
    const rail = railRef.current;
    if (!rail) return;
    const railRect = rail.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const anchor = targetRect.top + targetRect.height / 2;
    const min = PREVIEW_HALF_HEIGHT + 8;
    const max = window.innerHeight - PREVIEW_HALF_HEIGHT - 8;
    const clamped = Math.min(Math.max(anchor, min), Math.max(min, max));
    setPreview({ index, top: clamped - railRect.top });
  };

  const hidePreview = (index: number) => {
    setPreview((value) => (value?.index === index ? null : value));
  };

  /** Jump to the bottom without CSS smooth scrolling. */
  const scrollToBottom = (element: HTMLDivElement) => {
    element.style.scrollBehavior = "auto";
    element.scrollTop = element.scrollHeight;
  };

  // Put a returning tab back where the reader left it, before paint.
  useLayoutEffect(() => {
    restoredRef.current = true;
    const element = scrollRef.current;
    const saved = scrollMemory.get(memoryKey);
    if (!element || !saved) return;
    element.style.scrollBehavior = "auto";
    element.scrollTop = saved.scrollTop;
    pinnedRef.current = saved.pinned;
    setPinned(saved.pinned);
    if (!saved.pinned) trackActiveTurn();
  }, []);

  // A tab switch replaces the conversation at the same layout size, which is
  // exactly the case WebView2 fails to re-raster; force it (see the hook).
  useRepaintOnSwap(
    `${memoryKey}:${opening ? "opening" : empty ? "empty" : "ready"}`,
    scrollRef,
  );

  // Swapping tabs does not take the previous conversation's DOM away.
  //
  // A MutationObserver on `.body-main` during a switch shows React removing and
  // re-inserting the composer, inserting the new shell — and never removing the
  // old one, so every tab switch used to leave another `.transcript-shell`
  // stacked in the column (each with its own "回到最新" button, the dock width
  // and a horizontal scrollbar at its bottom edge). Only one conversation is
  // ever meant to be shown, so reap the leftovers once this shell is committed,
  // before the frame is painted.
  useLayoutEffect(() => {
    const shell = shellRef.current;
    const parent = shell?.parentElement;
    if (!shell || !parent) return;
    for (const sibling of Array.from(parent.children)) {
      if (sibling !== shell && sibling.classList.contains("transcript-shell")) {
        sibling.remove();
      }
    }
  }, []);

  // Follow output only while the user remains near the latest message.
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const onScroll = () => {
      const distance =
        element.scrollHeight - element.scrollTop - element.clientHeight;
      const next = distance < 80;
      pinnedRef.current = next;
      setPinned(next);
      scrollMemory.set(memoryKey, {
        scrollTop: element.scrollTop,
        pinned: next,
      });
      if (next) {
        if (turnsRef.current.length > 0) {
          setActiveTurn(turnsRef.current.length - 1);
        }
      } else {
        scheduleActiveTurn();
      }
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      element.removeEventListener("scroll", onScroll);
      scrollMemory.set(memoryKey, {
        scrollTop: element.scrollTop,
        pinned: pinnedRef.current,
      });
      if (frameRef.current !== null) {
        cancelScheduledFrame(frameRef.current);
        frameRef.current = null;
      }
    };
  }, [empty, memoryKey]);

  // A jump highlight is a temporary cue; clear it even if the row unmounts.
  useEffect(
    () => () => {
      if (highlightRef.current !== null) {
        window.clearTimeout(highlightRef.current);
        highlightRef.current = null;
      }
    },
    [],
  );

  // Keep the active dot inside the rail's scroll viewport as turns advance.
  useEffect(() => {
    const track = trackRef.current;
    if (!track || !showRail) return;
    const active = track.querySelector<HTMLElement>(".turn-dot.active");
    if (!active || active.offsetHeight === 0) return;
    const top = active.offsetTop;
    const bottom = top + active.offsetHeight;
    if (top < track.scrollTop) {
      track.scrollTop = top;
    } else if (bottom > track.scrollTop + track.clientHeight) {
      track.scrollTop = bottom - track.clientHeight;
    }
  }, [currentTurn, showRail, turns.length]);

  // Hover and focus do not bubble; capture them on the rail so any dot can
  // drive the shared preview without one listener per dot.
  useEffect(() => {
    if (!showRail || opening) return;
    const rail = railRef.current;
    if (!rail) return;
    const dotFor = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return null;
      const dot = target.closest<HTMLElement>("[data-turn-index]");
      if (!dot || !rail.contains(dot)) return null;
      const index = Number(dot.dataset.turnIndex);
      return Number.isInteger(index) ? { index, dot } : null;
    };
    const show = (event: Event) => {
      const hit = dotFor(event.target);
      if (hit) showPreview(hit.index, hit.dot);
    };
    const hide = (event: Event) => {
      const hit = dotFor(event.target);
      if (hit) hidePreview(hit.index);
    };
    rail.addEventListener("mouseenter", show, true);
    rail.addEventListener("mouseleave", hide, true);
    rail.addEventListener("focus", show, true);
    rail.addEventListener("blur", hide, true);
    return () => {
      rail.removeEventListener("mouseenter", show, true);
      rail.removeEventListener("mouseleave", hide, true);
      rail.removeEventListener("focus", show, true);
      rail.removeEventListener("blur", hide, true);
    };
  }, [opening, showRail]);

  // Apply the position before paint so opening a session never travels
  // through its history, and keep following while pinned.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element || !restoredRef.current || !pinnedRef.current) return;
    scrollToBottom(element);
  }, [items, busy]);

  useEffect(() => {
    if (!focusEntryId) return;
    const root = scrollRef.current;
    const node = root?.querySelector(
      `[data-entry-id="${CSS.escape(focusEntryId)}"]`,
    );
    if (!(node instanceof HTMLElement)) return;
    pinnedRef.current = false;
    setPinned(false);
    node.scrollIntoView({ block: "center" });
    node.classList.add("entry-focus");
  }, [focusEntryId, items]);

  // Markdown and images grow after the message list settles; follow that
  // growth too, but only while the reader is still near the bottom, and only
  // when the content actually grew and left a gap below the fold. Re-reading
  // an unchanged height would force a synchronous layout on every callback.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    const content = contentRef.current;
    if (!element || !content || typeof ResizeObserver === "undefined") return;
    let lastHeight = element.scrollHeight;
    const observer = new ResizeObserver(() => {
      const height = element.scrollHeight;
      if (height <= lastHeight) return;
      lastHeight = height;
      if (!pinnedRef.current) return;
      const gap = height - element.scrollTop - element.clientHeight;
      if (gap < 1) return;
      scrollToBottom(element);
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [empty]);

  if (opening) {
    return (
      <div ref={shellRef} className="transcript-shell">
        <div
          className="transcript opening"
          aria-busy="true"
          aria-label="正在打开会话"
        >
          <div className="opening-card">
            <span className="opening-spinner" aria-hidden="true" />
            <div className="opening-lines">
              <span className="opening-bar wide" />
              <span className="opening-bar" />
              <span className="opening-bar short" />
            </div>
            <p className="opening-text">正在打开会话…</p>
          </div>
        </div>
      </div>
    );
  }

  if (empty) {
    return (
      <div ref={shellRef} className="transcript-shell">
        <div ref={scrollRef} className="transcript empty">
          <div className="empty-card">
            <h2>开始对话</h2>
            <p>选择左侧的项目或会话开始；也可以直接在下方输入。</p>
            <p className="muted">
              运行中：Enter 追加指令，「稍后跟进」等当前任务结束；Esc
              停止并取回排队文字。
            </p>
          </div>
        </div>
      </div>
    );
  }

  const scrollToLatest = () => {
    const element = scrollRef.current;
    if (!element) return;
    pinnedRef.current = true;
    setPinned(true);
    scrollToBottom(element);
  };

  const jumpToTurn = (index: number) => {
    const element = scrollRef.current;
    const turn = turns[index];
    if (!element || !turn) return;
    const node = element.querySelector<HTMLElement>(
      `[data-turn-id="${CSS.escape(turn.itemId)}"]`,
    );
    if (!node) return;
    pinnedRef.current = false;
    setPinned(false);
    setActiveTurn(index);
    scrollMemory.set(memoryKey, {
      scrollTop: element.scrollTop,
      pinned: false,
    });
    // jsdom has no scrollIntoView; a spy may also reject the options object.
    if (typeof node.scrollIntoView === "function") {
      try {
        node.scrollIntoView({ block: "start", behavior: "smooth" });
      } catch {
        node.scrollIntoView();
      }
    }
    const previous = element.querySelector(".row.entry-focus");
    previous?.classList.remove("entry-focus");
    node.classList.remove("entry-focus");
    void node.offsetWidth;
    node.classList.add("entry-focus");
    if (highlightRef.current !== null) {
      window.clearTimeout(highlightRef.current);
    }
    highlightRef.current = window.setTimeout(() => {
      node.classList.remove("entry-focus");
      highlightRef.current = null;
    }, TURN_HIGHLIGHT_MS);
  };

  const previewTurn = preview ? turns[preview.index] : undefined;

  return (
    <div ref={shellRef} className="transcript-shell">
      <div
        ref={scrollRef}
        className={`transcript${showRail ? " has-turn-rail" : ""}`}
      >
        <div ref={contentRef}>
          {items.map((item) => (
            <Row
              key={item.id}
              item={item}
              expandTools={expandTools}
              busy={busy}
              onNavigate={onNavigate}
              onFork={onFork}
            />
          ))}
          {busy && (
            <div className="row assistant">
              <div className="bubble assistant">
                <span className="cursor" />
              </div>
            </div>
          )}
          <div className="transcript-end" />
        </div>
      </div>
      {showRail && (
        <div
          ref={railRef}
          className="turn-rail"
          role="navigation"
          aria-label="对话轮次索引"
        >
          <div ref={trackRef} className="turn-rail-track">
            {turns.map((turn, index) => (
              <button
                key={turn.itemId}
                type="button"
                className={`turn-dot${
                  index === currentTurn ? " active" : ""
                }${turn.hasError ? " has-error" : ""}`}
                data-turn-index={index}
                aria-label={`第 ${index + 1} / ${turns.length} 轮：${turn.prompt}`}
                aria-current={index === currentTurn ? "true" : undefined}
                onClick={() => jumpToTurn(index)}
              >
                <span className="turn-dot-mark" aria-hidden="true" />
              </button>
            ))}
          </div>
          {preview && previewTurn && (
            <div
              className="turn-preview"
              role="tooltip"
              style={{ top: preview.top }}
            >
              <div className="turn-preview-prompt">{previewTurn.prompt}</div>
              <div className="turn-preview-reply">{previewTurn.reply}</div>
              <div className="turn-preview-meta">
                <span>
                  {preview.index + 1} / {turns.length}
                </span>
                <span>
                  {preview.index === currentTurn ? "当前位置" : "点击跳转"}
                </span>
              </div>
            </div>
          )}
        </div>
      )}
      {!pinned && (
        <button
          type="button"
          className="jump-latest"
          onClick={scrollToLatest}
          aria-label="回到最新消息"
        >
          ↓ 回到最新
        </button>
      )}
    </div>
  );
}

const Row = memo(function Row({
  item,
  expandTools,
  busy,
  onNavigate,
  onFork,
}: {
  item: TranscriptItem;
  expandTools: boolean;
  busy: boolean;
  onNavigate?: (entryId: string, editorText: string | null) => void;
  onFork?: (entryId: string) => void;
}) {
  switch (item.kind) {
    case "user":
      return (
        <div
          className="row user"
          data-entry-id={item.entryId}
          data-turn-id={item.id}
        >
          <div className="bubble user">
            <pre className="user-text">{item.text}</pre>
            {item.images > 0 && (
              <div className="row-meta">图片附件 × {item.images}</div>
            )}
            {item.entryId && (
              <div className="row-actions">
                <button
                  type="button"
                  className="row-action"
                  disabled={busy || !onNavigate}
                  title="回到这条消息之前，并把文字放回输入框。图片不会自动带回。"
                  onClick={() => onNavigate?.(item.entryId!, item.text)}
                >
                  编辑
                </button>
                <button
                  type="button"
                  className="row-action"
                  disabled={busy || !onFork}
                  title="从这里分出一条新会话"
                  onClick={() => onFork?.(item.entryId!)}
                >
                  分叉
                </button>
              </div>
            )}
          </div>
        </div>
      );
    case "assistant":
      return (
        <div className="row assistant" data-entry-id={item.entryId}>
          <div className="bubble assistant">
            {item.blocks.length === 0 && <span className="cursor" />}
            {item.blocks.map((block, index) =>
              block.type === "text" ? (
                <Markdown key={index} text={block.text} />
              ) : block.type === "thinking" ? (
                <ThinkingBlockView
                  key={index}
                  text={block.thinking}
                  streaming={item.streaming}
                />
              ) : (
                <div key={index} className="tool-badge">
                  <span className="tool-badge-name">{block.name}</span>
                  <span className="tool-badge-args">
                    {summarizeArgs(block.arguments)}
                  </span>
                </div>
              ),
            )}
            {item.errorMessage && (
              <div className="row-error">{item.errorMessage}</div>
            )}
            {item.stopReason &&
              item.stopReason !== "stop" &&
              item.stopReason !== "toolUse" && (
                <div className="row-meta">stopReason: {item.stopReason}</div>
              )}
            <div className="row-actions">
              {item.entryId && (
                <>
                  <button
                    type="button"
                    className="row-action"
                    disabled={busy || !onNavigate}
                    title="把会话回到这个回答，后面的记录留在树上"
                    onClick={() => onNavigate?.(item.entryId!, null)}
                  >
                    从这里继续
                  </button>
                  <button
                    type="button"
                    className="row-action"
                    disabled={busy || !onFork}
                    title="从这里分出一条新会话"
                    onClick={() => onFork?.(item.entryId!)}
                  >
                    分叉
                  </button>
                </>
              )}
              <CopyAnswerButton blocks={item.blocks} />
            </div>
          </div>
        </div>
      );
    case "tool":
      return (
        <div className="row tool">
          <ToolCard item={item} defaultOpen={expandTools} />
        </div>
      );
    case "bash":
      return (
        <div className="row tool">
          <BashCard item={item} defaultOpen={expandTools} />
        </div>
      );
    case "compaction":
      return (
        <div className="row info">
          <div className="compaction-card">
            <div className="compaction-title">
              已压缩上下文
              {item.tokensBefore
                ? `（压缩前 ${formatTokens(item.tokensBefore)} tokens）`
                : ""}
            </div>
            {item.summary && (
              <div className="compaction-summary">{item.summary}</div>
            )}
          </div>
        </div>
      );
    case "changedFiles":
      return (
        <div className="row info">
          <div className="changed-files-card">
            <div className="changed-files-title">
              本轮修改了 {item.paths.length} 个文件
            </div>
            <ul className="changed-files-list">
              {item.paths.map((path) => (
                <li key={path}>
                  <button
                    type="button"
                    className="changed-files-path"
                    title={`在预览中打开 ${path}`}
                    onClick={() => revealInPreview(path)}
                  >
                    {path}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      );
    default:
      return (
        <div
          className={`row info ${item.kind === "info" ? `tone-${item.tone}` : ""}`}
        >
          <div className="info-card">{item.text}</div>
        </div>
      );
  }
});

/** Copy an assistant answer without its thinking blocks or tool calls. */
function CopyAnswerButton({ blocks }: { blocks: AssistantBlock[] }) {
  const [state, setState] = useState<"idle" | "done" | "error">("idle");
  const answer = blocks
    .filter(
      (block): block is Extract<AssistantBlock, { type: "text" }> =>
        block.type === "text",
    )
    .map((block) => block.text)
    .join("\n\n")
    .trim();
  if (!answer) return null;
  const onClick = () => {
    void copyText(answer)
      .then(() => {
        setState("done");
        window.setTimeout(() => setState("idle"), 1600);
      })
      .catch(() => setState("error"));
  };
  return (
    <button
      type="button"
      className="copy-answer"
      data-state={state}
      onClick={onClick}
      title={
        state === "error"
          ? "复制失败，请手动选择文本"
          : "复制回答正文（不含思考过程）"
      }
    >
      {state === "error"
        ? "复制失败"
        : state === "done"
          ? "已复制"
          : "复制回答"}
    </button>
  );
}

function BashCard({
  item,
  defaultOpen,
}: {
  item: Extract<TranscriptItem, { kind: "bash" }>;
  defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const failed = item.exitCode != null && item.exitCode !== 0;
  return (
    <div className={`tool-card ${failed ? "tool-error" : "tool-ok"}`}>
      <button
        type="button"
        className="tool-head"
        onClick={() => setOpen(!open)}
        disabled={!item.output}
        aria-expanded={open}
        title={item.output ? "展开或折叠 Bash 输出" : "没有输出"}
      >
        <span className="tool-name">bash</span>
        <span className="tool-summary">{item.command}</span>
        <span className="tool-meta">退出码 {item.exitCode ?? "?"}</span>
        <span className="tool-caret" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
      </button>
      {open && item.output && <pre className="tool-output">{item.output}</pre>}
    </div>
  );
}

export function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}
