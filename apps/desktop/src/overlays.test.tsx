import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import { mocks, renderBusyApp, setupTestHooks } from "./testing/harness";

setupTestHooks();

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
