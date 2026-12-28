/**
 * @vitest-environment node
 *
 * P2-B-12: a picture larger than the 4096 px engine surface is drawn in tiles. The real engine draws the same
 * page once as a whole and once in small tiles; the pixels must be the same, or a seam would show.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseId, type Document, type Node } from "@layouthero/core";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { documentOf, layer, words } from "../test/realDoc.ts";
import { exportAreasToPng } from "./exportAreas.ts";
import { decodePng, pixelAt } from "./png.test.util.ts";
import { layoutOnly, tiledPng } from "@layouthero/export";

const wasmPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..", "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const describeWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip
const open = () => openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));

const colour = (r: number, g: number, b: number, a = 255) => ({ r, g, b, a });
const surface = (value: unknown) => ({ surface: value }) as unknown as Partial<Node>;
/** Everything that reaches past its own box or depends on the position: shadows, blurs, gradients, turned text. */
const rich = (): Document =>
  documentOf("Tiles", [[
    layer("frame", "Page", [0, 0, 700, 500], { rgb: [250, 248, 240] }),
    layer("rect", "Gradient", [20, 20, 600, 300], {
      inside: "Page",
      ...surface({
        corners: { radii: [40, 10, 60, 0], smooth: 0, proportion_lock: false },
        fills: [{ id: "f", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 1, stops: [{ id: "a", offset: 0, color: colour(200, 20, 30) }, { id: "b", offset: 1, color: colour(20, 40, 200) }] } } }],
        shadows: [{ id: "s", visible: true, kind: "outer", blur: 40, spread: 6, offset_x: 25, offset_y: 30, color: colour(0, 0, 0, 140) }],
      }),
    }),
    layer("rect", "Turned", [250, 200, 300, 120], {
      inside: "Page",
      rgb: [20, 160, 60],
      ...surface({ strokes: [{ id: "k", visible: true, thickness: 7, align: "center", cap: "round", join: "round", dash: [23, 11], color: colour(10, 10, 10) }] }),
      geometry: { x: 250, y: 200, width: 300, height: 120, rotation: 31 },
    }),
    layer("ellipse", "Soft", [120, 180, 220, 220], { inside: "Page", rgb: [240, 180, 20], ...surface({ blur: { kind: "layer", radius: 24 } }) }),
    layer("rect", "Glass", [200, 60, 260, 380], { inside: "Page", ...surface({ blur: { kind: "background", radius: 18 }, fills: [{ id: "g", visible: true, opacity: 0.4, blend: "normal", paint: { kind: "solid", color: colour(255, 255, 255) } }] }) }),
    layer("text", "Words", [40, 380, 620, 90], { inside: "Page", rgb: [30, 30, 30], ...words("Tiles must not cut letters, żółw", 38) }),
  ]]);

