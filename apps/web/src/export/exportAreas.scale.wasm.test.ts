/**
 * @vitest-environment node
 */
// D53: 0.5x / 3x / 4x area export on the real Rust renderer. A 20x10 red rect with a 2px inner
// stroke and a corner radius must land on the scaled pixels, and effect lengths scale with it.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMAT_VERSION, parseId, type Document, type ExportAreaScale, type Node } from "@layouthero/core";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { exportAreasToPng } from "./exportAreas.ts";
import { decodePng, pixelAt } from "./png.test.util.ts";
import { buildPdf } from "./pdf.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const describeWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

function documentWith(width: number, height: number): Document {
  const surface = {
    strokes: [{ id: "k", visible: true, thickness: 2, align: "inner", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 255, a: 255 } }],
  };
  const rect = {
    id: parseId("r"), kind: "rect", name: "R", parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 10, y: 10, width: 20, height: 10, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
    paint: { kind: "solid", r: 255, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, surface,
  } as Node;
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-19T00:00:00Z", updated_at: "2026-12-19T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes: [rect], ordered_root_ids: [rect.id], export_areas: [{ id: parseId("a"), name: "Area", rect: { x: 0, y: 0, width, height } }] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as Document;
}

/** A layer with blurs, written at `times` its size: what an export at that scale has to show. */
function blurred(kind: "two blurs" | "a progressive blur" | "an icon's two blurs", times: number): Document {
  const blur = (radius: number) => ({ kind: "layer", radius: radius * times });
  // The line of an icon with its width kept in px: a length too, beside the blurs.
  const icon = {
    curves: [{ id: "c", p0: { x: 3, y: 4 }, c1: { x: 9, y: 20 }, c2: { x: 15, y: 20 }, p1: { x: 21, y: 4 } }],
    drawing_box: { width: 24, height: 24, line_width: 3 * times, line_fixed: true },
  };
  const surface =
    kind === "two blurs" || kind === "an icon's two blurs"
      ? { blur: blur(4), more_blur: [blur(6)], ...(kind === "two blurs" ? {} : icon) }
      : { blur: { ...blur(0), progressive: { x0: 0, y0: 0, x1: 1, y1: 1, start: 12 * times } } };
  const document = documentOf("Blurs", [[layer("rect", "Box", [40 * times, 30 * times, 60 * times, 40 * times], { rgb: [200, 20, 30], surface } as unknown as Partial<Node>)]]);
  document.manifest.pages[0]!.export_areas = [{ id: parseId("a"), name: "Area", rect: { x: 0, y: 0, width: 140 * times, height: 100 * times } }];
  return document;
}

describeWasm("export area scales on the real renderer", () => {
  it.each([[0.5], [1], [3], [4]] as Array<[ExportAreaScale]>)("%sx: size, rect position and stroke width follow the scale", async (scale) => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const result = await exportAreasToPng({ document: documentWith(40, 30), pageId: "pg", scale, renderer });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const file = result.files[0]!;
      expect([file.width, file.height, file.scale]).toEqual([40 * scale, 30 * scale, scale]);
      const image = decodePng(file.bytes);
      expect([image.width, image.height]).toEqual([file.width, file.height]);
      const px = (x: number, y: number) => pixelAt(image, Math.floor(x * scale), Math.floor(y * scale));
      // Inside the rect, beyond the stroke: red. In the 2px (scaled) inner stroke band: blue. Outside: empty.
      expect(px(20, 15)).toEqual([255, 0, 0, 255]);
      expect(px(10.5 + 0, 15)).toEqual([0, 0, 255, 255]);
      expect(px(12.5, 15)).toEqual([255, 0, 0, 255]);
      expect(px(5, 5)[3]).toBe(0);
    } finally {
      renderer.dispose();
    }
  });

  // 0.2.6: further blurs and a progressive one are lengths too. The reference is the engine's own picture of the
  // design drawn at that size by hand, so nothing of the export's scaling is in it.
  it.each([
    ["two blurs", 2], ["two blurs", 0.5], ["a progressive blur", 2], ["a progressive blur", 0.5],
    ["an icon's two blurs", 2], ["an icon's two blurs", 0.5],
  ] as const)("%s are as strong at %sx as in the design drawn that large", async (kind, scale) => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const result = await exportAreasToPng({ document: blurred(kind, 1), pageId: "page-1", scale, renderer });
      if (!result.ok) throw new Error(result.error);
      const [width, height] = [140 * scale, 100 * scale];
      const got = decodePng(result.files[0]!.bytes);
      expect([got.width, got.height]).toEqual([width, height]);
      const wanted = decodePng(renderer.projectShapesRegion!(blurred(kind, scale), width, height, { x: 0, y: 0, width, height }).png);
      const worst = wanted.rgba.reduce((most, value, at) => Math.max(most, Math.abs(value - got.rgba[at]!)), 0);
      expect(worst).toBeLessThanOrEqual(1);
    } finally {
      renderer.dispose();
    }
  });

  it("X.08: a 100x80 area is 300x240 at 3x and PDF pages follow the area order", async () => {
    const document = documentWith(100, 80);
    document.manifest.pages[0]!.export_areas!.push({ id: parseId("b"), name: "Second", rect: { x: 0, y: 0, width: 40, height: 20 } });
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const result = await exportAreasToPng({ document, pageId: "pg", scale: 3, renderer });
      if (!result.ok) throw new Error("export failed");
      const [first, second] = result.files;
      expect([first!.width, first!.height, second!.width, second!.height]).toEqual([300, 240, 120, 60]);
      const pdf = await buildPdf(result.files.map((f) => ({ png: f.bytes, widthPx: f.width / f.scale, heightPx: f.height / f.scale })));
      const boxes = [...new TextDecoder("latin1").decode(pdf).matchAll(/\/MediaBox \[([^\]]*)\]/g)].map((m) => m[1]);
      expect(boxes).toEqual(["0 0 75 60", "0 0 30 15"]); // 0.75 pt per 1x px, in area order
    } finally {
      renderer.dispose();
    }
  });
});
