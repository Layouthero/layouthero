/**
 * @vitest-environment node
 *
 * layout.grid-span.1: the exported HTML puts spanning grid cells where the engine does.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import { chromium, type Browser } from "playwright";
import type { Alignment, Node, SizeMode } from "@layouthero/core";
import { boxDocument, boxNode, exportAndEngineBoxes, wasmPath } from "./layoutBoxes.test.util.ts";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

let browser: Browser | null = null;
beforeAll(async () => {
  if (fs.existsSync(wasmPath) || process.env.CI) browser = await chromium.launch({ headless: true });
}, 120_000);
afterAll(async () => {
  await browser?.close();
});

// [span, width mode, height]: wraps before a non-fitting span, clamps 9, mixes fill and fixed.
const CELLS: Array<[number, SizeMode, number]> = [
  [1, "fill", 20], [1, "fixed", 30], [2, "fill", 24], [1, "fill", 16], [9, "fill", 18], [2, "fixed", 22], [1, "fill", 20],
];

withWasm("export vs engine: grid column span (Chromium)", () => {
  it.each<[number, Alignment]>([[3, "start"], [3, "center"], [3, "end"], [2, "start"], [1, "start"]])(
    "%i columns, align %s",
    async (columns, align) => {
      const ids = CELLS.map((_, index) => `c${index}`);
      const document = boxDocument([
        boxNode("root", null, ids, {
          layout: { kind: "grid", columns, gap: 10, row_gap: 6, padding: { top: 4, right: 5, bottom: 4, left: 5 }, align },
          geometry: { x: 0, y: 0, width: 330, height: 400, rotation: 0 },
        }),
        ...CELLS.map(([span, width, height], index) =>
          boxNode(ids[index]!, "root", [], {
            size_mode: [width, "fixed"],
            geometry: { x: 0, y: 0, width: 40, height, rotation: 0 },
            ...(span > 1 ? { grid_span: { columns: span } } : {}),
          } as Partial<Node>),
        ),
      ]);
      const { exported, engine } = await exportAndEngineBoxes(browser!, document);
      expect(Object.keys(engine).sort()).toEqual(["root", ...ids].sort());
      for (const id of Object.keys(engine)) {
        for (const key of ["x", "y", "width", "height"] as const) {
          expect(exported[id]![key], `${id}.${key}`).toBeCloseTo(engine[id]![key], 1);
        }
      }
    },
    120_000,
  );
});
