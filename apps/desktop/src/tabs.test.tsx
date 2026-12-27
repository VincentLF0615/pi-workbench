import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { SessionSnapshot, TranscriptItem } from "./lib/types";
import App from "./App";
import { Transcript } from "./components/Transcript";
import { projectLabel } from "./components/Sidebar";
import { sessionPathKey, tabTitle, useSessions } from "./lib/store";
import { base, mocks, settings, setupTestHooks } from "./testing/harness";

setupTestHooks();

describe("sidebar history opens browser-style tabs", () => {
  const targetPath = "C:/sessions/target.jsonl";
  const target: SessionSnapshot = {
    ...base,
    info: {
      ...base.info,
      id: "s2",
      label: "target",
      sessionPath: targetPath,
    },
  };

  async function openBaseTab() {
    const hook = renderHook(() => useSessions());
    await waitFor(() => expect(hook.result.current.settings).not.toBeNull());
    await act(async () => {
      await hook.result.current.openProject("C:/project");
    });
    return hook;
  }

  it("adds a tab beside the current session instead of replacing it", async () => {
    mocks.api.listProjects.mockResolvedValue([
      {
        cwd: "C:/project",
        sessions: [
          {
            path: base.info.sessionPath,
            id: "h1",
            preview: "原始会话",
            messageCount: 1,
            modifiedAt: Date.now(),
          },
          {
            path: targetPath,
            id: "h2",
            preview: "历史目标",
            messageCount: 2,
            modifiedAt: Date.now(),
          },
        ],
      },
    ]);
    mocks.api.openSession
      .mockResolvedValueOnce(base)
      .mockResolvedValueOnce(target);
    const { result } = await openBaseTab();
    await act(async () => {
      await result.current.openHistorySession("C:/project", targetPath);
    });
    expect(result.current.sessions).toHaveLength(2);
    expect(result.current.activeId).toBe("s2");
    expect(mocks.api.switchSession).not.toHaveBeenCalled();
    expect(mocks.api.closeSession).not.toHaveBeenCalled();
    expect(mocks.api.openSession).toHaveBeenCalledTimes(2);
    expect(result.current.settings?.openSessions).toEqual([
      base.info.sessionPath,
      targetPath,
    ]);
  });

  it("focuses an already-open tab with no RPC, ignoring path casing", async () => {
    mocks.api.openSession
      .mockResolvedValueOnce(base)
      .mockResolvedValueOnce(target);
    const { result } = await openBaseTab();
    await act(async () => {
      await result.current.openProject("C:/project", targetPath);
    });
    expect(result.current.activeId).toBe("s2");
    await act(async () => {
      await result.current.openHistorySession(
        "C:/project",
        "c:/SESSIONS\\ORIGINAL.jsonl",
        "预览",
      );
    });
    expect(result.current.activeId).toBe("s1");
    expect(result.current.sessions).toHaveLength(2);
    expect(mocks.api.openSession).toHaveBeenCalledTimes(2);
    expect(mocks.api.switchSession).not.toHaveBeenCalled();
  });

  it("deduplicates rapid clicks on a session that is still opening", async () => {
    const pending = Promise.withResolvers<SessionSnapshot>();
    mocks.api.openSession
      .mockResolvedValueOnce(base)
      .mockReturnValueOnce(pending.promise);
    const { result } = await openBaseTab();
    let first: Promise<string | null> = Promise.resolve(null);
    let second: Promise<string | null> = Promise.resolve(null);
    act(() => {
      first = result.current.openHistorySession(
        "C:/project",
        targetPath,
        "历史目标",
      );
      second = result.current.openHistorySession(
        "C:/project",
        targetPath,
        "历史目标",
      );
    });
    expect(result.current.sessions).toHaveLength(2);
    expect(result.current.sessions[1].opening).toBe(true);
    expect(result.current.active?.opening).toBe(true);
    expect(tabTitle(result.current.active!)).toBe("历史目标");
    expect(mocks.api.openSession).toHaveBeenCalledTimes(2);
    await act(async () => {
      pending.resolve(target);
      await Promise.all([first, second]);
    });
    expect(result.current.sessions).toHaveLength(2);
    expect(result.current.sessions.some((runtime) => runtime.opening)).toBe(
      false,
    );
    expect(result.current.activeId).toBe("s2");
    expect(tabTitle(result.current.active!)).toBe("target");
  });

  it("keeps one tab when the backend reports the real id mid-load", async () => {
    const pending = Promise.withResolvers<SessionSnapshot>();
    mocks.api.openSession
      .mockResolvedValueOnce(base)
      .mockReturnValueOnce(pending.promise);
    const { result } = await openBaseTab();
    let opening: Promise<string | null> = Promise.resolve(null);
    act(() => {
      opening = result.current.openHistorySession(
        "C:/project",
        targetPath,
        "历史目标",
      );
    });
    act(() =>
      mocks.opened?.({
        ...base.info,
        id: "s2",
        label: "正在打开…",
        sessionPath: targetPath,
      }),
    );
    // The placeholder still owns the file: no duplicate tab, no ghost id.
    expect(result.current.sessions).toHaveLength(2);
    expect(
      result.current.sessions.filter(
        (runtime) =>
          sessionPathKey(runtime.info.sessionPath) ===
          sessionPathKey(targetPath),
      ),
    ).toHaveLength(1);
    expect(
      result.current.sessions.some((runtime) => runtime.info.id === "s2"),
    ).toBe(false);
    await act(async () => {
      pending.resolve(target);
      await opening;
    });
    expect(result.current.sessions.map((runtime) => runtime.info.id)).toEqual([
      "s1",
      "s2",
    ]);
    expect(result.current.activeId).toBe("s2");
  });

  it("leaves no ghost tab when a placeholder is closed after the open event", async () => {
    const pending = Promise.withResolvers<SessionSnapshot>();
    mocks.api.openSession
      .mockResolvedValueOnce(base)
      .mockReturnValueOnce(pending.promise);
    const { result } = await openBaseTab();
    let opening: Promise<string | null> = Promise.resolve(null);
    act(() => {
      opening = result.current.openHistorySession("C:/project", targetPath);
    });
    act(() =>
      mocks.opened?.({
        ...base.info,
        id: "s2",
        label: "正在打开…",
        sessionPath: targetPath,
      }),
    );
    const placeholderId = result.current.sessions[1].info.id;
    await act(async () => {
      await result.current.closeSession(placeholderId);
    });
    expect(result.current.sessions.map((runtime) => runtime.info.id)).toEqual([
      "s1",
    ]);
    await act(async () => {
      pending.resolve(target);
      await opening;
    });
    expect(result.current.sessions.map((runtime) => runtime.info.id)).toEqual([
      "s1",
    ]);
    expect(result.current.activeId).toBe("s1");
    expect(mocks.api.closeSession).toHaveBeenCalledWith("s2");
  });

  it("leaves no ghost tab when the open fails after the open event", async () => {
    const pending = Promise.withResolvers<SessionSnapshot>();
    mocks.api.openSession
      .mockResolvedValueOnce(base)
      .mockReturnValueOnce(pending.promise);
    const { result } = await openBaseTab();
    let opening: Promise<string | null> = Promise.resolve(null);
    act(() => {
      opening = result.current.openHistorySession("C:/project", targetPath);
    });
    act(() =>
      mocks.opened?.({
        ...base.info,
        id: "s2",
        label: "正在打开…",
        sessionPath: targetPath,
      }),
    );
    await act(async () => {
      pending.reject(new Error("spawn failed"));
      await opening;
    });
    expect(result.current.sessions.map((runtime) => runtime.info.id)).toEqual([
      "s1",
    ]);
    expect(result.current.activeId).toBe("s1");
    expect(result.current.error).toContain("打开会话失败");
  });

  it("keeps the tab the user switched to while a history session loads", async () => {
    const pending = Promise.withResolvers<SessionSnapshot>();
    mocks.api.openSession
      .mockResolvedValueOnce(base)
      .mockReturnValueOnce(pending.promise);
    const { result } = await openBaseTab();
    let opening: Promise<string | null> = Promise.resolve(null);
    act(() => {
      opening = result.current.openHistorySession("C:/project", targetPath);
    });
    expect(result.current.activeId).not.toBe("s1");
    act(() => result.current.setActiveId("s1"));
    await act(async () => {
      pending.resolve(target);
      await opening;
    });
    expect(result.current.activeId).toBe("s1");
    expect(result.current.sessions.map((runtime) => runtime.info.id)).toEqual([
      "s1",
      "s2",
    ]);
    expect(result.current.sessions.some((runtime) => runtime.opening)).toBe(
      false,
    );
  });

  it("removes the placeholder and reports a failed open", async () => {
    mocks.api.openSession
      .mockResolvedValueOnce(base)
      .mockRejectedValueOnce(new Error("spawn failed"));
    const { result } = await openBaseTab();
    await act(async () => {
      await result.current.openHistorySession(
        "C:/project",
        targetPath,
        "历史目标",
      );
    });
    expect(result.current.sessions).toHaveLength(1);
    expect(result.current.sessions.some((runtime) => runtime.opening)).toBe(
      false,
    );
    expect(result.current.activeId).toBe("s1");
    expect(result.current.error).toContain("打开会话失败");
  });

  it("titles a tab from the first user message when pi reports the project name", async () => {
    mocks.api.openSession.mockResolvedValueOnce({
      ...base,
      info: { ...base.info, label: "project" },
      messages: [
        {
          role: "user",
          content: [{ type: "text", text: "修复登录跳转问题" }],
        },
      ],
    } as SessionSnapshot);
    const { result } = await openBaseTab();
    expect(tabTitle(result.current.sessions[0])).toBe("修复登录跳转问题");
  });

  it("shows a skeleton and preview title, then the sidebar row marks its tab", async () => {
    const history = [
      {
        path: base.info.sessionPath!,
        id: "history-original",
        preview: "原始会话",
        messageCount: 2,
        modifiedAt: Date.now(),
      },
      {
        path: targetPath,
        id: "history-target",
        preview: "历史目标",
        messageCount: 4,
        modifiedAt: Date.now(),
      },
    ];
    const pending = Promise.withResolvers<SessionSnapshot>();
    mocks.api.listProjects.mockResolvedValue([
      { cwd: "C:/project", sessions: history },
    ]);
    mocks.api.getSettings.mockResolvedValue({
      ...settings,
      lastProject: "C:/project",
    });
    mocks.api.openSession
      .mockResolvedValueOnce(base)
      .mockReturnValueOnce(pending.promise);
    render(<App />);
    await screen.findByLabelText("消息");
    const row = await screen.findByText("历史目标");
    fireEvent.click(row);
    expect(await screen.findByText("正在打开会话…")).toBeTruthy();
    const tabs = document.querySelectorAll(".tab");
    expect(tabs).toHaveLength(2);
    expect(tabs[1].textContent).toContain("历史目标");
    await act(async () => {
      pending.resolve({
        ...base,
        info: {
          ...base.info,
          id: "s2",
          label: "历史目标",
          sessionPath: targetPath,
        },
      });
    });
    await waitFor(() =>
      expect(document.querySelectorAll(".tab")).toHaveLength(2),
    );
    expect(row.closest(".session-row")?.className).toContain("open");
    expect(row.closest(".session-row")?.className).toContain("active");
    expect(document.querySelector(".sidebar")?.textContent).not.toContain(
      "已打开",
    );
    expect(document.querySelector(".tabs")?.textContent).toContain("历史目标");
  });
});

