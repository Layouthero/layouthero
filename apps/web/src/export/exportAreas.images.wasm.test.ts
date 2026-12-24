/**
 * @vitest-environment node
 *
 * D06 / D34 / PF20 / PF21: area PNG export through the real lh_adapter.wasm draws image fills with
 * the real asset pixels, and refuses (with a Polish message) when an image is missing, cannot be
 * decoded, or is an image layer this environment cannot compose. Image layers over the renderer
 * PNG need a 2D canvas, so they are checked in the Chromium test (product/d06.browser.test.ts).
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { exportAreasToPng } from "./exportAreas.ts";
import { GRID4_TEXEL, decodePngForTest, grid4Png } from "../test/pngFixture.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const describeWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

const SHA = "b".repeat(64);

function node(id: string, x: number, y: number, w: number, h: number, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind: "rect",
    name: id,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x, y, width: w, height: h, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 240, g: 240, b: 240, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...extra,
  };
}

const imageFill = (assetRef: string) => ({
  fills: [
    { id: "img", visible: true, opacity: 1, blend: "normal", paint: { kind: "image" as const, asset_ref: assetRef, status: "ok" as const } },
  ],
});

function documentWith(nodes: Node[]): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-d06-export"),
      project_id: parseId("proj-d06-export"),
      title: "D06 export",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes,
          ordered_root_ids: nodes.map((n) => n.id),
          export_areas: [{ id: parseId("area-hero"), name: "Hero", rect: { x: 20, y: 10, width: 120, height: 80 } }],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

const pngAsset = { sha256: SHA, mimeType: "image/png", bytes: grid4Png() };

async function withRenderer<T>(run: (renderer: Awaited<ReturnType<typeof openCanvasRenderer>>) => Promise<T>): Promise<T> {
  const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  try {
    return await run(renderer);
  } finally {
    renderer.dispose();
  }
}

function near(got: ArrayLike<number>, want: readonly number[], tol = 5): void {
  for (let c = 0; c < 4; c += 1) expect(Math.abs(got[c]! - want[c]!), `${Array.from(got)} vs ${want}`).toBeLessThanOrEqual(tol);
}

describeWasm("D06 area export carries the real pixels of image fills", () => {
  it("exports the decoded PNG pixels at 2x, cropped to the area", async () => {
    await withRenderer(async (renderer) => {
      const doc = documentWith([node("photo", 20, 10, 120, 80, { surface: imageFill(SHA) })]);
      const result = await exportAreasToPng({ document: doc, pageId: "page-1", scale: 2, renderer, assets: [pngAsset] });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const png = decodePngForTest(result.files[0]!.bytes);
      expect([png.width, png.height]).toEqual([240, 160]);
      const at = (x: number, y: number) => png.rgba.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 4);
      // 120x80 box, 4x4 source, cover: 30 px/texel, rows 0 and 3 partly cropped. At 2x each texel is 60 px wide.
      near(at(30, 50), GRID4_TEXEL(0, 1));
      near(at(210, 50), GRID4_TEXEL(3, 1));
      near(at(30, 110), GRID4_TEXEL(0, 2));
      near(at(210, 110), GRID4_TEXEL(3, 2));
    });
  });

  it("refuses when the image is not among the project assets, and writes no file", async () => {
    await withRenderer(async (renderer) => {
      const doc = documentWith([node("photo", 20, 10, 120, 80, { surface: imageFill(SHA) })]);
      const result = await exportAreasToPng({ document: doc, pageId: "page-1", scale: 1, renderer, assets: [] });
      expect(result).toEqual({
        ok: false,
        error: "Obszar „Hero” używa obrazów, których nie ma w projekcie (1). Dołącz brakujące pliki i spróbuj ponownie.",
      });
    });
  });

  it("refuses when the image bytes cannot be decoded", async () => {
    await withRenderer(async (renderer) => {
      const doc = documentWith([node("photo", 20, 10, 120, 80, { surface: imageFill(SHA) })]);
      const broken = { sha256: SHA, mimeType: "image/png", bytes: new TextEncoder().encode("not a png at all") };
      const result = await exportAreasToPng({ document: doc, pageId: "page-1", scale: 1, renderer, assets: [broken] });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toBe(
        "Obszar „Hero” używa obrazów, których nie udało się odczytać (1). Podmień je na poprawne pliki i spróbuj ponownie.",
      );
    });
  });

  it("does not fail an area that does not show the missing image", async () => {
    await withRenderer(async (renderer) => {
      const doc = documentWith([
        node("plain", 20, 10, 120, 80),
        node("far", 500, 500, 100, 100, { surface: imageFill(SHA) }),
      ]);
      const result = await exportAreasToPng({ document: doc, pageId: "page-1", scale: 1, renderer, assets: [] });
      expect(result.ok).toBe(true);
    });
  });

  it("draws an image layer at its place in the stack, without a 2D canvas", async () => {
    await withRenderer(async (renderer) => {
      const layer = node("layer", 20, 10, 40, 40, { kind: "image", asset_ref: SHA });
      const cover = node("cover", 40, 10, 20, 40);
      const doc = documentWith([layer, cover]);
      const result = await exportAreasToPng({ document: doc, pageId: "page-1", scale: 1, renderer, assets: [pngAsset] });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const png = decodePngForTest(result.files[0]!.bytes);
      const at = (x: number, y: number) => png.rgba.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 4);
      near(at(5, 5), GRID4_TEXEL(0, 0));
      near(at(15, 35), GRID4_TEXEL(1, 3));
      const over = await exportAreasToPng({ document: documentWith([cover]), pageId: "page-1", scale: 1, renderer, assets: [] });
      if (!over.ok) throw new Error(over.error);
      const alone = decodePngForTest(over.files[0]!.bytes);
      const i = (20 * alone.width + 30) * 4;
      expect([...at(30, 20)], "the layer above covers the image").toEqual([...alone.rgba.subarray(i, i + 4)]);
    });
  });

  it("refuses when the image of a layer is missing or cannot be decoded", async () => {
    await withRenderer(async (renderer) => {
      const doc = documentWith([node("layer", 20, 10, 40, 40, { kind: "image", asset_ref: SHA })]);
      const missing = await exportAreasToPng({ document: doc, pageId: "page-1", scale: 1, renderer, assets: [] });
      expect(missing).toMatchObject({ ok: false, error: expect.stringContaining("których nie ma w projekcie (1)") });
      const broken = { sha256: SHA, mimeType: "image/png", bytes: new TextEncoder().encode("not a png at all") };
      const damaged = await exportAreasToPng({ document: doc, pageId: "page-1", scale: 1, renderer, assets: [broken] });
      expect(damaged).toMatchObject({ ok: false, error: expect.stringContaining("których nie udało się odczytać (1)") });
    });
  });

  it("draws an image layer inside a component instance; a missing one is refused only when it is shown", async () => {
    await withRenderer(async (renderer) => {
      const template = (visible: boolean) => ({
        id: parseId("k"), name: "Card", group: "g", root_node_id: parseId("kr"), overrides_whitelist: [], variant_axes: [], variants: [],
        nodes: [
          node("kr", 0, 0, 40, 40, { kind: "frame", children: [parseId("kp")] }),
          node("kp", 0, 0, 40, 40, { kind: "image", asset_ref: SHA, parent_id: parseId("kr"), visible }),
        ],
      });
      const doc = (visible: boolean): Document => ({
        ...documentWith([node("inst", 20, 10, 40, 40, { kind: "instance", component_ref: parseId("k") })]),
        components: [template(visible)] as unknown as Document["components"],
      });
      const drawn = await exportAreasToPng({ document: doc(true), pageId: "page-1", scale: 1, renderer, assets: [pngAsset] });
      if (!drawn.ok) throw new Error(drawn.error);
      const png = decodePngForTest(drawn.files[0]!.bytes);
      near(png.rgba.subarray((5 * png.width + 35) * 4), GRID4_TEXEL(3, 0));
      const missing = await exportAreasToPng({ document: doc(true), pageId: "page-1", scale: 1, renderer, assets: [] });
      expect(missing).toMatchObject({ ok: false, error: expect.stringContaining("których nie ma w projekcie (1)") });
      expect((await exportAreasToPng({ document: doc(false), pageId: "page-1", scale: 1, renderer, assets: [] })).ok).toBe(true);
    });
  });
});
