#!/usr/bin/env node
// Copy the Rust wasm32 release artifact into apps/web/dist.
// dist/ is gitignored. The file is not a source asset.
// Vite dev and `vite build` read the cargo output directly; this script is the
// explicit copy for a static dist that was produced without that plugin step.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = path.resolve(webDir, "../..");
const source = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const destDir = path.join(webDir, "dist");
const dest = path.join(destDir, "lh_adapter.wasm");

if (!fs.existsSync(source)) {
  console.error(`Missing ${source}`);
  console.error(
    "Build it with: cargo build --locked --release -p lh-adapter --target wasm32-unknown-unknown",
  );
  process.exit(1);
}

fs.mkdirSync(destDir, { recursive: true });
fs.copyFileSync(source, dest);
const size = fs.statSync(dest).size;
console.log(`Copied ${source} -> ${dest} (${size} bytes)`);
