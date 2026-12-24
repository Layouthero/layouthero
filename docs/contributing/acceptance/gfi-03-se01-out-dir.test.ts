// gfi-03 acceptance test. FAILS on the current tree and must pass once the issue is fixed.
// Needs the Rust toolchain from rust-toolchain.toml (the script runs `cargo tree --locked`).
// Run: pnpm --filter @layouthero/quality exec vitest run --root ../.. docs/contributing/acceptance/gfi-03-se01-out-dir.test.ts
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
const COMMITTED = ["docs/security/provenance-register.json", "docs/security/distribution-manifest.json"];

describe("gfi-03 build-provenance honours --out-dir", () => {
  it("writes both files to the requested directory and leaves docs/security untouched", () => {
    const before = COMMITTED.map((p) => readFileSync(join(ROOT, p), "utf8"));
    const out = mkdtempSync(join(tmpdir(), "lh-gfi03-"));
    const run = spawnSync("node", ["scripts/se01/build-provenance.mts", "--out-dir", out], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, PATH: `${join(homedir(), ".cargo/bin")}:${process.env.PATH ?? ""}` },
    });
    const after = COMMITTED.map((p) => readFileSync(join(ROOT, p), "utf8"));
    // Restore first so a failing run never leaves the committed register modified.
    COMMITTED.forEach((p, i) => writeFileSync(join(ROOT, p), before[i]!));
    expect(run.status, run.stderr).toBe(0);
    expect(existsSync(join(out, "provenance-register.json")), "provenance-register.json in --out-dir").toBe(true);
    expect(existsSync(join(out, "distribution-manifest.json")), "distribution-manifest.json in --out-dir").toBe(true);
    expect(after).toEqual(before);
  }, 180000);
});