describeWasm("P2-B-12 tiled pictures on the real engine", () => {
  it("tiles give the same pixels as one surface", { timeout: 60_000 }, async () => {
    const renderer = await open();
    try {
      const document = rich();
      const region = { x: -30, y: -20, width: 760, height: 560 };
      const whole = decodePng(renderer.projectShapesRegion!(document, 700, 500, region).png);
      for (const tileSide of [760, 256, 173]) {
        const tiled = decodePng(await tiledPng({ renderer, document, width: 700, height: 500, region, tileSide }));
        expect([tiled.width, tiled.height]).toEqual([760, 560]);
        let different = 0;
        let worst = 0;
        for (let i = 0; i < whole.rgba.length; i += 1) {
          const by = Math.abs(whole.rgba[i]! - tiled.rgba[i]!);
          if (by > 0) different += 1;
          worst = Math.max(worst, by);
        }
        // Smooth edges and blurs are rounded from the tile's own corner: one level of 255 in a few values, never more.
        expect(worst, `${different} values differ`).toBeLessThanOrEqual(tileSide === 760 ? 0 : 1);
        expect(different).toBeLessThanOrEqual(whole.rgba.length * 0.0005);
      }
    } finally {
      renderer.dispose();
    }
  });

  // 0.2.6: further blurs and a progressive one reach as far as they say, so a tile needs that much around it too.
  it.each(["layer", "background"])("tiles give the same pixels with several %s blurs and with a progressive one", { timeout: 60_000 }, async (kind) => {
    const renderer = await open();
    try {
      const blur = (radius: number) => ({ kind, radius });
      const progressive = { ...blur(0), progressive: { x0: 0, y0: 0, x1: 1, y1: 1, start: 30 } };
      const glass = { fills: [{ id: "g", visible: true, opacity: 0.3, blend: "normal", paint: { kind: "solid", color: colour(255, 255, 255) } }] };
      for (const [what, value] of [["several", { blur: blur(14), more_blur: [blur(14), blur(14)] }], ["progressive", { blur: progressive }]] as const) {
        const document = documentOf("Blurs", [[
          // Ends 18 px above the tile edge at 256: a tile that is drawn with too little around it misses the stripe.
          layer("rect", "Stripe", [90, 214, 420, 24], { rgb: [20, 40, 200] }),
          // A background blur shows through glass only; a box with a color of its own would hide it.
          layer("rect", "Box", [150, 120, 260, 180], kind === "layer" ? { rgb: [200, 20, 30], ...surface(value) } : surface({ ...value, ...glass })),
        ]]);
        const region = { x: 0, y: 0, width: 600, height: 420 };
        const whole = decodePng(renderer.projectShapesRegion!(document, 600, 420, region).png);
        const tiled = decodePng(await tiledPng({ renderer, document, width: 600, height: 420, region, tileSide: 128 }));
        const worst = whole.rgba.reduce((most, value, at) => Math.max(most, Math.abs(value - tiled.rgba[at]!)), 0);
        expect.soft(worst, what).toBeLessThanOrEqual(1);
      }
    } finally {
      renderer.dispose();
    }
  });

  // Letters are blurred as a picture of their own, so a tile needs the letters around it too.
  it("tiles give the same pixels with several blurs on letters and with a progressive one", { timeout: 60_000 }, async () => {
    const renderer = await open();
    try {
      const blur = { kind: "layer", radius: 12 };
      const progressive = { kind: "layer", radius: 0, progressive: { x0: 0, y0: 0, x1: 1, y1: 0, start: 24 } };
      for (const [what, value] of [["several", { blur, more_blur: [blur] }], ["progressive", { blur: progressive }]] as const) {
        const document = documentOf("Letters", [[
          layer("text", "Words", [20, 90, 560, 90], { rgb: [20, 20, 20], ...words("Blur of letters", 56), ...surface({ on_content: true, ...value }) }),
        ]]);
        const region = { x: 0, y: 0, width: 600, height: 320 };
        const whole = decodePng(renderer.projectShapesRegion!(document, 600, 320, region).png);
        const tiled = decodePng(await tiledPng({ renderer, document, width: 600, height: 320, region, tileSide: 97 }));
        const worst = whole.rgba.reduce((most, value, at) => Math.max(most, Math.abs(value - tiled.rgba[at]!)), 0);
        expect.soft(worst, what).toBeLessThanOrEqual(1);
      }
    } finally {
      renderer.dispose();
    }
  });

  it("a root that fills the viewport is as wide as the picture, not as wide as one surface", { timeout: 60_000 }, async () => {
    const renderer = await open();
    try {
      const document = documentOf("Fill", [[
        layer("frame", "Bar", [0, 0, 100, 40], { size_mode: ["fill", "fixed"], rgb: [200, 20, 30] }),
      ]]);
      document.manifest.pages[0]!.export_areas = [{ id: parseId("a"), name: "Wide", rect: { x: 0, y: 0, width: 1440, height: 40 } }];
      const result = await exportAreasToPng({ document, pageId: "page-1", scale: 3, renderer });
      if (!result.ok) throw new Error(result.error);
      const image = decodePng(result.files[0]!.bytes);
      expect([image.width, image.height]).toEqual([4320, 120]);
      for (const x of [0, 4095, 4096, 4319]) expect(pixelAt(image, x, 60)).toEqual([200, 20, 30, 255]);
    } finally {
      renderer.dispose();
    }
  });

  it("the layout pass gives the boxes of the drawn scene", async () => {
    const renderer = await open();
    try {
      const document = rich();
      expect(layoutOnly(renderer, document, 700, 500).nodes.map(({ id, x, y, width, height }) => ({ id, x, y, width, height })))
        .toEqual(renderer.projectShapes(document, 700, 500).nodes.map(({ id, x, y, width, height }) => ({ id, x, y, width, height })));
    } finally {
      renderer.dispose();
    }
  });

  it("a blur too large for a live preview is in the file at every scale", { timeout: 60_000 }, async () => {
    const renderer = await open();
    try {
      const document = documentOf("Blur", [[layer("rect", "Fog", [60, 60, 500, 300], { rgb: [1, 2, 3], ...surface({ blur: { kind: "layer", radius: 20 } }) })]]);
      document.manifest.pages[0]!.export_areas = [{ id: parseId("a"), name: "Hero", rect: { x: 0, y: 0, width: 620, height: 420 } }];
      for (const scale of [1, 2, 3] as const) {
        const result = await exportAreasToPng({ document, pageId: "page-1", scale, renderer });
        if (!result.ok) throw new Error(result.error);
        expect(result.warnings).toEqual([]);
        const picture = decodePng(result.files[0]!.bytes);
        // How opaque the picture is across the left edge: the layer fades in, without the blur it would start at once at x = 60.
        const cover = [40, 50, 60, 70, 90].map((x) => pixelAt(picture, x * scale, 210 * scale)[3]!);
        expect([...cover].sort((a, b) => a - b), `scale ${scale}: ${cover}`).toEqual(cover);
        expect(cover[3]! - cover[1]!, `scale ${scale}: ${cover}`).toBeGreaterThan(40);
        expect(new Set(cover).size, `scale ${scale}: ${cover}`).toBe(5);
      }
    } finally {
      renderer.dispose();
    }
  });

  it("an aborted run stops between two tiles", async () => {
    const renderer = await open();
    try {
      const document = documentOf("Stop", [[layer("rect", "Box", [0, 0, 1440, 960], { rgb: [1, 2, 3] })]]);
      document.manifest.pages[0]!.export_areas = [{ id: parseId("a"), name: "Big", rect: { x: 0, y: 0, width: 1440, height: 960 } }];
      const controller = new AbortController();
      const run = exportAreasToPng({ document, pageId: "page-1", scale: 3, renderer, signal: controller.signal, onProgress: () => setTimeout(() => controller.abort(), 0) });
      expect(await run).toMatchObject({ ok: false, cancelled: true });
    } finally {
      renderer.dispose();
    }
  });
});
