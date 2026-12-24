import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fromJson, type Document } from "@layouthero/core";
import type { RenderRegion, RendererFrameScene, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import type { Camera } from "./types.ts";

/**
 * D05 in the viewport: a frame far from the origin, a negative origin or a page above 4096 px
 * must draw (a window around the camera is requested from the engine) instead of showing a
 * scene error. A fake renderer records what the viewport asks for.
 */

const fixturePath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json",
);

function documentWithRoot(geometry: { x: number; y: number; width: number; height: number }): Document {
  const document = fromJson(fs.readFileSync(fixturePath, "utf8"));
  const page = document.manifest.pages[0]!;
  const root = page.nodes.find((n) => !n.parent_id)!;
  root.geometry = { ...geometry, rotation: 0 };
  return document;
}

interface Harness {
  renderer: RustRenderer;
  frameCalls: Array<{ width: number; height: number; region: RenderRegion | undefined }>;
  projectShapes: ReturnType<typeof vi.fn>;
}

function fakeRenderer(): Harness {
  const frameCalls: Harness["frameCalls"] = [];
  const projectShapes = vi.fn((doc: Document, width: number, height: number) => ({
    revision: doc.manifest.revision,
    width,
    height,
    layoutContentHash: "fixed",
    nodes: [],
    diagnostics: [],
    png: new Uint8Array(),
    rgba: new Uint8Array(width * height * 4),
  }));
  const renderer: RustRenderer = {
    project: projectShapes,
    projectWire: projectShapes,
    projectShapes,
    projectShapesWire: projectShapes,
    projectFrame: (doc, width, height, options) => {
      const region = options?.region;
      frameCalls.push({ width, height, region });
      const w = region?.width ?? width;
      const h = region?.height ?? height;
      const scene: RendererFrameScene = {
        revision: doc.manifest.revision,
        width: w,
        height: h,
        layoutContentHash: `window-${region?.x}-${region?.y}`,
        nodes: [],
        diagnostics: [],
        png: new Uint8Array(),
        rgba: new Uint8Array(w * h * 4),
        stats: { mode: "full", drawn: 0, culled: 0, pixelsRedrawn: w * h, fullRedraw: true, dirtyRects: [] },
      };
      return scene;
    },
    hitTest: () => null,
    dispose: () => {},
  };
  return { renderer, frameCalls, projectShapes };
}

function mount(document: Document, camera: Camera, harness: Harness) {
  return render(
    <CanvasViewport
      document={document}
      pageId={document.manifest.pages[0]!.id.value}
      tool="select"
      onToolChange={() => undefined}
      selection={[]}
      onSelectionChange={() => undefined}
      onCommand={() => {
        throw new Error("no command expected");
      }}
      initialCamera={camera}
      loadRenderer={async () => harness.renderer}
    />,
  );
}

const view = () => screen.getByRole("application", { name: "Płótno projektu" });
const covers = (r: RenderRegion, x: number, y: number) => {
  const scale = r.scale ?? 1;
  return x >= r.x && y >= r.y && x < r.x + r.width / scale && y < r.y + r.height / scale;
};

const putImageData = vi.fn();

function mockViewport(width: number, height: number, dpr: number) {
  putImageData.mockClear();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () =>
      ({
        createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
        putImageData,
        clearRect: vi.fn(),
        drawImage: vi.fn(),
      }) as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height, toJSON: () => ({}),
  });
  Object.defineProperty(window, "devicePixelRatio", { value: dpr, configurable: true });
}

afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(window, "devicePixelRatio", { value: 1, configurable: true });
});

