import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import type { PiConfigFile, PiConfigKind } from "../../lib/types";
import { PI_CONFIG_FILES, summarizePiConfig } from "./piConfig";

/** Read-only cards for pi's own configuration files. */
export function PiConfigCards({
  projectDir,
  onReveal,
}: {
  projectDir?: string | null;
  /** Opens a file in the preview pane; omitted when no session is open. */
  onReveal?: (path: string) => void;
}) {
  // A string where a file should be is the error that kept it from loading.
  const [files, setFiles] = useState<
    Record<PiConfigKind, PiConfigFile | string | null>
  >({ models: null, auth: null, settings: null });
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setFiles({ models: null, auth: null, settings: null });
    void Promise.all(
      PI_CONFIG_FILES.map(({ kind }) =>
        api.readPiConfig(kind, projectDir).then(
          (file): [PiConfigKind, PiConfigFile | string] => [kind, file],
          (cause): [PiConfigKind, PiConfigFile | string] => [
            kind,
            cause instanceof Error ? cause.message : String(cause),
          ],
        ),
      ),
    ).then((entries) => {
      if (!alive) return;
      const byKind = Object.fromEntries(entries) as Partial<
        Record<PiConfigKind, PiConfigFile | string>
      >;
      setFiles({
        models: byKind.models ?? null,
        auth: byKind.auth ?? null,
        settings: byKind.settings ?? null,
      });
    });
    return () => {
      alive = false;
    };
  }, [projectDir]);

  const openWith = async (
    action: "openPath" | "revealItemInDir",
    path: string,
  ) => {
    setActionError(null);
    try {
      const opener = await import("@tauri-apps/plugin-opener");
      await opener[action](path);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  // Where pi keeps these files: the folder of whichever one was resolved.
  const anyPath = Object.values(files).find(
    (entry): entry is PiConfigFile => !!entry && typeof entry !== "string",
  )?.path;
  const directory = anyPath?.replace(/[\\/][^\\/]+$/, "") ?? null;
  const loading = !Object.values(files).some((entry) => entry !== null);

  return (
    <section className="setup-section" aria-label="Pi 配置文件">
      <div className="setting-row">
        <span className="setting-label">Pi 配置文件</span>
        {directory && (
          <span className="setting-control pi-config-dir" title={anyPath}>
            {directory}
          </span>
        )}
      </div>
      {loading && <div className="muted">正在读取…</div>}
      {PI_CONFIG_FILES.map(({ kind, name, description }) => {
        const entry = files[kind];
        const config = entry && typeof entry !== "string" ? entry : null;
        const failure = typeof entry === "string" ? entry : null;
        const lines = config ? summarizePiConfig(kind, config.value) : [];
        const state = failure
          ? "读取失败"
          : !config
            ? "读取中…"
            : !config.exists
              ? "未创建"
              : lines.length
                ? `${lines.length} 项`
                : "空";
        return (
          <div
            className={`pi-config-card ${failure ? "failed" : ""}`}
            key={kind}
          >
            <div className="pi-config-card-head">
              <span className="pi-config-name" title={description}>
                {name}
              </span>
              <span className="pi-config-state">{state}</span>
            </div>
            {failure ? (
              <div className="row-error" role="alert">
                {failure}
              </div>
            ) : config?.exists && lines.length ? (
              <details className="pi-config-details">
                <summary>摘要</summary>
                <ul className="pi-config-lines">
                  {lines.map((line) => (
                    <li key={line}>
                      <code>{line}</code>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            {config && (
              <div className="pi-config-actions">
                <button
                  type="button"
                  className="btn ghost"
                  aria-label="用默认程序打开"
                  disabled={!config.exists}
                  onClick={() => void openWith("openPath", config.path)}
                >
                  打开
                </button>
                <button
                  type="button"
                  className="btn ghost"
                  aria-label="在资源管理器中显示"
                  disabled={!config.exists}
                  onClick={() => void openWith("revealItemInDir", config.path)}
                >
                  目录
                </button>
                {onReveal && (
                  <button
                    type="button"
                    className="btn ghost"
                    aria-label="在预览中打开"
                    disabled={!config.exists}
                    onClick={() => onReveal(config.path)}
                  >
                    预览
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
      {actionError && (
        <div className="row-error" role="alert">
          {actionError}
        </div>
      )}
    </section>
  );
}
