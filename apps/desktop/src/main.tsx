import React from "react";
import ReactDOM from "react-dom/client";

import "@fontsource-variable/inter";
import App from "./App";
import "./App.css";
import "./workbench.css";
import "./polish.css";
import { invoke } from "@tauri-apps/api/core";

// Diagnostics for release builds, where the webview console is not reachable.
// Startup milestones and errors go to a bounded file (1 MiB, one previous
// generation kept by the backend).
const log = (message: string) => {
  void invoke("debug_log", { message }).catch(() => {
    // Diagnostics must never break the app.
  });
};

log("main.tsx: module start");

window.addEventListener("error", (event) => {
  log(`window error: ${event.message} @ ${event.filename}:${event.lineno}`);
});
window.addEventListener("unhandledrejection", (event) => {
  const reason =
    event.reason instanceof Error ? event.reason.message : String(event.reason);
  log(`unhandled rejection: ${reason}`);
});

const root = document.getElementById("root");
log(`main.tsx: root element ${root ? "found" : "MISSING"}`);

try {
  ReactDOM.createRoot(root as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
  log("main.tsx: render() called");
} catch (error) {
  log(`main.tsx: render threw ${String(error)}`);
  throw error;
}
