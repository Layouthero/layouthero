/**
 * @vitest-environment node
 *
 * layout.grid-span.1 through the real lh_adapter.wasm: a spanning cell takes its columns, a span
 * above the column count is clamped with a warning, and the field is not an unknown one.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import { boxDocument, boxNode, wasmPath } from "../export/layoutBoxes.test.util.ts";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

function grid(columns: number) {
  return boxDocument([
    boxNode("root", null, ["wide", "b"], {
      layout: { kind: "grid", columns, gap: 10, row_gap: 4, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
      geometry: { x: 0, y: 0, width: 320, height: 100, rotation: 0 },
    }),
    boxNode("wide", "root", [], { size_mode: ["fill", "fixed"], grid_span: { columns: 2 } }),
    boxNode("b", "root", [], { size_mode: ["fill", "fixed"] }),
  ]);
}

withWasm("canvas: grid column span (real wasm)", () => {
  it("spans two of three columns, and clamps to one column with a diagnostic", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const three = renderer.projectShapes(grid(3), 320, 100);
      const box = (scene: typeof three, id: string) => scene.nodes.find((n) => n.id === id)!;
      expect(box(three, "wide")).toMatchObject({ x: 0, y: 0, width: 210 });
      expect(box(three, "b")).toMatchObject({ x: 220, y: 0, width: 100 });
      expect(three.diagnostics).toEqual([]);

      const one = renderer.projectShapes(grid(1), 320, 100);
      expect(box(one, "wide")).toMatchObject({ x: 0, y: 0, width: 320 });
      expect(box(one, "b")).toMatchObject({ x: 0, y: 24, width: 320 });
      expect(one.diagnostics.map((d) => [d.code, d.nodeId])).toEqual([["GRID_SPAN_CLAMPED", "wide"]]);
    } finally {
      renderer.dispose();
    }
  }, 120_000);
});
