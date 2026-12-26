import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ExtensionDialogs } from "./components/Composer";
import { useSessions } from "./lib/store";
import { base, mocks, renderBusyApp, setupTestHooks } from "./testing/harness";

setupTestHooks();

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
