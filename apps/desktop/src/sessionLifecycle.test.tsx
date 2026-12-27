import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { UiReply } from "./lib/types";
import contracts from "../../../fixtures/contracts/ui-replies.json";
import App from "./App";
import { useSessions } from "./lib/store";
import {
  base,
  mocks,
  notificationMocks,
  settings,
  setupTestHooks,
} from "./testing/harness";

setupTestHooks();

describe("session lifecycle", () => {
  it("deduplicates open responses and isolates drafts by tab", async () => {
    const { result } = renderHook(() => useSessions());
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    await act(async () => {
      await result.current.openProject("C:/project");
      await result.current.openProject("C:/project");
    });
    expect(result.current.sessions).toHaveLength(1);
    act(() => result.current.setDraft("s1", { text: "draft A", images: [] }));
    mocks.api.openSession.mockResolvedValueOnce({
      ...base,
      info: { ...base.info, id: "s2", sessionPath: "C:/sessions/other.jsonl" },
    });
    await act(async () => result.current.openProject("C:/project"));
    expect(result.current.active?.draft.text).toBe("");
    act(() => result.current.setActiveId("s1"));
    expect(result.current.active?.draft.text).toBe("draft A");
  });
  it("clears optimistic busy when a command is handled without a run", async () => {
    const { result } = renderHook(() => useSessions());
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    await act(async () => {
      await result.current.openProject("C:/project");
    });
    mocks.api.sendPrompt.mockResolvedValue({ disposition: "handled" });
    await act(async () => {
      await result.current.send("/demo");
    });
    expect(result.current.active?.busy).toBe(false);
    expect(result.current.active?.transcript[0]).toMatchObject({
      kind: "user",
      text: "/demo",
    });
  });

  it("ignores old process events after replacement and expires dialogs", async () => {
    const { result } = renderHook(() => useSessions());
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    await act(async () => result.current.openProject("C:/project"));
    act(() => mocks.opened?.({ ...base.info, generation: 2 }));
    act(() =>
      mocks.events?.({
        sessionId: "s1",
        generation: 1,
        events: [{ kind: "exited", code: 7 }],
      }),
    );
    expect(result.current.active?.info.closed).toBe(false);
    act(() =>
      mocks.events?.({
        sessionId: "s1",
        generation: 2,
        events: [
          {
            kind: "ui",
            event: { id: "u1", method: "confirm", options: [], timeout: 10 },
          },
        ],
      }),
    );
    expect(result.current.active?.uiRequests).toHaveLength(1);
    await waitFor(() =>
      expect(result.current.active?.uiRequests).toHaveLength(0),
    );
  });
  it("keeps original after branching and prefills the new draft", async () => {
    const forked = {
      ...base,
      info: { ...base.info, id: "s2", sessionPath: "C:/sessions/branch.jsonl" },
    };
    mocks.api.forkSession.mockResolvedValue({
      cancelled: false,
      original: base,
      branch: forked,
      selectedText: "selected question",
    });
    const { result } = renderHook(() => useSessions());
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    await act(async () => result.current.openProject("C:/project"));
    await act(async () => result.current.fork("entry-1"));
    expect(result.current.sessions).toHaveLength(2);
    expect(result.current.sessions[0].info.sessionPath).toBe(
      base.info.sessionPath,
    );
    expect(result.current.activeId).toBe("s2");
    expect(result.current.active?.draft.text).toBe("selected question");
    expect(mocks.api.sendPrompt).not.toHaveBeenCalled();
  });
  it("uses the same UI reply contract as Rust", async () => {
    const { result } = renderHook(() => useSessions());
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    await act(async () => result.current.openProject("C:/project"));
    for (const contract of contracts) {
      const reply = contract.request as UiReply;
      await act(async () =>
        result.current.answerUi(reply.requestId, {
          kind: reply.kind,
          value: reply.kind === "cancelled" ? undefined : String(reply.value),
        }),
      );
      expect(mocks.api.answerUi).toHaveBeenLastCalledWith("s1", reply);
    }
  });

  it("archives and restores a session without deleting its file", async () => {
    const { result } = renderHook(() => useSessions());
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    await act(async () => result.current.openProject("C:/project"));

    await act(async () =>
      result.current.archiveSession(base.info.sessionPath!),
    );
    expect(result.current.sessions).toHaveLength(0);
    expect(result.current.settings?.archivedSessions).toEqual([
      base.info.sessionPath,
    ]);
    expect(mocks.api.closeSession).toHaveBeenCalledWith("s1");
    expect(mocks.api.deleteSession).not.toHaveBeenCalled();

    await act(async () =>
      result.current.unarchiveSession(base.info.sessionPath!),
    );
    expect(result.current.settings?.archivedSessions).toEqual([]);
  });
});

