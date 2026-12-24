/**
 * @vitest-environment node
 *
 * layout.width-overrides.1 through the real lh_adapter.wasm: the root's width picks the half-open
 * range, and an edit on a live renderer gives the same boxes as a fresh one.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { DocumentStore, parseId, type Document } from "@layouthero/core";
import { openCanvasRenderer } from "./wasmArtifact.ts";
import { boxDocument, boxNode, wasmPath } from "../export/layoutBoxes.test.util.ts";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

function base(): Document {
  const document = boxDocument([
    boxNode("root", null, ["a"], {
      size_mode: ["fill", "fixed"],
      geometry: { x: 0, y: 0, width: 320, height: 100, rotation: 0 },
    }),
    boxNode("a", "root", [], { geometry: { x: 0, y: 0, width: 200, height: 20, rotation: 0 } }),
  ]);
  document.manifest.breakpoints = [{ id: parseId("mid"), name: "Mid", min_width: 600, max_width: 900 }];
  return document;
}

withWasm("canvas: per-width overrides (real wasm)", () => {
  it("applies the range at min, not at max, and follows edits incrementally", async () => {
    const bytes = new Uint8Array(fs.readFileSync(wasmPath));
    const live = await openCanvasRenderer(bytes);
    try {
      const store = new DocumentStore({ document: base() });
      const widthAt = (renderer: typeof live, viewport: number) =>
        renderer.projectShapes(store.getDocument(), viewport, 100).nodes.find((n) => n.id === "a")!.width;
      const write = (width: number) => {
        const result = store.applyBatch({
          expected_revision: store.getDocument().manifest.revision,
          operations: [{ kind: "SetWidthOverride", id: parseId("a"), range_ids: [parseId("mid")], set: { size: { width } } }],
        });
        expect(result.ok).toBe(true);
      };
      expect(widthAt(live, 700)).toBe(200);
      for (const width of [50, 70]) {
        write(width);
        for (const [viewport, expected] of [[599, 200], [600, width], [899, width], [900, 200]] as const) {
          expect(widthAt(live, viewport)).toBe(expected);
          const fresh = await openCanvasRenderer(bytes);
          try {
            expect(widthAt(fresh, viewport)).toBe(expected);
          } finally {
            fresh.dispose();
          }
        }
      }
    } finally {
      live.dispose();
    }
  }, 120_000);
});
