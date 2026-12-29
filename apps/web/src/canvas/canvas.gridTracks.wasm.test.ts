/**
 * @vitest-environment node
 *
 * layout.grid-tracks.1 through the real lh_adapter.wasm: a grid with sizes of its own is drawn, at
 * 1x and in the 2x picture, and its fields are not unknown ones. Both lists of the grid are set, as
 * a list the engine's scan does not know leaves the layer transparent.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import type { Document } from "@layouthero/core";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import { buildPixelPreviewDocument, extractRgbaSlice } from "./pixelPreview.ts";
import { boxDocument, boxNode, wasmPath } from "../export/layoutBoxes.test.util.ts";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

const RED = { kind: "solid" as const, r: 220, g: 38, b: 38, a: 255 };
const BLUE = { kind: "solid" as const, r: 20, g: 80, b: 160, a: 255 };

/** A column of 40 px and one of the rest, a row of 30 px and one as high as its layer. */
const tracked = (): Document =>
  boxDocument([
    boxNode("root", null, ["a", "b", "c"], {
      paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
      layout: {
        kind: "grid", columns: 2, gap: 4, row_gap: 2, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start",
        column_tracks: [{ kind: "px", value: 40 }, { kind: "fr" }],
        row_tracks: [{ kind: "px", value: 30 }, { kind: "hug" }],
      },
      geometry: { x: 0, y: 0, width: 120, height: 80, rotation: 0 },
    }),
    boxNode("a", "root", [], { size_mode: ["fill", "fill"], paint: RED }),
    boxNode("b", "root", [], { size_mode: ["fill", "fill"], paint: BLUE }),
    boxNode("c", "root", [], { size_mode: ["fill", "fixed"], paint: RED }),
  ]);

withWasm("canvas: grid track sizes (real wasm)", () => {
  it.each([1, 2])("draws the layers in their tracks at %ix", async (factor) => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const scene = renderer.projectShapes(buildPixelPreviewDocument(tracked(), factor), 120 * factor, 80 * factor);
      expect(scene.diagnostics.map((d) => d.code)).toEqual([]);
      const box = (id: string) => {
        const { x, y, width, height } = scene.nodes.find((n) => n.id === id)!;
        return [x, y, width, height].map((value) => value / factor);
      };
      expect([box("a"), box("b"), box("c")]).toEqual([
        [0, 0, 40, 30],
        [44, 0, 76, 30],
        [0, 32, 40, 20],
      ]);
      const pixel = (x: number, y: number) =>
        Array.from(extractRgbaSlice(scene.rgba, scene.width, { x: x * factor, y: y * factor, width: 1, height: 1 }));
      expect(pixel(20, 15)).toEqual([220, 38, 38, 255]);
      expect(pixel(80, 15)).toEqual([20, 80, 160, 255]);
      expect(pixel(20, 40)).toEqual([220, 38, 38, 255]);
    } finally {
      renderer.dispose();
    }
  }, 120_000);
});
