/**
 * @vitest-environment node
 *
 * A picture at 2x or 3x shows the same layout as at 1x: the width ranges of the document scale with the page,
 * so a phone frame does not turn into its tablet version, and pinned layers and
 * repeated pictures keep their distance and size.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseId, sha256Hex, type Node } from "@layouthero/core";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { encodePng, gridRgba } from "../test/pngFixture.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { exportAreasToPng } from "./exportAreas.ts";
import { decodePng, pixelAt } from "./png.test.util.ts";

const wasmPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..", "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const describeWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

describeWasm("exported pictures of a page with width ranges", () => {
  it("a phone frame keeps its phone layout, its pattern and its pinned badge at every scale", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const on = (range: string, set: unknown) => ({ range_ids: [parseId(range)], set });
      // Repeated 20x20: left half green, right half yellow.
      const bytes = encodePng(20, 20, gridRgba(20, 20, (x) => (x < 10 ? [10, 160, 60, 255] : [230, 200, 20, 255])));
      const sha256 = await sha256Hex(bytes);
      const pattern = { fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: sha256, status: "ok", scale_mode: "tile" } }] };
      const document = documentOf("Ranges", [[
        layer("frame", "Phone", [0, 0, 390, 200], { rgb: [255, 255, 255] }),
        layer("rect", "Badge", [0, 0, 20, 20], { inside: "Phone", rgb: [20, 40, 200], placement: { x: { kind: "end", offset: 30 }, y: { kind: "start", offset: 100 } } }),
        layer("rect", "Pattern", [0, 100, 200, 60], { inside: "Phone", surface: pattern } as unknown as Partial<Node> & { inside: string }),
        // On a phone 100 px wide, on a tablet hidden.
        layer("rect", "Box", [0, 0, 50, 50], { inside: "Phone", rgb: [210, 20, 30], width_overrides: [on("phone", { size: { width: 100 } }), on("tablet", { visible: false })] } as unknown as Partial<Node> & { inside: string }),
      ]]);
      document.manifest.breakpoints = [
        { id: parseId("phone"), name: "Phone", min_width: 0, max_width: 600 },
        { id: parseId("tablet"), name: "Tablet", min_width: 600, max_width: null },
      ];
      document.manifest.pages[0]!.export_areas = [{ id: parseId("a"), name: "Phone", rect: { x: 0, y: 0, width: 390, height: 200 } }];
      for (const scale of [0.5, 1, 2, 3] as const) {
        const result = await exportAreasToPng({ document, pageId: "page-1", scale, renderer, assets: [{ sha256, mimeType: "image/png", bytes }] });
        if (!result.ok) throw new Error(result.error);
        const image = decodePng(result.files[0]!.bytes);
        const at = (x: number) => pixelAt(image, x * scale, 20 * scale).slice(0, 3);
        expect({ scale, inside: at(90), outside: at(110) }).toEqual({ scale, inside: [210, 20, 30], outside: [255, 255, 255] });
        const tiles = [4, 14, 24, 34, 184, 194].map((x) => pixelAt(image, x * scale, 130 * scale).slice(0, 3));
        expect({ scale, tiles }).toEqual({ scale, tiles: [0, 1, 0, 1, 0, 1].map((i) => (i ? [230, 200, 20] : [10, 160, 60])) });
        const badge = (x: number, y: number) => pixelAt(image, x * scale, y * scale).slice(0, 3);
        expect({ scale, badge: [badge(342, 102), badge(356, 116), badge(336, 110), badge(364, 110)] })
          .toEqual({ scale, badge: [[20, 40, 200], [20, 40, 200], [255, 255, 255], [255, 255, 255]] });
      }
    } finally {
      renderer.dispose();
    }
  });
});
