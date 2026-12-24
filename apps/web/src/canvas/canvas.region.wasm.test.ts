/**
 * @vitest-environment node
 *
 * D05 through the real lh_adapter.wasm: a page with frames at x=0, x=20000 and x=-5000 renders
 * non-empty pixels for each when the camera (window) is on it, with world-space scene boxes
 * and hit testing. Also pins what export does with the same far geometry.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { buildExportAreaDerivedDocument, exportAreasToPng } from "../export/exportAreas.ts";
import { decodePng, pixelAt } from "../export/png.test.util.ts";
import { engineRegion, renderWindowForCamera, visibleWorldRect } from "./renderRegion.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

const RED: [number, number, number] = [220, 40, 40];
const GREEN: [number, number, number] = [30, 160, 60];
const BLUE: [number, number, number] = [30, 60, 220];
const VIEW = { width: 1440, height: 900 };

function frame(
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  rgb: [number, number, number],
  parent: string | null = null,
  children: string[] = [],
): Node {
  return {
    id: parseId(id),
    kind: parent ? "rect" : "frame",
    name: id,
    parent_id: parent ? parseId(parent) : null,
    children: children.map(parseId),
    visible: true,
    locked: false,
    geometry: { x, y, width: w, height: h, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [100000, 100000],
    paint: { kind: "solid", r: rgb[0], g: rgb[1], b: rgb[2], a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

/** The editor strips page metadata (export areas) before projecting; so does this test. */
function renderDocument(): Document {
  const doc = farDocument();
  const { export_areas: _areas, ...page } = doc.manifest.pages[0]!;
  return { ...doc, manifest: { ...doc.manifest, pages: [page] } };
}

function farDocument(): Document {
  const nodes = [
    frame("home", 0, 0, 300, 200, RED),
    frame("far", 20000, 100, 400, 300, GREEN, null, ["far-kid"]),
    frame("far-kid", 50, 50, 100, 80, BLUE, "far"), // parent-relative: world 20050,150
    frame("neg", -5000, -700, 300, 200, BLUE),
  ];
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-d05"),
      project_id: parseId("proj-d05"),
      title: "D05 far frames",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes,
          ordered_root_ids: [parseId("home"), parseId("far"), parseId("neg")],
          export_areas: [
            { id: parseId("area-far"), name: "Far", rect: { x: 20000, y: 100, width: 400, height: 300 } },
            { id: parseId("area-huge"), name: "Huge", rect: { x: 0, y: 0, width: 5000, height: 100 } },
          ],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

type Rgb = [number, number, number];
const at = (rgba: Uint8Array, width: number, x: number, y: number): [number, number, number, number] => {
  const i = (y * width + x) * 4;
  return [rgba[i]!, rgba[i + 1]!, rgba[i + 2]!, rgba[i + 3]!];
};
const countColour = (rgba: Uint8Array, rgb: Rgb) => {
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i] === rgb[0] && rgba[i + 1] === rgb[1] && rgba[i + 2] === rgb[2] && rgba[i + 3] === 255) n += 1;
  }
  return n;
};
const nonEmpty = (rgba: Uint8Array) => {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 0) return true;
  return false;
};

