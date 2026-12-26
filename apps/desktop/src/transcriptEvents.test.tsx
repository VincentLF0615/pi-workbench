import { describe, expect, it } from "vitest";
import type { PiEnvelope, TranscriptItem } from "./lib/types";
import { applyEvent, deriveSessionTitle } from "./lib/transcript";
import { setupTestHooks } from "./testing/harness";

setupTestHooks();

describe("user message echo", () => {
  const echo = (text: string): PiEnvelope => ({
    kind: "pi",
    event: {
      type: "message_start",
      message: { role: "user", content: text },
    },
  });
  const sent = (id: string, text: string): TranscriptItem => ({
    kind: "user",
    id,
    text,
    images: 0,
  });
  const userRows = (items: TranscriptItem[]) =>
    items.flatMap((item) => (item.kind === "user" ? [item] : []));

  it("keeps the local row when a status line arrived before the echo", () => {
    const items: TranscriptItem[] = [
      sent("u1", "继续"),
      { kind: "info", id: "i1", text: "请求失败，3s 后重试", tone: "warn" },
    ];
    const result = applyEvent(items, echo("继续"), true);
    expect(userRows(result.items).map((row) => row.id)).toEqual(["u1"]);
  });

  it("keeps the local row across a compaction card", () => {
    const items: TranscriptItem[] = [
      sent("u1", "继续"),
      { kind: "compaction", id: "c1", summary: "", reason: "context" },
    ];
    const result = applyEvent(items, echo("继续"), true);
    expect(userRows(result.items)).toHaveLength(1);
  });

  it("pairs two identical sends with their echoes in order", () => {
    let items: TranscriptItem[] = [sent("u1", "继续")];
    items = applyEvent(items, echo("继续"), true).items;
    items = [...items, sent("u2", "继续")];
    items = applyEvent(items, echo("继续"), true).items;
    expect(userRows(items).map((row) => row.id)).toEqual(["u1", "u2"]);
  });

  it("appends a message that follows an assistant reply", () => {
    const items: TranscriptItem[] = [
      { kind: "user", id: "u1", text: "继续", images: 0 },
      { kind: "assistant", id: "a1", blocks: [], streaming: false },
    ];
    const result = applyEvent(items, echo("继续"), true);
    expect(userRows(result.items)).toHaveLength(2);
  });
});

describe("changed files card", () => {
  const toolItem = (id: string, name: string, path: string) => ({
    kind: "tool" as const,
    id,
    toolCallId: id,
    name,
    args: { path },
    state: "ok" as const,
    isError: false,
  });

  it("aggregates edit/write paths into one card when the turn settles", () => {
    let items: TranscriptItem[] = [
      toolItem("t1", "edit", "src/a.rs"),
      toolItem("t2", "write", "src/b.rs"),
      toolItem("t3", "edit", "src/a.rs"), // duplicate path
      toolItem("t4", "read", "src/c.rs"), // not a write tool
    ];
    const settled = applyEvent(
      items,
      { kind: "pi", event: { type: "agent_settled", aborted: false } },
      true,
    );
    items = settled.items;
    const card = items.find((item) => item.kind === "changedFiles");
    expect(card).toMatchObject({
      kind: "changedFiles",
      paths: ["src/a.rs", "src/b.rs"],
    });
    expect(settled.busy).toBe(false);
  });

  it("does not repeat paths already summarized by an earlier card", () => {
    let items: TranscriptItem[] = [
      toolItem("t1", "edit", "src/a.rs"),
      { kind: "changedFiles", id: "c1", paths: ["src/a.rs"] },
      toolItem("t2", "edit", "src/a.rs"),
    ];
    const settled = applyEvent(
      items,
      { kind: "pi", event: { type: "agent_settled", aborted: false } },
      true,
    );
    const cards = settled.items.filter((item) => item.kind === "changedFiles");
    expect(cards).toHaveLength(1);
  });

  it("adds no card when the turn touched no files", () => {
    const items: TranscriptItem[] = [toolItem("t1", "read", "src/c.rs")];
    const settled = applyEvent(
      items,
      { kind: "pi", event: { type: "agent_settled", aborted: false } },
      true,
    );
    expect(
      settled.items.find((item) => item.kind === "changedFiles"),
    ).toBeUndefined();
  });
});

