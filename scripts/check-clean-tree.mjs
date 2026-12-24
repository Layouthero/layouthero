#!/usr/bin/env node
// Guard: a normal test run must not change git-tracked (or add untracked) files under docs/.
// Run after `pnpm test` and `pnpm run test:scripts`. Evidence is regenerated only on request,
// with the per-card *_WRITE=1 variables listed in docs/testing-evidence.md.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const paths = process.argv.slice(2);
const scope = paths.length > 0 ? paths : ["docs"];
const out = execFileSync("git", ["status", "--porcelain", "--", ...scope], { cwd: root, encoding: "utf8" });

if (out.trim() === "") {
  console.log(`check-clean-tree: ok (${scope.join(", ")} clean)`);
} else {
  console.error(`check-clean-tree: FAIL — the test run changed files under ${scope.join(", ")}:\n${out}`);
  console.error(
    "Gate the writer behind its <CARD>_WRITE=1 env var (temp dir otherwise); see docs/testing-evidence.md.",
  );
  process.exit(1);
}
