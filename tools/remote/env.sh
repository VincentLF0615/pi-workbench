# Sourced by setup.sh and build-windows.sh: where the tools live on the build
# server. Everything user-level sits under two directories, so removing
# ~/pi-workbench-toolchain and ~/pi-workbench-build undoes the setup.
toolchain="${PI_WORKBENCH_TOOLCHAIN:-$HOME/pi-workbench-toolchain}"
build_root="${PI_WORKBENCH_BUILD_ROOT:-$HOME/pi-workbench-build}"

# The Rust version the dev machine tests with, pinned by setup.sh.
if [ -f "$toolchain/rust-toolchain" ]; then
  RUSTUP_TOOLCHAIN="$(cat "$toolchain/rust-toolchain")"
  export RUSTUP_TOOLCHAIN
fi
export PATH="$toolchain/node/bin:$HOME/.cargo/bin:$PATH"

# Compiled objects are kept between builds; the crate registry cache stays
# in ~/.cargo like any other Rust installation.
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$build_root/target}"
