import { useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AssistantBlock,
  Draft,
  PiBatch,
  PiEnvelope,
  PiQueues,
  SessionInfo,
  SessionSnapshot,
  Settings,
  TranscriptItem,
  UiReply,
} from "./lib/types";
import contracts from "../../../fixtures/contracts/ui-replies.json";

const dialogMocks = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: dialogMocks.open }));
const appMocks = vi.hoisted(() => ({ getVersion: vi.fn() }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: appMocks.getVersion }));
const externalMocks = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("./lib/external", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/external")>();
  return { ...actual, openExternal: externalMocks.open };
});

const notificationMocks = vi.hoisted(() => ({
  notifyTurnFinished: vi.fn(),
}));
vi.mock("./lib/notify", () => ({
  notifyTurnFinished: notificationMocks.notifyTurnFinished,
}));

const mocks = vi.hoisted(() => ({
  events: undefined as undefined | ((batch: PiBatch) => void),
  toasts: undefined as
    undefined | ((sessionId: string, message: string) => void),
  opened: undefined as undefined | ((info: SessionInfo) => void),
  updateStatus: undefined as
    undefined | ((status: import("./lib/types").PiUpdateStatus) => void),
  api: {
    setWindowTitle: vi.fn(),
    discoverPi: vi.fn(),
    getPiUpdateStatus: vi.fn(),
    checkPiUpdates: vi.fn(),
    applyPiUpdate: vi.fn(),
    installPi: vi.fn(),
    listProjects: vi.fn(),
    getSettings: vi.fn(),
    settingsLocation: vi.fn(),
    saveSettings: vi.fn(),
    takeStartupIntent: vi.fn(),
    defaultProjectDir: vi.fn(),
    openSession: vi.fn(),
    closeSession: vi.fn(),
    switchSession: vi.fn(),
    searchSessions: vi.fn(),
    listSessions: vi.fn(),
    getSessionStats: vi.fn(),
    getState: vi.fn(),
    getTree: vi.fn(),
    getEntries: vi.fn(async () => ({ entries: [], leafId: null })),
    getSlashCommands: vi.fn(),
    getAvailableModels: vi.fn(),
    getForkMessages: vi.fn(),
    listFiles: vi.fn(),
    readTextFile: vi.fn(),
    fileLanguage: vi.fn(),
    gitStatus: vi.fn(),
    gitDiff: vi.fn(),
    gitStage: vi.fn(),
    gitUnstage: vi.fn(),
    gitCommit: vi.fn(),
    gitApplyPatch: vi.fn(),
    gitBranches: vi.fn(),
    gitCheckout: vi.fn(),
    gitCreateBranch: vi.fn(),
    ptyOpen: vi.fn(),
    ptyWrite: vi.fn(),
    ptyResize: vi.fn(),
    ptyClose: vi.fn(),
    writeTextFile: vi.fn(),
    readPiConfig: vi.fn(),
    getSessionSnapshot: vi.fn(),
    sendPrompt: vi.fn(),
    steer: vi.fn(),
    followUp: vi.fn(),
    answerUi: vi.fn(),
    forkSession: vi.fn(),
    cloneSession: vi.fn(),
    setSessionName: vi.fn(),
    deleteSession: vi.fn(),
    abort: vi.fn(),
  },
}));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    options: Record<string, unknown> = {};
    loadAddon() {}
    open() {}
    write() {}
    writeln() {}
    focus() {}
    dispose() {}
    onData() {
      return { dispose() {} };
    }
  },
}));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit() {}
  },
}));
vi.mock("./lib/api", () => ({
  api: mocks.api,
  onPiEvents: (handler: (batch: PiBatch) => void) => {
    mocks.events = handler;
    return () => {
      mocks.events = undefined;
    };
  },
  onSessionOpened: (handler: (info: SessionInfo) => void) => {
    mocks.opened = handler;
    return () => {};
  },
  onToasts: (handler: (sessionId: string, message: string) => void) => {
    mocks.toasts = handler;
    return () => {
      mocks.toasts = undefined;
    };
  },
  onOpenRequest: () => () => {},
  onPiUpdated: () => () => {},
  onPtyData: () => () => {},
  onPtyExit: () => () => {},
  onPtyDataReady: async () => () => {},
  onPtyExitReady: async () => () => {},
  onPiUpdateStatus: (
    handler: (status: import("./lib/types").PiUpdateStatus) => void,
  ) => {
    mocks.updateStatus = handler;
    return () => {
      mocks.updateStatus = undefined;
    };
  },
}));
import App from "./App";
import { Composer, ExtensionDialogs } from "./components/Composer";
import { extractTurns, Transcript } from "./components/Transcript";
import { Markdown, ThinkingBlockView } from "./components/Markdown";
import {
  ChangesPanel,
  Dock,
  FileTree,
  PreviewPane,
  describeGitError,
} from "./components/Dock";
import {
  FONT_PRESETS,
  PiConfigCards,
  SettingsDialog,
  summarizePiConfig,
} from "./components/Panels";
import { projectLabel } from "./components/Sidebar";
import { applyEvent, deriveSessionTitle } from "./lib/transcript";
import { sessionPathKey, tabTitle, useSessions } from "./lib/store";
import { normalizeStats } from "./lib/stats";
import { validateImages, MAX_IMAGE_BYTES } from "./lib/images";
import {
  activeFileMention,
  applyFileMention,
  filterMentionCandidates,
  formatMentionInsert,
} from "./lib/fileMention";
import { parseDiffHunks } from "./lib/diffHunks";

const base: SessionSnapshot = {
  info: {
    id: "s1",
    label: "original",
    projectDir: "C:/project",
    sessionPath: "C:/sessions/original.jsonl",
    pid: 1,
    generation: 1,
    launchSource: "mock",
    closed: false,
  },
  state: {
    sessionFile: "C:/sessions/original.jsonl",
    isStreaming: false,
    model: { id: "mock", provider: "offline", input: ["text", "image"] },
  },
  messages: [],
  stats: {
    userMessages: 0,
    assistantMessages: 0,
    toolCalls: 0,
    totalMessages: 0,
    tokens: { input: 100, output: 23, cacheRead: 0, cacheWrite: 0, total: 123 },
    cost: 0,
    contextUsage: { tokens: 80, contextWindow: 10000, percent: 0.8 },
  },
};
const settings: Settings = {
  theme: "light",
  fontSize: 14,
  fontFamily: "",
  sidebarWidth: 300,
  openSessions: [],
  lastProject: null,
  expandTools: false,
  logLevel: "info",
  minimizeToTray: false,
  autoUpdatePi: true,
  piSetups: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  notificationMocks.notifyTurnFinished.mockResolvedValue(true);
  dialogMocks.open.mockResolvedValue(null);
  externalMocks.open.mockResolvedValue(undefined);
  mocks.api.setWindowTitle.mockResolvedValue(undefined);
  mocks.api.discoverPi.mockResolvedValue({ found: true, version: "1.6.0" });
  mocks.api.getPiUpdateStatus.mockResolvedValue({
    enabled: true,
    managed: false,
    source: "bundled",
    updateAvailable: false,
    phase: "idle",
  });
  mocks.api.checkPiUpdates.mockResolvedValue({
    enabled: true,
    managed: true,
    source: "Pi Workbench managed",
    currentVersion: "1.7.0",
    latestVersion: "1.7.0",
    updateAvailable: false,
    phase: "idle",
  });
  mocks.api.applyPiUpdate.mockResolvedValue({
    enabled: true,
    managed: true,
    source: "Pi Workbench managed",
    currentVersion: "1.7.0",
    latestVersion: "1.7.0",
    updateAvailable: false,
    phase: "idle",
  });
  mocks.api.installPi.mockResolvedValue({
    enabled: true,
    managed: false,
    external: true,
    source: "managed install (~/.pi/agent)",
    currentVersion: "1.10.0",
    updateAvailable: false,
    phase: "installing",
  });
  mocks.api.listProjects.mockResolvedValue([]);
  mocks.api.getSettings.mockResolvedValue(settings);
  mocks.api.settingsLocation.mockResolvedValue("test-settings");
  mocks.api.saveSettings.mockResolvedValue(undefined);
  mocks.api.takeStartupIntent.mockResolvedValue(null);
  mocks.api.defaultProjectDir.mockResolvedValue("C:/home");
  mocks.api.openSession.mockResolvedValue(base);
  mocks.api.listSessions.mockResolvedValue([base.info]);
  mocks.api.closeSession.mockResolvedValue(undefined);
  mocks.api.switchSession.mockResolvedValue(base);
  mocks.api.searchSessions.mockResolvedValue([]);
  mocks.api.getSessionStats.mockResolvedValue(base.stats);
  mocks.api.getState.mockResolvedValue(base.state);
  mocks.api.getTree.mockResolvedValue({ tree: [] });
  mocks.api.getSlashCommands.mockResolvedValue({ commands: [] });
  mocks.api.getAvailableModels.mockResolvedValue({
    models: [{ ...base.state.model!, supportedThinkingLevels: ["off"] }],
  });
  mocks.api.getForkMessages.mockResolvedValue({ messages: [] });
  mocks.api.listFiles.mockResolvedValue([]);
  mocks.api.readTextFile.mockImplementation(async (path: string) => ({
    path,
    text: `contents of ${path}`,
    truncated: false,
    total_bytes: 20,
  }));
  mocks.api.fileLanguage.mockResolvedValue("rust");
  mocks.api.gitStatus.mockResolvedValue({
    is_repo: false,
    branch: null,
    files: [],
    error: null,
  });
  mocks.api.gitDiff.mockResolvedValue("");
  mocks.api.gitStage.mockResolvedValue(undefined);
  mocks.api.gitUnstage.mockResolvedValue(undefined);
  mocks.api.gitCommit.mockResolvedValue(undefined);
  mocks.api.gitApplyPatch.mockResolvedValue(undefined);
  mocks.api.gitBranches.mockResolvedValue(["main"]);
  mocks.api.gitCheckout.mockResolvedValue(undefined);
  mocks.api.gitCreateBranch.mockResolvedValue(undefined);
  mocks.api.ptyOpen.mockResolvedValue({
    id: "t1",
    cwd: "C:/project",
    shell: "pwsh.exe",
  });
  mocks.api.ptyWrite.mockResolvedValue(undefined);
  mocks.api.ptyResize.mockResolvedValue(undefined);
  mocks.api.ptyClose.mockResolvedValue(undefined);
  mocks.api.writeTextFile.mockResolvedValue(undefined);
  mocks.api.readPiConfig.mockImplementation(async (kind: string) => ({
    kind,
    path: `C:/Users/u/.pi/agent/${kind}.json`,
    exists: false,
    value: null,
  }));
  appMocks.getVersion.mockRejectedValue(new Error("not inside Tauri"));
  mocks.api.getSessionSnapshot.mockResolvedValue(base);
  mocks.api.sendPrompt.mockResolvedValue({});
  mocks.api.steer.mockResolvedValue({});
  mocks.api.followUp.mockResolvedValue({});
  mocks.api.abort.mockResolvedValue({
    steering: [],
    followUp: [],
    abortError: null,
  });
  mocks.api.answerUi.mockResolvedValue(undefined);
  mocks.api.setSessionName.mockResolvedValue(undefined);
  mocks.api.deleteSession.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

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
});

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
});