describe("D05 canvas viewport renders a window of the world", () => {
  it("draws a frame at x=20000 once the camera is on it: no scene error, window requested around it", async () => {
    mockViewport(1440, 900, 1);
    const harness = fakeRenderer();
    mount(documentWithRoot({ x: 20000, y: 0, width: 300, height: 200 }), { x: 19900, y: -50, zoom: 1 }, harness);
    await waitFor(() => expect(harness.frameCalls.length).toBeGreaterThan(0));
    expect(screen.queryByRole("alert")).toBeNull();
    const call = harness.frameCalls.at(-1)!;
    expect(call.region).toBeDefined();
    expect(covers(call.region!, 20000, 0)).toBe(true);
    expect(covers(call.region!, 20299, 199)).toBe(true);
    expect(call.region!.width).toBeLessThanOrEqual(4096);
    // Layout keeps the preview viewport, not the window.
    expect([call.width, call.height]).toEqual([1440, 810]);
    expect(harness.projectShapes).not.toHaveBeenCalled();
    await waitFor(() => expect(view().getAttribute("data-render-window")).not.toBe("none"));
    const [x] = view().getAttribute("data-render-window")!.split(",").map(Number);
    expect(x).toBeGreaterThan(19000);
  });

  it("draws a frame at a negative origin", async () => {
    mockViewport(1440, 900, 1);
    const harness = fakeRenderer();
    mount(documentWithRoot({ x: -800, y: -300, width: 300, height: 200 }), { x: -900, y: -350, zoom: 1 }, harness);
    await waitFor(() => expect(harness.frameCalls.length).toBeGreaterThan(0));
    expect(screen.queryByRole("alert")).toBeNull();
    const region = harness.frameCalls.at(-1)!.region!;
    expect(region.x).toBeLessThan(0);
    expect(region.y).toBeLessThan(0);
    expect(covers(region, -800, -300)).toBe(true);
    expect(covers(region, -501, -101)).toBe(true);
  });

  it("draws a page wider than 4096 px instead of a scene error", async () => {
    mockViewport(1440, 900, 1);
    const harness = fakeRenderer();
    mount(documentWithRoot({ x: 0, y: 0, width: 6000, height: 400 }), { x: 4500, y: 0, zoom: 1 }, harness);
    await waitFor(() => expect(harness.frameCalls.length).toBeGreaterThan(0));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(covers(harness.frameCalls.at(-1)!.region!, 5000, 100)).toBe(true);
  });

  it("at DPR 2 asks for two bitmap pixels per page px and lays the bitmap at its origin", async () => {
    mockViewport(1440, 900, 2);
    const harness = fakeRenderer();
    mount(documentWithRoot({ x: 20000, y: 0, width: 300, height: 200 }), { x: 19900, y: -50, zoom: 1 }, harness);
    await waitFor(() => expect(harness.frameCalls.at(-1)?.region?.scale).toBe(2));
    const region = harness.frameCalls.at(-1)!.region!;
    expect(covers(region, 19900, -50)).toBe(true);
    expect(covers(region, 19900 + 1439.5, -50 + 899.5)).toBe(true);
    await waitFor(() => expect(view().getAttribute("data-render-window")).toBe(
      `${region.x},${region.y},${region.width / 2},${region.height / 2}`,
    ));
    expect(view().getAttribute("data-render-scale")).toBe("2");
    const bitmap = view().querySelector("canvas.lh-canvas-bitmap") as HTMLCanvasElement;
    expect(bitmap.style.transform).toBe(`translate(${region.x}px, ${region.y}px) scale(0.5)`);
    expect(bitmap.width).toBe(region.width);
    expect(bitmap.height).toBe(region.height);
    await waitFor(() => expect(putImageData).toHaveBeenCalled());
    const painted = putImageData.mock.calls.at(-1)![0] as { width: number; height: number };
    expect([painted.width, painted.height]).toEqual([region.width, region.height]);
  });

  it("the whole view is asked for at zoom 8 and at zoom 0.1, with a bitmap of the size of the view", async () => {
    mockViewport(1440, 900, 1);
    for (const camera of [{ x: 20010, y: 20, zoom: 8 }, { x: 19000, y: 0, zoom: 0.1 }]) {
      const harness = fakeRenderer();
      const mounted = mount(documentWithRoot({ x: 20000, y: 0, width: 300, height: 200 }), camera, harness);
      await waitFor(() => expect(harness.frameCalls.length).toBeGreaterThan(0));
      const region = harness.frameCalls.at(-1)!.region!;
      expect(region.scale).toBe(camera.zoom);
      expect(covers(region, camera.x, camera.y)).toBe(true);
      expect(covers(region, camera.x + 1439 / camera.zoom, camera.y + 899 / camera.zoom)).toBe(true);
      expect(region.width).toBeLessThanOrEqual(1440 * 1.3);
      expect(region.height).toBeLessThanOrEqual(900 * 1.3);
      expect(screen.queryByRole("alert")).toBeNull();
      mounted.unmount();
    }
  });

  it("a pan inside the margin of the window asks the engine for nothing", async () => {
    mockViewport(1440, 900, 1);
    const harness = fakeRenderer();
    mount(documentWithRoot({ x: 10, y: 10, width: 300, height: 200 }), { x: 0, y: 0, zoom: 1 }, harness);
    await waitFor(() => expect(view().getAttribute("data-render-window")).not.toBe("none"));
    const drawn = harness.frameCalls.length;
    const window = view().getAttribute("data-render-window");
    for (let step = 0; step < 10; step += 1) fireEvent.wheel(view(), { deltaX: 10, deltaY: 6 });
    await waitFor(() => expect(view().getAttribute("data-camera")).toBe("100.0,60.0,1.000"));
    expect(harness.frameCalls.length).toBe(drawn);
    expect(view().getAttribute("data-render-window")).toBe(window);
    // Out of the margin it does, at once.
    fireEvent.wheel(view(), { deltaX: 400, deltaY: 0 });
    await waitFor(() => expect(harness.frameCalls.length).toBeGreaterThan(drawn));
    expect(covers(harness.frameCalls.at(-1)!.region!, 500 + 1439, 60)).toBe(true);
  });

  it("reports a clear message, not a blank canvas, when the renderer cannot draw a window", async () => {
    mockViewport(1440, 900, 1);
    const harness = fakeRenderer();
    delete (harness.renderer as { projectFrame?: unknown }).projectFrame;
    mount(documentWithRoot({ x: 20000, y: 0, width: 300, height: 200 }), { x: 19900, y: 0, zoom: 1 }, harness);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Nie udało się narysować tej części płótna/);
  });
});
