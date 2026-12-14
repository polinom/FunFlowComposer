#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if command -v rustup >/dev/null; then export PATH="$(dirname "$(rustup which rustc)"):$PATH"; fi
export CARGO_TARGET_DIR="$PWD/build/target"
cargo test --manifest-path velvet/Cargo.toml --locked
cargo rustc --manifest-path velvet/Cargo.toml --locked --release --target wasm32-wasip1 -- \
  -C link-arg=--export-table -C link-arg=--growable-table -C link-arg=--export=clap_entry -C link-arg=--export=malloc
mkdir -p build/velvet.wclap
cp build/target/wasm32-wasip1/release/velvet.wasm build/velvet.wclap/module.wasm
node verify.mjs build/velvet.wclap/module.wasm
python3 pack-wclap.py build/velvet.wclap