describe("font presets", () => {
  function renderSettings(
    fontFamily: string,
    onChange: (patch: Record<string, unknown>) => void,
  ) {
    render(
      <SettingsDialog
        open
        settings={{ ...settings, fontFamily }}
        settingsPath={null}
        piUpdate={null}
        onCheckPiUpdates={() => {}}
        onApplyPiUpdate={() => {}}
        onChange={onChange}
        onClose={() => {}}
      />,
    );
  }

  it("fills the font stack from a one-click chip", () => {
    const onChange = vi.fn();
    renderSettings("", onChange);
    fireEvent.click(screen.getByRole("button", { name: "Windows 原生" }));
    expect(onChange).toHaveBeenCalledWith({
      fontFamily: FONT_PRESETS[1].value,
    });
    fireEvent.click(screen.getByRole("button", { name: "推荐默认" }));
    expect(onChange).toHaveBeenLastCalledWith({ fontFamily: "" });
  });

  it("marks the active preset and still accepts a custom stack", () => {
    const onChange = vi.fn();
    renderSettings(FONT_PRESETS[4].value, onChange);
    expect(
      screen
        .getByRole("button", { name: "等宽编程" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    const input = screen.getByLabelText("自定义字体栈");
    fireEvent.change(input, { target: { value: '"Georgia", serif' } });
    expect(onChange).toHaveBeenCalledWith({ fontFamily: '"Georgia", serif' });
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

it("opening the session tree does not create a request loop", async () => {
  mocks.api.getSettings.mockResolvedValue({
    ...settings,
    lastProject: "C:/project",
  });
  render(<App />);
  await screen.findByRole("button", { name: "会话树" });
  fireEvent.click(screen.getByRole("button", { name: "会话树" }));
  await waitFor(() => expect(mocks.api.getTree).toHaveBeenCalledTimes(1));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
  expect(mocks.api.getTree).toHaveBeenCalledTimes(1);
});

async function renderBusyApp() {
  const snapshot = {
    ...base,
    state: { ...base.state, isStreaming: true, pendingMessageCount: 0 },
  };
  mocks.api.openSession.mockResolvedValue(snapshot);
  mocks.api.getState.mockResolvedValue(snapshot.state);
  mocks.api.getSettings.mockResolvedValue({
    ...settings,
    lastProject: "C:/project",
  });
  render(<App />);
  await screen.findByRole("button", { name: "追加指令" });
}

it("keeps Escape inside overlays and aborts only an unhandled Escape", async () => {
  await renderBusyApp();

  const command = screen.getByRole("button", { name: "命令" });
  command.focus();
  fireEvent.click(command);
  let dialog = await screen.findByRole("dialog", { name: "Pi 命令面板" });
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByPlaceholderText(/搜索命令/),
    ),
  );
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Pi 命令面板" })).toBeNull(),
  );
  expect(mocks.api.abort).not.toHaveBeenCalled();
  await waitFor(() => expect(document.activeElement).toBe(command));

  const settingsButton = screen.getByRole("button", { name: "设置" });
  settingsButton.focus();
  fireEvent.click(settingsButton);
  dialog = await screen.findByRole("dialog", { name: "设置" });
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByText("跟随系统")),
  );
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "设置" })).toBeNull(),
  );
  expect(mocks.api.abort).not.toHaveBeenCalled();
  await waitFor(() => expect(document.activeElement).toBe(settingsButton));

  const model = screen.getByRole("button", { name: /选择模型/ });
  model.focus();
  fireEvent.click(model);
  dialog = await screen.findByRole("dialog", { name: "选择模型" });
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByPlaceholderText(/搜索模型名称/),
    ),
  );
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "选择模型" })).toBeNull(),
  );
  expect(mocks.api.abort).not.toHaveBeenCalled();
  await waitFor(() => expect(document.activeElement).toBe(model));

  const tab = document.querySelector(".tab")!;
  fireEvent.contextMenu(tab);
  await screen.findByRole("menu");
  fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(mocks.api.abort).not.toHaveBeenCalled();

  fireEvent.contextMenu(tab);
  fireEvent.click(await screen.findByRole("menuitem", { name: "从这里分叉…" }));
  dialog = await screen.findByRole("dialog", { name: "从哪条消息分叉？" });
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "从哪条消息分叉？" }),
    ).toBeNull(),
  );
  expect(mocks.api.abort).not.toHaveBeenCalled();

  fireEvent.keyDown(document.body, { key: "Escape" });
  await waitFor(() => expect(mocks.api.abort).toHaveBeenCalledTimes(1));
});

it("wraps Tab and Shift+Tab inside a shared dialog", async () => {
  await renderBusyApp();
  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  await screen.findByRole("dialog", { name: "设置" });
  const first = screen.getByText("跟随系统");
  const last = screen.getByRole("button", { name: "完成" });
  await waitFor(() => expect(document.activeElement).toBe(first));

  last.focus();
  fireEvent.keyDown(last, { key: "Tab" });
  expect(document.activeElement).toBe(first);
  first.focus();
  fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
  expect(document.activeElement).toBe(last);
});

it("opens the native directory picker on fresh settings", async () => {
  render(<App />);
  const newSession = await screen.findByRole("button", { name: "新会话" });
  mocks.api.openSession.mockClear();
  fireEvent.click(newSession);
  await waitFor(() =>
    expect(dialogMocks.open).toHaveBeenCalledWith(
      expect.objectContaining({ directory: true, multiple: false }),
    ),
  );
  expect(mocks.api.openSession).not.toHaveBeenCalled();
});

it("opens the directory returned by the native picker", async () => {
  const projectDir = "C:/项目 with space";
  dialogMocks.open.mockResolvedValue(projectDir);
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "新会话" }));
  await waitFor(() =>
    expect(mocks.api.openSession).toHaveBeenCalledWith(projectDir, undefined),
  );
});

it("falls back to the inline path if the native picker fails", async () => {
  dialogMocks.open.mockRejectedValue(new Error("unsupported"));
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "新会话" }));
  const input = await screen.findByPlaceholderText(/项目目录/);
  await waitFor(() => expect(document.activeElement).toBe(input));
  expect(screen.getByRole("alert").textContent).toContain("手动输入路径");
  expect(mocks.api.openSession).not.toHaveBeenCalled();
});

it("keeps manual project path entry available", async () => {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "手动输入路径" }));
  const input = await screen.findByPlaceholderText(/项目目录/);
  const projectDir = "C:/项目 with space";
  fireEvent.change(input, { target: { value: projectDir } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() =>
    expect(mocks.api.openSession).toHaveBeenCalledWith(projectDir, undefined),
  );
});

it("provides visible session actions and a keyboard-navigable menu", async () => {
  await renderBusyApp();
  expect(document.querySelector('button span[role="button"]')).toBeNull();
  const actions = screen.getByRole("button", { name: "会话操作：original" });
  actions.focus();
  fireEvent.click(actions);
  const menu = await screen.findByRole("menu");
  const refresh = screen.getByRole("menuitem", { name: "刷新状态与用量" });
  await waitFor(() => expect(document.activeElement).toBe(refresh));
  fireEvent.keyDown(menu, { key: "ArrowDown" });
  expect(document.activeElement).toBe(
    screen.getByRole("menuitem", { name: "最小化到托盘" }),
  );
  fireEvent.keyDown(menu, { key: "End" });
  expect(document.activeElement).toBe(
    screen.getByRole("menuitem", { name: "删除会话文件" }),
  );
  fireEvent.keyDown(menu, { key: "Home" });
  expect(document.activeElement).toBe(refresh);
  fireEvent.keyDown(menu, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(mocks.api.abort).not.toHaveBeenCalled();
  await waitFor(() => expect(document.activeElement).toBe(actions));
});

it("renames a session in an app dialog and keeps Escape separate from abort", async () => {
  await renderBusyApp();
  const actions = screen.getByRole("button", { name: "会话操作：original" });
  fireEvent.click(actions);
  fireEvent.click(await screen.findByRole("menuitem", { name: "重命名" }));
  let dialog = await screen.findByRole("dialog", { name: "重命名会话" });
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "重命名会话" })).toBeNull(),
  );
  expect(mocks.api.abort).not.toHaveBeenCalled();

  fireEvent.click(actions);
  fireEvent.click(await screen.findByRole("menuitem", { name: "重命名" }));
  dialog = await screen.findByRole("dialog", { name: "重命名会话" });
  fireEvent.change(screen.getByRole("textbox", { name: "会话名称" }), {
    target: { value: "renamed" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存名称" }));
  await waitFor(() =>
    expect(mocks.api.setSessionName).toHaveBeenCalledWith("s1", "renamed"),
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "重命名会话" })).toBeNull(),
  );
  expect(screen.getAllByText("renamed").length).toBeGreaterThan(0);
});

