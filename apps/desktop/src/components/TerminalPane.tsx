import { useEffect, useRef, useState } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";

import { api, onPtyDataReady, onPtyExitReady } from "../lib/api";

function themeFromCss(): ITheme {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string) =>
    style.getPropertyValue(name).trim() || undefined;
  const base: ITheme = {
    background: read("--term-bg"),
    foreground: read("--term-fg"),
    cursor: read("--term-cursor"),
    cursorAccent: read("--term-bg"),
    selectionBackground: read("--term-selection"),
  };
  return style.colorScheme === "dark" ? base : { ...base, ...LIGHT_ANSI };
}

/** GitHub Light Fusion; xterm's default ANSI colours assume a dark background. */
const LIGHT_ANSI: ITheme = {
  black: "#24292f",
  red: "#a0111f",
  green: "#024c1a",
  yellow: "#3f2200",
  blue: "#0349b4",
  magenta: "#622cbc",
  cyan: "#176b72",
  white: "#59636e",
  brightBlack: "#4f5863",
  brightRed: "#86061d",
  brightGreen: "#055d20",
  brightYellow: "#4e2c00",
  brightBlue: "#0f5fd0",
  brightMagenta: "#6f3fd0",
  brightCyan: "#216e7a",
  brightWhite: "#4f5863",
};

/** Interactive shell for the current project, kept alive while the dock is open. */
export function TerminalPane({
  projectDir,
  active,
}: {
  projectDir: string | null;
  active: boolean;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const idRef = useRef<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shell, setShell] = useState<string | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !projectDir) return;
    let disposed = false;
    let stopData = () => {};
    let stopExit = () => {};
    const pending: Array<{ id: string; data: string }> = [];
    const term = new Terminal({
      convertEol: true,
      fontFamily:
        getComputedStyle(document.documentElement)
          .getPropertyValue("--mono")
          .trim() || "Consolas, monospace",
      fontSize: 12.5,
      lineHeight: 1.25,
      cursorBlink: true,
      scrollback: 4000,
      theme: themeFromCss(),
    });
    const applyTheme = () => {
      term.options.theme = themeFromCss();
    };
    const themeObserver =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(applyTheme);
    themeObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    const darkQuery = window.matchMedia?.("(prefers-color-scheme: dark)");
    darkQuery?.addEventListener?.("change", applyTheme);
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    termRef.current = term;
    fitRef.current = fit;

    const start = async () => {
      try {
        stopData = await onPtyDataReady((payload) => {
          if (disposed) return;
          if (idRef.current === payload.id) term.write(payload.data);
          else if (!idRef.current) pending.push(payload);
        });
        stopExit = await onPtyExitReady((payload) => {
          if (disposed || payload.id !== idRef.current) return;
          term.writeln("\r\n[终端已退出]");
          idRef.current = null;
        });
        if (disposed) return;
        fit.fit();
        const opened = await api.ptyOpen(
          projectDir,
          term.cols || 80,
          term.rows || 24,
        );
        if (disposed) {
          await api.ptyClose(opened.id).catch(() => undefined);
          return;
        }
        idRef.current = opened.id;
        for (const chunk of pending) {
          if (chunk.id === opened.id) term.write(chunk.data);
        }
        pending.length = 0;
        setShell(opened.shell);
        setError(null);
        term.focus();
      } catch (cause) {
        if (!disposed) setError(String(cause));
      }
    };
    void start();

    const onData = term.onData((data) => {
      const id = idRef.current;
      if (id) void api.ptyWrite(id, data).catch(() => undefined);
    });

    const resize = () => {
      if (!fitRef.current || !termRef.current) return;
      try {
        fit.fit();
      } catch {
        return;
      }
      const id = idRef.current;
      if (id) {
        void api.ptyResize(id, term.cols, term.rows).catch(() => undefined);
      }
    };
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => resize());
    observer?.observe(host);

    return () => {
      disposed = true;
      stopData();
      stopExit();
      observer?.disconnect();
      themeObserver?.disconnect();
      darkQuery?.removeEventListener?.("change", applyTheme);
      onData.dispose();
      const id = idRef.current;
      idRef.current = null;
      if (id) void api.ptyClose(id).catch(() => undefined);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [projectDir]);

  useEffect(() => {
    if (!active) return;
    try {
      fitRef.current?.fit();
    } catch {
      // The pane may still be hidden with a zero size.
    }
    termRef.current?.focus();
  }, [active]);

  if (!projectDir) return <div className="dock-empty">请先打开一个项目</div>;

  return (
    <div className="terminal-pane">
      <div className="terminal-head">
        <span>{shell ?? "终端"}</span>
        <span className="terminal-cwd" title={projectDir}>
          {projectDir}
        </span>
      </div>
      {error && (
        <div className="dock-error" role="alert">
          {error}
        </div>
      )}
      <div className="terminal-host" ref={hostRef} />
    </div>
  );
}
