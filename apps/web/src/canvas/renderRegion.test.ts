/**
 * @vitest-environment node
 *
 * D05: surface and window math for pages that do not fit one raster (far frame, negative
 * origin, huge page). Pure functions, no renderer.
 */
import { describe, expect, it } from "vitest";
import { fromJson } from "@layouthero/core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MAX_RENDER_WINDOW_PIXELS,
  MAX_WINDOW_AXIS,
  PLAIN_GRID,
  cameraOnGrid,
  coversView,
  deviceGrid,
  keepRenderWindow,
  needsRenderWindow,
  renderWindowForCamera,
  sameRenderWindow,
  screenScale,
  type RenderWindow,
} from "./renderRegion.ts";
import { canvasSurfaceForPage, surfaceForPage } from "./surface.ts";

const fixture = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json",
);
const VIEW = { width: 1440, height: 900 };

function pageWith(geometry: { x: number; y: number; width: number; height: number }) {
  const doc = fromJson(fs.readFileSync(fixture, "utf8"));
  const page = doc.manifest.pages[0]!;
  const root = page.nodes.find((n) => !n.parent_id)!;
  root.geometry = { ...geometry, rotation: 0 };
  return { page, root };
}

const covers = (w: { x: number; y: number; width: number; height: number }, x: number, y: number) =>
  x >= w.x && y >= w.y && x < w.x + w.width && y < w.y + w.height;

describe("D05 canvasSurfaceForPage", () => {
  it("accepts a page far beyond 4096 px where the strict surface refuses it", () => {
    const { page } = pageWith({ x: 20000, y: 0, width: 300, height: 200 });
    const strict = surfaceForPage(page);
    expect(strict.ok).toBe(false); // legacy contract kept for thumbnails
    const surface = canvasSurfaceForPage(page);
    expect(surface.ok).toBe(true);
    if (!surface.ok) return;
    expect(surface.bounds.maxX).toBe(20300);
    expect(surface.warnings).toEqual([]);
  });

  it("accepts a wider-than-4096 page and a negative origin without warnings", () => {
    const wide = canvasSurfaceForPage(pageWith({ x: 0, y: 0, width: 6000, height: 300 }).page);
    expect(wide.ok && wide.bounds.maxX).toBe(6000);
    const neg = canvasSurfaceForPage(pageWith({ x: -900, y: -40, width: 300, height: 200 }).page);
    expect(neg.ok && neg.bounds.minX).toBe(-900);
    expect(neg.ok && neg.warnings).toEqual([]);
  });

  it("still rejects non-finite geometry", () => {
    const { page, root } = pageWith({ x: 0, y: 0, width: 10, height: 10 });
    root.geometry.width = Number.POSITIVE_INFINITY;
    expect(canvasSurfaceForPage(page).ok).toBe(false);
  });

  it("needsRenderWindow only when roots leave the fixed 1440x810 raster", () => {
    const surface = { width: 1440, height: 810 };
    const b = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY });
    expect(needsRenderWindow(b(0, 0, 1440, 810), surface)).toBe(false);
    expect(needsRenderWindow(b(0, 0, 1441, 810), surface)).toBe(true);
    expect(needsRenderWindow(b(0, 0, 100, 811), surface)).toBe(true);
    expect(needsRenderWindow(b(-1, 0, 100, 100), surface)).toBe(true);
    expect(needsRenderWindow(b(0, -0.5, 100, 100), surface)).toBe(true);
    expect(needsRenderWindow(b(0, 0, 20300, 200), surface)).toBe(true);
  });
});

const px = (window: RenderWindow) => window.pixelWidth * window.pixelHeight;