it("confirms deletion in an app alert dialog", async () => {
  await renderBusyApp();
  const actions = screen.getByRole("button", { name: "会话操作：original" });
  fireEvent.click(actions);
  fireEvent.click(
    await screen.findByRole("menuitem", { name: "删除会话文件" }),
  );
  let dialog = await screen.findByRole("alertdialog", {
    name: "删除会话文件？",
  });
  expect(dialog.textContent).toContain("C:/sessions/original.jsonl");
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(mocks.api.deleteSession).not.toHaveBeenCalled();
  expect(mocks.api.abort).not.toHaveBeenCalled();

  fireEvent.click(actions);
  fireEvent.click(
    await screen.findByRole("menuitem", { name: "删除会话文件" }),
  );
  dialog = await screen.findByRole("alertdialog", { name: "删除会话文件？" });
  fireEvent.click(screen.getByRole("button", { name: "删除会话" }));
  await waitFor(() =>
    expect(mocks.api.deleteSession).toHaveBeenCalledWith(
      "C:/sessions/original.jsonl",
    ),
  );
});

it("groups low-frequency toolbar actions into the session menu", async () => {
  await renderBusyApp();
  expect(screen.queryByRole("button", { name: "刷新" })).toBeNull();
  expect(screen.queryByRole("button", { name: "压缩" })).toBeNull();
  expect(screen.queryByRole("button", { name: "托盘" })).toBeNull();
  const dock = screen.getByRole("button", { name: "面板" });
  expect(dock.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(dock);
  expect(dock.getAttribute("aria-pressed")).toBe("true");
  const tree = screen.getByRole("button", { name: "会话树" });
  expect(tree.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(tree);
  expect(tree.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "会话操作：original" }));
  expect(
    await screen.findByRole("menuitem", { name: "压缩上下文" }),
  ).toBeTruthy();
  expect(screen.getByRole("menuitem", { name: "刷新状态与用量" })).toBeTruthy();
});

it("offers a return-to-latest control only after scrolling away", async () => {
  render(
    <Transcript
      items={[{ kind: "user", id: "u1", text: "hello", images: 0 }]}
      busy={false}
    />,
  );
  const element = document.querySelector(".transcript") as HTMLDivElement;
  Object.defineProperties(element, {
    scrollHeight: { value: 1000, configurable: true },
    clientHeight: { value: 300, configurable: true },
    scrollTop: { value: 0, writable: true, configurable: true },
  });
  fireEvent.scroll(element);
  const jump = await screen.findByRole("button", { name: "回到最新消息" });
  fireEvent.click(jump);
  expect(element.scrollTop).toBe(1000);
  expect(screen.queryByRole("button", { name: "回到最新消息" })).toBeNull();
});

it("shows a populated transcript at the latest message on its first layout", () => {
  const scrollHeight = Object.getOwnPropertyDescriptor(
    Element.prototype,
    "scrollHeight",
  );
  Object.defineProperty(Element.prototype, "scrollHeight", {
    configurable: true,
    get: () => 1400,
  });
  try {
    render(
      <Transcript
        items={[
          { kind: "user", id: "u1", text: "first", images: 0 },
          { kind: "user", id: "u2", text: "latest", images: 0 },
        ]}
        busy={false}
      />,
    );
    const element = document.querySelector(".transcript") as HTMLDivElement;
    expect(element.scrollTop).toBe(1400);
    expect(element.style.scrollBehavior).toBe("auto");
    expect(screen.queryByRole("button", { name: "回到最新消息" })).toBeNull();
  } finally {
    if (scrollHeight) {
      Object.defineProperty(Element.prototype, "scrollHeight", scrollHeight);
    } else {
      delete (Element.prototype as { scrollHeight?: number }).scrollHeight;
    }
  }
});

it("does not pull an unpinned reader to the bottom when items arrive", async () => {
  const first = { kind: "user" as const, id: "u1", text: "hello", images: 0 };
  const { rerender, container } = render(
    <Transcript items={[first]} busy={false} />,
  );
  const element = container.querySelector(".transcript") as HTMLDivElement;
  Object.defineProperties(element, {
    scrollHeight: { value: 1000, configurable: true },
    clientHeight: { value: 300, configurable: true },
    scrollTop: { value: 0, writable: true, configurable: true },
  });
  fireEvent.scroll(element);
  await screen.findByRole("button", { name: "回到最新消息" });
  rerender(
    <Transcript
      items={[first, { kind: "user", id: "u2", text: "new", images: 0 }]}
      busy={false}
    />,
  );
  expect(element.scrollTop).toBe(0);
});

it("reaps a leftover conversation when the next tab is empty", () => {
  const leftoverHost = document.createElement("div");
  leftoverHost.className = "body-main";
  document.body.appendChild(leftoverHost);
  const { rerender } = render(
    <Transcript
      key="filled"
      sessionId="filled"
      items={[{ kind: "user", id: "u1", text: "pong", images: 0 }]}
      busy={false}
    />,
    { container: leftoverHost },
  );
  const leftover = document.createElement("div");
  leftover.className = "transcript-shell";
  leftover.textContent = "pong leftover";
  leftoverHost.appendChild(leftover);
  rerender(
    <Transcript key="empty" sessionId="empty" items={[]} busy={false} />,
  );
  expect(leftoverHost.textContent).not.toContain("pong leftover");
  expect(leftoverHost.querySelectorAll(".transcript-shell")).toHaveLength(1);
  expect(screen.getByText("开始对话")).toBeTruthy();
  leftoverHost.remove();
});

it("binds scrolling when an empty transcript receives its first message", async () => {
  const { rerender } = render(<Transcript items={[]} busy={false} />);
  rerender(
    <Transcript
      items={[{ kind: "user", id: "u1", text: "first", images: 0 }]}
      busy={false}
    />,
  );
  const element = document.querySelector(".transcript") as HTMLDivElement;
  Object.defineProperties(element, {
    scrollHeight: { value: 900, configurable: true },
    clientHeight: { value: 300, configurable: true },
    scrollTop: { value: 0, writable: true, configurable: true },
  });
  fireEvent.scroll(element);
  expect(
    await screen.findByRole("button", { name: "回到最新消息" }),
  ).toBeTruthy();
});

describe("turn index rail", () => {
  const user = (id: string, text: string, images = 0): TranscriptItem => ({
    kind: "user",
    id,
    text,
    images,
  });
  const answer = (id: string, text: string): TranscriptItem => ({
    kind: "assistant",
    id,
    blocks: [{ type: "text", text }],
    streaming: false,
  });
  const rail = () => screen.queryByRole("navigation", { name: "对话轮次索引" });
  const navigation = () => {
    const found = rail();
    if (!found) throw new Error("turn index rail is missing");
    return found;
  };

  it("stays hidden for zero or one turn and while opening", () => {
    const { rerender } = render(<Transcript items={[]} busy={false} />);
    expect(rail()).toBeNull();
    rerender(<Transcript items={[user("u1", "只有一个问题")]} busy={false} />);
    expect(rail()).toBeNull();
    rerender(
      <Transcript
        opening
        items={[user("u1", "第一个问题"), user("u2", "第二个问题")]}
        busy={false}
      />,
    );
    expect(rail()).toBeNull();
  });

  it("renders one dot for every turn", () => {
    render(
      <Transcript
        items={[
          user("u1", "第一个问题"),
          answer("a1", "第一个回答"),
          user("u2", "第二个问题"),
          answer("a2", "第二个回答"),
          user("u3", "第三个问题"),
        ]}
        busy={false}
      />,
    );
    expect(within(navigation()).getAllByRole("button")).toHaveLength(3);
  });

  it("previews a turn on hover and focus, then hides it", () => {
    render(
      <Transcript
        items={[
          user("u1", "第一个问题"),
          answer("a1", "第一个回答"),
          user("u2", "第二个问题"),
          answer("a2", "第二个回答"),
        ]}
        busy={false}
      />,
    );
    const dots = within(navigation()).getAllByRole("button");
    fireEvent.mouseEnter(dots[1]);
    const hovered = screen.getByRole("tooltip");
    expect(within(hovered).getByText("第二个问题")).toBeTruthy();
    expect(within(hovered).getByText("第二个回答")).toBeTruthy();
    expect(hovered.textContent).toContain("2 / 2");
    fireEvent.mouseLeave(dots[1]);
    expect(screen.queryByRole("tooltip")).toBeNull();

    act(() => dots[0].focus());
    const focused = screen.getByRole("tooltip");
    expect(within(focused).getByText("第一个问题")).toBeTruthy();
    expect(focused.textContent).toContain("1 / 2");
    act(() => dots[0].blur());
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("jumps to a turn and releases the bottom pin", () => {
    const original = Element.prototype.scrollIntoView;
    let scrolled: Element | null = null;
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: function (this: Element) {
        scrolled = this;
      },
    });
    try {
      render(
        <Transcript
          sessionId="turn-rail-jump"
          items={[
            user("u1", "第一个问题"),
            answer("a1", "第一个回答"),
            user("u2", "第二个问题"),
            answer("a2", "第二个回答"),
          ]}
          busy={false}
        />,
      );
      expect(screen.queryByRole("button", { name: "回到最新消息" })).toBeNull();
      fireEvent.click(within(navigation()).getAllByRole("button")[0]);
      const target = document.querySelector('[data-turn-id="u1"]');
      expect(scrolled).toBe(target);
      expect(target?.classList.contains("entry-focus")).toBe(true);
      expect(screen.getByRole("button", { name: "回到最新消息" })).toBeTruthy();
    } finally {
      if (original) {
        Element.prototype.scrollIntoView = original;
      } else {
        Reflect.deleteProperty(Element.prototype, "scrollIntoView");
      }
    }
  });

  it("previews the message body instead of a pasted clipboard path", () => {
    const shot =
      "C:\\Users\\LuoFeng\\AppData\\Local\\Temp\\pi-clipboard-a2c3dafc-1a.png";
    render(
      <Transcript
        items={[
          user("u1", `${shot}\n登录页白屏`),
          answer("a1", "检查渲染"),
          user("u2", "第二个问题"),
          answer("a2", "第二个回答"),
        ]}
        busy={false}
      />,
    );
    fireEvent.mouseEnter(within(navigation()).getAllByRole("button")[0]);
    const card = screen.getByRole("tooltip");
    expect(card.textContent).toContain("登录页白屏");
    expect(card.textContent).not.toContain("pi-clipboard");
  });

  it("labels an image-only turn and summarizes tool-only replies", () => {
    const shot =
      "C:\\Users\\LuoFeng\\AppData\\Local\\Temp\\pi-clipboard-a2c3dafc-1a.png";
    const turns = extractTurns([
      user("u1", shot, 1),
      {
        kind: "assistant",
        id: "a1",
        blocks: [
          { type: "thinking", thinking: "先看一下" },
          { type: "toolCall", id: "t1", name: "read", arguments: {} },
        ],
        streaming: false,
      },
    ]);
    expect(turns[0].prompt).toBe("图片消息 × 1");
    expect(turns[0].reply).toBe("执行了 1 项工具调用");
    expect(extractTurns([user("u2", "没有回复")])[0].reply).toBe("暂无回复");
  });
});