describe("session completion details", () => {
  it("selects a neighboring tab and only welcomes after the last close", async () => {
    const snapshots = ["s1", "s2", "s3"].map((id) => ({
      ...base,
      info: {
        ...base.info,
        id,
        label: id,
        sessionPath: `C:/sessions/${id}.jsonl`,
      },
    }));
    mocks.api.openSession
      .mockResolvedValueOnce(snapshots[0])
      .mockResolvedValueOnce(snapshots[1])
      .mockResolvedValueOnce(snapshots[2]);
    const { result } = renderHook(() => useSessions());
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    await act(async () => {
      await result.current.openProject("C:/project");
      await result.current.openProject("C:/project");
      await result.current.openProject("C:/project");
    });
    act(() => result.current.setActiveId("s2"));
    await act(async () => result.current.closeSession("s2"));
    expect(result.current.activeId).toBe("s3");
    expect(result.current.sessions.map((runtime) => runtime.info.id)).toEqual([
      "s1",
      "s3",
    ]);
    await act(async () => result.current.closeSession("s3"));
    expect(result.current.activeId).toBe("s1");
    await act(async () => result.current.closeSession("s1"));
    expect(result.current.activeId).toBeNull();
  });

  it("notifies the actual background session with the actual outcome", async () => {
    mocks.api.openSession
      .mockResolvedValueOnce({
        ...base,
        info: { ...base.info, id: "s1", label: "first" },
      })
      .mockResolvedValueOnce({
        ...base,
        info: { ...base.info, id: "s2", label: "second", generation: 1 },
      });
    const { result } = renderHook(() => useSessions());
    await waitFor(() => expect(result.current.settings).not.toBeNull());
    await act(async () => {
      await result.current.openProject("C:/project");
      await result.current.openProject("C:/project");
    });

    act(() => {
      mocks.events?.({
        sessionId: "s2",
        generation: 1,
        events: [{ kind: "pi", event: { type: "agent_start" } }],
      });
      result.current.setActiveId("s1");
    });
    expect(notificationMocks.notifyTurnFinished).not.toHaveBeenCalled();
    act(() =>
      mocks.events?.({
        sessionId: "s2",
        generation: 1,
        events: [
          { kind: "pi", event: { type: "agent_settled", aborted: false } },
        ],
      }),
    );
    expect(notificationMocks.notifyTurnFinished).toHaveBeenCalledWith(
      "second",
      "completed",
    );

    act(() =>
      mocks.events?.({
        sessionId: "s1",
        generation: 1,
        events: [
          { kind: "pi", event: { type: "agent_start" } },
          { kind: "pi", event: { type: "agent_settled", aborted: true } },
        ],
      }),
    );
    expect(notificationMocks.notifyTurnFinished).toHaveBeenCalledWith(
      "first",
      "stopped",
    );

    act(() =>
      mocks.events?.({
        sessionId: "s1",
        generation: 1,
        events: [
          { kind: "pi", event: { type: "agent_start" } },
          {
            kind: "pi",
            event: {
              type: "message_end",
              message: {
                role: "assistant",
                content: [{ type: "text", text: "failed" }],
                stopReason: "error",
                errorMessage: "boom",
              },
            },
          },
          { kind: "pi", event: { type: "agent_settled", aborted: false } },
        ],
      }),
    );
    expect(notificationMocks.notifyTurnFinished).toHaveBeenCalledWith(
      "first",
      "failed",
    );
  });

  it("disables model changes for a closed process", async () => {
    mocks.api.getSettings.mockResolvedValue({
      ...settings,
      lastProject: "C:/project",
    });
    mocks.api.openSession.mockResolvedValue({
      ...base,
      info: { ...base.info, closed: true },
    });
    render(<App />);
    const trigger = await screen.findByTitle("会话已断开");
    expect((trigger as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(window, { key: "M", ctrlKey: true, shiftKey: true });
    expect(mocks.api.getAvailableModels).not.toHaveBeenCalled();
  });

  it("stacks multiple accessible error toasts", async () => {
    mocks.api.getSettings.mockResolvedValue({
      ...settings,
      lastProject: "C:/project",
    });
    render(<App />);
    await screen.findByLabelText("消息");
    act(() => {
      mocks.toasts?.("s1", "first error");
      mocks.toasts?.("s1", "second error");
    });
    expect(document.querySelectorAll(".toast-stack .toast")).toHaveLength(2);
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    expect(
      screen.getAllByRole("button", { name: "关闭original的错误提示" }),
    ).toHaveLength(2);
  });
});
