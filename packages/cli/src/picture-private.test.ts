// `layouthero picture` leaves private and confidential layers out, as `export` and `bundle` do.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION } from "@layouthero/core";
import { main } from "./index";
import { decodePng } from "./png";

vi.setConfig({ testTimeout: 60_000 });

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-picture-private-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const id = (value: string) => ({ value });
const layer = (name: string, kind: string, parent: string | null, [x, y, width, height]: number[], rgb: number[], more: Record<string, unknown> = {}) => ({
  id: id(name.toLowerCase()), kind, name, parent_id: parent ? id(parent) : null, children: [] as { value: string }[], visible: true, locked: false,
  layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
  paint: { kind: "solid", r: rgb[0], g: rgb[1], b: rgb[2], a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  geometry: { x, y, width, height, rotation: 0 }, ...more,
});
const WHITE = [255, 255, 255];
const RED = [200, 0, 0];
const BLUE = [0, 0, 200];

function design(): string {
  const file = path.join(dir, "design.json");
  const screen = { ...layer("Screen", "frame", null, [0, 0, 100, 40], WHITE), children: [id("card"), id("salaries")] };
  fs.writeFileSync(file, JSON.stringify({
    manifest: {
      format_version: FORMAT_VERSION, document_id: id("doc"), project_id: id("project"), title: "Shop",
      created_at: "2026-12-25T00:00:00.000Z", updated_at: "2026-12-25T00:00:00.000Z", active_branch: null, revision: 1,
      pages: [{
        id: id("home"), name: "Home", ordered_root_ids: [id("screen")],
        export_areas: [{ id: id("all"), name: "All", rect: { x: 0, y: 0, width: 100, height: 40 } }],
        nodes: [screen, layer("Card", "rect", "screen", [10, 10, 20, 20], RED), layer("Salaries", "rect", "screen", [60, 10, 20, 20], BLUE, { semantic_role: "confidential" })],
      }],
    },
    tokens: [],
    components: [],
  }));
  return file;
}

async function run(...args: string[]): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line) => void lines.push(String(line)));
  vi.spyOn(console, "error").mockImplementation((line) => void lines.push(String(line)));
  const code = await main(["picture", ...args]);
  return { code, out: lines.join("\n") };
}
const pixel = (file: string, x: number, y: number) => {
  const { width, rgba } = decodePng(fs.readFileSync(file));
  return Array.from(rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 3));
};

describe("layouthero picture and private layers", () => {
  it.each([["--layer", "Screen"], ["--area", "All"]])("leaves them out (%s %s) and names them", async (flag, value) => {
    const out = path.join(dir, "out.png");
    const result = await run(design(), flag, value, "--out", out);
    expect(result.code).toBe(0);
    expect(pixel(out, 20, 20)).toEqual(RED);
    expect(pixel(out, 70, 20)).toEqual(WHITE);
    expect(result.out).toContain('Left out 1 layer marked private or confidential: "Salaries"');
  });

  it("takes them with --include-private", async () => {
    const out = path.join(dir, "out.png");
    expect((await run(design(), "--layer", "Screen", "--include-private", "--out", out)).code).toBe(0);
    expect(pixel(out, 70, 20)).toEqual(BLUE);
  });

  it("refuses a chosen private layer in words, and writes no file", async () => {
    const out = path.join(dir, "out.png");
    const result = await run(design(), "--layer", "Salaries", "--out", out);
    expect(result.code).toBe(1);
    expect(result.out).toContain("Salaries is marked private or confidential. Add --include-private to write it.");
    expect(fs.existsSync(out)).toBe(false);
  });

  it("writes the rest of a choice that holds one", async () => {
    const out = path.join(dir, "out.png");
    const result = await run(design(), "--layer", "Card", "--layer", "Salaries", "--out", out);
    expect(result.code).toBe(0);
    expect([decodePng(fs.readFileSync(out)).width, decodePng(fs.readFileSync(out)).height]).toEqual([20, 20]);
    expect(result.out).toContain('"Salaries"');
  });

  it("holds no name, no id and no colour of them anywhere in the text of an SVG", async () => {
    for (const [at, more] of [[], ["--layer-ids"], ["--layer-ids", "--text-as-text"]].entries()) {
      const out = path.join(dir, `${at}.svg`);
      const result = await run(design(), "--layer", "Screen", "--out", out, ...more);
      expect(result.code, result.out).toBe(0);
      const svg = fs.readFileSync(out, "utf8");
      expect(svg).toContain("#c80000");
      expect(svg).not.toMatch(/salaries|#0000c8/i);
    }
    const out = path.join(dir, "private.svg");
    expect((await run(design(), "--layer", "Screen", "--include-private", "--layer-ids", "--out", out)).code).toBe(0);
    expect(fs.readFileSync(out, "utf8")).toMatch(/#0000c8/);
  });
});

