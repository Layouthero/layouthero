#!/usr/bin/env node
// SE12 — release secrets gate entry point (publication stage).
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const result = spawnSync(
  "pnpm",
  ["--filter", "@layouthero/platform", "exec", "vitest", "run", "--root", ROOT, join("scripts/se12/release-gate.test.ts")],
  { cwd: ROOT, stdio: "inherit" },
);
process.exit(result.status ?? 1);
