import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import type {
  PiBatch,
  SessionInfo,
  SessionSnapshot,
  Settings,
} from "../lib/types";

const dialogMocks = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: dialogMocks.open }));
const appMocks = vi.hoisted(() => ({ getVersion: vi.fn() }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: appMocks.getVersion }));
const externalMocks = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("../lib/external", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/external")>();
  return { ...actual, openExternal: externalMocks.open };
});

const notificationMocks = vi.hoisted(() => ({
  notifyTurnFinished: vi.fn(),
}));
vi.mock("../lib/notify", () => ({
  notifyTurnFinished: notificationMocks.notifyTurnFinished,
}));

const mocks = vi.hoisted(() => ({
  events: undefined as undefined | ((batch: PiBatch) => void),
  toasts: undefined as
    undefined | ((sessionId: string, message: string) => void),
  opened: undefined as undefined | ((info: SessionInfo) => void),
  updateStatus: undefined as
    undefined | ((status: import("../lib/types").PiUpdateStatus) => void),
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
vi.mock("../lib/api", () => ({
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
    handler: (status: import("../lib/types").PiUpdateStatus) => void,
  ) => {
    mocks.updateStatus = handler;
    return () => {
      mocks.updateStatus = undefined;
    };
  },
}));

export { appMocks, dialogMocks, externalMocks, mocks, notificationMocks };

export const base: SessionSnapshot = {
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
export const settings: Settings = {
  theme: "light",
  fontSize: 14,
  fontFamily: "",
  sidebarWidth: 300,
  openSessions: [],
  archivedSessions: [],
  lastProject: null,
  expandTools: false,
  logLevel: "info",
  minimizeToTray: false,
  autoUpdatePi: true,
  piSetups: [],
};

/** Registers the shared per-test mock reset and cleanup hooks. */
export function setupTestHooks() {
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
}
