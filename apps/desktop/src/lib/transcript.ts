import { textOfContent, toolResultText } from "./types";
import type {
  AssistantBlock,
  PiEnvelope,
  PiMessage,
  SessionEntry,
  TranscriptItem,
} from "./types";
let itemSeq = 0;
export const nextId = () => `i${++itemSeq}`;
interface ReducerResult {
  items: TranscriptItem[];
  busy: boolean;
}

/** Replace the last matching item, immutably. */
function patchLast(
  items: TranscriptItem[],
  matches: (item: TranscriptItem) => boolean,
  change: (item: TranscriptItem) => TranscriptItem,
): TranscriptItem[] {
  const index = [...items].reverse().findIndex(matches);
  if (index === -1) return items;
  const at = items.length - 1 - index;
  const updated = items.slice();
  updated[at] = change(items[at]);
  return updated;
}

/** Replace the first matching item, immutably. */
function patchFirst(
  items: TranscriptItem[],
  matches: (item: TranscriptItem) => boolean,
  change: (item: TranscriptItem) => TranscriptItem,
): TranscriptItem[] {
  const index = items.findIndex(matches);
  if (index === -1) return items;
  const updated = items.slice();
  updated[index] = change(items[index]);
  return updated;
}

const isStreamingAssistant = (item: TranscriptItem) =>
  item.kind === "assistant" && item.streaming;

/**
 * Index of the row pi's echo claims, or -1 for a genuinely new message.
 *
 * The local row send() added is usually last, but a status line (a retry, a
 * compaction notice) can land between the send and the echo. Walking back over
 * those keeps the message from being shown twice, while a replay of some older
 * message still gets its own row.
 */
const NON_CONVERSATION: ReadonlySet<TranscriptItem["kind"]> = new Set([
  "info",
  "compaction",
  "changedFiles",
]);

function echoedUserRow(
  items: TranscriptItem[],
  text: string,
  images: number,
): number {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (NON_CONVERSATION.has(item.kind)) continue;
    if (item.kind !== "user") return -1;
    return item.text === text && item.images === images ? index : -1;
  }
  return -1;
}

const isToolWithId = (toolCallId: string) => (item: TranscriptItem) =>
  item.kind === "tool" && item.toolCallId === toolCallId;

/** Extract a displayable error from a provider stream event. */
function streamErrorMessage(value: unknown): string | null {
  if (typeof value === "string") return value.trim() ? value : null;
  if (value && typeof value === "object") {
    const message = (value as { message?: unknown }).message;
    if (typeof message === "string") return message.trim() ? message : null;
  }
  return null;
}

/** Tools that modify files; their `path` argument is the file touched. */
const FILE_WRITE_TOOLS = new Set(["edit", "write", "str_replace"]);

const IMAGE_FILE = /\.(?:png|jpe?g|gif|webp|bmp|avif|heic|heif|tiff?)$/i;

