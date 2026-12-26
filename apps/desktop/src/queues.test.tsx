import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useSessions } from "./lib/store";
import {
  base,
  ComposerHarness,
  mocks,
  setupTestHooks,
} from "./testing/harness";

setupTestHooks();

describe("message queues and stopping", () => {
  it("tracks authoritative queues per session and process generation", async () => {
    const { result } = renderHook(() => useSessions());
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    await act(async () => {
      await result.current.openProject("C:/project");
    });
    const second = {
      ...base,
      info: { ...base.info, id: "s2", sessionPath: "C:/sessions/two.jsonl" },
    };
    mocks.api.openSession.mockResolvedValueOnce(second);
    await act(async () => {
      await result.current.openProject("D:/other");
    });

    act(() =>
      mocks.events?.({
        sessionId: "s1",
        generation: 1,
        events: [
          {
            kind: "pi",
            event: {
              type: "queue_update",
              steering: ["one steer"],
              followUp: ["one follow-up"],
            },
          },
        ],
      }),
    );
    expect(result.current.sessions[0].queues).toEqual({
      steering: ["one steer"],
      followUp: ["one follow-up"],
    });
    expect(result.current.sessions[0].state?.pendingMessageCount).toBe(2);

    act(() =>
      mocks.events?.({
        sessionId: "s2",
        generation: 1,
        events: [
          {
            kind: "pi",
            event: {
              type: "queue_update",
              steering: ["other session"],
              followUp: [],
            },
          },
        ],
      }),
    );
    expect(result.current.sessions[0].queues?.steering).toEqual(["one steer"]);
    expect(result.current.sessions[1].queues?.steering).toEqual([
      "other session",
    ]);

    act(() => mocks.opened?.({ ...base.info, generation: 2 }));
    expect(result.current.sessions[0].queues).toBeNull();
    act(() =>
      mocks.events?.({
        sessionId: "s1",
        generation: 1,
        events: [
          {
            kind: "pi",
            event: {
              type: "queue_update",
              steering: ["stale"],
              followUp: [],
            },
          },
        ],
      }),
    );
    expect(result.current.sessions[0].queues).toBeNull();

    act(() =>
      mocks.events?.({
        sessionId: "s1",
        generation: 2,
        events: [
          {
            kind: "pi",
            event: {
              type: "queue_update",
              steering: ["current"],
              followUp: [],
            },
          },
        ],
      }),
    );
    expect(result.current.sessions[0].queues?.steering).toEqual(["current"]);
  });

  it("shows count-only queue information until text is authoritative", () => {
    render(
      <ComposerHarness
        send={vi.fn().mockResolvedValue(undefined)}
        busy
        pendingMessageCount={2}
      />,
    );
    fireEvent.click(screen.getByText("排队消息 · 2"));
    expect(screen.getByText(/Pi 尚未提供排队文本/)).toBeTruthy();
  });

  it("selects steer or follow-up and clears drafts only after acceptance", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const steer = vi.fn().mockResolvedValue(undefined);
    const followUp = vi.fn().mockResolvedValue(undefined);
    render(
      <ComposerHarness send={send} steer={steer} followUp={followUp} busy />,
    );
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "change direction" } });
    fireEvent.click(screen.getByRole("button", { name: "追加指令" }));
    await waitFor(() =>
      expect(steer).toHaveBeenCalledWith("change direction", []),
    );
    expect(followUp).not.toHaveBeenCalled();
    await waitFor(() => expect((input as HTMLTextAreaElement).value).toBe(""));

    fireEvent.change(input, { target: { value: "after this task" } });
    fireEvent.click(screen.getByRole("button", { name: "稍后跟进" }));
    await waitFor(() =>
      expect(followUp).toHaveBeenCalledWith("after this task", []),
    );
    await waitFor(() => expect((input as HTMLTextAreaElement).value).toBe(""));
  });

  it("keeps a rejected follow-up draft", async () => {
    render(
      <ComposerHarness
        send={vi.fn().mockResolvedValue(undefined)}
        followUp={vi.fn().mockRejectedValue(new Error("offline"))}
        busy
      />,
    );
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "keep this follow-up" },
    });
    fireEvent.click(screen.getByRole("button", { name: "稍后跟进" }));
    await screen.findByRole("alert");
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(
      "keep this follow-up",
    );
  });

  it("restores returned queue text once and preserves the existing draft", async () => {
    const { result } = renderHook(() => useSessions());
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    await act(async () => {
      await result.current.openProject("C:/project");
    });
    const image = {
      type: "image" as const,
      mimeType: "image/png",
      data: "AQID",
    };
    act(() =>
      result.current.setDraft("s1", {
        text: "existing draft",
        images: [image],
      }),
    );
    mocks.api.abort.mockResolvedValue({
      steering: ["adjust"],
      followUp: ["later"],
      abortError: null,
    });
    await act(async () => {
      await result.current.abort();
    });
    expect(result.current.active?.draft).toEqual({
      text: "adjust\n\nlater\n\nexisting draft",
      images: [image],
    });
    expect(result.current.active?.queues).toEqual({
      steering: [],
      followUp: [],
    });
    expect(result.current.active?.state?.pendingMessageCount).toBe(0);
    act(() =>
      mocks.events?.({
        sessionId: "s1",
        generation: 1,
        events: [
          {
            kind: "pi",
            event: { type: "queue_update", steering: [], followUp: [] },
          },
        ],
      }),
    );
    expect(result.current.active?.draft.text).toBe(
      "adjust\n\nlater\n\nexisting draft",
    );
    expect(mocks.api.abort).toHaveBeenCalledTimes(1);
  });

  it("deduplicates immediate stop calls before React rerenders", async () => {
    const { result } = renderHook(() => useSessions());
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    await act(async () => {
      await result.current.openProject("C:/project");
    });
    let resolveAbort!: (value: {
      steering: string[];
      followUp: string[];
      abortError: null;
    }) => void;
    mocks.api.abort.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAbort = resolve;
        }),
    );
    await act(async () => {
      const first = result.current.abort();
      const second = result.current.abort();
      expect(mocks.api.abort).toHaveBeenCalledTimes(1);
      resolveAbort({ steering: [], followUp: [], abortError: null });
      await Promise.all([first, second]);
    });
    expect(result.current.active?.stopping).toBe(false);
  });

  it("keeps queue and draft after clear failure", async () => {
    const { result } = renderHook(() => useSessions());
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    await act(async () => {
      await result.current.openProject("C:/project");
    });
    act(() => {
      result.current.setDraft("s1", { text: "draft", images: [] });
      mocks.events?.({
        sessionId: "s1",
        generation: 1,
        events: [
          {
            kind: "pi",
            event: {
              type: "queue_update",
              steering: ["still queued"],
              followUp: [],
            },
          },
        ],
      });
    });
    mocks.api.abort.mockRejectedValue(new Error("clear failed"));
    await act(async () => {
      await result.current.abort();
    });
    expect(result.current.active?.queues?.steering).toEqual(["still queued"]);
    expect(result.current.active?.draft.text).toBe("draft");
    expect(result.current.active?.stopping).toBe(false);
    expect(result.current.error).toContain("clear failed");
  });

  it("recovers text and surfaces an abort failure after clearing", async () => {
    const { result } = renderHook(() => useSessions());
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    await act(async () => {
      await result.current.openProject("C:/project");
    });
    mocks.api.abort.mockResolvedValue({
      steering: ["recovered"],
      followUp: [],
      abortError: "abort failed",
    });
    await act(async () => {
      await result.current.abort();
    });
    expect(result.current.active?.draft.text).toBe("recovered");
    expect(result.current.error).toBe("abort failed");
    expect(result.current.active?.stopping).toBe(false);
  });
});