describe("P1-B-01 the window and the bitmap", () => {
  it("a frame at x=20000 is inside the window once the camera is on it, and not before", () => {
    const home = renderWindowForCamera({ x: 0, y: 0, zoom: 1 }, VIEW, 1);
    expect(covers(home, 20050, 100)).toBe(false);
    const panned = renderWindowForCamera({ x: 19900, y: -50, zoom: 1 }, VIEW, 1);
    expect(covers(panned, 20050, 100)).toBe(true);
    expect(covers(panned, 19900, -50)).toBe(true);
    expect(covers(panned, 19900 + 1439, -50 + 899)).toBe(true);
  });

  it("covers a negative origin", () => {
    const win = renderWindowForCamera({ x: -700, y: -300, zoom: 1 }, VIEW, 1);
    expect(win.x).toBeLessThan(0);
    expect(win.y).toBeLessThan(0);
    expect(covers(win, -700, -300)).toBe(true);
    expect(covers(win, -700 + 1439, -300 + 899)).toBe(true);
  });

  it("covers the whole view at every zoom and pixel ratio, with a bitmap the engine takes", () => {
    for (const view of [VIEW, { width: 890, height: 603 }, { width: 2, height: 2 }, { width: 3840, height: 2160 }]) {
      for (const dpr of [1, 1.25, 1.5, 2, 3]) {
        for (const zoom of [0.05, 0.1, 0.18, 0.31, 0.5, 1, 1.37, 2, 4, 8]) {
          for (const [x, y] of [[0, 0], [19900.37, -50.9], [-123456.5, 99999.25]] as const) {
            const camera = { x, y, zoom };
            const window = renderWindowForCamera(camera, view, zoom * dpr);
            const at = `${view.width}x${view.height} dpr ${dpr} zoom ${zoom} at ${x},${y}`;
            expect(coversView(window, camera, view), at).toBe(true);
            expect(Number.isInteger(window.pixelWidth) && window.pixelWidth >= 1, at).toBe(true);
            expect(Number.isInteger(window.pixelHeight) && window.pixelHeight >= 1, at).toBe(true);
            expect(window.pixelWidth, at).toBeLessThanOrEqual(MAX_WINDOW_AXIS);
            expect(window.pixelHeight, at).toBeLessThanOrEqual(MAX_WINDOW_AXIS);
            expect(px(window), at).toBeLessThanOrEqual(MAX_RENDER_WINDOW_PIXELS);
            // The first pixel is on the grid of the page: windows of one scale agree on their pixels.
            for (const edge of [window.x, window.y]) {
              expect(Math.abs(edge * window.scale - Math.round(edge * window.scale)), at).toBeLessThan(1e-6);
            }
          }
        }
      }
    }
  });

  it("has one bitmap pixel for one pixel of the screen while the view fits a bitmap", () => {
    for (const dpr of [1, 1.5, 2]) {
      for (const zoom of [0.1, 0.5, 1, 2, 8]) {
        const camera = { x: 20010, y: 40, zoom };
        expect(renderWindowForCamera(camera, VIEW, zoom * dpr).scale).toBe(zoom * dpr);
      }
    }
    // The bitmap depends on the size of the view, not on the zoom.
    const sizes = [0.1, 1, 8].map((zoom) => px(renderWindowForCamera({ x: 0, y: 0, zoom }, VIEW, zoom)));
    expect(Math.max(...sizes) / Math.min(...sizes)).toBeLessThan(1.01);
  });

  it("a view with more pixels than a bitmap may have is drawn whole, at a lower scale", () => {
    const camera = { x: 0, y: 0, zoom: 1 };
    const view = { width: 3840, height: 2160 };
    const window = renderWindowForCamera(camera, view, 2);
    expect(window.scale).toBeLessThan(2);
    expect(window.scale).toBeGreaterThan(0.95);
    expect(coversView(window, camera, view)).toBe(true);
  });
});

describe("P1-B-01 the camera on the pixels of the screen", () => {
  it("moves by half a device pixel at most, and the page then begins on a whole one", () => {
    for (const grid of [PLAIN_GRID, deviceGrid(293, 104, 2), deviceGrid(293.33, 104.7, 1.5)]) {
      for (const zoom of [0.1, 0.37, 1, 3.3, 8]) {
        const free = { x: 1234.567, y: -89.123, zoom };
        const camera = cameraOnGrid(free, grid);
        const scale = screenScale(free, grid);
        expect(camera.zoom).toBe(zoom);
        expect(Math.abs(camera.x - free.x) * scale).toBeLessThanOrEqual(0.5 + 1e-9);
        expect(Math.abs(camera.y - free.y) * scale).toBeLessThanOrEqual(0.5 + 1e-9);
        for (const [at, offset] of [[camera.x, grid.left], [camera.y, grid.top]] as const) {
          const edge = at * scale - offset;
          expect(Math.abs(edge - Math.round(edge))).toBeLessThan(1e-6);
        }
        // Once on the grid it stays there.
        const again = cameraOnGrid(camera, grid);
        expect(again.x).toBeCloseTo(camera.x, 9);
        expect(again.y).toBeCloseTo(camera.y, 9);
      }
    }
  });

  it("takes a broken pixel ratio for 1", () => {
    for (const dpr of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(deviceGrid(10, 10, dpr)).toEqual(PLAIN_GRID);
  });
});

describe("D05 keepRenderWindow", () => {
  it("keeps the window for small pans and replaces it when the view leaves it or the scale changes", () => {
    const camera = { x: 19900, y: 0, zoom: 1 };
    const win = renderWindowForCamera(camera, VIEW, 2);
    expect(keepRenderWindow(win, { ...camera, x: camera.x + 100 }, VIEW, 2)).toBe(true);
    expect(keepRenderWindow(win, { ...camera, x: camera.x + 2000 }, VIEW, 2)).toBe(false);
    expect(keepRenderWindow(win, { ...camera, zoom: 0.5 }, VIEW, 1)).toBe(false);
    // The view is still inside after a zoom-in, but the picture would not be sharp.
    expect(keepRenderWindow(win, { ...camera, zoom: 2 }, VIEW, 4)).toBe(false);
    expect(keepRenderWindow(win, camera, VIEW, 1)).toBe(false);
    expect(keepRenderWindow(null, camera, VIEW, 2)).toBe(false);
  });

  it("far out a pan of a tenth of the view does not draw again", () => {
    const camera = { x: 19000, y: 0, zoom: 0.1 };
    const win = renderWindowForCamera(camera, VIEW, 0.1);
    expect(keepRenderWindow(win, { ...camera, x: camera.x + 1440 }, VIEW, 0.1)).toBe(true);
    expect(keepRenderWindow(win, { ...camera, x: camera.x + 9000 }, VIEW, 0.1)).toBe(false);
  });

  it("sameRenderWindow compares by value", () => {
    const a = renderWindowForCamera({ x: 0, y: 0, zoom: 1 }, VIEW, 1);
    expect(sameRenderWindow(a, { ...a })).toBe(true);
    expect(sameRenderWindow(a, { ...a, x: a.x + 1 })).toBe(false);
    expect(sameRenderWindow(a, { ...a, scale: 2 })).toBe(false);
    expect(sameRenderWindow(a, null)).toBe(false);
  });
});
