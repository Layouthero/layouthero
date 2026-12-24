// D67: --out-dir must be honoured; the script used to always write docs/security.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SECURITY = join(ROOT, "docs/security");
const SCRIPT = join(ROOT, "scripts/se01/build-provenance.mts");

function fingerprint(dir: string): string {
  return readdirSync(dir)
    .sort()
    .map((name) => {
      const full = join(dir, name);
      const st = statSync(full);
      return `${name}:${st.mtimeMs}:${st.isFile() ? createHash("sha256").update(readFileSync(full)).digest("hex") : "dir"}`;
    })
    .join("\n");
}

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("SE01 build-provenance --out-dir", () => {
  for (const style of ["separate", "equals"] as const) {
    it(`writes to the given dir and leaves docs/security untouched (${style})`, () => {
      const out = join(mkdtempSync(join(tmpdir(), "lh-d67-")), "nested out");
      dirs.push(dirname(out));
      const before = fingerprint(SECURITY);
      const args = style === "separate" ? ["--out-dir", out] : [`--out-dir=${out}`];
      const run = spawnSync("node", [SCRIPT, ...args], { cwd: ROOT, encoding: "utf8" });
      expect(run.status, run.stderr).toBe(0);
      expect(existsSync(join(out, "provenance-register.json"))).toBe(true);
      expect(existsSync(join(out, "distribution-manifest.json"))).toBe(true);
      expect(fingerprint(SECURITY)).toBe(before);
    }, 60_000);
  }

  it("fails instead of silently defaulting when --out-dir has no value", () => {
    const before = fingerprint(SECURITY);
    const run = spawnSync("node", [SCRIPT, "--out-dir"], { cwd: ROOT, encoding: "utf8" });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("--out-dir requires a directory");
    expect(fingerprint(SECURITY)).toBe(before);
  }, 60_000);
});
