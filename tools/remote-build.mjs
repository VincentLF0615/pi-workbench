// Build the Windows app on another machine and bring the result back.
//
// The Rust build is the slow, hot part of a release. This hands it to an
// Ubuntu box on the LAN that cross-compiles the Windows target, instead of the
// dev machine. The working tree is sent as it stands, uncommitted changes
// included; the build runs over ssh; the artifacts come back here. Nothing is
// committed, pushed or stashed.
//
// usage:
//   node tools\remote-build.mjs --host user@box [--target triple]
//     [--debug] [--bundles nsis] [--verify] [--no-sync]
//   node tools\remote-build.mjs --host user@box --setup [--rsproxy]
//
//   --host      ssh destination; default $PI_WORKBENCH_BUILD_HOST
//   --target    default x86_64-pc-windows-msvc (what the dev machine tests)
//   --debug     debug build of the production frontend, no installer
//   --bundles   default nsis (an MSI needs WiX, which only runs on Windows)
//   --verify    run tools/verify-gui.mjs against the exe that came back
//   --no-sync   build the source already on the server
//   --setup     prepare the server: opens a terminal window for the sudo prompt
//   --rsproxy   with --setup: read rust-lang and crates.io through rsproxy.cn
//
// Artifacts land in %PI_WORKBENCH_REMOTE_DIR% (default E:\pi-workbench-remote)
// under <version>\<target>\<profile>. Windows only: needs OpenSSH, git, tar.
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  return at === -1 ? fallback : args[at + 1];
};
const flag = (name) => args.includes(name);

const host = option("--host", process.env.PI_WORKBENCH_BUILD_HOST);
if (!host) {
  console.error(
    "usage: node tools\\remote-build.mjs --host user@box [--target triple] [--debug] [--verify] [--setup]",
  );
  console.error("       or set PI_WORKBENCH_BUILD_HOST");
  process.exit(2);
}
const target = option("--target", "x86_64-pc-windows-msvc");
const profile = flag("--debug") ? "debug" : "release";
const bundles = option("--bundles", "nsis");
// On the server: the tools stay put, src is replaced on every sync.
const remoteTools = "~/pi-workbench-tools";
const remoteRoot = "~/pi-workbench";
const remoteSrc = `${remoteRoot}/src`;
const version = JSON.parse(
  readFileSync(
    join(repo, "apps", "desktop", "src-tauri", "tauri.conf.json"),
    "utf8",
  ),
).version;
const localOut = join(
  process.env.PI_WORKBENCH_REMOTE_DIR ?? "E:\\pi-workbench-remote",
  version,
  target,
  profile,
);
// Windows' own tar. Git's tar (MSYS) reads backslashes in a path as escapes
// when no MSYS shell converts the arguments first, so it is not used here.
const tarExe = join(
  process.env.SystemRoot ?? "C:\\Windows",
  "System32",
  "tar.exe",
);
const forward = (path) => path.replaceAll("\\", "/");
const quote = (text) => `'${text.replaceAll("'", "'\"'\"'")}'`;
const sshOptions = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10"];

