#!/usr/bin/env node
// SE13 — supply-chain verification protocol entry point.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const result = spawnSync(
  "pnpm",
  ["--filter", "@layouthero/quality", "exec", "vitest", "run", "--root", ROOT, join("scripts/se13/verify-supply-chain.test.ts")],
  { cwd: ROOT, stdio: "inherit" },
);
process.exit(result.status ?? 1);
