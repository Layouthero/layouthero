/**
 * @vitest-environment node
 * 100 seeded random grids, judged with the engine: a framed grid keeps every box within 0.01 px at
 * the base width and at the breakpoint width; a refused grid names a layer that really would move.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, columnTracksOf, frameFromCells, nodeForRange, rowTracksOf, type Document, type LayoutGrid, type TrackFix } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import { judgeFrameFromCells } from "./frameFromCellsJudge.ts";
import { randomFrameGrids } from "./frameFromCellsGrids.test.util.ts";
import { widthForRange, widthViewDocument } from "./widthViews.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const SEED = 20261227;
const TOLERANCE = 0.01;

describe("100 random grids with the engine", () => {
  it("frames what can hold the picture and refuses only what cannot", async () => {
    const renderer: RustRenderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    const draw = (document: Document, width: number) => {
      const copy = widthViewDocument(document, "pg", "board", width)!;
      return renderer.projectFrame!(copy, width, 480, { profile: "shapes", raster: false });
    };
    const diffs = (before: ReturnType<typeof draw>, after: ReturnType<typeof draw>): string[] => {
      const now = new Map(after.nodes.map((n) => [n.id, n]));
      const out: string[] = [];
      for (const was of before.nodes) {
        const n = now.get(was.id);
        if (!n) continue;
        if ([n.x - was.x, n.y - was.y, n.width - was.width, n.height - was.height].some((v) => Math.abs(v) > TOLERANCE)) out.push(was.id);
      }
      return out;
    };
    const widths = [720, widthForRange({ min_width: 0, max_width: 500 })];
    const refusals: { trial: number; name: string; by: number; width?: string }[] = [];
    for (const grid of randomFrameGrids(100, SEED)) {
      const { document, rectangle, trial } = grid;
      const built = judgeFrameFromCells({ document, pageId: "pg", gridId: "board", rectangle, name: "F", renderer });
      if (built.ok) {
        const store = new DocumentStore({ document });
        expect(store.applyBatch(built.batch).ok, `trial ${trial} apply`).toBe(true);
        const after = store.getDocument();
        for (const width of widths) {
          expect(diffs(draw(document, width), draw(after, width)), `trial ${trial} width ${width}`).toEqual([]);
        }
      } else {
        expect(built.refusal.kind, `trial ${trial} refusal kind`).toBe("wouldMove");
        if (built.refusal.kind !== "wouldMove") continue;
        expect(built.refusal.by ?? 0, `trial ${trial} distance`).toBeGreaterThan(TOLERANCE);
        // The refusal is right: the unfixed batch moves the named layer at some width.
        const core = frameFromCells({ document, pageId: "pg", gridId: "board", rectangle, name: "F", makeId: () => `fr-${trial}` });
        expect(core.ok, `trial ${trial} core ok`).toBe(true);
        if (!core.ok) continue;
        const store = new DocumentStore({ document });
        store.applyBatch(core.batch);
        const after = store.getDocument();
        const named = built.refusal.name;
        const moved = widths.some((width) => diffs(draw(document, width), draw(after, width)).includes(named));
        expect(moved, `trial ${trial} refusal proves movement`).toBe(true);
        // Even fixing every content track of the frame and of the grid, at both widths, to its
        // drawn-before size cannot hold the picture: the named layer still moves.
        const allFrame: TrackFix[] = [];
        const allParent: TrackFix[] = [];
        const board = document.manifest.pages[0]!.nodes[0]!;
        for (const rangeId of [null, "phone"]) {
          const parent = nodeForRange(board, rangeId).layout as LayoutGrid;
          const width = rangeId === null ? 720 : widths[1]!;
          const scene = draw(document, width);
          const sizes = (axis: "column" | "row") => (axis === "column" ? scene.grids?.find((g) => g.id === "board")?.columns : scene.grids?.find((g) => g.id === "board")?.rows)?.map(([, s]) => s) ?? [];
          const content = (kind: string) => kind === "auto" || kind === "hug";
          allParent.push(...(["column", "row"] as const).flatMap((axis) => (axis === "column" ? columnTracksOf(parent) : rowTracksOf(parent, sizes("row").length)).flatMap((t, i) => content(t.kind) ? [{ rangeId, axis, index: i, size: sizes(axis)[i] ?? 0 }] : [])));
          const start = (axis: "column" | "row") => axis === "column" ? rectangle.column - 1 : rectangle.row - 1;
          const countOf = (axis: "column" | "row") => axis === "column" ? rectangle.columns : rectangle.rows;
          allFrame.push(...(["column", "row"] as const).flatMap((axis) => (axis === "column" ? columnTracksOf(parent) : rowTracksOf(parent, rectangle.row + rectangle.rows - 1)).slice(start(axis), start(axis) + countOf(axis)).flatMap((t, i) => content(t.kind) ? [{ rangeId, axis, index: i, size: sizes(axis)[start(axis) + i] ?? 0 }] : [])));
        }
        const maximal = frameFromCells({ document, pageId: "pg", gridId: "board", rectangle, name: "F", makeId: () => `mx-${trial}`, fix: { frame: allFrame, parent: allParent } });
        expect(maximal.ok, `trial ${trial} maximal ok`).toBe(true);
        if (maximal.ok) {
          const store2 = new DocumentStore({ document });
          store2.applyBatch(maximal.batch);
          const after2 = store2.getDocument();
          expect(widths.some((width) => diffs(draw(document, width), draw(after2, width)).includes(named)), `trial ${trial} maximal fix still moves`).toBe(true);
        }
        refusals.push({ trial, name: named, by: built.refusal.by ?? 0, width: built.refusal.width });
      }
    }
    console.log(`refusals ${refusals.length}/100:`, JSON.stringify(refusals));
    expect(refusals.length).toBeLessThanOrEqual(2);
    renderer.dispose();
  }, 300_000);
});