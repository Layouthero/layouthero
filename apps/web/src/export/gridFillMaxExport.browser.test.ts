/**
 * @vitest-environment node
 *
 * A grid child whose Fill width or height has a maximum smaller than its cell stands where the
 * engine puts it (centred or ended in the cell), not at the start: the exported HTML boxes are
 * compared with the engine's in Chromium. Widths change which limit bites: a wide grid clamps the
 * maximum, a narrow one lets a minimum take over, and a Fill with no limit fills the cell at any width.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import { chromium, type Browser } from "playwright";
import type { Alignment, Node } from "@layouthero/core";
import { boxDocument, boxNode, exportAndEngineBoxes, wasmPath } from "./layoutBoxes.test.util.ts";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

let browser: Browser | null = null;
beforeAll(async () => {
  if (fs.existsSync(wasmPath) || process.env.CI) browser = await chromium.launch({ headless: true });
}, 120_000);
afterAll(async () => {
  await browser?.close();
});

// [id, size mode, geometry width, geometry height, min, max, span]
const CELLS: Array<[string, [Node["size_mode"][number], Node["size_mode"][number]], number, number, [number, number], [number, number], number]> = [
  ["wfill", ["fill", "fixed"], 40, 20, [0, 0], [50, 4000], 1],
  ["tall", ["fixed", "fixed"], 30, 28, [0, 0], [4000, 4000], 1],
  ["hfill", ["fixed", "fill"], 30, 20, [0, 0], [4000, 12], 1],
  ["tall2", ["fixed", "fixed"], 30, 28, [0, 0], [4000, 4000], 1],
  ["span", ["fill", "fixed"], 40, 18, [0, 0], [50, 4000], 2],
  ["minfill", ["fill", "fixed"], 40, 16, [90, 0], [4000, 4000], 1],
  ["plain", ["fill", "fixed"], 40, 16, [0, 0], [4000, 4000], 1],
];

withWasm("export vs engine: grid Fill with a maximum (Chromium)", () => {
  it.each<[number, Alignment]>([
    [330, "start"], [330, "center"], [330, "end"],
    [210, "start"], [210, "center"], [210, "end"],
    [110, "start"], [110, "center"], [110, "end"],
  ])(
    "root width %i, align %s",
    async (width, align) => {
      const ids = CELLS.map(([id]) => id);
      const document = boxDocument([
        boxNode("root", null, ids, {
          layout: { kind: "grid", columns: 2, gap: 10, row_gap: 6, padding: { top: 4, right: 5, bottom: 4, left: 5 }, align },
          geometry: { x: 0, y: 0, width, height: 400, rotation: 0 },
        }),
        ...CELLS.map(([id, size_mode, geometryWidth, geometryHeight, min, max, span]) =>
          boxNode(id, "root", [], {
            size_mode,
            geometry: { x: 0, y: 0, width: geometryWidth, height: geometryHeight, rotation: 0 },
            min,
            max,
            ...(span > 1 ? { grid_span: { columns: span } } : {}),
          } as Partial<Node>),
        ),
      ]);
      const { exported, engine } = await exportAndEngineBoxes(browser!, document, width);
      expect(Object.keys(engine).sort()).toEqual(["root", ...ids].sort());
      for (const id of Object.keys(engine)) {
        for (const key of ["x", "y", "width", "height"] as const) {
          expect(exported[id]![key], `${id}.${key} at width ${width}, align ${align}`).toBeCloseTo(engine[id]![key], 1);
        }
      }
    },
    120_000,
  );

  it("keeps a layer's own alignment in its cell", async () => {
    const cells = [["a", { justify: "end", align: "center" }], ["b", { justify: "center", align: "end" }], ["c", { justify: "stretch", align: "start" }], ["d", { justify: "start", align: "stretch" }]] as const;
    const document = boxDocument([
      boxNode("root", null, ["tall", ...cells.map(([id]) => id)], {
        layout: { kind: "grid", columns: 2, gap: 10, row_gap: 6, padding: { top: 4, right: 5, bottom: 4, left: 5 }, align: "start" },
        geometry: { x: 0, y: 0, width: 330, height: 400, rotation: 0 },
      }),
      boxNode("tall", "root", [], { geometry: { x: 0, y: 0, width: 30, height: 40, rotation: 0 } } as Partial<Node>),
      ...cells.map(([id, grid_cell]) =>
        boxNode(id, "root", [], { size_mode: ["fill", "fill"], min: [0, 0], max: [50, 12], geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 }, grid_cell } as Partial<Node>)),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document, 330);
    for (const id of Object.keys(engine)) {
      for (const key of ["x", "y", "width", "height"] as const) expect(exported[id]![key], `${id}.${key}`).toBeCloseTo(engine[id]![key], 1);
    }
  }, 120_000);

  it.each([330, 110])("leaves room for the margins of a layer, root width %i", async (width) => {
    const margin = { left: 12, right: 4, top: 3, bottom: 6 };
    const cells = [["a", "center", { ...margin }], ["b", "end", { ...margin }], ["c", "end", { left: 20 }]] as const;
    const document = boxDocument([
      boxNode("root", null, ["tall", ...cells.map(([id]) => id)], {
        layout: { kind: "grid", columns: 2, gap: 10, row_gap: 6, padding: { top: 4, right: 5, bottom: 4, left: 5 }, align: "start" },
        geometry: { x: 0, y: 0, width, height: 400, rotation: 0 },
      }),
      boxNode("tall", "root", [], { geometry: { x: 0, y: 0, width: 30, height: 40, rotation: 0 } } as Partial<Node>),
      // Wider than a narrow cell, narrower than a wide one.
      ...cells.map(([id, at, room]) =>
        boxNode(id, "root", [], { size_mode: ["fill", "fill"], min: [0, 0], max: [60, 35], geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 }, grid_cell: { justify: at, align: at }, margin: room } as Partial<Node>)),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document, width);
    for (const id of Object.keys(engine)) {
      for (const key of ["x", "y", "width", "height"] as const) expect(exported[id]![key], `${id}.${key}`).toBeCloseTo(engine[id]![key], 1);
    }
  }, 120_000);
});
