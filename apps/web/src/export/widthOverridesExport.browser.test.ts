/**
 * @vitest-environment node
 *
 * layout.width-overrides.1: exported HTML boxes match engine boxes on both sides of a range
 * boundary, including exactly the minimum and the maximum of a range.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import { chromium, type Browser } from "playwright";
import { parseId, type Document, type Node } from "@layouthero/core";
import { boxDocument, boxNode, exportAndEngineBoxes, wasmPath } from "./layoutBoxes.test.util.ts";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

let browser: Browser | null = null;
beforeAll(async () => {
  if (fs.existsSync(wasmPath) || process.env.CI) browser = await chromium.launch({ headless: true });
}, 120_000);
afterAll(async () => {
  await browser?.close();
});

const padding = { top: 4, right: 5, bottom: 4, left: 5 };
const only = (range: string, set: object) => [{ range_ids: [parseId(range)], set }];

/** Desktop: 3-column grid. Tablet [600, 900): 2 columns, one card spans, one hides. Phone: a column. */
function document(): Document {
  const ids = ["a", "b", "c", "d", "pin"];
  const base = boxDocument([
    boxNode("root", null, ids, {
      size_mode: ["fill", "hug"],
      layout: { kind: "grid", columns: 3, gap: 10, row_gap: 6, padding, align: "start" },
    }),
    ...ids.map((id) =>
      boxNode(id, "root", [], {
        size_mode: ["fill", "fixed"],
        ...(id === "pin"
          ? { size_mode: ["fixed", "fixed"], placement: { x: { kind: "end", offset: 3 }, y: { kind: "start", offset: 3 } } }
          : {}),
      } as Partial<Node>),
    ),
  ]);
  base.manifest.breakpoints = [
    { id: parseId("phone"), name: "Phone", min_width: 0, max_width: 600 },
    { id: parseId("tablet"), name: "Tablet", min_width: 600, max_width: 900 },
  ];
  const [root, a, b, c, d, pin] = base.manifest.pages[0]!.nodes as [Node, Node, Node, Node, Node, Node];
  root.width_overrides = [
    ...only("phone", { layout: { kind: "column", gap: 3, padding, align: "start" } }),
    ...only("tablet", { layout: { kind: "grid", columns: 2, gap: 8, row_gap: 8, padding, align: "start" } }),
  ];
  a.width_overrides = only("tablet", { grid_span: { columns: 2 }, size: { height: 44 } });
  b.width_overrides = only("tablet", { visible: false });
  c.width_overrides = only("phone", { size_mode: ["fixed", "fixed"], size: { width: 77 } });
  d.width_overrides = only("phone", { min: [0, 30] });
  pin.width_overrides = only("phone", { placement: null });
  return base;
}

withWasm("export vs engine: per-width overrides (Chromium)", () => {
  it.each([320, 599, 600, 601, 899, 900, 1100])(
    "%i px",
    async (width) => {
      const { exported, engine } = await exportAndEngineBoxes(browser!, document(), width);
      expect(Object.keys(engine).sort()).toEqual(["a", "b", "c", "d", "pin", "root"]);
      for (const id of Object.keys(engine)) {
        // A hidden layer has a box in the engine but none in the browser.
        if (width >= 600 && width < 900 && id === "b") continue;
        for (const key of ["x", "y", "width", "height"] as const) {
          expect(exported[id]![key], `${id}.${key} at ${width}`).toBeCloseTo(engine[id]![key], 1);
        }
      }
    },
    120_000,
  );
});
