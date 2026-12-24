#!/usr/bin/env node
// SE12 — release artifact secret scan entry point.
// Runs the scanner (scripts/se12/scan-release.test.ts) through the workspace
// vitest so it uses the same module code as the unit tests.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const result = spawnSync(
  "pnpm",
  ["--filter", "@layouthero/secrets", "exec", "vitest", "run", "--root", ROOT, join("scripts/se12/scan-release.test.ts")],
  { cwd: ROOT, stdio: "inherit" },
);
process.exit(result.status ?? 1);
