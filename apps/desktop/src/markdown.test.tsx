import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Markdown, ThinkingBlockView } from "./components/Markdown";
import { externalMocks, setupTestHooks } from "./testing/harness";

setupTestHooks();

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
