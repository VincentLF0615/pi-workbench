import { describe, expect, it } from "vitest";

import { attachEntryIds } from "./transcript";
import type { SessionEntry, TranscriptItem } from "./types";

function entry(
  id: string,
  parentId: string | null,
  extra: Record<string, unknown>,
): SessionEntry {
  return { type: "message", id, parentId, timestamp: "t", ...extra };
}

const user = (id: string, text: string): TranscriptItem => ({
  kind: "user",
  id,
  text,
  images: 0,
});
const assistant = (id: string): TranscriptItem => ({
  kind: "assistant",
  id,
  blocks: [{ type: "text", text: "ok" }],
  streaming: false,
});

describe("attachEntryIds", () => {
  it("labels only the leaf path, not an abandoned branch", () => {
    const entries = [
      entry("u1", null, { message: { role: "user", content: "hello" } }),
      entry("a1", "u1", {
        message: { role: "assistant", content: [{ type: "text", text: "hi" }] },
      }),
      entry("u2", "a1", { message: { role: "user", content: "abandoned" } }),
    ];
    const labeled = attachEntryIds(
      [user("1", "hello"), assistant("2")],
      entries,
      "a1",
    );
    expect(labeled[0]).toMatchObject({ entryId: "u1" });
    expect(labeled[1]).toMatchObject({ entryId: "a1" });
  });

  it("keeps the tail that survives compaction", () => {
    const entries = [
      entry("u1", null, { message: { role: "user", content: "old" } }),
      entry("a1", "u1", {
        message: {
          role: "assistant",
          content: [{ type: "text", text: "kept" }],
        },
      }),
      {
        type: "compaction",
        id: "c1",
        parentId: "a1",
        timestamp: "t",
        firstKeptEntryId: "a1",
      },
      entry("u3", "c1", { message: { role: "user", content: "next" } }),
      entry("a3", "u3", {
        message: {
          role: "assistant",
          content: [{ type: "text", text: "done" }],
        },
      }),
    ];
    const labeled = attachEntryIds(
      [assistant("a"), user("u", "next"), assistant("b")],
      entries,
      "a3",
    );
    expect(
      labeled.map((item) => ("entryId" in item ? item.entryId : null)),
    ).toEqual(["a1", "u3", "a3"]);
  });
});
