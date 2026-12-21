#!/usr/bin/env bash
# Cross-compile the Windows app on Linux. tools/remote-build.mjs copies the
# source tree here and runs this script over ssh, then fetches what it lists.
#
#   TARGET=x86_64-pc-windows-msvc PROFILE=release BUNDLES=nsis \
#     bash tools/remote/build-windows.sh
#
# Lines starting with ARTIFACT name the files worth fetching. MSI cannot be
# built here: WiX only runs on Windows.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=env.sh
source "$root/tools/remote/env.sh"

target="${TARGET:-x86_64-pc-windows-msvc}"
profile="${PROFILE:-release}"
runner=()
# The MSVC target needs the Windows CRT and SDK, which cargo-xwin provides.
case "$target" in *-msvc) runner=(--runner cargo-xwin) ;; esac

# Tauri's CLI asks the host for the Linux tray library through pkg-config
# whatever the target is; tools/remote/pkg-config answers it (see the file).
mkdir -p "$build_root/bin"
install -m 755 "$root/tools/remote/pkg-config" "$build_root/bin/pkg-config"
export PATH="$build_root/bin:$PATH"
# lld-link cannot read the PDBs of the MSVC libraries; they are of no use here.
triple="$(printf '%s' "$target" | tr 'a-z-' 'A-Z_')"
export "CARGO_TARGET_${triple}_RUSTFLAGS=-Clink-arg=/IGNORE:4099"

cd "$root/apps/desktop"
# node_modules cannot outlive the source tree, which is replaced on every
# sync; npm's cache makes the reinstall quick.
npm ci --no-audit --no-fund

if [ "$profile" = debug ]; then
  # The debug build of the production frontend: CSP and all, no installer.
  args=(build --target "$target" "${runner[@]}" --debug --no-bundle)
else
  args=(build --target "$target" "${runner[@]}" --bundles "${BUNDLES:-nsis}")
fi
npm run tauri -- "${args[@]}"

out="$CARGO_TARGET_DIR/$target/$profile"
echo "ARTIFACT exe $out/pi-workbench.exe"
[ -e "$out/pi_workbench_lib.dll" ] && echo "ARTIFACT exe $out/pi_workbench_lib.dll"
for installer in "$out"/bundle/nsis/*.exe "$out"/bundle/msi/*.msi; do
  if [ -e "$installer" ]; then echo "ARTIFACT installer $installer"; fi
done
