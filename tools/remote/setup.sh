#!/usr/bin/env bash
# Prepare an Ubuntu machine to cross-compile the Windows build of Pi Workbench.
# Idempotent: run it again after a failure or a toolchain bump.
#
#   RUSTC_VERSION=1.100.0 bash tools/remote/setup.sh
#
# The system packages clang, lld, llvm and nsis need sudo, so run this from a
# terminal (`ssh -t host`). Rust with the Windows target, cargo-xwin and
# Node.js are installed per user; see env.sh for where they go.
#
# Where rust-lang and crates.io are slow, point them at a mirror:
#   RUSTUP_DIST_SERVER=https://rsproxy.cn CARGO_SPARSE_INDEX=sparse+https://rsproxy.cn/index/
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=env.sh
source "$here/env.sh"

rust_version="${RUSTC_VERSION:-stable}"
target="${TARGET:-x86_64-pc-windows-msvc}"
node_major="${NODE_MAJOR:-22}"

log() { printf '\033[1;34m==> %s\033[0m\n' "$*"; }

# ---------- system packages: the LLVM tools the MSVC target links with, and NSIS ----------
missing=0
for tool in clang-cl lld-link llvm-lib llvm-rc makensis; do
  command -v "$tool" >/dev/null 2>&1 || missing=1
done
if [ "$missing" = 1 ]; then
  log "Installing clang, lld, llvm and nsis (system packages)"
  if ! sudo -v 2>/dev/null; then
    echo "This step needs sudo. Run this script from a terminal (ssh -t) so it can ask" >&2
    echo "for the password, or run it yourself:" >&2
    echo "  sudo apt-get update && sudo apt-get install -y clang lld llvm nsis" >&2
    exit 3
  fi
  # needrestart would ask for the password again to restart system services.
  sudo env NEEDRESTART_SUSPEND=1 DEBIAN_FRONTEND=noninteractive apt-get update -qq
  sudo env NEEDRESTART_SUSPEND=1 DEBIAN_FRONTEND=noninteractive \
    apt-get install -y --no-install-recommends clang lld llvm nsis
  for tool in clang-cl lld-link llvm-lib llvm-rc makensis; do
    command -v "$tool" >/dev/null 2>&1 || { echo "$tool is still missing after apt" >&2; exit 1; }
  done
fi

# ---------- Rust: the version the dev machine tests with, plus the target ----------
log "Rust $rust_version with target $target"
if ! command -v rustup >/dev/null 2>&1; then
  curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal \
    --default-toolchain "$rust_version" --target "$target"
else
  rustup toolchain install "$rust_version" --profile minimal --target "$target"
fi
rustup target add --toolchain "$rust_version" "$target"
mkdir -p "$toolchain"
echo "$rust_version" > "$toolchain/rust-toolchain"

# ---------- Node.js: the line the frontend is built with ----------
node_dir="$toolchain/node"
have_major=""
[ -x "$node_dir/bin/node" ] && have_major="$("$node_dir/bin/node" -p 'process.versions.node.split(".")[0]')"
if [ "$have_major" != "$node_major" ]; then
  log "Installing Node.js $node_major.x"
  version="$(curl -fsSL https://nodejs.org/dist/index.json | python3 -c \
    "import json, sys; print(next(v['version'] for v in json.load(sys.stdin) if v['version'].startswith('v$node_major.') and 'linux-x64' in v['files']))")"
  curl -fsSL "https://nodejs.org/dist/$version/node-$version-linux-x64.tar.xz" | tar -xJ -C "$toolchain"
  rm -rf "$node_dir"
  mv "$toolchain/node-$version-linux-x64" "$node_dir"
fi

# ---------- crates.io through a mirror, where the default is slow ----------
# rustup honours RUSTUP_DIST_SERVER by itself. CARGO_SPARSE_INDEX, e.g.
# sparse+https://rsproxy.cn/index/, replaces the crates.io source; written
# only when there is no cargo config yet, so an existing one is never edited.
if [ -n "${CARGO_SPARSE_INDEX:-}" ] && [ ! -f "$HOME/.cargo/config.toml" ]; then
  mkdir -p "$HOME/.cargo"
  printf '[source.crates-io]\nreplace-with = "mirror"\n\n[source.mirror]\nregistry = "%s"\n' \
    "$CARGO_SPARSE_INDEX" > "$HOME/.cargo/config.toml"
  log "crates.io is read through $CARGO_SPARSE_INDEX"
fi

# ---------- cargo-xwin: cargo with the Windows SDK and CRT set up ----------
if ! command -v cargo-xwin >/dev/null 2>&1; then
  log "Installing cargo-xwin"
  cargo install --locked cargo-xwin
fi

# ---------- summary, with the pinned toolchain picked up ----------
# shellcheck source=env.sh
source "$here/env.sh"
log "Ready"
echo "  rustc   $(rustc -V), target $target"
echo "  node    $(node -v), npm $(npm -v)"
echo "  cargo-xwin $(cargo xwin --version 2>/dev/null || echo '?')"
for tool in clang-cl lld-link llvm-lib llvm-rc makensis; do
  printf '  %-10s %s\n' "$tool" "$(command -v "$tool" || echo MISSING)"
done