function checked(result, what) {
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${what} failed (exit ${result.status})`);
  return result;
}
const remote = (command, options = {}) =>
  checked(
    spawnSync("ssh", [...sshOptions, host, command], {
      stdio: "inherit",
      ...options,
    }),
    `${command.slice(0, 60)} on ${host}`,
  );

// Run two processes joined by a pipe, and fail if either fails. The exit
// listeners are registered first: a process that ends early must not be missed.
async function piped(command, commandArgs, cwd, consumerCommand, consumerArgs) {
  const producer = spawn(command, commandArgs, {
    cwd,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const consumer = spawn(consumerCommand, consumerArgs, {
    stdio: ["pipe", "inherit", "inherit"],
  });
  const producerDone = once(producer, "close");
  const consumerDone = once(consumer, "close");
  // A consumer that dies must not leave the producer blocked on a closed pipe.
  consumer.on("close", () => producer.kill());
  await pipeline(producer.stdout, consumer.stdin).catch((error) => {
    if (error.code !== "ERR_STREAM_PREMATURE_CLOSE" && error.code !== "EPIPE")
      throw error;
  });
  const [producerCode] = await producerDone;
  const [consumerCode] = await consumerDone;
  if (producerCode !== 0) {
    throw new Error(
      `${command} ${commandArgs.join(" ")} failed (exit ${producerCode})`,
    );
  }
  if (consumerCode !== 0) {
    throw new Error(
      `${consumerCommand} ${consumerArgs.join(" ")} failed (exit ${consumerCode})`,
    );
  }
}
const send = (command, commandArgs, cwd, extractTo) =>
  piped(command, commandArgs, cwd, "ssh", [
    ...sshOptions,
    host,
    // The two clocks need not agree; timestamps a little ahead are harmless.
    `tar -x --warning=no-timestamp -C ${extractTo}`,
  ]);

// A directory on this machine, streamed to the server as a tar.
const sendDir = (dir, names, extractTo) =>
  send(tarExe, ["-C", forward(dir), "-cf", "-", ...names], repo, extractTo);

// The working tree as it stands, through a temporary index, then exported
// with autocrlf off: `git archive` otherwise converts as a checkout would and
// every file would arrive with CRLF. The Linux side gets the blobs as stored
// (LF). Only objects are written; no ref moves.
function snapshotTree() {
  const env = {
    ...process.env,
    GIT_INDEX_FILE: join(tmpdir(), `pi-workbench-index-${process.pid}`),
  };
  rmSync(env.GIT_INDEX_FILE, { force: true });
  const git = (options) =>
    checked(
      spawnSync("git", options, {
        cwd: repo,
        env,
        stdio: ["ignore", "pipe", "inherit"],
      }),
      `git ${options.at(-1)}`,
    )
      .stdout.toString()
      .trim();
  git(["read-tree", "HEAD"]);
  git([
    "-c",
    "core.safecrlf=false",
    "add",
    "-A",
    "--",
    ".",
    ":(exclude).zcode",
  ]);
  const tree = git(["write-tree"]);
  rmSync(env.GIT_INDEX_FILE, { force: true });
  return tree;
}

async function syncSource() {
  const tree = snapshotTree();
  console.log(`==> Sending the working tree (${tree.slice(0, 12)}) to ${host}`);
  remote(
    `mkdir -p ${remoteRoot} && rm -rf ${remoteSrc}.new && mkdir -p ${remoteSrc}.new`,
  );
  await send(
    "git",
    [
      "-c",
      "core.autocrlf=false",
      "-c",
      "core.eol=lf",
      "archive",
      "--format=tar",
      tree,
    ],
    repo,
    `${remoteSrc}.new`,
  );
  // vendor-pi is gitignored and made by a Windows script, so it travels along.
  const tauri = join(repo, "apps", "desktop", "src-tauri");
  if (
    !existsSync(join(tauri, "vendor-pi", "package", "dist", "bundle", "cli.js"))
  ) {
    throw new Error(
      "vendor-pi is missing here; run tools\\vendor-pi.ps1 first",
    );
  }
  await sendDir(
    tauri,
    ["vendor-pi"],
    `${remoteSrc}.new/apps/desktop/src-tauri`,
  );
  // Swap only once the new tree is complete.
  remote(`rm -rf ${remoteSrc} && mv ${remoteSrc}.new ${remoteSrc}`);
}

function buildOnServer() {
  const command = `TARGET=${target} PROFILE=${profile} BUNDLES=${bundles} bash ${remoteSrc}/tools/remote/build-windows.sh`;
  console.log(`==> Building on ${host}`);
  return new Promise((resolvePromise, reject) => {
    const child = spawn("ssh", [...sshOptions, host, command], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    let seen = "";
    child.stdout.on("data", (chunk) => {
      process.stdout.write(chunk);
      seen = (seen + chunk).slice(-65536);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`the build on ${host} failed (exit ${code})`));
        return;
      }
      // An installer's name has a space in it, so the path is the whole rest.
      const artifacts = [...seen.matchAll(/^ARTIFACT (\S+) (.+)$/gm)].map(
        (match) => ({
          kind: match[1],
          path: match[2].trim(),
        }),
      );
      if (!artifacts.some((item) => item.path.endsWith("/pi-workbench.exe"))) {
        reject(new Error("the build ended without naming pi-workbench.exe"));
        return;
      }
      resolvePromise(artifacts);
    });
  });
}

async function fetch(serverDir, relative, localDir) {
  mkdirSync(localDir, { recursive: true });
  await piped(
    "ssh",
    [
      ...sshOptions,
      host,
      `tar -C ${quote(serverDir)} -cf - ${relative.map(quote).join(" ")}`,
    ],
    repo,
    tarExe,
    ["-C", forward(localDir), "-xf", "-"],
  );
}

async function setup() {
  const rustc = spawnSync("rustc", ["-V"], { encoding: "utf8" });
  const rustVersion =
    rustc.status === 0 ? /\s(\d+\.\d+\.\d+)/.exec(rustc.stdout)?.[1] : null;
  console.log(`==> Sending the setup scripts to ${host}`);
  remote(`mkdir -p ${remoteTools}`);
  await sendDir(
    join(repo, "tools", "remote"),
    ["setup.sh", "env.sh"],
    remoteTools,
  );
  // On Linux, Tauri expects makensis from the system and fetches its NSIS
  // plugin from GitHub on every bundle, and it recreates the cache unless
  // NSIS.exe hashes as expected. This machine's cache holds both files for
  // the same CLI version: ship them, so the server never needs GitHub.
  const nsis = join(process.env.LOCALAPPDATA ?? "", "tauri", "NSIS");
  const cached = [
    "NSIS.exe",
    "Plugins/x86-unicode/additional/nsis_tauri_utils.dll",
  ];
  if (cached.every((file) => existsSync(join(nsis, file)))) {
    remote(
      `mkdir -p ${remoteTools}/tauri-cache && rm -rf ${remoteTools}/tauri-cache/NSIS`,
    );
    await sendDir(nsis, cached, `${remoteTools}/tauri-cache/NSIS`);
    remote(
      `mkdir -p ~/.cache/tauri && rm -rf ~/.cache/tauri/NSIS && mv ${remoteTools}/tauri-cache/NSIS ~/.cache/tauri/NSIS`,
    );
  } else {
    console.log(
      "    no local Tauri NSIS cache: bundle once on this machine, or the server cannot build an installer",
    );
  }
  // The script asks for the sudo password, which needs a terminal of its own:
  // a new console window carries the prompt, so the password never passes
  // through this process.
  console.log(
    "==> Opening a terminal window for the setup; enter the sudo password there",
  );
  const openSsh = "C:\\Windows\\System32\\OpenSSH\\ssh.exe";
  // Where rust-lang and crates.io crawl, --rsproxy reads them through rsproxy.cn.
  const mirror = flag("--rsproxy")
    ? "RUSTUP_DIST_SERVER=https://rsproxy.cn CARGO_SPARSE_INDEX=sparse+https://rsproxy.cn/index/ "
    : "";
  const remoteCommand =
    mirror +
    `RUSTC_VERSION=${rustVersion ?? "stable"} NODE_MAJOR=${process.versions.node.split(".")[0]} ` +
    `bash ${remoteTools}/setup.sh; code=$?; echo; echo setup finished with exit code $code; ` +
    "echo Press Enter to close this window...; read -r _; exit $code";
  checked(
    spawnSync(
      "cmd.exe",
      [
        "/c",
        "start",
        "Pi Workbench build server setup",
        "/wait",
        existsSync(openSsh) ? openSsh : "ssh",
        "-t",
        host,
        remoteCommand,
      ],
      { stdio: "inherit" },
    ),
    "opening the setup window",
  );
}

async function main() {
  if (flag("--setup")) {
    await setup();
    return;
  }
  if (!flag("--no-sync")) await syncSource();
  const artifacts = await buildOnServer();

  console.log(`==> Fetching into ${localOut}`);
  const serverOut = dirname(artifacts[0].path);
  const relative = (path) => path.slice(serverOut.length + 1);
  // One tar for everything that sits under the output directory.
  await fetch(
    serverOut,
    artifacts.map((item) => relative(item.path)),
    localOut,
  );
  const rustc = spawnSync(
    "ssh",
    [
      ...sshOptions,
      host,
      `bash -c ${quote(`source ${remoteTools}/env.sh && rustc -V`)}`,
    ],
    { encoding: "utf8" },
  );
  writeFileSync(
    join(localOut, "build-info.json"),
    `${JSON.stringify(
      {
        host,
        target,
        profile,
        version,
        builtAt: new Date().toISOString(),
        rustc: rustc.status === 0 ? rustc.stdout.trim() : null,
        artifacts: artifacts.map((item) => relative(item.path)),
      },
      null,
      2,
    )}\n`,
  );
  for (const item of artifacts)
    console.log(`    ${join(localOut, relative(item.path))}`);
  if (flag("--verify")) {
    console.log("==> Verifying the exe that came back");
    checked(
      spawnSync(
        process.execPath,
        [
          join(repo, "tools", "verify-gui.mjs"),
          join(localOut, "pi-workbench.exe"),
          join(localOut, "..", "..", "..", "verify"),
        ],
        { stdio: "inherit" },
      ),
      "verify-gui.mjs",
    );
  }
}

main().catch((error) => {
  console.error(`\nremote build: ${error.message}`);
  process.exit(1);
});