/** A pasted clipboard screenshot, alone on its own line. */
export function isClipboardImageLine(line: string): boolean {
  const candidate = line
    .trim()
    .replace(/^!\[[^\]]*\]\((.*)\)$/, "$1")
    .replace(/^[`"']|[`"']$/g, "");
  return candidate.includes("pi-clipboard-") && IMAGE_FILE.test(candidate);
}

/** Drop leading pasted-image paths so the first real words become the title. */
function openingText(text: string): string {
  const lines = text.split(/\r?\n/);
  let skip = 0;
  while (skip < lines.length && isClipboardImageLine(lines[skip])) skip++;
  const rest = lines.slice(skip).join("\n");
  return skip > 0 && rest.trim() ? rest : text;
}

/** Derive a concise session title from the turn's first user message.
 * Strips markdown, code spans, long paths, and whitespace, then trims
 * to a readable length. Returns null when nothing usable remains. */
export function deriveSessionTitle(text: string): string | null {
  let title = openingText(text)
    // Code spans and fenced blocks contribute nothing to a title.
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    // Markdown emphasis and links keep only their text.
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_#>]+/g, " ")
    // Windows and POSIX paths shrink to their last segment.
    .replace(/[A-Za-z]:\\[^\s]+|\/[^\s]+/g, (match) => {
      const base = match.split(/[\\/]/).filter(Boolean).pop() ?? match;
      return base.length > 0 ? base : match;
    })
    .replace(/\s+/g, " ")
    .trim();
  if (!title) return null;
  const MAX = 24;
  if (title.length > MAX) {
    const cut = title.slice(0, MAX);
    const boundary = cut.lastIndexOf(" ");
    title = `${(boundary > 8 ? cut.slice(0, boundary) : cut).trim()}…`;
  }
  return title.length > 0 ? title : null;
}

/** Fold a `get_messages` history into transcript items. */
export function fromHistory(messages: PiMessage[]): TranscriptItem[] {
  const items: TranscriptItem[] = [];
  const toolIds = new Map<string, string>();

  for (const message of messages) {
    switch (message.role) {
      case "user": {
        const text = textOfContent(message.content);
        const images = Array.isArray(message.content)
          ? message.content.filter((block) => block.type === "image").length
          : 0;
        if (text.trim() || images)
          items.push({ kind: "user", id: nextId(), text, images });
        break;
      }
      case "assistant": {
        const blocks: AssistantBlock[] = [];
        for (const block of message.content) {
          if (block.type === "text" && block.text.trim()) {
            blocks.push({ type: "text", text: block.text });
          } else if (block.type === "thinking" && block.thinking.trim()) {
            blocks.push({ type: "thinking", thinking: block.thinking });
          } else if (block.type === "toolCall") {
            blocks.push({
              type: "toolCall",
              id: block.id,
              name: block.name,
              arguments: block.arguments,
            });
            const toolId = nextId();
            toolIds.set(block.id, toolId);
            items.push({
              kind: "tool",
              id: toolId,
              toolCallId: block.id,
              name: block.name,
              args: (block.arguments ?? {}) as Record<string, unknown>,
              state: "ok",
              isError: false,
            });
          }
        }
        if (blocks.length > 0) {
          items.push({
            kind: "assistant",
            id: nextId(),
            blocks,
            usage: message.usage,
            stopReason: message.stopReason,
            errorMessage: message.errorMessage,
            streaming: false,
          });
        }
        break;
      }
      case "toolResult": {
        const toolId = toolIds.get(message.toolCallId);
        if (!toolId) break;
        const item = items.find(
          (entry) => entry.id === toolId && entry.kind === "tool",
        );
        if (item && item.kind === "tool") {
          item.resultText = toolResultText(message.content);
          item.isError = message.isError;
          item.state = message.isError ? "error" : "ok";
        }
        break;
      }
      case "bashExecution": {
        items.push({
          kind: "bash",
          id: nextId(),
          command: message.command,
          output: message.output,
          exitCode: message.exitCode,
        });
        break;
      }
      case "compactionSummary": {
        items.push({
          kind: "compaction",
          id: nextId(),
          summary: message.summary,
          tokensBefore: message.tokensBefore,
          reason: "context",
        });
        break;
      }
      case "branchSummary": {
        items.push({
          kind: "info",
          id: nextId(),
          text: message.summary,
          tone: "info",
        });
        break;
      }
      default:
        break;
    }
  }
  return items;
}

/** Apply one protocol event to a transcript. */
export function applyEvent(
  items: TranscriptItem[],
  envelope: PiEnvelope,
  busy: boolean,
): ReducerResult {
  const next = items.slice();

  if (envelope.kind !== "pi") {
    if (envelope.kind === "exited") {
      next.push({
        kind: "info",
        id: nextId(),
        text: `pi 进程已退出（code ${envelope.code ?? "?"}）`,
        tone: "error",
      });
    }
    if (envelope.kind === "protocolError") {
      next.push({
        kind: "info",
        id: nextId(),
        text: envelope.message,
        tone: "warn",
      });
    }
    return { items: next, busy: envelope.kind === "exited" ? false : busy };
  }

  const event = envelope.event;
  switch (event.type) {
    case "agent_start":
      return { items: next, busy: true };

    case "agent_settled": {
      // Aggregate the files this turn's edit/write tools touched into a
      // single card at the end of the turn (PI-Desktop #1891/#170).
      const paths: string[] = [];
      for (const item of next) {
        if (item.kind !== "tool" || !FILE_WRITE_TOOLS.has(item.name)) continue;
        const path =
          typeof item.args.path === "string" && item.args.path.length > 0
            ? item.args.path
            : null;
        if (path && !paths.includes(path)) paths.push(path);
      }
      // Only files touched since the last settled turn belong to this card;
      // drop paths already summarized by an earlier card.
      const seen = new Set<string>();
      for (const item of next) {
        if (item.kind === "changedFiles")
          item.paths.forEach((p) => seen.add(p));
      }
      const fresh = paths.filter((p) => !seen.has(p));
      if (fresh.length > 0) {
        next.push({ kind: "changedFiles", id: nextId(), paths: fresh });
      }
      return { items: next, busy: false };
    }

    case "message_start": {
      const message = event.message;
      if (message.role === "user") {
        const text = textOfContent(message.content);
        const images = Array.isArray(message.content)
          ? message.content.filter((block) => block.type === "image").length
          : 0;
        // send() already displayed this message while waiting for pi's echo,
        // so the row is kept rather than repeated.
        if (
          echoedUserRow(next, text, images) === -1 &&
          (text.trim() || images)
        ) {
          next.push({ kind: "user", id: nextId(), text, images });
        }
      } else if (message.role === "assistant") {
        next.push({
          kind: "assistant",
          id: nextId(),
          blocks: [],
          streaming: true,
        });
      } else if (message.role === "bashExecution") {
        next.push({
          kind: "bash",
          id: nextId(),
          command: message.command,
          output: "",
          exitCode: message.exitCode,
        });
      }
      return { items: next, busy: true };
    }

    case "message_update": {
      const nested = event.assistantMessageEvent;
      if (!nested) return { items: next, busy: true };
      if (nested.type === "error") {
        const errorMessage = streamErrorMessage(nested.error);
        if (errorMessage === null) return { items: next, busy: true };
        const updated = patchLast(next, isStreamingAssistant, (item) => {
          if (item.kind !== "assistant") return item;
          return { ...item, errorMessage };
        });
        return { items: updated, busy: true };
      }
      if (nested.type === "toolcall_delta") {
        // Arguments stream as JSON text; the tool card is created by
        // tool_execution_start, which already carries the parsed arguments.
        return { items: next, busy: true };
      }

      const index = nested.contentIndex ?? 0;
      const isDelta = nested.type.endsWith("_delta");
      const blockType =
        nested.type === "text_delta" || nested.type === "text_end"
          ? "text"
          : nested.type === "thinking_delta" || nested.type === "thinking_end"
            ? "thinking"
            : null;

      if (blockType) {
        const delta = isDelta ? (nested.delta ?? "") : (nested.content ?? "");
        const updated = patchLast(next, isStreamingAssistant, (item) => {
          if (item.kind !== "assistant") return item;
          const blocks = item.blocks.slice();
          const existing = blocks[index];
          if (existing && existing.type === blockType) {
            const current =
              blockType === "text"
                ? (existing as Extract<AssistantBlock, { type: "text" }>).text
                : (existing as Extract<AssistantBlock, { type: "thinking" }>)
                    .thinking;
            blocks[index] = {
              ...existing,
              [blockType]: isDelta ? current + delta : delta,
            } as AssistantBlock;
          } else {
            blocks[index] = (
              blockType === "text"
                ? { type: "text", text: delta }
                : { type: "thinking", thinking: delta }
            ) as AssistantBlock;
          }
          return { ...item, blocks };
        });
        return { items: updated, busy: true };
      }

      if (nested.type === "toolcall_start") {
        const updated = patchLast(next, isStreamingAssistant, (item) => {
          if (item.kind !== "assistant") return item;
          const blocks = item.blocks.slice();
          blocks[index] = {
            type: "toolCall",
            id: nested.id ?? nextId(),
            name: nested.toolName ?? "tool",
            arguments: {},
          };
          return { ...item, blocks };
        });
        return { items: updated, busy: true };
      }
      return { items: next, busy: true };
    }

    case "message_end": {
      const message = event.message;
      if (message.role !== "assistant") return { items: next, busy: true };
      const updated = patchLast(next, isStreamingAssistant, (item) => {
        if (item.kind !== "assistant") return item;
        return {
          ...item,
          blocks: message.content.filter(
            (block) =>
              (block.type === "text" && block.text.trim()) ||
              (block.type === "thinking" && block.thinking.trim()) ||
              block.type === "toolCall",
          ) as AssistantBlock[],
          streaming: false,
          usage: message.usage,
          stopReason: message.stopReason,
          errorMessage: message.errorMessage ?? item.errorMessage,
        };
      });
      return { items: updated, busy };
    }

    case "tool_execution_start": {
      next.push({
        kind: "tool",
        id: nextId(),
        toolCallId: event.toolCallId,
        name: event.toolName,
        args: (event.args ?? {}) as Record<string, unknown>,
        state: "running",
        isError: false,
      });
      return { items: next, busy: true };
    }

    case "tool_execution_update": {
      const updated = patchFirst(
        next,
        isToolWithId(event.toolCallId),
        (item) => {
          if (item.kind !== "tool") return item;
          return {
            ...item,
            partial: toolResultText(event.partialResult) || item.partial,
          };
        },
      );
      return { items: updated, busy: true };
    }

    case "tool_execution_end": {
      const updated = patchFirst(
        next,
        isToolWithId(event.toolCallId),
        (item) => {
          if (item.kind !== "tool") return item;
          return {
            ...item,
            state: event.isError ? "error" : "ok",
            isError: event.isError,
            resultText: toolResultText(event.result) || item.partial,
            durationMs: event.durationMs,
          };
        },
      );
      return { items: updated, busy: true };
    }

    case "compaction_start":
      next.push({
        kind: "info",
        id: nextId(),
        text: `压缩上下文中（${event.reason}）…`,
        tone: "info",
      });
      return { items: next, busy: true };

    case "compaction_end": {
      const result = event.result as
        { summary?: string; tokensBefore?: number } | null | undefined;
      next.push({
        kind: "compaction",
        id: nextId(),
        summary: result?.summary ?? "",
        tokensBefore: result?.tokensBefore,
        reason: event.reason,
      });
      return { items: next, busy: event.willRetry };
    }

    case "auto_retry_start":
      next.push({
        kind: "info",
        id: nextId(),
        text: `请求失败，${Math.round(event.delayMs / 1000)}s 后重试（${event.attempt}/${event.maxAttempts}）：${event.errorMessage}`,
        tone: "warn",
      });
      return { items: next, busy: true };

    case "auto_retry_end":
      next.push({
        kind: "info",
        id: nextId(),
        text: event.success
          ? `重试成功（第 ${event.attempt} 次）`
          : `重试失败：${event.finalError ?? "unknown"}`,
        tone: event.success ? "info" : "error",
      });
      return { items: next, busy: true };

    case "summarization_retry_scheduled":
      next.push({
        kind: "info",
        id: nextId(),
        text: `摘要请求失败，${Math.round(event.delayMs / 1000)}s 后重试（${event.attempt}/${event.maxAttempts}）：${event.errorMessage}`,
        tone: "warn",
      });
      return { items: next, busy: true };

    case "summarization_retry_attempt_start": {
      const source =
        event.source === "compaction"
          ? "压缩"
          : event.source === "branchSummary"
            ? "分支摘要"
            : event.source;
      const reason =
        typeof event.reason === "string" && event.reason.length > 0
          ? `（${event.reason}）`
          : "";
      next.push({
        kind: "info",
        id: nextId(),
        text: `${source}重试开始${reason}`,
        tone: "info",
      });
      return { items: next, busy: true };
    }

    case "summarization_retry_finished":
      next.push({
        kind: "info",
        id: nextId(),
        text: "摘要重试已结束",
        tone: "info",
      });
      return { items: next, busy: true };

    case "bash_execution_update": {
      const updated = patchLast(
        next,
        (item) => item.kind === "bash",
        (item) => {
          if (item.kind !== "bash") return item;
          return { ...item, output: item.output + event.delta };
        },
      );
      return { items: updated, busy };
    }

    case "thinking_level_changed":
      next.push({
        kind: "info",
        id: nextId(),
        text: `思考档位：${event.level}`,
        tone: "info",
      });
      return { items: next, busy };

    case "extension_error":
      next.push({
        kind: "info",
        id: nextId(),
        text: `扩展错误：${event.error}`,
        tone: "error",
      });
      return { items: next, busy: true };

    default:
      // Unknown or purely informational events are ignored.
      return { items: next, busy };
  }
}

/**
 * Label the user and assistant rows that can move the session leaf.
 *
 * Pi's visible context is the path from the leaf, with entries before the
 * latest compaction dropped except the kept tail. Rows are matched in that
 * order. Extra rows at the end (a turn still streaming) stay unlabeled.
 */
export function attachEntryIds(
  items: TranscriptItem[],
  entries: SessionEntry[],
  leafId: string | null,
): TranscriptItem[] {
  const ids = navigableEntryIds(entries, leafId);
  let cursor = 0;
  return items.map((item) => {
    if (item.kind !== "user" && item.kind !== "assistant") return item;
    const entryId = ids[cursor];
    cursor += 1;
    if (!entryId) {
      if (!("entryId" in item) || !item.entryId) return item;
      return { ...item, entryId: undefined };
    }
    return { ...item, entryId };
  });
}

function navigableEntryIds(
  entries: SessionEntry[],
  leafId: string | null,
): string[] {
  if (!leafId) return [];
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const path: SessionEntry[] = [];
  const seen = new Set<string>();
  let current: string | null = leafId;
  while (current && !seen.has(current)) {
    seen.add(current);
    const entry = byId.get(current);
    if (!entry) break;
    path.push(entry);
    const parent = entry.parentId;
    current = typeof parent === "string" ? parent : null;
  }
  path.reverse();
  return contextEntries(path).flatMap((entry) =>
    rendersNavigable(entry) ? [entry.id] : [],
  );
}

function contextEntries(path: SessionEntry[]): SessionEntry[] {
  let compaction: SessionEntry | null = null;
  for (const entry of path) {
    if (entry.type === "compaction") compaction = entry;
  }
  if (!compaction) return path;
  const index = path.findIndex((entry) => entry.id === compaction.id);
  const kept = compaction.firstKeptEntryId;
  const keptId = typeof kept === "string" ? kept : null;
  const context: SessionEntry[] = [compaction];
  let found = false;
  for (let i = 0; i < index; i++) {
    const entry = path[i];
    if (keptId && entry.id === keptId) found = true;
    if (
      found &&
      !(entry.type === "message" && messageRole(entry) === "system")
    ) {
      context.push(entry);
    }
  }
  for (let i = index + 1; i < path.length; i++) context.push(path[i]);
  return context;
}

function messageRole(entry: SessionEntry): string | undefined {
  const message = entry.message;
  if (!message || typeof message !== "object") return undefined;
  const role = (message as { role?: unknown }).role;
  return typeof role === "string" ? role : undefined;
}

function rendersNavigable(entry: SessionEntry): boolean {
  if (entry.type !== "message") return false;
  const message = entry.message;
  if (!message || typeof message !== "object") return false;
  const role = messageRole(entry);
  const content = (message as { content?: unknown }).content;
  if (role === "user") {
    const images = Array.isArray(content)
      ? content.filter(
          (block) =>
            !!block &&
            typeof block === "object" &&
            (block as { type?: string }).type === "image",
        ).length
      : 0;
    return Boolean(textOfContent(content as never).trim() || images);
  }
  if (role !== "assistant" || !Array.isArray(content)) return false;
  return content.some((block) => {
    if (!block || typeof block !== "object") return false;
    const typed = block as { type?: string; text?: string; thinking?: string };
    if (typed.type === "text") return Boolean(typed.text?.trim());
    if (typed.type === "thinking") return Boolean(typed.thinking?.trim());
    return typed.type === "toolCall";
  });
}
