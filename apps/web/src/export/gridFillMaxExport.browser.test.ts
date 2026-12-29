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
});