it("collapses Bash output until requested", async () => {
  render(
    <Transcript
      items={[
        {
          kind: "bash",
          id: "b1",
          command: "cargo test",
          output: "line 1\nline 2",
          exitCode: 0,
        },
      ]}
      busy={false}
    />,
  );
  expect(screen.queryByText("line 1\nline 2")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /bash/ }));
  expect(document.querySelector(".tool-output")?.textContent).toBe(
    "line 1\nline 2",
  );
});

it("renders extension status, widget, title and notification severity", async () => {
  await renderBusyApp();
  mocks.api.setWindowTitle.mockClear();
  act(() =>
    mocks.events?.({
      sessionId: "s1",
      generation: 1,
      events: [
        {
          kind: "ui",
          event: {
            id: "n1",
            method: "notify",
            options: [],
            message: "Extension warning",
            notifyType: "warning",
          },
        },
        {
          kind: "ui",
          event: {
            id: "s1",
            method: "setStatus",
            options: [],
            statusKey: "build",
            statusText: "Building…",
          },
        },
        {
          kind: "ui",
          event: {
            id: "w1",
            method: "setWidget",
            options: [],
            widgetKey: "progress",
            widgetLines: ["Widget line"],
          },
        },
        {
          kind: "ui",
          event: {
            id: "t1",
            method: "setTitle",
            options: [],
            title: "Custom Pi title",
          },
        },
      ],
    }),
  );
  expect(screen.getByText("Building…")).toBeTruthy();
  expect(screen.getByText("Widget line")).toBeTruthy();
  expect(document.querySelector(".tone-warn .info-card")?.textContent).toBe(
    "Extension warning",
  );
  await waitFor(() =>
    expect(mocks.api.setWindowTitle).toHaveBeenCalledWith("Custom Pi title"),
  );

  act(() =>
    mocks.events?.({
      sessionId: "s1",
      generation: 1,
      events: [
        {
          kind: "ui",
          event: {
            id: "s2",
            method: "setStatus",
            options: [],
            statusKey: "build",
            statusText: "",
          },
        },
        {
          kind: "ui",
          event: {
            id: "w2",
            method: "setWidget",
            options: [],
            widgetKey: "progress",
            widgetLines: [],
          },
        },
        {
          kind: "ui",
          event: { id: "t2", method: "setTitle", options: [], title: "" },
        },
      ],
    }),
  );
  expect(screen.queryByText("Building…")).toBeNull();
  expect(screen.queryByText("Widget line")).toBeNull();
  await waitFor(() =>
    expect(mocks.api.setWindowTitle).toHaveBeenCalledWith("Pi Workbench"),
  );
});

it("clears extension state when a session process is replaced", async () => {
  const { result } = renderHook(() => useSessions());
  await waitFor(() => expect(result.current.settings).not.toBeNull());
  await act(async () => {
    await result.current.openProject("C:/project");
  });
  act(() =>
    mocks.events?.({
      sessionId: "s1",
      generation: 1,
      events: [
        {
          kind: "ui",
          event: {
            id: "s1",
            method: "setStatus",
            options: [],
            statusKey: "build",
            statusText: "Building…",
          },
        },
        {
          kind: "ui",
          event: {
            id: "w1",
            method: "setWidget",
            options: [],
            widgetKey: "progress",
            widgetLines: ["Widget line"],
          },
        },
        {
          kind: "ui",
          event: { id: "t1", method: "setTitle", options: [], title: "Custom" },
        },
      ],
    }),
  );
  expect(result.current.active?.extensionStatuses.build).toBe("Building…");
  act(() => mocks.opened?.({ ...base.info, generation: 2 }));
  expect(result.current.active?.extensionStatuses).toEqual({});
  expect(result.current.active?.extensionWidgets).toEqual({});
  expect(result.current.active?.windowTitle).toBeUndefined();
});

describe("Markdown actions", () => {
  it("copies a code block", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    render(<Markdown text={"```rust\nfn main() {}\n```"} />);
    fireEvent.click(screen.getByRole("button", { name: "复制代码" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("fn main() {}"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "复制代码" }).textContent).toBe(
        "已复制",
      ),
    );
  });

  it("opens http links and does not render script links as links", async () => {
    render(
      <Markdown text={"[Pi](https://pi.dev) and [bad](javascript:alert(1))"} />,
    );
    const link = screen.getByRole("link", { name: "Pi" });
    fireEvent.click(link);
    await waitFor(() =>
      expect(externalMocks.open).toHaveBeenCalledWith("https://pi.dev/"),
    );
    expect(screen.queryByRole("link", { name: "bad" })).toBeNull();
    expect(screen.getByText(/javascript:alert/)).toBeTruthy();
  });
});

describe("assistant answer copy", () => {
  function renderAssistant(blocks: AssistantBlock[], streaming = false) {
    return render(
      <Transcript
        items={[
          {
            kind: "assistant",
            id: "a1",
            blocks,
            streaming,
          },
        ]}
        busy={false}
      />,
    );
  }

  it("copies only text blocks, skipping thinking and tool calls", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    renderAssistant([
      { type: "thinking", thinking: "secret reasoning" },
      { type: "text", text: "first part" },
      { type: "toolCall", id: "t1", name: "read", arguments: {} },
      { type: "text", text: "second part" },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "复制回答" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText).toHaveBeenCalledWith("first part\n\nsecond part");
  });

  it("hides the copy button when the answer has no text blocks", () => {
    renderAssistant([{ type: "thinking", thinking: "only thoughts" }]);
    expect(screen.queryByRole("button", { name: "复制回答" })).toBeNull();
  });
});

describe("thinking collapse", () => {
  it("auto-expands while streaming and collapses when the turn ends", () => {
    const { rerender } = render(
      <ThinkingBlockView text="partial thought" streaming={true} />,
    );
    expect(screen.getByText("partial thought")).toBeTruthy();

    rerender(<ThinkingBlockView text="full thought" streaming={false} />);
    expect(screen.queryByText("full thought")).toBeNull();
  });

  it("keeps a manual toggle after streaming ends", () => {
    const { rerender } = render(
      <ThinkingBlockView text="thought" streaming={true} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /思考过程/ }));
    // The user collapsed it mid-stream; it stays collapsed afterwards.
    expect(screen.queryByText("thought")).toBeNull();
    rerender(<ThinkingBlockView text="thought" streaming={false} />);
    expect(screen.queryByText("thought")).toBeNull();
  });
});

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

type Submit = (text: string, images: Draft["images"]) => Promise<void>;

function ComposerHarness({
  send,
  vision = true,
  busy = false,
  steer = send,
  followUp = send,
  queues = null,
  pendingMessageCount = 0,
  stopping = false,
  onAbort = () => {},
  projectDir = null,
}: {
  send: Submit;
  vision?: boolean;
  busy?: boolean;
  steer?: Submit;
  followUp?: Submit;
  queues?: PiQueues | null;
  pendingMessageCount?: number;
  stopping?: boolean;
  onAbort?: () => void;
  projectDir?: string | null;
}) {
  const [draft, setDraft] = useState<Draft>({ text: "", images: [] });
  return (
    <Composer
      sessionId="s1"
      projectDir={projectDir}
      busy={busy}
      draft={draft}
      queues={queues}
      pendingMessageCount={pendingMessageCount}
      stopping={stopping}
      onDraftChange={setDraft}
      onSend={send}
      onSteer={steer}
      onFollowUp={followUp}
      onAbort={onAbort}
      model={{
        id: "mock",
        provider: "offline",
        input: vision ? ["text", "image"] : ["text"],
      }}
    />
  );
}

describe("attachments", () => {
  it("sends image-only content and clears after acknowledgment", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    render(<ComposerHarness send={send} />);
    const file = new File([new Uint8Array([1, 2, 3])], "image.png", {
      type: "image/png",
    });
    fireEvent.paste(screen.getByRole("textbox"), {
      clipboardData: { files: [file] },
    });
    await screen.findByAltText("attachment 1");
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith("", [
        { type: "image", mimeType: "image/png", data: "AQID" },
      ]),
    );
    await waitFor(() =>
      expect(screen.queryByAltText("attachment 1")).toBeNull(),
    );
  });
  it("preserves text and images after failure", async () => {
    render(
      <ComposerHarness
        send={vi.fn().mockRejectedValue(new Error("offline"))}
      />,
    );
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "keep me" },
    });
    fireEvent.drop(screen.getByRole("textbox").closest(".composer")!, {
      dataTransfer: {
        files: [new File(["abc"], "x.png", { type: "image/png" })],
      },
    });
    await screen.findByAltText("attachment 1");
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await screen.findByRole("alert");
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe(
      "keep me",
    );
    expect(screen.queryByAltText("attachment 1")).not.toBeNull();
  });
  it("blocks unsupported models without discarding attachments", async () => {
    const send = vi.fn();
    render(<ComposerHarness send={send} vision={false} />);
    fireEvent.paste(screen.getByRole("textbox"), {
      clipboardData: {
        files: [new File(["abc"], "x.png", { type: "image/png" })],
      },
    });
    await screen.findByAltText("attachment 1");
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await screen.findByRole("alert");
    expect(send).not.toHaveBeenCalled();
    expect(screen.queryByAltText("attachment 1")).not.toBeNull();
  });
  it("rejects image and aggregate size limits", () => {
    const image = {
      type: "image" as const,
      mimeType: "image/png",
      data: "AAAA".repeat(Math.ceil(MAX_IMAGE_BYTES / 3)),
    };
    expect(() => validateImages([image])).toThrow();
    const half = {
      ...image,
      data: "AAAA".repeat(Math.floor(MAX_IMAGE_BYTES / 3)),
    };
    expect(() => validateImages([half, half, half])).toThrow();
  });
});

