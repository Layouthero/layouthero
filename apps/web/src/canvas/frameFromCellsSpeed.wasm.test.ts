/**
 * @vitest-environment node
 * The whole frame-from-cells action stays under 100 ms for a grid of 200 layers on a page of 2,000,
 * median of five, and draws its boxes without rasterizing.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseId, type Document, type LayoutGrid, type Node } from "@layouthero/core";
import type { FrameOptions, RendererFrameScene, RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import { judgeFrameFromCells } from "./frameFromCellsJudge.ts";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

/** A page of 2,000 layers: one screen holds a grid of 200 cards; the rest are loose on the page. */
function bigPage(): Document {
  const layout: LayoutGrid = { kind: "grid", columns: 10, gap: 8, row_gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };
  const cards: Node[] = [];
  for (let i = 0; i < 200; i += 1) {
    cards.push(boxNode(`card-${i}`, "board", [], {
      kind: "rect", geometry: { x: 0, y: 0, width: 60, height: 40 + (i % 5) * 10, rotation: 0 },
      grid_cell: { column: (i % 10) + 1, row: Math.floor(i / 10) + 1 },
      paint: { kind: "solid", r: 90, g: 100, b: 175, a: 255 },
    }));
  }
  const board = boxNode("board", "screen", cards.map((c) => c.id.value), {
    geometry: { x: 0, y: 0, width: 900, height: 900, rotation: 0 }, layout,
    paint: { kind: "solid", r: 226, g: 232, b: 244, a: 255 },
  });
  const screen = boxNode("screen", null, ["board"], { geometry: { x: 0, y: 0, width: 900, height: 900, rotation: 0 }, layout: { kind: "none" }, paint: { kind: "none" } });
  const loose: Node[] = [];
  for (let i = 0; i < 1800; i += 1) {
    loose.push(boxNode(`loose-${i}`, null, [], { kind: "rect", geometry: { x: 1000 + (i % 40) * 30, y: 1000 + Math.floor(i / 40) * 30, width: 20, height: 20, rotation: 0 }, paint: { kind: "solid", r: 200, g: 60, b: 60, a: 255 } }));
  }
  const nodes = [screen, board, ...cards, ...loose];
  const document = boxDocument(nodes);
  document.manifest.pages[0]!.ordered_root_ids = [parseId("screen"), ...loose.map((n) => n.id)];
  return document;
}

describe("frame from cells speed", () => {
  it("judges a 200-layer grid on a 2,000-layer page under 100 ms, median of five, without rasterizing", async () => {
    const real = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    let rasterized = 0;
    let drew = 0;
    const renderer: RustRenderer = {
      ...real,
      projectFrame: (document, width, height, options?: FrameOptions): RendererFrameScene => {
        drew += 1;
        if (options?.raster !== false) rasterized += 1;
        return real.projectFrame!(document, width, height, options);
      },
    };
    const document = bigPage();
    const rectangle = { column: 3, row: 2, columns: 4, rows: 5 };
    const run = () => judgeFrameFromCells({ document, pageId: "pg", gridId: "board", rectangle, name: "F", renderer });
    run(); // warm the paths
    const times: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const start = performance.now();
      const built = run();
      times.push(performance.now() - start);
      expect(built.ok).toBe(true);
    }
    times.sort((a, b) => a - b);
    const median = times[2]!;
    console.log("times ms:", times.map((t) => t.toFixed(1)).join(", "), "median:", median.toFixed(1), "drew:", drew, "rasterized:", rasterized);
    expect(rasterized).toBe(0);
    expect(drew).toBeGreaterThan(0);
    expect(median).toBeLessThan(100);
    real.dispose();
  }, 300_000);
});