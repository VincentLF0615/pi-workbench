import { useEffect, useId, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { useDialogFocus } from "../../lib/useDialogFocus";
import type { PiSetup, PiUpdateStatus } from "../../lib/types";
import { PiConfigCards } from "./PiConfigCards";
import { PiSetupsEditor } from "./PiSetupsEditor";

function themeLabel(theme: string) {
  switch (theme) {
    case "system":
      return "跟随系统";
    case "light":
      return "亮色";
    case "parchment":
      return "羊皮纸";
    default:
      return "暗色";
  }
}

/** One-click font stacks for the settings dialog; `""` keeps the built-in. */
export const FONT_PRESETS = [
  {
    label: "推荐默认",
    value: "",
    hint: "内置 Inter + Segoe UI Variable + Noto Sans SC",
  },
  {
    label: "Windows 原生",
    value:
      '"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", sans-serif',
  },
  {
    label: "开源思源黑体",
    value:
      '"Inter Variable", "Inter", "Noto Sans SC", "Microsoft YaHei UI", sans-serif',
  },
  {
    label: "开源思源宋体",
    value: '"Noto Serif SC", "Source Han Serif SC", Georgia, serif',
  },
  {
    label: "等宽编程",
    value:
      '"JetBrains Mono", "Cascadia Mono", Consolas, "Noto Sans SC", "Microsoft YaHei UI", monospace',
  },
] as const;

/** Settings modal. */
export function SettingsDialog({
  open,
  settings,
  settingsPath,
  piVersion,
  piUpdate,
  onCheckPiUpdates,
  onApplyPiUpdate,
  onChange,
  onClose,
  configProjectDir = null,
  onReveal,
}: {
  open: boolean;
  settings: {
    theme: string;
    fontSize: number;
    fontFamily: string;
    sidebarWidth: number;
    dockWidth?: number;
    expandTools: boolean;
    logLevel: string;
    minimizeToTray: boolean;
    autoUpdatePi: boolean;
    piSetups?: PiSetup[];
  };
  settingsPath: string | null;
  piVersion?: string | null;
  piUpdate: PiUpdateStatus | null;
  onCheckPiUpdates: () => void;
  onApplyPiUpdate: () => void;
  onChange: (patch: Record<string, unknown>) => void;
  onClose: () => void;
  /** The active project: it decides which pi agent directory is shown. */
  configProjectDir?: string | null;
  /** Opens a file in the preview pane; omitted when no session is open. */
  onReveal?: (path: string) => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const { requestClose, onKeyDown } = useDialogFocus({
    open,
    onClose,
    dialogRef,
  });
  // The running app's own version, so the label never lags a release behind.
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void getVersion()
      .then((value) => {
        if (alive) setVersion(value);
      })
      .catch(() => {
        // Not running inside Tauri (preview, tests): the label is left out.
      });
    return () => {
      alive = false;
    };
  }, [open]);
  if (!open) return null;
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div
        ref={dialogRef}
        className="modal wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className="modal-title" id={titleId}>
          设置
        </div>
        <div className="modal-body settings-body">
          <div className="setting-row">
            <span className="setting-label">主题</span>
            <div className="setting-control theme-chips">
              {["system", "light", "parchment", "dark"].map((theme) => (
                <button
                  key={theme}
                  type="button"
                  className={`level-chip theme-chip ${settings.theme === theme ? "active" : ""}`}
                  aria-label={themeLabel(theme)}
                  aria-pressed={settings.theme === theme}
                  onClick={() => onChange({ theme })}
                >
                  <span
                    className={`theme-swatch swatch-${theme}`}
                    aria-hidden="true"
                  />
                  {themeLabel(theme)}
                </button>
              ))}
            </div>
          </div>

          <label className="setting-row">
            <span className="setting-label">字号</span>
            <div className="setting-control">
              <input
                type="range"
                className="range-input"
                min={11}
                max={20}
                step={1}
                value={settings.fontSize}
                onChange={(event) =>
                  onChange({ fontSize: Number(event.target.value) })
                }
              />
              <span className="setting-value">{settings.fontSize}px</span>
            </div>
          </label>

          <div className="setting-row font-setting">
            <span className="setting-label">字体</span>
            <div className="setting-control font-control">
              <div className="font-chips" role="group" aria-label="字体预设">
                {FONT_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className={`level-chip font-chip ${settings.fontFamily === preset.value ? "active" : ""}`}
                    aria-pressed={settings.fontFamily === preset.value}
                    title={
                      "hint" in preset && preset.hint
                        ? preset.hint
                        : preset.value
                    }
                    style={
                      preset.value ? { fontFamily: preset.value } : undefined
                    }
                    onClick={() => onChange({ fontFamily: preset.value })}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <input
                className="input"
                aria-label="自定义字体栈"
                placeholder="自定义字体"
                value={settings.fontFamily}
                onChange={(event) =>
                  onChange({ fontFamily: event.target.value })
                }
              />
            </div>
          </div>

          <label className="setting-row">
            <span className="setting-label">侧栏宽度</span>
            <div className="setting-control">
              <input
                type="range"
                className="range-input"
                min={220}
                max={480}
                step={10}
                value={settings.sidebarWidth}
                onChange={(event) =>
                  onChange({ sidebarWidth: Number(event.target.value) })
                }
              />
              <span className="setting-value">{settings.sidebarWidth}px</span>
            </div>
          </label>

          <label className="setting-row">
            <span className="setting-label">右侧面板宽度</span>
            <div className="setting-control">
              <input
                type="range"
                className="range-input"
                min={240}
                max={620}
                step={10}
                value={settings.dockWidth ?? 320}
                onChange={(event) =>
                  onChange({ dockWidth: Number(event.target.value) })
                }
              />
              <span className="setting-value">
                {settings.dockWidth ?? 320}px
              </span>
            </div>
          </label>

          <label className="setting-row">
            <span className="setting-label">默认展开工具详情</span>
            <div className="setting-control">
              <span className="toggle-switch">
                <input
                  type="checkbox"
                  checked={settings.expandTools}
                  onChange={(event) =>
                    onChange({ expandTools: event.target.checked })
                  }
                />
                <span className="toggle-track" aria-hidden="true" />
              </span>
            </div>
          </label>

          <label className="setting-row">
            <span className="setting-label">日志级别</span>
            <div className="setting-control">
              <select
                className="input"
                value={settings.logLevel}
                onChange={(event) => onChange({ logLevel: event.target.value })}
              >
                {["error", "warn", "info", "debug", "trace"].map((level) => (
                  <option key={level} value={level}>
                    {level}
                  </option>
                ))}
              </select>
            </div>
          </label>

          <label className="setting-row">
            <span className="setting-label">最小化到托盘</span>
            <div className="setting-control">
              <span className="toggle-switch">
                <input
                  type="checkbox"
                  checked={settings.minimizeToTray}
                  onChange={(event) =>
                    onChange({ minimizeToTray: event.target.checked })
                  }
                />
                <span className="toggle-track" aria-hidden="true" />
              </span>
            </div>
          </label>
          <label className="setting-row">
            <span className="setting-label">自动更新 Pi</span>
            <div className="setting-control">
              <span className="toggle-switch">
                <input
                  type="checkbox"
                  checked={settings.autoUpdatePi}
                  onChange={(event) =>
                    onChange({ autoUpdatePi: event.target.checked })
                  }
                />
                <span className="toggle-track" aria-hidden="true" />
              </span>
            </div>
          </label>
          <div className="setting-row">
            <span className="setting-label">Pi 更新</span>
            <div className="setting-control">
              <button
                type="button"
                className="btn"
                disabled={
                  piUpdate?.phase === "checking" ||
                  piUpdate?.phase === "downloading" ||
                  piUpdate?.phase === "installing"
                }
                onClick={
                  piUpdate?.updateAvailable ? onApplyPiUpdate : onCheckPiUpdates
                }
              >
                {piUpdate?.phase === "checking"
                  ? "正在检查…"
                  : piUpdate?.phase === "downloading"
                    ? "正在下载并验证…"
                    : piUpdate?.phase === "installing"
                      ? piUpdate.external
                        ? "正在运行 pi update…"
                        : "正在安装…"
                      : piUpdate?.updateAvailable
                        ? piUpdate.external
                          ? "运行 pi update 更新"
                          : "立即更新 Pi"
                        : "检查更新"}
              </button>
            </div>
          </div>
          <div className="setting-note pi-version-note">
            当前 Pi：
            {piUpdate?.currentVersion ?? piVersion ?? "未检测到"}
            {piUpdate?.source ? ` · 来源：${piUpdate.source}` : ""}
            {piUpdate?.latestVersion
              ? ` · npm 最新：${piUpdate.latestVersion}`
              : ""}
            {piUpdate?.updateAvailable
              ? " · 有可用更新"
              : piUpdate?.downloaded
                ? " · 已下载，新会话生效"
                : ""}
          </div>
          {piUpdate?.message && (
            <p className="setting-note" role="status">
              {piUpdate.message}
            </p>
          )}

          <PiConfigCards projectDir={configProjectDir} onReveal={onReveal} />

          <PiSetupsEditor
            setups={settings.piSetups ?? []}
            onChange={(piSetups) => onChange({ piSetups })}
          />

          <section
            className="about-brand"
            aria-label="关于 Pi Workbench"
            title={settingsPath ?? undefined}
          >
            <h3>
              Pi Workbench{" "}
              {version && <span className="about-version">v{version}</span>}
            </h3>
          </section>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn primary" onClick={requestClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
