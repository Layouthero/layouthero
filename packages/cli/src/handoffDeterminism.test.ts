// M4-05.01: same document -> byte-identical audit/export/bundle output. The only timestamp is in
// metadata.json, which the bundle manifest does not list.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cmdAudit, cmdBundle, cmdExport } from "./index";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(path.resolve(here, "../../.."), "docs/competitive/evidence/C3-05/fixture-document.json");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function capture(run: () => Promise<number>): Promise<{ code: number; out: string }> {
  const spy = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const code = await run();
    return { code, out: spy.mock.calls.map((c) => c.join(" ")).join("\n") };
  } finally {
    spy.mockRestore();
  }
}

afterEach(() => vi.restoreAllMocks());

describe("deterministic CLI output", () => {
  it("audit prints identical bytes twice and no timestamp", async () => {
    const a = await capture(() => cmdAudit([fixture]));
    await sleep(15);
    const b = await capture(() => cmdAudit([fixture]));
    expect(a.out.length).toBeGreaterThan(50);
    expect(b.out).toBe(a.out);
    expect(a.out).not.toContain("generatedAt");
  });

  // X.07: Tailwind is one of the targets, and a target that does not exist is an error, not HTML.
  it("export writes the Tailwind package and refuses an unknown target", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-tailwind-"));
    try {
      const out = path.join(dir, "tailwind");
      expect((await capture(() => cmdExport([fixture, "--target", "tailwind", "--out", out]))).code).not.toBe(1);
      expect(fs.readdirSync(out).sort()).toEqual(["MAPPING.md", "README.md", "index.html", "package.json", "tailwind.css"]);
      vi.spyOn(console, "error").mockImplementation(() => {});
      expect(await cmdExport([fixture, "--target", "svelte", "--out", path.join(dir, "none")])).toBe(1);
      expect(fs.existsSync(path.join(dir, "none"))).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("export prints identical bytes twice for html, react and tailwind", async () => {
    for (const target of ["html", "react", "tailwind"]) {
      const a = await capture(() => cmdExport([fixture, "--target", target]));
      await sleep(15);
      const b = await capture(() => cmdExport([fixture, "--target", target]));
      expect(b.out, target).toBe(a.out);
      expect(a.out).not.toContain("generatedAt");
    }
  });

  it("bundle manifest.json is byte-identical across runs; the timestamp is only in metadata.json", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-det-"));
    try {
      const run = async (name: string) => {
        const out = path.join(root, name);
        const requirements = path.join(root, "req.json");
        fs.writeFileSync(requirements, JSON.stringify([{ id: "REQ-1", requirement: "Render fixture frame", frameId: "n-1" }]));
        const png = path.join(root, "shot.png");
        fs.writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"));
        const { code } = await capture(() => cmdBundle([fixture, "--out", out, "--requirements", requirements, "--screenshot", `n-1=${png}`]));
        expect(code).toBe(0);
        return out;
      };
      const first = await run("a");
      await sleep(15);
      const second = await run("b");
      const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), "utf8");
      expect(read(second, "manifest.json")).toBe(read(first, "manifest.json"));
      expect(read(first, "manifest.json")).not.toContain("generatedAt");
      expect(JSON.parse(read(first, "metadata.json")).generatedAt).toMatch(/^\d{4}-/);
      const listed = (JSON.parse(read(first, "manifest.json")) as { files: Array<{ path: string }> }).files.map((f) => f.path);
      expect(listed).not.toContain("metadata.json");
      expect(read(second, "issues.json")).toBe(read(first, "issues.json"));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
