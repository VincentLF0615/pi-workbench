import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "./App";
import { dialogMocks, mocks, setupTestHooks } from "./testing/harness";

setupTestHooks();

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
