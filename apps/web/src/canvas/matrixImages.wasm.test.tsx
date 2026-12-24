// The variant matrix draws the images of a component with the real engine; it does not call an image
// the project has "missing".
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { parseId, type Component, type Document, type Node } from "@layouthero/core";
import { decodePngForTest, GRID4_TEXEL, grid4Png } from "../test/pngFixture.ts";
import { assetDataUrl } from "./assetLayers.ts";
import { buildComponentMatrix } from "./componentMatrix.ts";
import { MATRIX_RENDER_PADDING } from "./matrixRender.ts";
import { matrixImageKey, useMatrixRenders } from "./useMatrixRenders.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const wasmPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;
const SHA = "e".repeat(64);

const node = (id: string, kind: Node["kind"], more: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 80, height: 80, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...more,
});

withWasm("images in the variant matrix", () => {
  it("draws the image layer of a component", async () => {
    const component = {
      id: parseId("card"), name: "Card", group: "g", root_node_id: parseId("root"), overrides_whitelist: [], variant_axes: [], variants: [],
      nodes: [node("root", "frame", { children: [parseId("photo")] }), node("photo", "image", { parent_id: parseId("root"), asset_ref: SHA })],
    } as Component;
    const document = {
      manifest: { format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T", created_at: "0", updated_at: "0", pages: [], active_branch: null, revision: 1 },
      tokens: [], components: [component],
    } as Document;
    const cells = buildComponentMatrix(document, component);
    const assetUrls = { [SHA]: assetDataUrl("image/png", grid4Png()) };
    const loadRenderer = () => openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    const { result, unmount } = renderHook(() => useMatrixRenders({ document, component, cells, loadRenderer, assetUrls }));
    const image = () => (result.current.renderer === "ready" ? result.current.images[matrixImageKey(cells[0]!, "light")] : undefined);
    await waitFor(() => expect(image()?.status).toBe("ready"), { timeout: 20_000 });
    const shown = image()!;
    if (shown.status !== "ready") throw new Error("not ready");
    const png = decodePngForTest(new Uint8Array(Buffer.from(shown.src.split(",")[1]!, "base64")));
    const at = (x: number, y: number) => [...png.rgba.subarray(((y + MATRIX_RENDER_PADDING) * png.width + x + MATRIX_RENDER_PADDING) * 4).subarray(0, 3)];
    for (const [x, y, texel] of [[5, 5, GRID4_TEXEL(0, 0)], [75, 75, GRID4_TEXEL(3, 3)]] as const) {
      at(x, y).forEach((value, c) => expect(Math.abs(value - texel[c]!)).toBeLessThanOrEqual(5));
    }
    unmount();
  });
});
