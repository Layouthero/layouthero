// A12: the browser run of M1-12 is a check that anybody may repeat. It must leave the committed evidence as it is,
// also when it fails. The script runs here in a copy of its folders without a build, so it ends at its first step.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../..");
const CARD = "docs/production-plan/evidence/M1-12";
const COMMITTED = '{ "ok": true }\n';
const made: string[] = [];
afterEach(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function run(env: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "layouthero-a12-"));
  made.push(root);
  const card = join(root, "repo", CARD), temp = join(root, "temp");
  mkdirSync(card, { recursive: true });
  mkdirSync(temp);
  copyFileSync(join(ROOT, CARD, "playwright.mjs"), join(card, "playwright.mjs"));
  writeFileSync(join(card, "playwright-report.json"), COMMITTED);
  let error = "";
  try {
    execFileSync(process.execPath, [join(card, "playwright.mjs")], { env: { PATH: process.env.PATH, TMPDIR: temp, ...env }, stdio: "pipe" });
  } catch (cause) {
    error = String((cause as { stderr: Buffer }).stderr);
  }
  expect(error).toContain("run pnpm --filter web run build first");
  return { committed: readFileSync(join(card, "playwright-report.json"), "utf8"), written: readdirSync(temp, { recursive: true }).map(String) };
}

describe("A12: the evidence of M1-12", () => {
  it("is not touched by a normal run; the report of that run is in the folder for temporary files", () => {
    const { committed, written } = run({});
    expect(committed).toBe(COMMITTED);
    expect(written).toContain(join("layouthero-m1-12-out", "playwright-report.json"));
  });

  it("is written on request, as in the CI job that uploads it", () => {
    expect(JSON.parse(run({ M1_12_WRITE: "1" }).committed)).toMatchObject({ ok: false });
    expect(readFileSync(join(ROOT, ".github/workflows/m1-12.yml"), "utf8")).toMatch(/^ {2}M1_12_WRITE: "1"/m);
  });
});
