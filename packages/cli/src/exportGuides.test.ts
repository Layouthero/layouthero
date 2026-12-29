// V5-F08 meets V5-F14: guides and grids are no part of anything the command line or an agent hands over. Export rows of
// layers and areas, the whole export, the assets, one picture and the code exports give the same bytes with and
// without them, with the real engine.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORMAT_VERSION } from "@layouthero/core";
import { readZip } from "@layouthero/export";
import { buildMcpServeServer, main } from "./index";

vi.setConfig({ testTimeout: 120_000 });

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-export-guides-"));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const id = (value: string) => ({ value });
function layer(kind: string, name: string, parent: string | null, [x, y, width, height]: number[], rgb: number[], extra: Record<string, unknown> = {}) {
  return {
    id: id(name), kind, name, parent_id: parent ? id(parent) : null, children: [] as { value: string }[], visible: true, locked: false,
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
    paint: { kind: "solid", r: rgb[0], g: rgb[1], b: rgb[2], a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    geometry: { x, y, width, height, rotation: 0 },
    ...extra,
  };
}

const ROWS = [{}, { format: "jpg", suffix: "-j" }, { format: "svg" }, { format: "pdf" }, { format: "webp" }, { format: "avif" }];

/** A frame and an area with a row of every format and a preset; `helps` adds guides and every kind of grid. */
function design(helps: boolean, red = 200): string {
  const screen = layer("frame", "screen", null, [0, 0, 120, 80], [255, 255, 255], {
    export_settings: ROWS,
    ...(helps
      ? {
          guides: [{ id: id("g-frame"), axis: "y", position: 24, locked: true }],
          layout_grids: [
            { id: id("columns"), kind: "columns", count: 4, margin: 8, gutter: 8, visible: true },
            { id: id("rows"), kind: "rows", count: 3, margin: 8, gutter: 8, visible: true },
            { id: id("squares"), kind: "square", size: 16, visible: true },
          ],
          baseline_grid: { offset: 4, step: 8, visible: true },
        }
      : {}),
  });
  const box = layer("rect", "box", "screen", [16, 16, 40, 30], [red, 20, 30], { export_settings: [{}, { format: "svg" }] });
  screen.children = [box.id];
  const file = path.join(dir, helps ? "helped.json" : "plain.json");
  fs.writeFileSync(file, JSON.stringify({
    manifest: {
      format_version: FORMAT_VERSION, document_id: id("doc"), project_id: id("project"), title: "Shop",
      required_features: ["export.settings.1", ...(helps ? ["guides.1"] : [])],
      created_at: "2026-12-27T00:00:00.000Z", updated_at: "2026-12-27T00:00:00.000Z", active_branch: null, revision: 1,
      export_presets: [{ id: id("p1"), name: "Web", rows: [{}] }],
      pages: [{
        id: id("home"), name: "Home", ordered_root_ids: [screen.id], nodes: [screen, box],
        export_areas: [{ id: id("card"), name: "Card", rect: { x: -20, y: -20, width: 100, height: 90 }, export_settings: ROWS }],
        ...(helps ? { guides: [{ id: id("g-page"), axis: "x", position: -8, color: { r: 255, g: 0, b: 0, a: 255 } }] } : {}),
      }],
    },
    tokens: [],
    components: [],
  }));
  return file;
}

/** Every file below `root`, by name, as a hash; a ZIP by the files in it, which have no time of their own here. */
function written(root: string): Record<string, string> {
  const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  const out: Record<string, string> = {};
  const stat = fs.statSync(root);
  if (stat.isFile()) {
    const bytes = new Uint8Array(fs.readFileSync(root));
    if (!root.endsWith(".zip")) return { [path.basename(root)]: sha(bytes) };
    for (const entry of readZip(bytes)) out[entry.path] = sha(entry.bytes);
    return out;
  }
  for (const name of (fs.readdirSync(root, { recursive: true }) as string[]).sort()) {
    const full = path.join(root, name);
    if (fs.statSync(full).isFile()) out[name] = sha(new Uint8Array(fs.readFileSync(full)));
  }
  return out;
}

const TARGETS: Record<string, { args: (file: string, out: string) => string[]; out: string; files: number }> = {
  "export-all into a folder": { args: (file, out) => ["export-all", file, "--out", out], out: "all", files: 14 },
  "export-all into a ZIP": { args: (file, out) => ["export-all", file, "--out", out], out: "all.zip", files: 14 },
  "export-assets into a folder": { args: (file, out) => ["export-assets", file, "--out", out], out: "assets", files: 14 },
  "picture of a frame": { args: (file, out) => ["picture", file, "--out", out, "--layer", "screen"], out: "one.png", files: 1 },
  "picture of an area": { args: (file, out) => ["picture", file, "--out", out, "--area", "Card", "--format", "svg"], out: "one.svg", files: 1 },
  "export --target html": { args: (file, out) => ["export", file, "--target", "html", "--out", out], out: "html", files: 1 },
  "export --target react": { args: (file, out) => ["export", file, "--target", "react", "--out", out], out: "react", files: 1 },
  "export --target tailwind": { args: (file, out) => ["export", file, "--target", "tailwind", "--out", out], out: "tailwind", files: 1 },
};

describe("guides and grids in what the command line writes", () => {
  it.each(Object.entries(TARGETS))("%s is the same with and without them", async (_name, target) => {
    const made: Record<string, string>[] = [];
    for (const helps of [false, true]) {
      const out = path.join(dir, `${helps ? "helped" : "plain"}-${target.out}`);
      expect(await main(target.args(design(helps), out)), String(vi.mocked(console.error).mock.calls)).toBe(0);
      const files = written(out);
      // A picture alone and a code file are compared under one name.
      made.push(fs.statSync(out).isFile() && !out.endsWith(".zip") ? { file: Object.values(files)[0]! } : files);
    }
    expect(Object.keys(made[0]!).length).toBeGreaterThanOrEqual(target.files);
    expect(made[1]).toEqual(made[0]);
  });

  it("is seen to differ where a layer is drawn differently", async () => {
    const made = [];
    for (const red of [200, 60]) {
      const out = path.join(dir, `red-${red}`);
      expect(await main(["export-all", design(false, red), "--out", out])).toBe(0);
      made.push(written(out));
    }
    expect(made[1]).not.toEqual(made[0]);
  });

  it.each(["export_all", "export_assets"])("an agent gets the same from %s", async (tool) => {
    const answers: string[] = [];
    for (const helps of [false, true]) {
      const { server, close } = await buildMcpServeServer(design(helps));
      let answer: { result: { isError?: boolean; content: { type: string; text?: string; resource?: { blob: string } }[] } };
      try {
        await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }));
        answer = JSON.parse((await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: {} } })))!);
      } finally {
        close();
      }
      const result = answer.result;
      expect(result.isError ?? false, JSON.stringify(result).slice(0, 400)).toBe(false);
      const blob = result.content.find((item) => item.type === "resource")?.resource?.blob ?? "";
      const files = readZip(new Uint8Array(Buffer.from(blob, "base64")));
      answers.push(JSON.stringify([
        result.content.filter((item) => item.type === "text").map((item) => item.text),
        files.map((file) => [file.path, createHash("sha256").update(file.bytes).digest("hex")]),
      ]));
    }
    expect(answers[1]).toBe(answers[0]);
    expect(answers[0]!.length).toBeGreaterThan(100);
  });
});