withWasm("D05 render region with the real lh_adapter.wasm", () => {
  async function open() {
    return openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  }

  it("renders non-empty pixels for the frame at 0 and for the frame at 20000 when the camera is on each", async () => {
    const renderer = await open();
    try {
      const doc = renderDocument();
      const project = (camera: { x: number; y: number; zoom: number }) => {
        const win = renderWindowForCamera(camera, VIEW, camera.zoom);
        const scene = renderer.projectFrame!(doc, 1440, 810, {
          profile: "shapes",
          region: engineRegion(win),
        });
        return { win, scene, rgba: scene.rgba.slice() };
      };

      const home = project({ x: 0, y: 0, zoom: 1 });
      expect(nonEmpty(home.rgba)).toBe(true);
      expect(countColour(home.rgba, RED)).toBe(300 * 200);
      expect(countColour(home.rgba, GREEN)).toBe(0); // 20000 is outside this window

      const far = project({ x: 19900, y: 50, zoom: 1 });
      expect(far.scene.width).toBe(far.win.pixelWidth);
      expect(far.scene.height).toBe(far.win.pixelHeight);
      expect(nonEmpty(far.rgba)).toBe(true);
      expect(countColour(far.rgba, GREEN)).toBe(400 * 300 - 100 * 80); // frame minus the nested blue child
      expect(countColour(far.rgba, BLUE)).toBe(100 * 80);
      expect(countColour(far.rgba, RED)).toBe(0);
      // Exact placement: the frame's top-left lands at (20000 - win.x, 100 - win.y).
      const px = at(far.rgba, far.win.width, 20000 - far.win.x + 5, 100 - far.win.y + 5);
      expect(px).toEqual([...GREEN, 255]);
      const kid = at(far.rgba, far.win.width, 20050 - far.win.x + 5, 150 - far.win.y + 5);
      expect(kid).toEqual([...BLUE, 255]);

      // Scene boxes are world space whatever the window.
      const boxes = Object.fromEntries(far.scene.nodes.map((n) => [n.id, [n.x, n.y, n.width, n.height]]));
      expect(boxes["far"]).toEqual([20000, 100, 400, 300]);
      expect(boxes["home"]).toEqual([0, 0, 300, 200]);
      expect(boxes["neg"]).toEqual([-5000, -700, 300, 200]);

      // Hit testing takes world coordinates.
      expect(renderer.hitTest(20300, 350)).toBe("far");
      expect(renderer.hitTest(20060, 160)).toBe("far-kid");
      expect(renderer.hitTest(19950, 50)).toBeNull();
    } finally {
      renderer.dispose();
    }
  });

  it("renders a frame at a negative origin", async () => {
    const renderer = await open();
    try {
      const win = renderWindowForCamera({ x: -5100, y: -800, zoom: 1 }, VIEW, 1);
      expect(win.x).toBeLessThan(0);
      const scene = renderer.projectFrame!(renderDocument(), 1440, 810, {
        profile: "shapes",
        region: engineRegion(win),
      });
      const rgba = scene.rgba.slice();
      expect(countColour(rgba, BLUE)).toBe(300 * 200);
      expect(at(rgba, win.width, -5000 - win.x + 10, -700 - win.y + 10)).toEqual([...BLUE, 255]);
    } finally {
      renderer.dispose();
    }
  });

  it("a window with two pixels for a page px has four times the pixels, and the same boxes and hits", async () => {
    const renderer = await open();
    try {
      const win = renderWindowForCamera({ x: 19900, y: 50, zoom: 1 }, VIEW, 2);
      const scene = renderer.projectFrame!(renderDocument(), 1440, 810, { profile: "shapes", region: engineRegion(win) });
      const rgba = scene.rgba.slice();
      expect([scene.width, scene.height]).toEqual([win.pixelWidth, win.pixelHeight]);
      expect(countColour(rgba, GREEN)).toBe((400 * 300 - 100 * 80) * 4);
      expect(countColour(rgba, BLUE)).toBe(100 * 80 * 4);
      const kid = at(rgba, scene.width, (20050 - win.x) * 2, (150 - win.y) * 2);
      expect(kid).toEqual([...BLUE, 255]);
      const box = scene.nodes.find((n) => n.id === "far")!;
      expect([box.x, box.y, box.width, box.height]).toEqual([20000, 100, 400, 300]);
      expect(renderer.hitTest(20060, 160)).toBe("far-kid");
    } finally {
      renderer.dispose();
    }
  });

  it("window pixels equal the same pixels of the unwindowed render (no seam, no shift)", async () => {
    const renderer = await open();
    try {
      const doc = renderDocument();
      const whole = renderer.projectFrame!(doc, 1440, 810, { profile: "shapes" });
      const wholeRgba = whole.rgba.slice();
      const win = { x: 100, y: 50, width: 800, height: 400 };
      const part = renderer.projectFrame!(doc, 1440, 810, { profile: "shapes", region: win });
      const partRgba = part.rgba.slice();
      for (let y = 0; y < win.height; y += 37) {
        for (let x = 0; x < win.width; x += 29) {
          expect(at(partRgba, win.width, x, y)).toEqual(at(wholeRgba, 1440, x + win.x, y + win.y));
        }
      }
    } finally {
      renderer.dispose();
    }
  });

  it("the PNG path takes a region too", async () => {
    const renderer = await open();
    try {
      const scene = renderer.projectShapesRegion!(renderDocument(), 1440, 810, {
        x: 19900,
        y: 0,
        width: 600,
        height: 500,
      });
      expect([scene.width, scene.height]).toEqual([600, 500]);
      expect(scene.png.byteLength).toBeGreaterThan(8);
      expect(countColour(scene.rgba, GREEN)).toBeGreaterThan(0);
    } finally {
      renderer.dispose();
    }
  });

  it("rejects an illegal region with a clear error instead of drawing garbage", async () => {
    const renderer = await open();
    try {
      const doc = renderDocument();
      for (const region of [
        { x: 0, y: 0, width: 4097, height: 100 },
        { x: 0, y: 0, width: 0, height: 100 },
        { x: 0.5, y: 0, width: 100, height: 100 },
      ]) {
        expect(() => renderer.projectFrame!(doc, 1440, 810, { profile: "shapes", region })).toThrow(/region|invalid viewport/i);
      }
    } finally {
      renderer.dispose();
    }
  });

  it("export of an area far from the origin works through the existing export path", async () => {
    const renderer = await open();
    try {
      const result = await exportAreasToPng({
        document: farDocument(),
        pageId: "page-1",
        scale: 1,
        renderer,
        areaIds: ["area-far"],
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect([result.files[0]!.width, result.files[0]!.height]).toEqual([400, 300]);
      expect(result.files[0]!.byteSize).toBeGreaterThan(100);
    } finally {
      renderer.dispose();
    }
  });

  it("export of an area keeps a nested child where it is", async () => {
    const renderer = await open();
    try {
      const rect = { x: 20000, y: 100, width: 400, height: 300 };
      const derived = buildExportAreaDerivedDocument(farDocument(), "page-1", rect, 1)!;
      const scene = renderer.projectShapes(derived, 400, 300);
      expect(countColour(scene.rgba, BLUE)).toBe(100 * 80);
      expect(at(scene.rgba, 400, 55, 55)).toEqual([...BLUE, 255]); // child at 50,50 inside the area
    } finally {
      renderer.dispose();
    }
  });

  // P2-B-12: the export draws in tiles, so an area wider than one 4096 px surface is a complete file.
  it("export draws an area over 4096 px completely, and refuses one no picture can hold by name (not blank, not silent)", async () => {
    const renderer = await open();
    try {
      const wide = async (width: number) => {
        const document = farDocument();
        // The far frame then lies at 4000..4400 of the picture: across the edge of the engine surface.
        document.manifest.pages[0]!.export_areas![1]!.rect = { x: 16_000, y: 110, width, height: 30 };
        return exportAreasToPng({ document, pageId: "page-1", scale: 1, renderer, areaIds: ["area-huge"] });
      };
      const result = await wide(5000);
      if (!result.ok) throw new Error(result.error);
      const picture = decodePng(result.files[0]!.bytes);
      expect([picture.width, picture.height]).toEqual([5000, 30]);
      for (const x of [4001, 4095, 4096, 4399]) expect(pixelAt(picture, x, 15), `x=${x}`).toEqual([...GREEN, 255]);
      for (const x of [3999, 4400]) expect(pixelAt(picture, x, 15).slice(0, 3), `x=${x}`).not.toEqual(GREEN);

      const refused = await wide(40_000);
      expect(refused).toMatchObject({ ok: false, tooLarge: true });
      if (!refused.ok) expect(refused.error).toMatch(/Huge/);
    } finally {
      renderer.dispose();
    }
  });

  it("visible world rect of the camera used above matches the window it asked for", () => {
    const camera = { x: 19900, y: 50, zoom: 1 };
    const vis = visibleWorldRect(camera, VIEW);
    const win = renderWindowForCamera(camera, VIEW, camera.zoom);
    expect(win.x).toBeLessThanOrEqual(vis.x);
    expect(win.x + win.width).toBeGreaterThanOrEqual(vis.x + vis.width);
  });
});
