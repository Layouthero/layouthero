import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";
import {
  DocumentStore,
  FORMAT_VERSION,
  parseId,
  type Document,
  type Node,
} from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { CanvasViewport } from "./CanvasViewport.tsx";
import { applyCanvasCommand } from "./connectCanvas.ts";
import {
  buildPixelPreviewDocument,
  computePixelGridLines,
  extractRgbaSlice,
  isPixelPreviewSceneValid,
  normalizeSceneBoxesFromRaster,
  targetRasterSize,
} from "./pixelPreview.ts";
import type { CanvasBatch } from "./types.ts";

function makeLineDocument(): Document {
  const hairline: Node = {
    id: parseId("hairline"),
    kind: "rect",
    name: "Hairline",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 10, y: 12, width: 24, height: 1, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [1000, 1000],
    paint: { kind: "solid", r: 220, g: 38, b: 38, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-pixel-preview"),
      project_id: parseId("proj-pixel-preview"),
      title: "Pixel preview",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes: [hairline],
          ordered_root_ids: [hairline.id],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function mockViewRect(view: HTMLElement, width: number, height: number) {
  view.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: width,
      bottom: height,
      width,
      height,
      toJSON() {
        return {};
      },
    }) as DOMRect;
}

describe("ED14 pixel preview", () => {
  it("grows the box a path was written for with its points, so the stretch stays (`paint.path-box.1`)", () => {
    const doc = makeLineDocument();
    const node = doc.manifest.pages[0]!.nodes[0]!;
    node.surface = { curves: [{ id: "c", p0: { x: 0, y: 0 }, c1: { x: 1, y: 0 }, c2: { x: 2, y: 0 }, p1: { x: 12, y: 0 } }], path_box: { width: 12, height: 0 } };
    const scaled = buildPixelPreviewDocument(doc, 2).manifest.pages[0]!.nodes[0]!;
    expect(scaled.surface?.path_box).toEqual({ width: 24, height: 0 });
    expect(scaled.surface?.curves?.[0]?.p1).toEqual({ x: 24, y: 0 });
    expect(scaled.geometry.width).toBe(48);
  });

  it("scales 2x derived preview document without mutating canonical coordinates, builds zoom>=4 pixel grid, and rejects stale scale state", () => {
    const doc = makeLineDocument();
    const scaled2 = buildPixelPreviewDocument(doc, 2);
    expect(scaled2.manifest.pages[0]!.nodes[0]!.geometry).toEqual({
      x: 20,
      y: 24,
      width: 48,
      height: 2,
      rotation: 0,
    });
    expect(doc.manifest.pages[0]!.nodes[0]!.geometry.x).toBe(10);

    expect(
      normalizeSceneBoxesFromRaster(
        [{ id: "hairline", kind: "rect", x: 20, y: 24, width: 48, height: 2, painted: true }],
        2,
      ),
    ).toEqual([{ id: "hairline", kind: "rect", x: 10, y: 12, width: 24, height: 1, painted: true }]);

    // Below threshold -> no grid lines.
    expect(
      computePixelGridLines({
        camera: { x: 0, y: 0, zoom: 2 },
        viewSize: { width: 400, height: 300 },
        scale: 1,
        worldBounds: { width: 40, height: 20 },
      }),
    ).toEqual([]);

    // At 800% zoom (zoom=8): 1x steps every 1 world px (8 screen px); 2x steps every 0.5 world px (4 screen px).
    const lines1x = computePixelGridLines({
      camera: { x: 8, y: 10, zoom: 8 },
      viewSize: { width: 80, height: 40 },
      scale: 1,
      worldBounds: { width: 40, height: 20 },
    });
    const x1 = lines1x.filter((l) => l.axis === "x").map((l) => l.worldPos);
    expect(x1[0]).toBe(8);
    expect(x1[1]).toBe(9);

    const lines2x = computePixelGridLines({
      camera: { x: 8, y: 10, zoom: 8 },
      viewSize: { width: 80, height: 40 },
      scale: 2,
      worldBounds: { width: 40, height: 20 },
    });
    const x2 = lines2x.filter((l) => l.axis === "x").map((l) => l.worldPos);
    expect(x2.slice(0, 3)).toEqual([8, 8.5, 9]);

    // Scale change immediately invalidates cached scene key.
    expect(
      isPixelPreviewSceneValid(
        { wire: "w1", pageId: "page-1", pixelPreviewScale: 1 },
        { wire: "w1", pageId: "page-1", pixelPreviewScale: 1 },
      ),
    ).toBe(true);
    expect(
      isPixelPreviewSceneValid(
        { wire: "w1", pageId: "page-1", pixelPreviewScale: 1 },
        { wire: "w1", pageId: "page-1", pixelPreviewScale: 2 },
      ),
    ).toBe(false);

    // 2x over surface cap is explicitly rejected.
    expect(targetRasterSize({ width: 3000, height: 100 }, 2).ok).toBe(false);
    expect(extractRgbaSlice(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), 2, { x: 1, y: 0, width: 1, height: 1 })).toEqual(
      new Uint8Array([5, 6, 7, 8]),
    );
  });

  it("a page at 2x stays in its width range, with the sizes, the pins and the pattern of that range", () => {
    const doc = makeLineDocument();
    const node = doc.manifest.pages[0]!.nodes[0]!;
    doc.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 767 }];
    node.placement = { x: { kind: "end", offset: 12 }, y: { kind: "stretch", start: 4, end: 6 } };
    node.width_overrides = [{ range_ids: [parseId("phone")], set: { size: { width: 30 }, min: [5, 6] } }];
    const twice = buildPixelPreviewDocument(doc, 2);
    const [scaled] = twice.manifest.pages[0]!.nodes;
    expect(twice.manifest.breakpoints![0]).toMatchObject({ min_width: 0, max_width: 1534 });
    expect(scaled!.placement).toEqual({ x: { kind: "end", offset: 24 }, y: { kind: "stretch", start: 8, end: 12 } });
    expect(scaled!.width_overrides![0]!.set).toEqual({ size: { width: 60 }, min: [10, 12] });
    expect(node.width_overrides[0]!.set.size).toEqual({ width: 30 });
  });

  it("renders 1x and 2x target rasters with pixel grid at 800% zoom and invalidates stale raster immediately on scale switch", async () => {
    const store = new DocumentStore({ document: makeLineDocument() });
    let failNextProjection = false;
    const projectedCalls: Array<{ width: number; height: number; nodeWidth: number }> = [];
    const renderer: RustRenderer = {
      project: () => {
        throw new Error("unused");
      },
      projectWire: () => {
        throw new Error("unused");
      },
      projectShapes: (doc, width, height): RendererScene => {
        const node = doc.manifest.pages[0]!.nodes[0]!;
        projectedCalls.push({ width, height, nodeWidth: node.geometry.width });
        if (failNextProjection) {
          throw new Error("Simulated pending raster failure on scale change");
        }
        return {
          revision: doc.manifest.revision,
          width,
          height,
          layoutContentHash: `pixel-${width}x${height}-${node.geometry.width}`,
          nodes: [
            {
              id: node.id.value,
              kind: node.kind,
              x: node.geometry.x,
              y: node.geometry.y,
              width: node.geometry.width,
              height: node.geometry.height,
              painted: true,
            },
          ],
          diagnostics: [],
          png: new Uint8Array(),
          rgba: new Uint8Array(width * height * 4),
        };
      },
      projectShapesWire: () => {
        throw new Error("unused");
      },
      hitTest: () => null,
      dispose: () => {},
    };

    const clearRectSpy = vi.fn();
    const putImageDataSpy = vi.fn();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () =>
        ({
          createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
          putImageData: putImageDataSpy,
          clearRect: clearRectSpy,
          drawImage: vi.fn(),
        }) as unknown as CanvasRenderingContext2D,
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    try {
      const Harness = () => {
        const [doc, setDoc] = React.useState(() => store.getDocument());
        const [selection, setSelection] = React.useState<string[]>([]);
        const loadTestRenderer = React.useCallback(async () => renderer, []);
        return (
          <CanvasViewport
            document={doc}
            pageId="page-1"
            tool="select"
            onToolChange={() => {}}
            selection={selection}
            onSelectionChange={setSelection}
            initialCamera={{ x: 0, y: 0, zoom: 8 }}
            loadRenderer={loadTestRenderer}
            onCommand={(batch: CanvasBatch) => {
              const res = applyCanvasCommand(store, batch);
              if (res.ok) setDoc(store.getDocument());
              return res;
            }}
          />
        );
      };

      const rendered = render(<Harness />);
      await waitFor(() => expect(screen.getByText("Płótno gotowe.")).toBeInTheDocument());
      const view = screen.getByRole("application", { name: "Płótno projektu" });
      mockViewRect(view, 320, 200);
      fireEvent(window, new Event("resize"));

      // Enable 1x pixel preview at 800% zoom -> 1440x810 desktop export raster + crisp pixel grid.
      fireEvent.click(screen.getByRole("button", { name: "Podgląd pikselowy: 1×" }));
      const bitmap = rendered.container.querySelector("canvas.lh-canvas-bitmap") as HTMLCanvasElement;
      expect(bitmap.classList.contains("lh-canvas-bitmap--pixel")).toBe(true);
      expect(bitmap.width).toBe(1440);
      expect(bitmap.height).toBe(810);
      expect(bitmap.getAttribute("data-pixel-preview-state")).toBe("ready");
      expect(view.querySelector(".lh-canvas-pixel-grid")?.getAttribute("data-pixel-grid-scale")).toBe("1");

      // Switch to 2x pixel preview -> 2880x1620 backing raster (2x hairline width = 48 in raster).
      fireEvent.click(screen.getByRole("button", { name: "Podgląd pikselowy: 2×" }));
      expect(bitmap.width).toBe(2880);
      expect(bitmap.height).toBe(1620);
      expect(bitmap.style.width).toBe("1440px");
      expect(bitmap.style.height).toBe("810px");
      expect(view.querySelector(".lh-canvas-pixel-grid")?.getAttribute("data-pixel-grid-scale")).toBe("2");
      expect(projectedCalls[projectedCalls.length - 1]).toEqual({ width: 2880, height: 1620, nodeWidth: 48 });

      // Negative check: switch back to 1x when projection is unavailable/fails -> stale 2x buffer MUST clear & invalidate immediately!
      failNextProjection = true;
      clearRectSpy.mockClear();
      fireEvent.click(screen.getByRole("button", { name: "Podgląd pikselowy: 1×" }));
      expect(bitmap.getAttribute("data-pixel-preview-state")).toBe("invalidated");
      expect(bitmap.width).toBe(0);
      expect(clearRectSpy).toHaveBeenCalled();
    } finally {
      HTMLCanvasElement.prototype.getContext = originalGetContext;
    }
  });
});
