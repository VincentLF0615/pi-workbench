// End-to-end check of a built Pi Workbench on the real WebView2 runtime.
//
// Starts the given pi-workbench.exe against a throwaway git repository, an
// isolated pi agent directory and the offline mock Pi, drives it over the
// WebView2 debugging port (Chrome DevTools Protocol) and verifies what it did
// on disk: the Content Security Policy, git staging and commit, editing and
// saving in the preview, and the pi config cards. No model is called, and the
// user's own settings, sessions and pi installation are never touched.
//
// usage:
//   node tools\verify-gui.mjs <pi-workbench.exe> [scratchDir] [port]
// Build one first, e.g.:
//   npm run tauri build -- --debug --no-bundle
// env:
//   NO_RELOAD=1              skip the page reload (a reload is not a user flow;
//                            it is done by default only to watch the whole startup)
//   VERIFY_PI_EXECUTABLE=<path>  drive another pi instead of the offline mock,
//                            e.g. the one bundled in an unpacked installer
//
// Needs Node.js 22+ (for the built-in WebSocket) and git on PATH. Windows only.
// Exit code 0 when every check passes; results.json and screenshots land in
// <scratchDir>, by default %LOCALAPPDATA%\pi-workbench-test\verify-gui.
import { spawn, execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [exeArg, scratchArg, portArg] = process.argv.slice(2);
if (!exeArg) {
  writeSync(
    2,
    "usage: node tools\\verify-gui.mjs <pi-workbench.exe> [scratchDir] [port]\n",
  );
  process.exit(2);
}
const exe = resolve(exeArg);
const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..");
const mockPi = join(
  repo,
  "crates",
  "pi-rpc",
  "tests",
  "support",
  "mock-pi.cjs",
);
// Another pi can stand in for the mock, e.g. the one inside an installer.
const piExecutable = resolve(process.env.VERIFY_PI_EXECUTABLE ?? mockPi);
const scratch = resolve(
  scratchArg ??
    join(
      process.env.LOCALAPPDATA ?? process.env.TEMP,
      "pi-workbench-test",
      "verify-gui",
    ),
);
const project = join(scratch, "project");
const agent = join(scratch, "agent");
const data = join(scratch, "data");
const shots = join(scratch, "shots");
const port = Number(portArg ?? 9223);
const secret = "sk-live-SECRETVALUE-1234";

const results = [];
let problems = [];
let app;
const sleep = (ms) =>
  new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
const git = (...args) =>
  execFileSync("git", ["-C", project, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
const gitStatus = () => git("status", "--porcelain=v2");
const statusLine = (name) =>
  gitStatus()
    .split("\n")
    .find((line) => line.endsWith(name)) ?? "";
const fileText = (name) => readFileSync(join(project, name), "utf8");
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  // Synchronous: on Windows a pipe is flushed asynchronously, and process.exit
  // would cut the summary short.
  writeSync(
    1,
    `${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}\n`,
  );
}

// ---------- a fresh scratch area ----------
function prepareScratch() {
  // Only a directory this script made itself is wiped.
  const marker = join(scratch, ".verify-gui-scratch");
  if (
    existsSync(scratch) &&
    !existsSync(marker) &&
    readdirSync(scratch).length > 0
  ) {
    throw new Error(
      `${scratch} is not empty and was not made by this script; pass a new directory`,
    );
  }
  for (const dir of [project, agent, data, shots]) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(marker, "");
  const write = (name, text) => writeFileSync(join(project, name), text);
  git("init", "-q");
  git("config", "user.name", "verify");
  git("config", "user.email", "verify@example.com");
  git("config", "core.autocrlf", "false");
  // The mock Pi writes its session file into the project directory.
  write(".gitignore", "*.jsonl\n");
  write("base.txt", "base\n");
  write("staged.txt", "staged\n");
  write("edit.txt", "alpha\nbeta\n");
  write("crlf.txt", "one\r\ntwo\r\n");
  git("add", "-A");
  git("commit", "-q", "--no-gpg-sign", "-m", "initial");
  // One staged change, one unstaged change and one untracked file.
  write("staged.txt", "staged and changed\n");
  git("add", "staged.txt");
  write("edit.txt", "alpha\nbeta\nchanged\n");
  write("notes.txt", "notes\n");

  // Sample pi configuration, with secrets the cards must mask.
  const configs = {
    "models.json": {
      providers: {
        acme: {
          api: "openai-completions",
          apiKey: secret,
          baseUrl: "https://api.acme.test/v1",
          models: [{ id: "acme-1" }, { id: "acme-2" }],
        },
        // A provider without models, as pi itself requires one to be declared.
        solo: { baseUrl: "https://solo.test/v1", models: [] },
      },
    },
    "auth.json": { acme: { type: "api_key", key: "TOPSECRETKEY-9876" } },
    "settings.json": {
      defaultProvider: "acme",
      defaultModel: "acme/acme-1",
      theme: "dark",
    },
  };
  for (const [name, value] of Object.entries(configs)) {
    writeFileSync(join(agent, name), JSON.stringify(value));
  }
}

// ---------- Chrome DevTools Protocol over the built-in WebSocket ----------
function connect(url) {
  return new Promise((resolvePromise, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    const listeners = new Set();
    let seq = 0;
    const send = (method, params = {}) => {
      const id = ++seq;
      ws.send(JSON.stringify({ id, method, params }));
      return new Promise((res, rej) =>
        pending.set(id, { resolve: res, reject: rej }),
      );
    };
    ws.addEventListener("open", () =>
      resolvePromise({ send, on: (fn) => listeners.add(fn) }),
    );
    ws.addEventListener("error", () => reject(new Error("CDP socket failed")));
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      const waiter = pending.get(message.id);
      if (waiter) {
        pending.delete(message.id);
        if (message.error) waiter.reject(new Error(message.error.message));
        else waiter.resolve(message.result);
        return;
      }
      for (const listener of listeners) listener(message);
    });
  });
}

