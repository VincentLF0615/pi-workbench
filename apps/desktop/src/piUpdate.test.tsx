import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import App from "./App";
import { mocks, settings, setupTestHooks } from "./testing/harness";

setupTestHooks();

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