describe("file mentions", () => {
  it("opens a mention only for an @ token at the caret", () => {
    expect(activeFileMention("see @src/li", 11)).toEqual({
      start: 4,
      end: 11,
      query: "src/li",
    });
    expect(activeFileMention("mail@example.com", 16)).toBeNull();
    expect(activeFileMention("see @src/lib next", 17)).toBeNull();
  });

  it("inserts a quoted path when the file name contains spaces", () => {
    expect(formatMentionInsert("docs/my file.ts", false)).toBe(
      '@"docs/my file.ts"',
    );
    expect(formatMentionInsert("src", true)).toBe("@src/");
    const mention = activeFileMention("read @my", 8)!;
    expect(applyFileMention("read @my", mention, '@"docs/my file.ts"')).toEqual(
      {
        text: 'read @"docs/my file.ts" ',
        caret: 24,
      },
    );
    const dirMention = activeFileMention("read @sr", 8)!;
    expect(
      applyFileMention("read @sr", dirMention, "@src/", {
        trailingSpace: false,
      }),
    ).toEqual({
      text: "read @src/",
      caret: 10,
    });
  });

  it("ranks file-name prefixes ahead of path matches", () => {
    const ranked = filterMentionCandidates(
      [
        { path: "C:/project/src/lib.rs", relative: "src/lib.rs", isDir: false },
        { path: "C:/project/lib.rs", relative: "lib.rs", isDir: false },
        { path: "C:/project/notes.txt", relative: "notes.txt", isDir: false },
      ],
      "lib",
    );
    expect(ranked.map((item) => item.relative)).toEqual([
      "lib.rs",
      "src/lib.rs",
    ]);
  });

  it("lets @ pick a project file into the draft", async () => {
    mocks.api.listFiles.mockResolvedValue([
      {
        name: "src",
        path: "C:/project/src",
        is_dir: true,
        children: [
          {
            name: "main.rs",
            path: "C:/project/src/main.rs",
            is_dir: false,
          },
        ],
      },
    ]);
    const send = vi.fn().mockResolvedValue(undefined);
    render(<ComposerHarness send={send} projectDir="C:/project" />);
    const box = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "看 @main" } });
    box.selectionStart = 7;
    box.selectionEnd = 7;
    fireEvent.keyUp(box, { key: "n" });
    const option = await screen.findByRole("option", { name: /main.rs/ });
    fireEvent.mouseDown(option);
    fireEvent.click(option);
    expect(box.value).toBe("看 @src/main.rs ");
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith("看 @src/main.rs", []),
    );
  });

  it("inserts an @ mention from the file tree", async () => {
    mocks.api.listFiles.mockResolvedValue([
      {
        name: "main.rs",
        path: "C:/project/main.rs",
        is_dir: false,
      },
    ]);
    const onMention = vi.fn();
    render(
      <Dock
        projectDir="C:/project"
        sessionId="s1"
        tab="files"
        onTab={() => {}}
        onReveal={() => {}}
        onMention={onMention}
        previewRequest={null}
        widgets={{}}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "引用 main.rs" }),
    );
    expect(onMention).toHaveBeenCalledWith("C:/project/main.rs", false);
  });
});

it.each(["select", "confirm", "input", "editor"])(
  "renders and answers %s dialogs",
  (method) => {
    const answer = vi.fn();
    render(
      <ExtensionDialogs
        requests={[{ id: "u1", method, options: ["choice"], title: "dialog" }]}
        onAnswer={answer}
      />,
    );
    if (method === "select")
      fireEvent.click(screen.getByRole("button", { name: "choice" }));
    else if (method === "confirm")
      fireEvent.click(screen.getByRole("button", { name: "确认" }));
    else {
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: "hello" },
      });
      fireEvent.click(screen.getByRole("button", { name: "提交" }));
    }
    expect(answer).toHaveBeenCalled();
  },
);

it("splits a unified diff into independently applicable hunks", () => {
  const hunks = parseDiffHunks(
    [
      "diff --git a/notes.txt b/notes.txt",
      "--- a/notes.txt",
      "+++ b/notes.txt",
      "@@ -1,2 +1,2 @@",
      "-one",
      "+ONE",
      " two",
      "@@ -10,2 +10,2 @@",
      "-ten",
      "+TEN",
      " eleven",
      "",
    ].join("\n"),
  );
  expect(hunks).toHaveLength(2);
  expect(hunks[0].patch).toContain("diff --git a/notes.txt b/notes.txt");
  expect(hunks[0].patch).toContain("+ONE");
  expect(hunks[0].patch).not.toContain("+TEN");
  expect(hunks[1].patch).toContain("+TEN");
});

it("separates accumulated tokens from current context", () => {
  expect(normalizeStats(base.stats)).toMatchObject({
    totalTokens: 123,
    tokens: 80,
    contextWindow: 10000,
    percent: 0.8,
  });
});

describe("welcome submission", () => {
  it("opens the home session and sends to its actual id", async () => {
    render(<App />);
    const input = await screen.findByLabelText("开始新对话");
    fireEvent.change(input, { target: { value: "检查当前项目" } });
    fireEvent.click(screen.getByRole("button", { name: "开始" }));
    await waitFor(() =>
      expect(mocks.api.sendPrompt).toHaveBeenCalledWith(
        "s1",
        "检查当前项目",
        [],
      ),
    );
    expect(mocks.api.defaultProjectDir).toHaveBeenCalled();
    await screen.findByLabelText("消息");
    expect(mocks.api.listFiles).not.toHaveBeenCalledWith("C:/project", null, 1);
    fireEvent.click(screen.getByRole("button", { name: "面板" }));
    await waitFor(() =>
      expect(mocks.api.listFiles).toHaveBeenCalledWith("C:/project", null, 1),
    );

    fireEvent.click(document.querySelector(".tab .session-close")!);
    const reopened = (await screen.findByLabelText(
      "开始新对话",
    )) as HTMLInputElement;
    expect(reopened.value).toBe("");
  });

  it("keeps the welcome prompt when opening fails", async () => {
    mocks.api.openSession.mockRejectedValueOnce(new Error("denied"));
    render(<App />);
    const input = await screen.findByLabelText("开始新对话");
    fireEvent.change(input, { target: { value: "不要丢失" } });
    fireEvent.click(screen.getByRole("button", { name: "开始" }));
    await screen.findByText(/无法打开默认工作目录/);
    expect((input as HTMLInputElement).value).toBe("不要丢失");
    expect(mocks.api.sendPrompt).not.toHaveBeenCalled();
  });

  it("moves a failed first prompt into the new session draft", async () => {
    mocks.api.sendPrompt.mockRejectedValueOnce(new Error("offline"));
    render(<App />);
    fireEvent.change(await screen.findByLabelText("开始新对话"), {
      target: { value: "失败后重试" },
    });
    fireEvent.click(screen.getByRole("button", { name: "开始" }));
    await waitFor(() => expect(mocks.api.sendPrompt).toHaveBeenCalled());
    const composer = (await screen.findByLabelText(
      "消息",
    )) as HTMLTextAreaElement;
    await waitFor(() => expect(composer.value).toBe("失败后重试"));
    expect(screen.getByLabelText("消息")).toBe(composer);
  });

  it("does not open an empty palette on welcome and exposes settings", async () => {
    render(<App />);
    await screen.findByLabelText("开始新对话");
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(document.querySelector(".palette")).toBeNull();
    expect(mocks.api.getSlashCommands).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    expect(await screen.findByRole("dialog", { name: "设置" })).toBeTruthy();
  });
});