async function attach(app) {
  let target;
  for (let attempt = 0; attempt < 120 && !target; attempt += 1) {
    // The single-instance plugin makes a second launch hand its arguments to
    // the running app and exit at once.
    if (app.exitCode !== null) {
      throw new Error(
        `the app exited immediately (code ${app.exitCode}): is another Pi Workbench running?`,
      );
    }
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      target = list.find(
        (item) =>
          item.type === "page" && item.url.startsWith("http://tauri.localhost"),
      );
    } catch {
      // The webview is not listening yet.
    }
    if (!target) await sleep(500);
  }
  if (!target) {
    throw new Error(
      "no Tauri page on the debugging port; a plain `cargo build` binary loads the dev server instead of the bundled frontend",
    );
  }
  const { send, on } = await connect(target.webSocketDebuggerUrl);
  on((message) => {
    const record = (kind, text) => problems.push({ kind, text });
    if (message.method === "Runtime.exceptionThrown") {
      record(
        "exception",
        message.params.exceptionDetails.exception?.description ??
          message.params.exceptionDetails.text,
      );
    } else if (
      message.method === "Runtime.consoleAPICalled" &&
      ["error", "warning", "assert"].includes(message.params.type)
    ) {
      record(
        `console.${message.params.type}`,
        message.params.args
          .map((arg) => arg.value ?? arg.description ?? "")
          .join(" "),
      );
    } else if (
      message.method === "Log.entryAdded" &&
      ["error", "warning"].includes(message.params.entry.level)
    ) {
      record(
        `log.${message.params.entry.level}`,
        `${message.params.entry.source}: ${message.params.entry.text}`,
      );
    }
  });
  await Promise.all([
    send("Runtime.enable"),
    send("Log.enable"),
    send("Page.enable"),
  ]);
  const evaluate = async (expression) => {
    const reply = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (reply.exceptionDetails) {
      throw new Error(
        `page error: ${reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text}`,
      );
    }
    return reply.result.value;
  };
  const waitFor = async (expression, label, timeout = 15000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (await evaluate(expression)) return true;
      await sleep(120);
    }
    throw new Error(`timed out waiting for ${label}`);
  };
  const shot = async (name) => {
    const { data: png } = await send("Page.captureScreenshot", {
      format: "png",
    });
    writeFileSync(join(shots, `${name}.png`), Buffer.from(png, "base64"));
  };
  return { send, evaluate, waitFor, shot };
}

