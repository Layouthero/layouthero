#!/bin/sh
# Builds every artifact that renderer/web tests need so none of them skips locally (N4):
# production wasm, native lh-adapter, and the test-only PF25 slowed wasm. Mirrors .github/workflows/ci.yml.
set -eu
cargo build --locked --release -p lh-adapter
cargo build --locked --profile encoders -p lh-encode-jpg -p lh-encode-avif --target wasm32-unknown-unknown
cargo build --locked --release -p lh-adapter --target wasm32-unknown-unknown --features perf-slowdown
mkdir -p target/pf25-slowdown
cp target/wasm32-unknown-unknown/release/lh_adapter.wasm target/pf25-slowdown/lh_adapter_slow.wasm
cargo build --locked --release -p lh-adapter --target wasm32-unknown-unknown