describe("retry and streaming events", () => {
  const envelope = (event: PiEnvelope): PiEnvelope => event;

  const apply = (items: TranscriptItem[], event: PiEnvelope) =>
    applyEvent(items, envelope(event), false);

  const infoRows = (items: TranscriptItem[]) =>
    items.flatMap((item) => (item.kind === "info" ? [item] : []));

  it("renders summarization retry events without dropping earlier rows", () => {
    let items: TranscriptItem[] = [
      { kind: "info", id: "old", text: "earlier", tone: "info" },
    ];
    items = apply(items, {
      kind: "pi",
      event: {
        type: "summarization_retry_scheduled",
        attempt: 2,
        maxAttempts: 3,
        delayMs: 2500,
        errorMessage: "terminated",
      },
    }).items;
    items = apply(items, {
      kind: "pi",
      event: {
        type: "summarization_retry_attempt_start",
        source: "compaction",
        reason: "threshold",
      },
    }).items;
    items = apply(items, {
      kind: "pi",
      event: {
        type: "summarization_retry_attempt_start",
        source: "branchSummary",
      },
    }).items;
    items = apply(items, {
      kind: "pi",
      event: { type: "summarization_retry_finished" },
    }).items;

    expect(items).toHaveLength(5);
    expect(infoRows(items).map((row) => [row.text, row.tone])).toEqual([
      ["earlier", "info"],
      ["摘要请求失败，3s 后重试（2/3）：terminated", "warn"],
      ["压缩重试开始（threshold）", "info"],
      ["分支摘要重试开始", "info"],
      ["摘要重试已结束", "info"],
    ]);
  });

  it("appends bash updates only to the last existing bash row", () => {
    const items: TranscriptItem[] = [
      {
        kind: "bash",
        id: "b1",
        command: "one",
        output: "first\n",
        exitCode: 0,
      },
      { kind: "user", id: "u1", text: "hello", images: 0 },
      {
        kind: "bash",
        id: "b2",
        command: "two",
        output: "",
        exitCode: null,
      },
    ];
    const updated = apply(items, {
      kind: "pi",
      event: {
        type: "bash_execution_update",
        id: "req-1",
        delta: "streamed\n",
      },
    }).items;
    expect(updated).toHaveLength(items.length);
    expect(updated[0]).toMatchObject({ output: "first\n" });
    expect(updated[2]).toMatchObject({ output: "streamed\n" });

    const noBash = apply(
      [{ kind: "user", id: "u1", text: "hello", images: 0 }],
      {
        kind: "pi",
        event: {
          type: "bash_execution_update",
          id: "req-1",
          delta: "ignored\n",
        },
      },
    );
    expect(noBash.items).toEqual([
      { kind: "user", id: "u1", text: "hello", images: 0 },
    ]);
  });

  it("sets and preserves an assistant stream error across message_end", () => {
    let items: TranscriptItem[] = [
      {
        kind: "assistant",
        id: "a1",
        blocks: [{ type: "text", text: "partial" }],
        streaming: true,
      },
    ];
    items = apply(items, {
      kind: "pi",
      event: {
        type: "message_update",
        usage: {} as never,
        assistantMessageEvent: {
          type: "error",
          reason: "error",
          error: { message: "provider failed" },
        },
      },
    }).items;
    expect(items[0]).toMatchObject({ errorMessage: "provider failed" });

    items = apply(items, {
      kind: "pi",
      event: {
        type: "message_end",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "final" }],
          stopReason: "error",
        },
      },
    }).items;
    expect(items[0]).toMatchObject({
      kind: "assistant",
      streaming: false,
      errorMessage: "provider failed",
    });
  });

  it("ignores a stream error without a usable message", () => {
    const original: TranscriptItem[] = [
      {
        kind: "assistant",
        id: "a1",
        blocks: [{ type: "text", text: "partial" }],
        streaming: true,
      },
    ];
    const result = apply(original, {
      kind: "pi",
      event: {
        type: "message_update",
        usage: {} as never,
        assistantMessageEvent: { type: "error", reason: "error" },
      },
    });
    expect(result.items).toEqual(original);

    const blank = apply(original, {
      kind: "pi",
      event: {
        type: "message_update",
        usage: {} as never,
        assistantMessageEvent: { type: "error", reason: "error", error: "  " },
      },
    });
    expect(blank.items).toEqual(original);
  });
});

describe("session auto-title", () => {
  it("derives a concise title from the opening message", () => {
    expect(deriveSessionTitle("帮我修复登录页面的 bug")).toBe(
      "帮我修复登录页面的 bug",
    );
  });

  it("truncates long messages at a word boundary", () => {
    const title = deriveSessionTitle(
      "请帮我分析这个项目的整体架构并给出重构建议，重点看模块划分",
    );
    expect(title).toBeTruthy();
    expect(title!.length).toBeLessThanOrEqual(25);
    expect(title!.endsWith("…")).toBe(true);
  });

  it("strips markdown, code, and shrinks paths", () => {
    expect(
      deriveSessionTitle("修复 `E:\\repo\\src\\main.rs` 的 **编译错误**"),
    ).toBe("修复 main.rs 的 编译错误");
    expect(deriveSessionTitle("```rust\nfn main() {}\n```")).toBeNull();
    expect(deriveSessionTitle("   ")).toBeNull();
  });

  it("skips pasted clipboard screenshots ahead of the real message", () => {
    const shot =
      "C:\\Users\\LuoFeng\\AppData\\Local\\Temp\\pi-clipboard-a2c3dafc-1a.png";
    expect(deriveSessionTitle(`${shot}\n看一下这个报错怎么修`)).toBe(
      "看一下这个报错怎么修",
    );
    expect(deriveSessionTitle(`![shot](${shot})\r\n\r\n登录页白屏`)).toBe(
      "登录页白屏",
    );
    // A message that is only a pasted path still needs some title.
    expect(deriveSessionTitle(shot)).toBe("pi-clipboard-a2c3dafc-1a…");
  });
});
