import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import App from "./App";
import {
  ChangesPanel,
  Dock,
  FileTree,
  PreviewPane,
  describeGitError,
} from "./components/Dock";
import { Markdown } from "./components/Markdown";
import {
  PiConfigCards,
  SettingsDialog,
  summarizePiConfig,
} from "./components/Panels";
import { Transcript } from "./components/Transcript";
import { parseDiffHunks } from "./lib/diffHunks";
import { normalizeStats } from "./lib/stats";
import {
  appMocks,
  base,
  dialogMocks,
  mocks,
  settings,
  setupTestHooks,
} from "./testing/harness";

setupTestHooks();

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
    await waitFor(() => {
      expect(
        screen.queryByText(/contents of C:\/project\/edit.txt/),
      ).toBeNull();
      expect(document.querySelector(".dock-badge")).toBeNull();
    });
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
