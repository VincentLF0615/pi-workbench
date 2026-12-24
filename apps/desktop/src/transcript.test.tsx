import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AssistantBlock, TranscriptItem } from "./lib/types";
import { extractTurns, Transcript } from "./components/Transcript";
import { setupTestHooks } from "./testing/harness";

setupTestHooks();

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

it("keeps a single conversation shell across repeated tab switches", () => {
  const host = document.createElement("div");
  host.className = "body-main";
  document.body.appendChild(host);
  const filled = [{ kind: "user" as const, id: "u1", text: "pong", images: 0 }];
  const { rerender } = render(
    <Transcript key="filled" sessionId="filled" items={filled} busy={false} />,
    { container: host },
  );
  // The 0.1.4 acceptance flow: keep swapping between a filled tab and an
  // empty one; React must take the previous conversation's DOM away each time.
  for (let round = 0; round < 7; round += 1) {
    rerender(
      <Transcript key="empty" sessionId="empty" items={[]} busy={false} />,
    );
    expect(host.querySelectorAll(".transcript-shell")).toHaveLength(1);
    expect(host.textContent).not.toContain("pong");
    rerender(
      <Transcript
        key="filled"
        sessionId="filled"
        items={filled}
        busy={false}
      />,
    );
    expect(host.querySelectorAll(".transcript-shell")).toHaveLength(1);
    expect(host.textContent).toContain("pong");
  }
  host.remove();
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
