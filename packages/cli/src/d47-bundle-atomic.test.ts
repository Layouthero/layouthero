// D47: bundle must stage in a sibling temp dir and swap atomically; a mid-run
// failure over an existing bundle must leave that bundle intact (no stale manifest).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cmdBundle } from "./index";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.resolve(here, "../../..", "docs/competitive/evidence/C3-05/fixture-document.json");
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

let tmp: string;
let req: string;
let shot: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-d47-"));
  req = path.join(tmp, "req.json");
  fs.writeFileSync(req, JSON.stringify([{ id: "REQ-1", frameId: "n-1" }]));
  shot = path.join(tmp, "n-1.png");
  fs.writeFileSync(shot, PNG_1X1);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(tmp, { recursive: true, force: true });
});

function snapshotDir(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else out[path.relative(dir, full)] = fs.readFileSync(full).toString("base64");
    }
  };
  walk(dir);
  return out;
}

describe("D47 atomic bundle", () => {
  it("leaves the old bundle byte-identical and no temp dir when the run fails mid-write", async () => {
    const out = path.join(tmp, "bundle");
    const ok = await cmdBundle([fixture, "--out", out, "--requirements", req, "--screenshot", `n-1=${shot}`]);
    expect(ok).toBe(0);
    const before = snapshotDir(out);
    expect(before["manifest.json"]).toBeDefined();

    // A different document, so a partial in-place overwrite would be visible.
    const doc = JSON.parse(fs.readFileSync(fixture, "utf8"));
    doc.manifest.revision = 99;
    for (const page of doc.manifest.pages) for (const n of page.nodes) n.paint = { kind: "solid", r: 200, g: 10, b: 10, a: 255 };
    const changed = path.join(tmp, "changed.json");
    fs.writeFileSync(changed, JSON.stringify(doc));

    // Failure injected after source files are already written: screenshot vanishes.
    const gone = path.join(tmp, "gone.png");
    const code = await cmdBundle([changed, "--out", out, "--requirements", req, "--screenshot", `n-1=${gone}`]);
    expect(code).toBe(1);

    expect(snapshotDir(out)).toEqual(before);
    expect(fs.readdirSync(tmp).filter((n) => n.includes(".lh-tmp-"))).toEqual([]);
  });

  it("a failed first run creates no output dir and no temp dir", async () => {
    const out = path.join(tmp, "fresh");
    const code = await cmdBundle([fixture, "--out", out, "--requirements", req, "--screenshot", `n-1=${path.join(tmp, "gone.png")}`]);
    expect(code).toBe(1);
    expect(fs.existsSync(out)).toBe(false);
    expect(fs.readdirSync(tmp).filter((n) => n.includes(".lh-tmp-"))).toEqual([]);
  });

  it("a successful rerun replaces the bundle completely (no stale files) and leaves no temp/backup dir", async () => {
    const out = path.join(tmp, "bundle");
    await cmdBundle([fixture, "--out", out, "--requirements", req, "--screenshot", `n-1=${shot}`]);
    fs.writeFileSync(path.join(out, "stale-extra.txt"), "x");
    const code = await cmdBundle([fixture, "--out", out, "--requirements", req, "--screenshot", `n-1=${shot}`]);
    expect(code).toBe(0);
    expect(fs.existsSync(path.join(out, "stale-extra.txt"))).toBe(false);
    expect(fs.existsSync(path.join(out, "manifest.json"))).toBe(true);
    expect(fs.readdirSync(tmp).filter((n) => n.includes(".lh-"))).toEqual([]);
  });

  it("refuses to replace a non-empty directory that is not a previous bundle", async () => {
    const out = path.join(tmp, "precious");
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(out, "notes.txt"), "keep me");
    const code = await cmdBundle([fixture, "--out", out, "--requirements", req, "--screenshot", `n-1=${shot}`]);
    expect(code).toBe(1);
    expect(fs.readFileSync(path.join(out, "notes.txt"), "utf8")).toBe("keep me");
  });
});
