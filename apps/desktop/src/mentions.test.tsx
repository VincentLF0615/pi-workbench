import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Dock } from "./components/Dock";
import {
  activeFileMention,
  applyFileMention,
  filterMentionCandidates,
  formatMentionInsert,
} from "./lib/fileMention";
import { ComposerHarness, mocks, setupTestHooks } from "./testing/harness";

setupTestHooks();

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