describe("tab bar interactions", () => {
  const secondTabPath = "C:/sessions/target.jsonl";

  async function renderTwoTabs() {
    const history = [
      {
        path: base.info.sessionPath!,
        id: "h1",
        preview: "原始会话",
        messageCount: 1,
        modifiedAt: Date.now(),
      },
      {
        path: secondTabPath,
        id: "h2",
        preview: "历史目标",
        messageCount: 2,
        modifiedAt: Date.now(),
      },
    ];
    mocks.api.listProjects.mockResolvedValue([
      { cwd: "C:/project", sessions: history },
    ]);
    mocks.api.getSettings.mockResolvedValue({
      ...settings,
      openSessions: history.map((session) => session.path),
    });
    mocks.api.openSession.mockImplementation(
      async (_dir: string, path?: string) =>
        path === secondTabPath
          ? {
              ...base,
              info: {
                ...base.info,
                id: "s2",
                label: "history target",
                sessionPath: secondTabPath,
              },
            }
          : base,
    );
    render(<App />);
    await waitFor(() =>
      expect(document.querySelectorAll(".tab")).toHaveLength(2),
    );
  }

  const activeLabel = () =>
    document.querySelector(".tab.active .tab-label")?.textContent ?? null;

  it("closes a tab on middle click", async () => {
    await renderTwoTabs();
    const second = document.querySelectorAll(".tab")[1];
    fireEvent(second, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    await waitFor(() =>
      expect(mocks.api.closeSession).toHaveBeenCalledWith("s2"),
    );
    await waitFor(() =>
      expect(document.querySelectorAll(".tab")).toHaveLength(1),
    );
    expect(activeLabel()).toBe("original");
  });

  it("opens a new session in the current project from the + button", async () => {
    mocks.api.getSettings.mockResolvedValue({
      ...settings,
      lastProject: "C:/project",
    });
    mocks.api.openSession.mockResolvedValueOnce(base).mockResolvedValueOnce({
      ...base,
      info: {
        ...base.info,
        id: "s2",
        label: "新会话",
        sessionPath: "C:/sessions/new.jsonl",
      },
    });
    render(<App />);
    await waitFor(() =>
      expect(document.querySelectorAll(".tab")).toHaveLength(1),
    );
    fireEvent.click(screen.getByLabelText("新建会话标签"));
    await waitFor(() =>
      expect(mocks.api.openSession).toHaveBeenLastCalledWith(
        "C:/project",
        undefined,
      ),
    );
    await waitFor(() =>
      expect(document.querySelectorAll(".tab")).toHaveLength(2),
    );
    expect(activeLabel()).toBe("新会话");
  });

  it("switches with Ctrl+1 and Ctrl+Tab, and closes with Ctrl+W", async () => {
    await renderTwoTabs();
    expect(activeLabel()).toBe("history target");
    fireEvent.keyDown(window, { key: "1", ctrlKey: true });
    await waitFor(() => expect(activeLabel()).toBe("original"));
    fireEvent.keyDown(window, { key: "Tab", ctrlKey: true });
    await waitFor(() => expect(activeLabel()).toBe("history target"));
    fireEvent.keyDown(window, { key: "Tab", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(activeLabel()).toBe("original"));
    fireEvent.keyDown(window, { key: "w", ctrlKey: true });
    await waitFor(() =>
      expect(mocks.api.closeSession).toHaveBeenCalledWith("s1"),
    );
    await waitFor(() =>
      expect(document.querySelectorAll(".tab")).toHaveLength(1),
    );
  });

  it("keeps the full title and project path in the tab tooltip", async () => {
    await renderTwoTabs();
    const select = document
      .querySelectorAll(".tab")[0]
      .querySelector(".tab-select");
    expect(select?.getAttribute("title")).toContain("original");
    expect(select?.getAttribute("title")).toContain("C:/project");
  });

  it("archives, restores and deletes a history session from the sidebar", async () => {
    mocks.api.getSettings.mockResolvedValue({
      ...settings,
      lastProject: "C:/project",
    });
    mocks.api.listProjects.mockResolvedValue([
      {
        cwd: "C:/project",
        sessions: [
          {
            path: base.info.sessionPath,
            id: "h1",
            preview: "原始会话",
            messageCount: 1,
            modifiedAt: Date.now(),
          },
        ],
      },
    ]);
    render(<App />);

    fireEvent.click(
      await screen.findByRole("button", { name: "会话操作：原始会话" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "归档" }));
    const archivedToggle = await screen.findByRole("button", {
      name: "已归档 1",
    });
    expect(document.querySelector(".session-open")).toBeNull();
    expect(mocks.api.deleteSession).not.toHaveBeenCalled();

    fireEvent.click(archivedToggle);
    fireEvent.click(
      await screen.findByRole("button", { name: "会话操作：原始会话" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "取消归档" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "已归档 1" })).toBeNull(),
    );
    expect(document.querySelector(".session-open")).not.toBeNull();

    fireEvent.click(
      await screen.findByRole("button", { name: "会话操作：原始会话" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "删除会话文件" }),
    );
    const confirmation = await screen.findByRole("alertdialog", {
      name: "删除会话文件？",
    });
    expect(confirmation.textContent).toContain(base.info.sessionPath);
    mocks.api.listProjects.mockResolvedValue([]);
    fireEvent.click(screen.getByRole("button", { name: "删除会话" }));
    await waitFor(() =>
      expect(mocks.api.deleteSession).toHaveBeenCalledWith(
        base.info.sessionPath,
      ),
    );
    await waitFor(() =>
      expect(document.querySelector(".session-open")).toBeNull(),
    );
  });
});

describe("tab scroll memory", () => {
  it("restores the reading position of a returning tab", () => {
    const item: TranscriptItem = {
      kind: "user",
      id: "u-scroll",
      text: "hello",
      images: 0,
    };
    const first = render(
      <Transcript sessionId="scroll-tab" items={[item]} busy={false} />,
    );
    const scroller = first.container.querySelector(
      ".transcript",
    ) as HTMLElement;
    Object.defineProperty(scroller, "scrollHeight", {
      value: 1000,
      configurable: true,
    });
    Object.defineProperty(scroller, "clientHeight", {
      value: 400,
      configurable: true,
    });
    scroller.scrollTop = 300;
    fireEvent.scroll(scroller);
    first.unmount();

    const again = render(
      <Transcript sessionId="scroll-tab" items={[item]} busy={false} />,
    );
    expect(
      (again.container.querySelector(".transcript") as HTMLElement).scrollTop,
    ).toBe(300);
  });
});

describe("project naming", () => {
  it("shows the last path segment as the project name", () => {
    expect(projectLabel("E:\\work\\pi-workbench")).toBe("pi-workbench");
    expect(projectLabel("C:/Users/LuoFeng/Documents/my project")).toBe(
      "my project",
    );
  });

  it("falls back to the whole path for drive roots", () => {
    expect(projectLabel("E:\\")).toBe("E:\\");
    expect(projectLabel("E:/")).toBe("E:/");
  });
});
