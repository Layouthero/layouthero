#!/usr/bin/env node
// SE14 — incident drill protocol entry point (synthetic sample leak).
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const result = spawnSync(
  "pnpm",
  ["--filter", "@layouthero/provider", "exec", "vitest", "run", "--root", ROOT, join("scripts/se14/incident-drill.test.ts")],
  { cwd: ROOT, stdio: "inherit" },
);
process.exit(result.status ?? 1);
