/**
 * @vitest-environment node
 */
// DS11 on the real engine: a pinned library version decides what instances look like on the canvas (first picture and
// live changes), in a PNG and in the HTML export.
import { expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, parseId, type Component, type Operation } from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { RendererSync } from "@layouthero/renderer";
import { exportAreasToPng } from "../export/exportAreas.ts";
import { decodePng, pixelAt } from "../export/png.test.util.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const wasmPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const itWithWasm = fs.existsSync(wasmPath) || process.env.CI ? it : it.skip; // CI has the artifacts: fail there, never skip

const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];

itWithWasm("a pin to v1 shows v1 on the canvas, in the PNG and in the HTML, and leaves with the pin", async () => {
  const card: Component = {
    id: parseId("card"),
    name: "Card",
    group: "Cards",
    root_node_id: parseId("card-root"),
    nodes: [layer("frame", "card-root", [0, 0, 40, 40], { rgb: [255, 0, 0] })],
    overrides_whitelist: [],
    variant_axes: [],
    variants: [],
  };
  const document = documentOf("Pin", [[layer("instance", "placed", [0, 0, 40, 40], { component_ref: card.id }), layer("rect", "other", [60, 0, 20, 20], { rgb: [0, 255, 0] })]], [card]);
  document.manifest.pages[0]!.export_areas = [{ id: parseId("area"), name: "Area", rect: { x: 0, y: 0, width: 40, height: 40 } }];
  const store = new DocumentStore({ document });
  const run = (operation: Operation) => {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
    if (!result.ok) throw new Error(result.error.message);
  };
  const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  const live = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  try {
    const canvas = new RendererSync(live, { profile: "shapes" });
    const shows = async (color: number[]) => {
      const now = store.getDocument();
      const at = (20 * 100 + 20) * 4;
      expect([...canvas.sync(now, 100, 100).scene.rgba.slice(at, at + 4)], "canvas").toEqual(color);
      const png = await exportAreasToPng({ document: now, pageId: "page-1", scale: 1, renderer });
      if (!png.ok) throw new Error(JSON.stringify(png));
      expect(pixelAt(decodePng(png.files[0]!.bytes), 20, 20), "png").toEqual(color);
      const html = JSON.stringify(exportHtml(now, {}));
      expect([/#ff0000|rgba?\(255, ?0, ?0/i.test(html), /#0000ff|rgba?\(0, ?0, ?255/i.test(html)], "html").toEqual([color === RED, color === BLUE]);
    };
    await shows(RED);
    run({ kind: "PublishLibraryRelease", version: "v1" });
    run({ kind: "UpdateComponent", id: card.id, patch: { node_patches: [{ id: card.root_node_id, patch: { paint: { kind: "solid", r: 0, g: 0, b: 255, a: 255 } } }] } });
    await shows(BLUE);

    run({ kind: "PinLibraryRelease", version: "v1" });
    await shows(RED);
    // An edit elsewhere on the page stays a small change for the engine, and the instance stays v1.
    run({ kind: "UpdateNode", id: parseId("other"), patch: { geometry: { x: 60, y: 30, width: 20, height: 20, rotation: 0 } } });
    expect(canvas.sync(store.getDocument(), 100, 100).mode).toBe("patch");
    await shows(RED);

    run({ kind: "PinLibraryRelease", version: null });
    await shows(BLUE);
    expect(store.undo().ok).toBe(true);
    await shows(RED);
  } finally {
    renderer.dispose();
    live.dispose();
  }
});