// ---------- small page helpers, run inside the app ----------
// They belong to one document and are defined again after a reload.
const pageHelpers = `
  window.__v = {
    click: (selector) => { const el = document.querySelector(selector); if (!el) return 'missing ' + selector; el.click(); return null; },
    setValue: (selector, value) => {
      const el = document.querySelector(selector);
      if (!el) return 'missing ' + selector;
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return null;
    },
    key: (selector, init) => {
      const el = document.querySelector(selector);
      if (!el) return 'missing ' + selector;
      el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
      return null;
    },
    reveal: (path) => window.dispatchEvent(new CustomEvent('pi-workbench:reveal', { detail: { path } })),
  };
`;
const clickText = (selector, text) =>
  `[...document.querySelectorAll(${JSON.stringify(selector)})].find((el) => el.textContent === ${JSON.stringify(text)})?.click()`;
const reveal = (path) => `window.__v.reveal(${JSON.stringify(path)})`;
const previewLine = (text) =>
  `document.querySelector('.preview-text')?.textContent === ${JSON.stringify(text)}`;
const isPolicyProblem = (item) =>
  /Content Security Policy|Refused/i.test(item.text);

// WM_CLOSE lets Tauri tear down the pi child processes itself; the process
// tree is only killed outright when it does not go.
async function stopApp() {
  const kill = (force) => {
    try {
      execFileSync(
        "taskkill",
        ["/PID", String(app.pid), ...(force ? ["/T", "/F"] : [])],
        {
          stdio: "ignore",
        },
      );
    } catch {
      // Already gone.
    }
  };
  kill(false);
  const deadline = Date.now() + 8000;
  while (app.exitCode === null && Date.now() < deadline) await sleep(200);
  kill(true);
}

