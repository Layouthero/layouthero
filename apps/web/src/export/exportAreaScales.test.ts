// D53: 3x/4x/0.5x export, surface lengths scale with geometry, a picture has a size limit.
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, type Document, type ExportAreaScale, type Node } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { buildExportAreaDerivedDocument, exportAreasToPng } from "./exportAreas.ts";

function node(surface: unknown = null): Node {
  return {
    id: parseId("n"), kind: "rect", name: "N", parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 10, y: 10, width: 40, height: 20, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [100000, 100000],
    paint: { kind: "solid", r: 200, g: 40, b: 40, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    surface,
  } as Node;
}

function doc(width: number, height: number, surface: unknown = null): Document {
  const n = node(surface);
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-19T00:00:00Z", updated_at: "2026-12-19T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes: [n], ordered_root_ids: [n.id], export_areas: [{ id: parseId("a"), name: "Wide", rect: { x: 0, y: 0, width, height } }] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as Document;
}

function renderer(calls: Array<[number, number]>): RustRenderer {
  return {
    project: () => { throw new Error("unused"); },
    projectWire: () => { throw new Error("unused"); },
    projectShapes: (d, width, height) => {
      calls.push([width, height]);
      return { revision: d.manifest.revision, width, height, layoutContentHash: "m", nodes: [], diagnostics: [], png: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2]), rgba: new Uint8Array(4) };
    },
    projectShapesWire: () => { throw new Error("unused"); },
    hitTest: () => null,
    dispose: () => {},
  };
}

describe("export area scales (mock renderer)", () => {
  it.each([[0.5, 60, 40], [3, 360, 240], [4, 480, 320]] as Array<[ExportAreaScale, number, number]>)(
    "exports 120x80 at %sx as %sx%s",
    async (scale, width, height) => {
      const calls: Array<[number, number]> = [];
      const result = await exportAreasToPng({ document: doc(120, 80), pageId: "pg", scale, renderer: renderer(calls) });
      expect(result.ok).toBe(true);
      expect(calls).toEqual([[width, height]]);
      if (result.ok) expect(result.manifest.files[0]).toMatchObject({ width, height, scale });
    },
  );

  it("refuses a picture too large for one PNG and says what to do; exactly 4096 px is one surface", async () => {
    const calls: Array<[number, number]> = [];
    for (const [width, height] of [[8200, 10], [2100, 2100]] as const) {
      const over = await exportAreasToPng({ document: doc(width, height), pageId: "pg", scale: 4, renderer: renderer(calls) });
      expect(over).toMatchObject({ ok: false, tooLarge: true });
      if (!over.ok) expect(over.error).toBe(`Obraz obszaru „Wide” miałby ${width * 4}\u00a0×\u00a0${height * 4} px. Jeden plik PNG mieści do 32767 px na bok i 67 mln pikseli. Wybierz mniejszą skalę albo podziel obszar.`);
    }
    expect(calls).toEqual([]); // nothing was rendered
    const exact = await exportAreasToPng({ document: doc(1024, 100), pageId: "pg", scale: 4, renderer: renderer(calls) });
    expect(exact.ok).toBe(true);
    expect(calls).toEqual([[4096, 400]]);
  });

  it("scales surface lengths (radii, shadow, stroke, blur) together with the geometry", () => {
    const surface = {
      corners: { radii: [2, 4, 6, 8], smooth: 0, proportion_lock: false },
      shadows: [{ id: "s", visible: true, kind: "outer", blur: 4, spread: 1, offset_x: 2, offset_y: 3, color: { r: 0, g: 0, b: 0, a: 255 } }],
      strokes: [{ id: "k", visible: true, thickness: 2, align: "inner", cap: "butt", join: "miter", dash: [4, 2], color: { r: 0, g: 0, b: 0, a: 255 } }],
      blur: { kind: "layer", radius: 6 },
      fills: [{ id: "f", visible: true, opacity: 0.5, blend: "normal", paint: { kind: "solid", color: { r: 1, g: 2, b: 3, a: 255 } } }],
    };
    const derived = buildExportAreaDerivedDocument(doc(120, 80, surface), "pg", { x: 0, y: 0, width: 120, height: 80 }, 3)!;
    const s = derived.manifest.pages[0]!.nodes[0]!.surface!;
    expect(s.corners!.radii).toEqual([6, 12, 18, 24]);
    expect(s.shadows![0]).toMatchObject({ blur: 12, spread: 3, offset_x: 6, offset_y: 9 });
    expect(s.strokes![0]).toMatchObject({ thickness: 6, dash: [12, 6] });
    expect(s.blur!.radius).toBe(18);
    expect(s.fills![0]!.opacity).toBe(0.5); // unit-less values stay
  });
});