describe("preview and command errors", () => {
  it("opens a reveal after the dock was closed and reloads the same path", async () => {
    mocks.api.getSettings.mockResolvedValue({
      ...settings,
      lastProject: "C:/project",
    });
    render(<App />);
    await screen.findByLabelText("消息");
    expect(document.querySelector(".dock")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "面板" }));
    expect(document.querySelector(".dock")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "面板" }));
    expect(document.querySelector(".dock")).toBeNull();

    const reveal = () =>
      window.dispatchEvent(
        new CustomEvent("pi-workbench:reveal", {
          detail: { path: "C:/project/src/main.rs" },
        }),
      );
    act(reveal);
    expect(await screen.findByText("main.rs")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "预览" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(mocks.api.readTextFile).toHaveBeenCalledWith(
      "C:/project/src/main.rs",
    );

    mocks.api.readTextFile.mockClear();
    act(reveal);
    await waitFor(() =>
      expect(mocks.api.readTextFile).toHaveBeenCalledTimes(1),
    );
  });

  it("drops the preview and git badge when switching to another project", async () => {
    mocks.api.getSettings.mockResolvedValue({
      ...settings,
      lastProject: "C:/project",
    });
    mocks.api.gitStatus.mockImplementation(async (dir: string) =>
      dir === "C:/project"
        ? {
            is_repo: true,
            branch: "main",
            files: [
              { path: "edit.txt", status: "M", sub_status: "." },
              { path: "notes.txt", status: "?", sub_status: null },
            ],
            error: null,
          }
        : { is_repo: false, branch: null, files: [], error: null },
    );
    render(<App />);
    await screen.findByLabelText("消息");
    fireEvent.click(screen.getByRole("button", { name: "面板" }));
    expect((await screen.findByText("2")).className).toBe("dock-badge");

    act(() => {
      window.dispatchEvent(
        new CustomEvent("pi-workbench:reveal", {
          detail: { path: "C:/project/edit.txt" },
        }),
      );
    });
    expect(await screen.findByText("edit.txt")).toBeTruthy();
    expect(screen.getByText(/contents of C:\/project\/edit.txt/)).toBeTruthy();

    dialogMocks.open.mockResolvedValue("C:/other");
    mocks.api.openSession.mockResolvedValueOnce({
      ...base,
      info: {
        ...base.info,
        id: "s2",
        label: "other",
        projectDir: "C:/other",
        sessionPath: "C:/sessions/other.jsonl",
      },
      state: {
        ...base.state,
        sessionFile: "C:/sessions/other.jsonl",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "打开项目…" }));
    await waitFor(() =>
      expect(mocks.api.openSession).toHaveBeenCalledWith("C:/other", undefined),
    );
    await waitFor(() =>
      expect(
        document
          .querySelector(".tab.active .tab-select")
          ?.getAttribute("title"),
      ).toContain("C:/other"),
    );
    expect(screen.queryByText(/contents of C:\/project\/edit.txt/)).toBeNull();
    expect(document.querySelector(".dock-badge")).toBeNull();
    await waitFor(() =>
      expect(mocks.api.gitStatus).toHaveBeenCalledWith("C:/other"),
    );
    expect(document.querySelector(".dock-badge")).toBeNull();
  });

  it("shows command loading failures instead of a perpetual spinner", async () => {
    mocks.api.getSettings.mockResolvedValue({
      ...settings,
      lastProject: "C:/project",
    });
    mocks.api.getSlashCommands.mockRejectedValueOnce(new Error("offline"));
    render(<App />);
    await screen.findByLabelText("消息");
    fireEvent.click(screen.getByRole("button", { name: "命令" }));
    await screen.findByText(/无法加载命令：Error: offline/);
    expect(screen.queryByText("正在加载命令…")).toBeNull();
  });

  it("keeps the palette open when running a command fails", async () => {
    mocks.api.getSettings.mockResolvedValue({
      ...settings,
      lastProject: "C:/project",
    });
    mocks.api.getSlashCommands.mockResolvedValue({
      commands: [{ name: "demo", source: "extension", description: "Demo" }],
    });
    mocks.api.sendPrompt.mockRejectedValueOnce(new Error("rejected"));
    render(<App />);
    await screen.findByLabelText("消息");
    fireEvent.click(screen.getByRole("button", { name: "命令" }));
    fireEvent.click(await screen.findByRole("button", { name: /\/demo/ }));
    await screen.findByText(/命令运行失败：Error: rejected/);
    expect(screen.getByRole("dialog", { name: "Pi 命令面板" })).toBeTruthy();
    expect(mocks.api.sendPrompt).toHaveBeenCalledWith("s1", "/demo");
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

describe("Pi install and update visibility", () => {
  beforeEach(() => {
    mocks.api.getSettings.mockResolvedValue({
      ...settings,
      lastProject: "C:/project",
    });
  });

  it("does not show a tested-version warning for a newer official pi", async () => {
    mocks.api.discoverPi.mockResolvedValue({
      found: true,
      version: "1.10.0",
      source: "managed install (~/.pi/agent)",
    });
    render(<App />);
    await screen.findByLabelText("消息");
    expect(screen.queryByText(/比测试版本/)).toBeNull();
    expect(screen.queryByText(/未验证/)).toBeNull();
    expect(document.querySelector(".pi-update-badge")).toBeNull();
  });

  it("shows a real update for an external official install and applies it on demand", async () => {
    mocks.api.discoverPi.mockResolvedValue({
      found: true,
      version: "1.10.0",
      source: "managed install (~/.pi/agent)",
    });
    mocks.api.getPiUpdateStatus.mockResolvedValue({
      enabled: true,
      managed: false,
      external: true,
      source: "managed install (~/.pi/agent)",
      currentVersion: "1.10.0",
      latestVersion: "1.11.0",
      updateAvailable: true,
      phase: "idle",
    });
    render(<App />);
    await screen.findByLabelText("消息");
    const badge = await screen.findByRole("button", {
      name: "Pi 有更新 · v1.11.0",
    });
    fireEvent.click(badge);
    const apply = await screen.findByRole("button", {
      name: "运行 pi update 更新",
    });
    fireEvent.click(apply);
    await waitFor(() => expect(mocks.api.applyPiUpdate).toHaveBeenCalled());
  });

  it("follows backend update events without polling", async () => {
    render(<App />);
    await screen.findByLabelText("消息");
    act(() => {
      mocks.updateStatus?.({
        enabled: true,
        managed: true,
        external: false,
        source: "Pi Workbench managed (C:/pi)",
        currentVersion: "1.9.0",
        latestVersion: "1.10.0",
        updateAvailable: true,
        phase: "downloading",
        message: null,
      });
    });
    expect(
      await screen.findByRole("button", {
        name: "正在拉取 Pi v1.10.0",
      }),
    ).toBeTruthy();
    act(() => {
      mocks.updateStatus?.({
        enabled: true,
        managed: true,
        external: false,
        source: "Pi Workbench managed (C:/pi)",
        currentVersion: "1.10.0",
        latestVersion: "1.10.0",
        updateAvailable: false,
        downloaded: true,
        phase: "idle",
        message: "Pi 已更新到 1.10.0，新会话将使用新版本",
      });
    });
    expect(
      await screen.findByRole("button", { name: "Pi 已更新 · v1.10.0" }),
    ).toBeTruthy();
  });

  it("offers the official installer when no pi is found", async () => {
    mocks.api.discoverPi.mockResolvedValue({
      found: false,
      error: "no pi or Node.js found",
    });
    mocks.api.getSettings.mockResolvedValue({ ...settings, lastProject: null });
    render(<App />);
    expect(await screen.findByText(/没有找到 pi/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "从官网安装 Pi" }));
    await waitFor(() => expect(mocks.api.installPi).toHaveBeenCalled());
  });
});

describe("v0.1.2 workbench polish", () => {
  it("supports selecting the parchment theme and applies data-theme", async () => {
    render(<App />);
    await screen.findByLabelText("开始新对话");
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    const parchment = await screen.findByRole("button", { name: "羊皮纸" });
    fireEvent.click(parchment);
    await waitFor(() =>
      expect(document.documentElement.dataset.theme).toBe("parchment"),
    );
    expect(mocks.api.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ theme: "parchment" }),
    );
  });

  it("renders GFM tables, italic, strikethrough and nested lists in Markdown", () => {
    const md = [
      "| 名称 | 数值 |",
      "| :--- | ---: |",
      "| *斜体* | ~~旧值~~ **新值** |",
      "",
      "- 一级项",
      "  - 二级项",
    ].join("\n");
    const { container } = render(<Markdown text={md} />);
    const table = container.querySelector("table.md-table");
    expect(table).not.toBeNull();
    expect(table?.querySelectorAll("thead th")).toHaveLength(2);
    expect(table?.querySelector("em")?.textContent).toBe("斜体");
    expect(table?.querySelector("del")?.textContent).toBe("旧值");
    expect(table?.querySelector("strong")?.textContent).toBe("新值");
    expect(container.querySelector(".md-list-depth-1")?.textContent).toBe(
      "二级项",
    );
  });

  it("colorizes git diff lines by hunk, meta, addition and deletion", async () => {
    mocks.api.gitDiff.mockResolvedValueOnce(
      [
        "diff --git a/src/a.ts b/src/a.ts",
        "@@ -1,2 +1,2 @@",
        "-const oldVal = 1;",
        "+const newVal = 2;",
        " const same = 3;",
      ].join("\n"),
    );
    const { container } = render(
      <ChangesPanel
        git={{
          is_repo: true,
          branch: "main",
          files: [{ path: "src/a.ts", status: "M" }],
          error: null,
        }}
        projectDir="C:/project"
        onOpen={() => {}}
      />,
    );
    fireEvent.click(screen.getByText("src/a.ts"));
    await waitFor(() =>
      expect(container.querySelector(".diff-add")?.textContent).toContain(
        "+const newVal = 2;",
      ),
    );
    expect(container.querySelector(".diff-del")?.textContent).toContain(
      "-const oldVal = 1;",
    );
    expect(container.querySelector(".diff-hunk")?.textContent).toContain(
      "@@ -1,2 +1,2 @@",
    );
    expect(container.querySelector(".diff-meta")?.textContent).toContain(
      "diff --git",
    );
  });

  it("shows line numbers and toggles word wrap in file preview", async () => {
    mocks.api.readTextFile.mockResolvedValueOnce({
      path: "C:/project/demo.ts",
      text: "line one\nline two",
      truncated: false,
      total_bytes: 17,
    });
    mocks.api.fileLanguage.mockResolvedValueOnce("typescript");
    const { container } = render(
      <PreviewPane request={{ path: "C:/project/demo.ts", requestId: 1 }} />,
    );
    await screen.findByText("line one");
    expect(container.querySelectorAll(".preview-ln")).toHaveLength(2);
    const wrapBtn = screen.getByRole("button", { name: "自动换行" });
    expect(container.querySelector(".preview-code.wrap")).toBeNull();
    fireEvent.click(wrapBtn);
    expect(container.querySelector(".preview-code.wrap")).not.toBeNull();
  });

  it("stages and unstages from the checkbox, then commits", async () => {
    const onReload = vi.fn(async () => {});
    const { container } = render(
      <ChangesPanel
        git={{
          is_repo: true,
          branch: "main",
          files: [
            { path: "src/staged.ts", status: "M", sub_status: "." },
            { path: "src/work.ts", status: ".", sub_status: "M" },
            { path: "notes.txt", status: "?" },
          ],
          error: null,
        }}
        projectDir="C:/project"
        onOpen={() => {}}
        onReload={onReload}
      />,
    );
    const titles = Array.from(
      container.querySelectorAll(".changes-group-title"),
    ).map((node) => node.textContent);
    expect(titles).toEqual(["已暂存1", "未暂存2"]);
    expect(
      Array.from(
        container.querySelectorAll<HTMLInputElement>(".change-check"),
      ).map((check) => check.checked),
    ).toEqual([true, false, false]);

    // Checking a box stages right away; the click itself does not select.
    fireEvent.click(screen.getByLabelText("暂存 notes.txt"));
    await waitFor(() =>
      expect(mocks.api.gitStage).toHaveBeenCalledWith("C:/project", [
        "notes.txt",
      ]),
    );
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
    expect(container.querySelector(".changes-diff")).toBeNull();

    fireEvent.click(screen.getByLabelText("取消暂存 src/staged.ts"));
    await waitFor(() =>
      expect(mocks.api.gitUnstage).toHaveBeenCalledWith("C:/project", [
        "src/staged.ts",
      ]),
    );

    // A staged row shows the staged diff, not the worktree one.
    fireEvent.click(screen.getByText("src/staged.ts"));
    await waitFor(() =>
      expect(mocks.api.gitDiff).toHaveBeenCalledWith(
        "C:/project",
        "src/staged.ts",
        true,
      ),
    );

    // Nothing is committed without a message, and the sent one is trimmed.
    const commit = screen.getByRole("button", { name: "提交" });
    expect((commit as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("提交信息"), {
      target: { value: "  ship it  " },
    });
    await waitFor(() =>
      expect((commit as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(commit);
    await waitFor(() =>
      expect(mocks.api.gitCommit).toHaveBeenCalledWith("C:/project", "ship it"),
    );
    expect(
      (screen.getByLabelText("提交信息") as HTMLTextAreaElement).value,
    ).toBe("");
    expect(await screen.findByText("已提交")).toBeTruthy();
  });

  it("keeps conflicted files out of staging and blocks their commit", () => {
    const { container } = render(
      <ChangesPanel
        git={{
          is_repo: true,
          branch: "main",
          files: [
            { path: "c.txt", status: "U" },
            { path: "a.txt", status: "A", sub_status: "." },
          ],
          error: null,
        }}
        projectDir="C:/project"
        onOpen={() => {}}
      />,
    );
    expect(container.querySelector(".changes-group-title")?.textContent).toBe(
      "冲突1",
    );
    // The conflicted file has no checkbox: staging cannot resolve a conflict.
    expect(screen.queryByLabelText("暂存 c.txt")).toBeNull();
    expect(screen.getByText("存在合并冲突，解决后才能提交")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("提交信息"), {
      target: { value: "try" },
    });
    expect(
      (screen.getByRole("button", { name: "提交" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("explains a missing commit identity and keeps the message", async () => {
    mocks.api.gitCommit.mockRejectedValueOnce(
      "Author identity unknown\n*** Please tell me who you are.",
    );
    render(
      <ChangesPanel
        git={{
          is_repo: true,
          branch: "main",
          files: [{ path: "a.txt", status: "A", sub_status: "." }],
          error: null,
        }}
        projectDir="C:/project"
        onOpen={() => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("提交信息"), {
      target: { value: "first" },
    });
    fireEvent.click(screen.getByRole("button", { name: "提交" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "git config --global user.name",
    );
    expect(
      (screen.getByLabelText("提交信息") as HTMLTextAreaElement).value,
    ).toBe("first");
  });

  it("names an empty commit instead of quoting git", () => {
    expect(
      describeGitError("On branch main\nnothing to commit, working tree clean"),
    ).toBe("没有已暂存的改动可提交");
    expect(describeGitError("some other failure")).toBe("some other failure");
  });

  it("edits a file and saves it with the snapshot it was opened with", async () => {
    mocks.api.readTextFile.mockResolvedValueOnce({
      path: "C:/project/demo.ts",
      text: "line1\r\nline2\r\n",
      utf8: true,
      truncated: false,
      total_bytes: 18,
    });
    const onSaved = vi.fn();
    const { container } = render(
      <PreviewPane
        request={{ path: "C:/project/demo.ts", requestId: 1 }}
        onSaved={onSaved}
      />,
    );
    await screen.findByText("line1");
    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    const editor = screen.getByLabelText("编辑文件内容") as HTMLTextAreaElement;
    expect(container.querySelector(".preview-editor")).not.toBeNull();
    // A textarea reports LF whatever the file uses.
    expect(editor.value).toBe("line1\nline2\n");
    expect(
      (screen.getByRole("button", { name: "保存" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    fireEvent.change(editor, { target: { value: "line1\nline2 edited\n" } });
    fireEvent.keyDown(editor, { key: "s", ctrlKey: true });
    await waitFor(() =>
      expect(mocks.api.writeTextFile).toHaveBeenCalledWith(
        "C:/project/demo.ts",
        "line1\nline2 edited\n",
        "line1\r\nline2\r\n",
      ),
    );
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("已保存")).toBeTruthy();

    // Leaving edit mode with nothing unsaved drops nothing.
    fireEvent.click(screen.getByRole("button", { name: "退出编辑" }));
    expect(screen.queryByLabelText("编辑文件内容")).toBeNull();
  });

  it("refuses to overwrite a file changed on disk and offers a reload", async () => {
    mocks.api.readTextFile.mockResolvedValue({
      path: "C:/project/demo.ts",
      text: "line a\n",
      utf8: true,
      truncated: false,
      total_bytes: 8,
    });
    render(
      <PreviewPane request={{ path: "C:/project/demo.ts", requestId: 1 }} />,
    );
    await screen.findByText("line a");
    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    fireEvent.change(screen.getByLabelText("编辑文件内容"), {
      target: { value: "line b\n" },
    });
    mocks.api.writeTextFile.mockRejectedValueOnce(
      "文件在打开后被外部修改，请重新打开再保存",
    );
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "外部修改",
    );
    // The draft stays to copy from until the user decides.
    expect(
      (screen.getByLabelText("编辑文件内容") as HTMLTextAreaElement).value,
    ).toBe("line b\n");

    fireEvent.click(
      screen.getByRole("button", { name: "重新加载（放弃修改）" }),
    );
    await waitFor(() =>
      expect(mocks.api.readTextFile).toHaveBeenCalledTimes(2),
    );
    await screen.findByText("line a");
    expect(screen.queryByLabelText("编辑文件内容")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not drop unsaved edits when another file is opened", async () => {
    mocks.api.readTextFile.mockImplementation(async (path: string) => ({
      path,
      text: `body of ${path}`,
      utf8: true,
      truncated: false,
      total_bytes: 10,
    }));
    const { rerender } = render(
      <PreviewPane request={{ path: "C:/project/a.ts", requestId: 1 }} />,
    );
    await screen.findByText("body of C:/project/a.ts");
    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    fireEvent.change(screen.getByLabelText("编辑文件内容"), {
      target: { value: "typed" },
    });

    // The second file waits: the edit stays on screen and nothing loads.
    rerender(
      <PreviewPane request={{ path: "C:/project/b.ts", requestId: 2 }} />,
    );
    expect(await screen.findByText(/有未保存的修改/)).toBeTruthy();
    expect(mocks.api.readTextFile).toHaveBeenCalledTimes(1);
    expect(
      (screen.getByLabelText("编辑文件内容") as HTMLTextAreaElement).value,
    ).toBe("typed");

    // Saving hands over to the file that was asked for.
    fireEvent.click(screen.getAllByRole("button", { name: "保存" })[0]);
    await screen.findByText("body of C:/project/b.ts");
    expect(mocks.api.writeTextFile).toHaveBeenCalledWith(
      "C:/project/a.ts",
      "typed",
      "body of C:/project/a.ts",
    );
  });

  it("gives up unsaved edits only on request", async () => {
    mocks.api.readTextFile.mockImplementation(async (path: string) => ({
      path,
      text: `body of ${path}`,
      utf8: true,
      truncated: false,
      total_bytes: 10,
    }));
    const { rerender } = render(
      <PreviewPane request={{ path: "C:/project/a.ts", requestId: 1 }} />,
    );
    await screen.findByText("body of C:/project/a.ts");
    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    fireEvent.change(screen.getByLabelText("编辑文件内容"), {
      target: { value: "typed" },
    });
    rerender(
      <PreviewPane request={{ path: "C:/project/b.ts", requestId: 2 }} />,
    );
    await screen.findByText(/有未保存的修改/);
    // The notice explains; the header's own button does the dropping.
    fireEvent.click(screen.getByRole("button", { name: "放弃修改" }));
    await screen.findByText("body of C:/project/b.ts");
    expect(mocks.api.writeTextFile).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("编辑文件内容")).toBeNull();
  });

  it("does not offer to edit a truncated or non-text file", async () => {
    mocks.api.readTextFile.mockResolvedValueOnce({
      path: "C:/project/big.log",
      text: "part",
      utf8: true,
      truncated: true,
      total_bytes: 999999,
    });
    const { unmount } = render(
      <PreviewPane request={{ path: "C:/project/big.log", requestId: 1 }} />,
    );
    await screen.findByText("part");
    expect(
      (screen.getByRole("button", { name: "编辑" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    unmount();

    mocks.api.readTextFile.mockResolvedValueOnce({
      path: "C:/project/data.bin",
      text: "\uFFFD\uFFFD",
      utf8: false,
      truncated: false,
      total_bytes: 2,
    });
    render(
      <PreviewPane request={{ path: "C:/project/data.bin", requestId: 1 }} />,
    );
    await screen.findByText("\uFFFD\uFFFD");
    expect(
      (screen.getByRole("button", { name: "编辑" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("keeps an open edit while the dock shows another tab", async () => {
    mocks.api.readTextFile.mockResolvedValue({
      path: "C:/project/demo.ts",
      text: "line one",
      utf8: true,
      truncated: false,
      total_bytes: 8,
    });
    const dockProps = {
      projectDir: "C:/project",
      sessionId: "s1",
      onTab: () => {},
      onReveal: () => {},
      previewRequest: { path: "C:/project/demo.ts", requestId: 1 },
      widgets: {},
    };
    const { container, rerender } = render(
      <Dock {...dockProps} tab="preview" />,
    );
    await screen.findByText("line one");
    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    fireEvent.change(screen.getByLabelText("编辑文件内容"), {
      target: { value: "typed" },
    });

    rerender(<Dock {...dockProps} tab="files" />);
    expect(container.querySelector(".dock-pane")?.hasAttribute("hidden")).toBe(
      true,
    );
    rerender(<Dock {...dockProps} tab="preview" />);
    expect(container.querySelector(".dock-pane")?.hasAttribute("hidden")).toBe(
      false,
    );
    expect(
      (screen.getByLabelText("编辑文件内容") as HTMLTextAreaElement).value,
    ).toBe("typed");
  });

  it("reloads git status when the dock switches project", async () => {
    mocks.api.gitStatus.mockImplementation(async (dir: string) =>
      dir === "C:/repo"
        ? {
            is_repo: true,
            branch: "main",
            files: [
              { path: "edit.txt", status: "M", sub_status: "." },
              { path: "notes.txt", status: "?", sub_status: null },
            ],
            error: null,
          }
        : { is_repo: false, branch: null, files: [], error: null },
    );
    const dockProps = {
      sessionId: "s1",
      onTab: () => {},
      onReveal: () => {},
      previewRequest: null,
      widgets: {},
    };
    const { rerender } = render(
      <Dock {...dockProps} projectDir="C:/repo" tab="files" />,
    );
    expect(await screen.findByText("2")).toBeTruthy();
    expect(document.querySelector(".dock-badge")?.textContent).toBe("2");
    rerender(<Dock {...dockProps} projectDir="C:/plain" tab="files" />);
    await waitFor(() =>
      expect(mocks.api.gitStatus).toHaveBeenCalledWith("C:/plain"),
    );
    expect(document.querySelector(".dock-badge")).toBeNull();
  });

  it("shows a plain empty state when the project is not a git repo", () => {
    render(
      <ChangesPanel
        git={{
          is_repo: false,
          branch: null,
          files: [],
          error:
            "fatal: not a git repository (or any of the parent directories): .git",
        }}
        projectDir="C:/plain"
        onOpen={() => {}}
      />,
    );
    expect(screen.getByText("不是 git 仓库")).toBeTruthy();
    expect(screen.queryByText(/fatal: not a git repository/)).toBeNull();
  });

  it("summarizes pi config files without showing secrets", async () => {
    expect(
      summarizePiConfig("models", {
        providers: {
          acme: { apiKey: "••••1234", models: [{ id: "a" }, { id: "b" }] },
          solo: {},
        },
      }),
    ).toEqual(["acme · 2 个模型", "solo"]);
    expect(summarizePiConfig("auth", { acme: { key: "••••1234" } })).toEqual([
      "已配置凭据：acme",
    ]);
    expect(
      summarizePiConfig("settings", {
        defaultProvider: "acme",
        theme: "system",
        nested: { a: 1 },
      }),
    ).toEqual(['defaultProvider = "acme"', 'theme = "system"']);
    expect(
      summarizePiConfig(
        "settings",
        Object.fromEntries(
          Array.from({ length: 10 }, (_, at) => [`k${at}`, at]),
        ),
      ),
    ).toEqual([
      ...Array.from({ length: 8 }, (_, at) => `k${at} = ${at}`),
      "…还有 2 项",
    ]);
    expect(summarizePiConfig("auth", null)).toEqual([]);

    mocks.api.readPiConfig.mockImplementation(async (kind: string) => ({
      kind,
      path: `C:/agents/lab/${kind}.json`,
      exists: kind !== "auth",
      value:
        kind === "models"
          ? {
              providers: {
                acme: { apiKey: "••••1234", models: [{ id: "a" }] },
              },
            }
          : { defaultProvider: "acme" },
    }));
    const onReveal = vi.fn();
    const { container } = render(
      <PiConfigCards projectDir="C:/project" onReveal={onReveal} />,
    );
    expect(await screen.findByText("acme · 1 个模型")).toBeTruthy();
    expect(container.querySelector(".pi-config-dir")?.textContent).toBe(
      "C:/agents/lab",
    );
    expect(mocks.api.readPiConfig).toHaveBeenCalledWith("models", "C:/project");
    // A file pi has not written yet has nothing to open.
    const authCard = container.querySelectorAll(".pi-config-card")[1];
    expect(authCard?.textContent).toContain("未创建");
    expect(
      (
        within(authCard as HTMLElement).getByRole("button", {
          name: "用默认程序打开",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(container.textContent).not.toContain("1234");

    fireEvent.click(screen.getAllByRole("button", { name: "在预览中打开" })[0]);
    expect(onReveal).toHaveBeenCalledWith("C:/agents/lab/models.json");
  });

  it("reads the running app's version for the settings label", async () => {
    appMocks.getVersion.mockResolvedValue("0.1.5");
    render(
      <SettingsDialog
        open
        settings={settings}
        settingsPath={null}
        piVersion={null}
        piUpdate={null}
        onCheckPiUpdates={() => {}}
        onApplyPiUpdate={() => {}}
        onChange={() => {}}
        onClose={() => {}}
      />,
    );
    expect(await screen.findByText("v0.1.5")).toBeTruthy();
  });

  it("toggles sidebar visibility with button and Ctrl+Backslash", async () => {
    mocks.api.getSettings.mockResolvedValue({
      ...settings,
      lastProject: "C:/project",
    });
    render(<App />);
    await screen.findByLabelText("消息");
    expect(document.querySelector(".sidebar")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "收起侧栏" }));
    expect(document.querySelector(".sidebar")).toBeNull();
    fireEvent.keyDown(window, { key: "\\", ctrlKey: true });
    expect(document.querySelector(".sidebar")).not.toBeNull();
  });

  it("keeps the composer inside the center column aligned with the transcript", async () => {
    mocks.api.getSettings.mockResolvedValue({
      ...settings,
      lastProject: "C:/project",
    });
    render(<App />);
    await screen.findByLabelText("消息");
    expect(document.querySelector(".body-main .composer")).not.toBeNull();
    expect(document.querySelector(".body > .dock")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "面板" }));
    expect(document.querySelector(".body > .dock")).not.toBeNull();
  });
});

describe("minimal workspace chrome", () => {
  it("omits instructional copy, cost strip, and duplicate open-session chrome at rest", async () => {
    mocks.api.getSettings.mockResolvedValue({
      ...settings,
      lastProject: "C:/project",
    });
    render(<App />);
    const input = (await screen.findByLabelText("消息")) as HTMLTextAreaElement;

    expect(input.placeholder).toBe("输入消息…");
    expect(document.querySelector(".workspace-header")).not.toBeNull();
    expect(document.querySelector(".toolbar")).toBeNull();
    expect(document.querySelector(".status-tokens")).toBeNull();
    expect(document.querySelector(".toolbar-cost")).toBeNull();
    expect(document.querySelector(".composer-hint")).toBeNull();
    expect(document.querySelector(".body > .dock")).toBeNull();
    expect(screen.queryByText("你的编程工作台")).toBeNull();
    expect(screen.queryByText("已打开")).toBeNull();
  });

  it("shows tool calls as a single quiet row without a duplicate badge", () => {
    const { container } = render(
      <Transcript
        busy={false}
        items={[
          {
            kind: "assistant",
            id: "a1",
            blocks: [
              {
                type: "toolCall",
                id: "t1",
                name: "read",
                arguments: { path: "src/main.rs" },
              },
            ],
            streaming: false,
          },
          {
            kind: "tool",
            id: "tool-1",
            toolCallId: "t1",
            name: "read",
            args: { path: "src/main.rs" },
            state: "ok",
            isError: false,
          },
        ]}
      />,
    );

    expect(container.querySelectorAll(".tool-card")).toHaveLength(1);
    expect(container.querySelectorAll(".tool-badge")).toHaveLength(0);
    expect(screen.queryByText("完成")).toBeNull();
  });

  it("opens only the focused split pane's model picker with the keyboard", async () => {
    mocks.api.getSettings.mockResolvedValue({
      ...settings,
      lastProject: "C:/project",
    });
    mocks.api.openSession.mockResolvedValueOnce(base).mockResolvedValueOnce({
      ...base,
      info: {
        ...base.info,
        id: "s2",
        label: "second",
        sessionPath: "C:/sessions/second.jsonl",
      },
    });
    render(<App />);
    fireEvent.click(
      await screen.findByRole("button", { name: "会话操作：original" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "在右侧分屏" }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll(".session-column")).toHaveLength(2),
    );

    fireEvent.keyDown(window, { key: "M", ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole("dialog", { name: "选择模型" });
    expect(screen.getAllByRole("dialog", { name: "选择模型" })).toHaveLength(1);
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "选择模型" })).toBeNull();
  });

  it("keeps the model shortcut from opening over another dialog", async () => {
    mocks.api.getSettings.mockResolvedValue({
      ...settings,
      lastProject: "C:/project",
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "设置" }));
    await screen.findByRole("dialog", { name: "设置" });
    fireEvent.keyDown(window, { key: "M", ctrlKey: true, shiftKey: true });
    expect(screen.queryByRole("dialog", { name: "选择模型" })).toBeNull();
  });

  it("does not reuse a session id as sibling React keys", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    mocks.api.getSettings.mockResolvedValue({
      ...settings,
      lastProject: "C:/project",
    });
    render(<App />);
    await screen.findByLabelText("消息");
    expect(consoleError.mock.calls.flat().join(" ")).not.toContain("same key");
  });

  it("shows an explicit empty state after session search completes", async () => {
    mocks.api.getSettings.mockResolvedValue({
      ...settings,
      lastProject: "C:/project",
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "搜索" }));
    fireEvent.change(
      await screen.findByPlaceholderText("搜索你的消息和 pi 的回答"),
      { target: { value: "no-such-session-content" } },
    );
    expect(await screen.findByText("没有找到匹配的会话")).toBeTruthy();
  });

  it("uses native buttons for file and change rows", async () => {
    const onOpen = vi.fn();
    const onPick = vi.fn();
    const { unmount } = render(
      <FileTree
        nodes={[
          {
            name: "Cargo.toml",
            path: "C:/project/Cargo.toml",
            is_dir: false,
          },
        ]}
        onOpen={onOpen}
        onPick={onPick}
      />,
    );
    const file = screen.getByRole("button", { name: "Cargo.toml" });
    fireEvent.click(file);
    expect(onPick).toHaveBeenCalledWith("C:/project/Cargo.toml");
    unmount();

    render(
      <ChangesPanel
        git={{
          is_repo: true,
          branch: "main",
          files: [{ path: "src/App.tsx", status: "M" }],
          error: null,
        }}
        projectDir="C:/project"
        onOpen={vi.fn()}
      />,
    );
    const change = document.querySelector(".change-open");
    expect(change?.tagName).toBe("BUTTON");
    fireEvent.click(change!);
    await waitFor(() =>
      expect(mocks.api.gitDiff).toHaveBeenCalledWith(
        "C:/project",
        "src/App.tsx",
        true,
      ),
    );
  });
});