async function main() {
  prepareScratch();
  let listening = false;
  try {
    await fetch(`http://127.0.0.1:${port}/json`);
    listening = true;
  } catch {
    // Nothing on the port: good.
  }
  if (listening)
    throw new Error(
      `port ${port} is already in use (an earlier run still open?)`,
    );

  const env = {
    ...process.env,
    PI_WORKBENCH_DATA_DIR: data,
    PI_CODING_AGENT_DIR: agent,
    PI_EXECUTABLE: piExecutable,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
  };
  app = spawn(exe, [project], { env, stdio: "ignore" });
  process.on("SIGINT", () => {
    try {
      execFileSync("taskkill", ["/PID", String(app.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } catch {
      // Already gone.
    }
    process.exit(130);
  });
  let page;
  try {
    try {
      page = await attach(app);
    } catch (error) {
      check(
        "the app shows its page on the debugging port",
        false,
        error.message,
      );
      return;
    }
    const { evaluate, waitFor, shot } = page;
    const started =
      "!!document.querySelector('button[aria-label=\"手动输入路径\"]')";
    // Let the first start settle before reloading into it.
    await waitFor(started, "the first start", 45000);
    await sleep(2500);
    if (process.env.NO_RELOAD !== "1") {
      // Reload with the listeners attached, so startup policy violations show.
      // A reload is not a user flow: the app comes back on its welcome page, so
      // the project is opened again through the sidebar's path input.
      await page.send("Page.reload");
      await waitFor(started, "the app to boot after the reload", 30000);
      await sleep(1200);
    }
    // The helpers belong to one document, so they are defined once it is final:
    // injected while the page is still loading, the loading document drops them.
    await evaluate(pageHelpers);
    await evaluate("window.__v.click('button[aria-label=\"手动输入路径\"]')");
    await waitFor(
      "!!document.querySelector('.sidebar-add input')",
      "the project path input",
    );
    await evaluate(
      `window.__v.setValue('.sidebar-add input', ${JSON.stringify(project)})`,
    );
    await evaluate("window.__v.key('.sidebar-add input', { key: 'Enter' })");
    await waitFor(
      "!!document.querySelector('.composer')",
      "the session to open",
      45000,
    );
    await sleep(1500);

    // ---------- content security policy ----------
    // Tauri delivers the policy as a response header, not as a meta tag.
    const policy = await evaluate(`(async () => {
      const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content ?? null;
      let header = null;
      try {
        header = (await fetch(location.href, { cache: 'no-store' })).headers.get('content-security-policy');
      } catch (error) { header = null; }
      return { meta, header };
    })()`);
    const csp = policy.meta ?? policy.header;
    check(
      "a Content Security Policy is served",
      !!csp,
      policy.meta ? "meta tag" : policy.header ? "response header" : "none",
    );
    check(
      "CSP allows the Tauri IPC origin",
      /connect-src[^;]*ipc:/.test(csp ?? "") &&
        /http:\/\/ipc\.localhost/.test(csp ?? ""),
    );
    check(
      "CSP has no unsafe-eval or wildcard",
      !/unsafe-eval|\*/.test(csp ?? ""),
    );
    check("object-src is none", /object-src 'none'/.test(csp ?? ""));
    const violations = () => problems.filter(isPolicyProblem);
    const others = () => problems.filter((item) => !isPolicyProblem(item));
    check(
      "no CSP violation during startup",
      violations().length === 0,
      violations()
        .map((item) => item.text)
        .join(" | "),
    );
    check(
      "no console error or exception during startup",
      others().length === 0,
      others()
        .map((item) => `${item.kind}: ${item.text}`)
        .join(" | "),
    );

    // IPC proves itself: settings and session state arrive through invoke.
    check(
      "IPC works under the CSP (session state loaded)",
      await evaluate(
        "!!document.querySelector('.composer textarea, .composer-input')",
      ),
    );
    const fonts = await evaluate(
      "({ loaded: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family), check: document.fonts.check('14px \"Inter Variable\"') })",
    );
    check(
      "the bundled font loads under the CSP",
      fonts.check && fonts.loaded.some((family) => /Inter/.test(family)),
      JSON.stringify(fonts),
    );
    const images = await evaluate(`(async () => {
      const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
      const load = (src) => new Promise((resolve) => { const img = new Image(); img.onload = () => resolve('loaded ' + img.naturalWidth); img.onerror = () => resolve('blocked'); img.src = src; });
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      return {
        data: await load('data:image/png;base64,' + png),
        blob: await load(URL.createObjectURL(new Blob([bytes], { type: 'image/png' }))),
      };
    })()`);
    check(
      "data: and blob: images load (pasted screenshots)",
      images.data.startsWith("loaded") && images.blob.startsWith("loaded"),
      JSON.stringify(images),
    );
    const remote = await evaluate(
      "new Promise((resolve) => { const img = new Image(); img.onload = () => resolve('loaded'); img.onerror = () => resolve('blocked'); img.src = 'https://example.com/nope.png'; })",
    );
    await sleep(300);
    const probe = problems.filter((item) =>
      /example\.com\/nope\.png/.test(item.text),
    );
    check(
      "a remote image is blocked by the CSP",
      remote === "blocked" && probe.length > 0,
      probe[0]?.text ?? "no policy report",
    );
    // The probe's own report is expected; drop it from the totals.
    problems = problems.filter(
      (item) => !/example\.com\/nope\.png/.test(item.text),
    );

    // ---------- git: stage, unstage, commit ----------
    await evaluate("window.__v.click('.dock-tab button[title=\"Git 改动\"]')");
    await waitFor(
      "document.querySelectorAll('.changes-group-title').length === 2",
      "the changes panel",
    );
    const titles = await evaluate(
      "[...document.querySelectorAll('.changes-group-title')].map((node) => node.textContent)",
    );
    check(
      "changes are split into staged and unstaged",
      JSON.stringify(titles) === JSON.stringify(["已暂存1", "未暂存2"]),
      JSON.stringify(titles),
    );

    await evaluate("window.__v.click('input[aria-label=\"暂存 notes.txt\"]')");
    await waitFor(
      "document.querySelector('.changes-notice, .changes-error') !== null || document.querySelector('.changes-group-title')?.textContent === '已暂存2'",
      "staging notes.txt",
    );
    await sleep(600);
    check(
      "checking a box stages the file on disk",
      statusLine("notes.txt").startsWith("1 A. "),
      gitStatus().replace(/\n/g, " | "),
    );

    await evaluate(
      "window.__v.click('input[aria-label=\"取消暂存 notes.txt\"]')",
    );
    await waitFor(
      "!document.querySelector('input[aria-label=\"取消暂存 notes.txt\"]')",
      "unstaging notes.txt",
    );
    await sleep(600);
    check(
      "unchecking unstages it again",
      statusLine("notes.txt").startsWith("? "),
      gitStatus().replace(/\n/g, " | "),
    );

    await evaluate(clickText(".changes-group-action", "全部暂存"));
    await waitFor(
      "document.querySelector('.changes-group-title')?.textContent === '已暂存3'",
      "staging everything",
    );
    await sleep(600);
    const stagedStatus = gitStatus().split("\n");
    check(
      "「全部暂存」 stages every remaining change",
      stagedStatus.length === 3 &&
        stagedStatus.every((line) => /^1 [MAD]\. /.test(line)),
      stagedStatus.map((line) => line.slice(0, 12)).join(" | "),
    );
    const stagedTitles = await evaluate(
      "[...document.querySelectorAll('.changes-group-title')].map((node) => node.textContent)",
    );
    check(
      "everything now sits in the staged group",
      JSON.stringify(stagedTitles) === JSON.stringify(["已暂存3"]),
      JSON.stringify(stagedTitles),
    );

    // A staged row shows the staged (--cached) diff.
    await evaluate(
      "[...document.querySelectorAll('.change-row')].find((row) => row.textContent.includes('edit.txt'))?.click()",
    );
    await waitFor(
      "document.querySelectorAll('.diff-view .diff-line').length > 0",
      "the staged diff",
    );
    const diffLines = await evaluate(
      "document.querySelectorAll('.diff-view .diff-line').length",
    );
    check(
      "clicking a staged row shows its staged diff",
      diffLines > 0,
      `${diffLines} diff lines`,
    );
    await shot("01-changes-staged");

    check(
      "commit is disabled without a message",
      (await evaluate(
        "document.querySelector('.changes-commit-row .btn.primary').disabled",
      )) === true,
    );
    await evaluate(
      "window.__v.setValue('.commit-input', '  verify: staged from the workbench  ')",
    );
    await sleep(200);
    await evaluate("window.__v.click('.changes-commit-row .btn.primary')");
    await waitFor(
      "document.querySelector('.changes-notice')?.textContent === '已提交'",
      "the commit notice",
    );
    check(
      "the commit lands in git with a trimmed message",
      git("log", "-1", "--format=%s") === "verify: staged from the workbench",
      git("log", "-1", "--format=%s"),
    );
    check("the worktree is clean after the commit", gitStatus() === "");
    check(
      "the commit box clears itself",
      (await evaluate("document.querySelector('.commit-input').value")) === "",
    );
    const groupsAfterCommit = await evaluate(
      "document.querySelectorAll('.changes-group').length",
    );
    check(
      "no group is left once everything is committed",
      groupsAfterCommit === 0,
      `${groupsAfterCommit} groups`,
    );
    check(
      "no error banner after the git flow",
      (await evaluate(
        "document.querySelector('.changes-error')?.textContent ?? null",
      )) === null,
    );

    // ---------- preview: edit and save ----------
    const openInPreview = async (name, firstLine) => {
      await evaluate(reveal(join(project, name)));
      await waitFor(previewLine(firstLine), `${name} in the preview`);
    };
    const clickPreview = (label) => evaluate(clickText(".preview-btn", label));
    const startEditing = async () => {
      await clickPreview("编辑");
      await waitFor(
        "!!document.querySelector('.preview-editor')",
        "the editor",
      );
    };
    const saveWithButton = async () => {
      await clickPreview("保存");
      await waitFor(
        "document.querySelector('.preview-saved')?.textContent === '已保存'",
        "the saved marker",
      );
    };

    await openInPreview("edit.txt", "alpha");
    check(
      "edit is offered for a plain text file",
      (await evaluate(
        "document.querySelector('.preview-btn')?.textContent",
      )) === "编辑",
    );
    await startEditing();
    const saveDisabled = await evaluate(
      "document.querySelector('.preview-btn.primary')?.disabled ?? document.querySelector('.preview-btn')?.disabled",
    );
    check("save is disabled until something changed", saveDisabled === true);
    await evaluate(
      "window.__v.setValue('.preview-editor', 'alpha\\nbeta\\ngamma\\n')",
    );
    await sleep(200);
    await evaluate(
      "window.__v.key('.preview-editor', { key: 's', ctrlKey: true })",
    );
    await waitFor(
      "document.querySelector('.preview-saved')?.textContent === '已保存'",
      "the saved marker",
    );
    const savedText = fileText("edit.txt");
    check(
      "Ctrl+S writes the draft to disk",
      savedText === "alpha\nbeta\ngamma\n",
      JSON.stringify(savedText),
    );
    check(
      "the draft is no longer dirty",
      (await evaluate("document.querySelector('.preview-dirty')")) === null,
    );
    await shot("02-preview-saved");

    // CRLF files keep their line endings.
    await openInPreview("crlf.txt", "one");
    await startEditing();
    await evaluate(
      "window.__v.setValue('.preview-editor', 'one\\ntwo\\nthree\\n')",
    );
    await sleep(200);
    await saveWithButton();
    const crlfText = fileText("crlf.txt");
    check(
      "a CRLF file stays CRLF after saving",
      crlfText === "one\r\ntwo\r\nthree\r\n",
      JSON.stringify(crlfText),
    );

    // A file changed on disk since it was opened is not overwritten.
    await openInPreview("edit.txt", "alpha");
    await startEditing();
    await evaluate(
      "window.__v.setValue('.preview-editor', 'alpha\\nbeta\\nwritten by the user\\n')",
    );
    await sleep(150);
    writeFileSync(
      join(project, "edit.txt"),
      "alpha\nbeta\nwritten by the agent\n",
    );
    await sleep(300);
    await clickPreview("保存");
    await waitFor(
      "document.querySelector('.preview-bar[role=\"alert\"]') !== null",
      "the conflict banner",
    );
    const alertText = await evaluate(
      "document.querySelector('.preview-bar[role=\"alert\"]').textContent",
    );
    check(
      "a conflicting save is refused and explained",
      alertText.includes("外部修改") && alertText.includes("重新加载"),
      alertText,
    );
    const agentText = fileText("edit.txt");
    check(
      "the version written by someone else stays on disk",
      agentText === "alpha\nbeta\nwritten by the agent\n",
      JSON.stringify(agentText),
    );
    check(
      "the draft is kept for the user to copy",
      (await evaluate("document.querySelector('.preview-editor').value")) ===
        "alpha\nbeta\nwritten by the user\n",
    );
    await shot("03-preview-conflict");
    await evaluate(
      "[...document.querySelectorAll('.preview-btn')].find((btn) => btn.textContent.includes('重新加载')).click()",
    );
    await waitFor(
      `${previewLine("alpha")} && !document.querySelector('.preview-editor')`,
      "the reload",
    );
    check(
      "reloading shows the file as it is on disk",
      (
        await evaluate("document.querySelector('.preview-lines').textContent")
      )?.includes("written by the agent"),
    );

    // Unsaved edits survive another tab, and hold up a request for another file.
    await startEditing();
    await evaluate(
      "window.__v.setValue('.preview-editor', 'unsaved typing\\n')",
    );
    await sleep(150);
    await evaluate("window.__v.click('.dock-tab button[title=\"项目文件\"]')");
    await sleep(400);
    check(
      "the editor is hidden, not unmounted, on another tab",
      await evaluate(
        "!!document.querySelector('.dock-pane[hidden] .preview-editor')",
      ),
    );
    await evaluate("window.__v.click('.dock-tab button[title=\"文件预览\"]')");
    await sleep(300);
    check(
      "the unsaved draft survives the tab round trip",
      (await evaluate("document.querySelector('.preview-editor')?.value")) ===
        "unsaved typing\n",
    );
    await evaluate(reveal(join(project, "crlf.txt")));
    await sleep(500);
    check(
      "another file waits while edits are unsaved",
      (
        await evaluate(
          "document.querySelector('.preview-bar[role=\"status\"]')?.textContent",
        )
      )?.includes("有未保存的修改"),
    );
    check(
      "the draft is still on screen",
      (await evaluate("document.querySelector('.preview-editor')?.value")) ===
        "unsaved typing\n",
    );
    await shot("04-preview-unsaved-guard");
    await clickPreview("放弃修改");
    await waitFor(
      "document.querySelector('.preview-path')?.textContent?.startsWith('crlf.txt')",
      "the queued file after discarding",
    );
    check(
      "giving up the draft opens the waiting file",
      await evaluate(previewLine("one")),
    );
    check(
      "discarding wrote nothing",
      fileText("edit.txt") === "alpha\nbeta\nwritten by the agent\n",
    );

    // The git panel sees the edits made in the preview.
    await evaluate("window.__v.click('.dock-tab button[title=\"Git 改动\"]')");
    await waitFor(
      "document.querySelectorAll('.change-path').length >= 2",
      "the edits in the git panel",
    );
    const changedRows = await evaluate(
      "[...document.querySelectorAll('.change-path')].map((node) => node.textContent)",
    );
    check(
      "the git panel lists the files edited in the preview",
      changedRows.includes("edit.txt") && changedRows.includes("crlf.txt"),
      JSON.stringify(changedRows),
    );

    // ---------- settings: pi config cards and version ----------
    await evaluate("document.querySelector('button[title=\"设置\"]')?.click()");
    await waitFor(
      "!!document.querySelector('.pi-config-dir')",
      "the config cards to load",
    );
    await sleep(500);
    await evaluate(
      "document.querySelector('.pi-config-card')?.scrollIntoView({ block: 'center' })",
    );
    await sleep(300);
    const cardState = await evaluate(`({
      names: [...document.querySelectorAll('.pi-config-name')].map((node) => node.textContent),
      dir: document.querySelector('.pi-config-dir')?.textContent ?? null,
      lines: [...document.querySelectorAll('.pi-config-lines')].map((node) => node.textContent),
      body: document.body.innerText,
      buttons: [...document.querySelectorAll('.pi-config-actions .btn')].map((node) => node.textContent),
      icon: document.querySelector('.about-brand img')?.naturalWidth ?? 0,
    })`);
    check(
      "all three config files get a card",
      JSON.stringify(cardState.names) ===
        JSON.stringify(["models.json", "auth.json", "settings.json"]),
      JSON.stringify(cardState.names),
    );
    check(
      "the cards show the active agent directory",
      cardState.dir === agent,
      String(cardState.dir),
    );
    const lines = cardState.lines.join("|");
    check(
      "models are counted per provider",
      lines.includes("acme · 2 个模型"),
      lines,
    );
    check(
      "auth lists providers, not credentials",
      lines.includes("已配置凭据：acme") && !lines.includes("type"),
      lines,
    );
    check(
      "settings show their scalar keys",
      lines.includes('defaultProvider = "acme"'),
      lines,
    );
    const leaked = ["SECRETVALUE", "TOPSECRETKEY", "sk-live"].filter((needle) =>
      cardState.body.includes(needle),
    );
    check(
      "no secret text appears in the settings window",
      leaked.length === 0,
      leaked.length ? `leaked: ${leaked.join(", ")}` : "none",
    );
    // Ask the backend directly, so masking is proven and not just "not shown".
    const masked = await evaluate(`(async () => {
      const call = window.__TAURI_INTERNALS__.invoke;
      const models = await call('read_pi_config', { kind: 'models', projectDir: null });
      const auth = await call('read_pi_config', { kind: 'auth', projectDir: null });
      return { key: models.value.providers.acme.apiKey, authKey: auth.value.acme.key, baseUrl: models.value.providers.acme.baseUrl };
    })()`);
    check(
      "the backend masks key-like values",
      masked.key === "••••1234" &&
        masked.authKey === "••••9876" &&
        masked.baseUrl === "https://api.acme.test/v1",
      JSON.stringify(masked),
    );
    const refused = await evaluate(
      "window.__TAURI_INTERNALS__.invoke('read_pi_config', { kind: 'trust', projectDir: null }).then(() => 'allowed', (error) => String(error))",
    );
    check(
      "files outside the whitelist are refused",
      refused !== "allowed",
      refused,
    );
    const stale = await evaluate(
      `window.__TAURI_INTERNALS__.invoke('write_text_file', { path: ${JSON.stringify(join(project, "edit.txt"))}, content: 'clobber', ifMatches: 'stale snapshot' }).then(() => 'written', (error) => String(error))`,
    );
    check(
      "the backend refuses a save over a stale snapshot",
      stale !== "written",
      stale,
    );
    check(
      "each card can be opened outside or in the preview",
      cardState.buttons.filter((label) => label === "在预览中打开").length ===
        3 &&
        cardState.buttons.includes("用默认程序打开") &&
        cardState.buttons.includes("在资源管理器中显示"),
      JSON.stringify(cardState.buttons),
    );
    const expected = JSON.parse(
      readFileSync(
        join(repo, "apps", "desktop", "src-tauri", "tauri.conf.json"),
        "utf8",
      ),
    ).version;
    const version = await evaluate(
      "window.__TAURI_INTERNALS__.invoke('plugin:app|version').then((value) => 'ok ' + value, (error) => 'error ' + error)",
    );
    await sleep(600);
    const label = await evaluate(
      "document.querySelector('.about-version')?.textContent ?? null",
    );
    check(
      "the version label follows the running app",
      label === `v${expected}` && version === `ok ${expected}`,
      `${label} (backend: ${version}, expected v${expected})`,
    );
    check(
      "the app icon loads under the CSP",
      cardState.icon > 0,
      String(cardState.icon),
    );
    await shot("05-settings-config-cards");
    await evaluate(
      "document.querySelector('.about-brand')?.scrollIntoView({ block: 'center' })",
    );
    await sleep(300);
    await shot("06-settings-about");
    await evaluate(clickText(".modal-actions .btn", "完成"));
    await waitFor("!document.querySelector('.modal')", "settings to close");

    // ---------- summary ----------
    await sleep(800);
    check(
      "no CSP violation in the whole run",
      violations().length === 0,
      violations()
        .map((item) => item.text)
        .join(" | "),
    );
    check(
      "no console error or exception in the whole run",
      others().length === 0,
      others()
        .map((item) => `${item.kind}: ${item.text}`)
        .join(" | "),
    );
  } catch (error) {
    // Leave a picture of where the run stopped.
    try {
      await page.shot("failure");
      writeSync(
        2,
        `PAGE TEXT: ${JSON.stringify(await page.evaluate("document.body.innerText.slice(0, 400)"))}\n`,
      );
    } catch {
      // The page is already gone.
    }
    check("the run reached its end", false, error.message);
  } finally {
    await stopApp();
  }
  writeFileSync(
    join(scratch, "results.json"),
    JSON.stringify({ exe, results, problems }, null, 2),
  );
  const failed = results.filter((result) => !result.ok);
  writeSync(
    1,
    `\n${results.length - failed.length}/${results.length} checks passed\n`,
  );
  process.exit(failed.length || results.length === 0 ? 1 : 0);
}

main().catch((error) => {
  writeSync(2, `VERIFY ERROR: ${error.stack ?? error}\n`);
  for (const item of problems) writeSync(2, `  [${item.kind}] ${item.text}\n`);
  process.exit(2);
});
