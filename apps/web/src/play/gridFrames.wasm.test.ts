/**
 * @vitest-environment node
 *
 * A frame with a column grid or a baseline grid is drawn in an exported picture and in Play, from the real
 * engine. The grid itself helps the person who draws and is in neither.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { exportAreasToPng } from "../export/exportAreas.ts";
import { decodePng } from "../export/png.test.util.ts";
import { rasterizeFrame } from "./framePreview.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

const GREY = [90, 90, 90, 255];
const rect = { x: 0, y: 0, width: 100, height: 80 };

function documentWith(grid: Partial<Node>): Document {
  const frame: Node = {
    id: parseId("box"), kind: "frame", name: "Box", parent_id: null, children: [], visible: true, locked: false,
    geometry: { ...rect, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000],
    paint: { kind: "solid", r: 90, g: 90, b: 90, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...grid,
  };
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "Grids", created_at: "0", updated_at: "0",
      pages: [{ id: parseId("page"), name: "Page 1", nodes: [frame], ordered_root_ids: [frame.id], export_areas: [{ id: parseId("area"), name: "Box", rect }] }],
      active_branch: null, revision: 1,
    },
    tokens: [],
    components: [],
  };
}

const columns: Partial<Node> = { layout_grids: [{ id: parseId("columns"), kind: "columns", count: 4, margin: 8, gutter: 8, visible: true }] };
const baseline: Partial<Node> = { baseline_grid: { offset: 4, step: 8, visible: true } };

/** The colors of the picture, each once: one color is the frame and nothing over it. */
function colors(png: Uint8Array): number[][] {
  const { rgba } = decodePng(png);
  const found = new Set<string>();
  for (let at = 0; at < rgba.length; at += 4) found.add(rgba.slice(at, at + 4).join(","));
  return [...found].map((color) => color.split(",").map(Number));
}

withWasm("a frame with a grid", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  });
  afterAll(() => renderer.dispose());

  it.each([["a column grid", columns], ["a baseline grid", baseline], ["both grids", { ...columns, ...baseline }]])(
    "with %s is in an exported picture, without the grid",
    async (_name, grid) => {
      const result = await exportAreasToPng({ document: documentWith(grid), pageId: "page", scale: 1, renderer, generatedAt: "2026-12-26T00:00:00.000Z" });
      if (!result.ok) throw new Error(result.error);
      expect(colors(result.files[0]!.bytes)).toEqual([GREY]);
    },
  );

  it.each([["a column grid", columns], ["a baseline grid", baseline], ["both grids", { ...columns, ...baseline }]])(
    "with %s is in Play, without the grid",
    async (_name, grid) => {
      const result = await rasterizeFrame({ document: documentWith(grid), frameId: "box", renderer });
      if (!result.ok) throw new Error(result.error);
      expect(colors(new Uint8Array(Buffer.from(result.raster.src.split(",")[1]!, "base64")))).toEqual([GREY]);
    },
  );
});
