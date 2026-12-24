/**
 * @vitest-environment node
 *
 * layout.out-of-flow.1: the exported HTML puts anchored children where the engine does.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import { chromium, type Browser } from "playwright";
import type { AxisAnchor, Layout, Node } from "@layouthero/core";
import { boxDocument, boxNode, exportAndEngineBoxes, wasmPath } from "./layoutBoxes.test.util.ts";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip
const ZERO = { top: 0, right: 0, bottom: 0, left: 0 };

const CASES: Record<string, [AxisAnchor, AxisAnchor]> = {
  start: [{ kind: "start", offset: 12 }, { kind: "start", offset: 8 }],
  end: [{ kind: "end", offset: 12 }, { kind: "end", offset: 8 }],
  center: [{ kind: "center", offset: 7 }, { kind: "center", offset: -5 }],
  stretch: [{ kind: "stretch", start: 10, end: 14 }, { kind: "stretch", start: 6, end: 9 }],
  negstart: [{ kind: "start", offset: -10 }, { kind: "start", offset: -6 }],
  negend: [{ kind: "end", offset: -10 }, { kind: "end", offset: -6 }],
  negstretch: [{ kind: "stretch", start: -4, end: -8 }, { kind: "stretch", start: -2, end: -3 }],
};

function badge(id: string, [x, y]: [AxisAnchor, AxisAnchor]): Node {
  return boxNode(id, "root", [], {
    placement: { x, y },
    size_mode: [x.kind === "stretch" ? "fill" : "fixed", y.kind === "stretch" ? "fill" : "fixed"],
  });
}

const stroke = (align: "inner" | "center" | "outer") => ({
  strokes: [{ id: "s1", visible: true, color: { r: 0, g: 0, b: 0, a: 255 }, thickness: 6, align, cap: "butt", join: "miter", dash: [] }],
});

let browser: Browser | null = null;
beforeAll(async () => {
  if (fs.existsSync(wasmPath) || process.env.CI) browser = await chromium.launch({ headless: true });
}, 120_000);
afterAll(async () => {
  await browser?.close();
});

withWasm("export vs engine: anchored children (Chromium)", () => {
  const parents: Array<[string, Layout, Partial<Node>]> = [
    ["no auto layout", { kind: "none" }, {}],
    ["column", { kind: "column", gap: 8, padding: { ...ZERO, left: 5, top: 7 }, align: "start" }, {}],
    ["grid", { kind: "grid", columns: 2, gap: 8, row_gap: 8, padding: ZERO, align: "start" }, {}],
    ["inner stroke", { kind: "row", gap: 8, padding: ZERO, align: "start" }, { surface: stroke("inner") as Node["surface"] }],
    ["outer stroke", { kind: "none" }, { surface: stroke("outer") as Node["surface"] }],
  ];
  it.each(parents)("parent: %s", async (_name, layout, over) => {
    const ids = Object.keys(CASES);
    const document = boxDocument([
      boxNode("root", null, ids, { layout, geometry: { x: 0, y: 0, width: 301, height: 203, rotation: 0 }, ...over }),
      ...ids.map((id) => badge(id, CASES[id]!)),
    ]);
    const { exported, engine } = await exportAndEngineBoxes(browser!, document);
    expect(Object.keys(engine).sort()).toEqual(["root", ...ids].sort());
    for (const id of Object.keys(engine)) {
      for (const key of ["x", "y", "width", "height"] as const) {
        expect(exported[id]![key], `${id}.${key}`).toBeCloseTo(engine[id]![key], 1);
      }
    }
  }, 120_000);
});
