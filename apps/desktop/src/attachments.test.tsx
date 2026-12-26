import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MAX_IMAGE_BYTES, validateImages } from "./lib/images";
import { ComposerHarness, setupTestHooks } from "./testing/harness";

setupTestHooks();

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
