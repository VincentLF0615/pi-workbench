import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FONT_PRESETS, SettingsDialog } from "./components/Panels";
import { settings, setupTestHooks } from "./testing/harness";

setupTestHooks();

describe("font presets", () => {
  function renderSettings(
    fontFamily: string,
    onChange: (patch: Record<string, unknown>) => void,
  ) {
    render(
      <SettingsDialog
        open
        settings={{ ...settings, fontFamily }}
        settingsPath={null}
        piUpdate={null}
        onCheckPiUpdates={() => {}}
        onApplyPiUpdate={() => {}}
        onChange={onChange}
        onClose={() => {}}
      />,
    );
  }

  it("fills the font stack from a one-click chip", () => {
    const onChange = vi.fn();
    renderSettings("", onChange);
    fireEvent.click(screen.getByRole("button", { name: "Windows 原生" }));
    expect(onChange).toHaveBeenCalledWith({
      fontFamily: FONT_PRESETS[1].value,
    });
    fireEvent.click(screen.getByRole("button", { name: "推荐默认" }));
    expect(onChange).toHaveBeenLastCalledWith({ fontFamily: "" });
  });

  it("marks the active preset and still accepts a custom stack", () => {
    const onChange = vi.fn();
    renderSettings(FONT_PRESETS[4].value, onChange);
    expect(
      screen
        .getByRole("button", { name: "等宽编程" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    const input = screen.getByLabelText("自定义字体栈");
    fireEvent.change(input, { target: { value: '"Georgia", serif' } });
    expect(onChange).toHaveBeenCalledWith({ fontFamily: '"Georgia", serif' });
  });
});
