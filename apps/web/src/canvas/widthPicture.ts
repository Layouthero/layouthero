// The screen at a width, as the engine lays it out and draws it: one way for the width views and for the window
// that arranges a new width.
import * as React from "react";
import type { Document } from "@layouthero/core";
import { layersLeftOut, type RendererScene, type RustRenderer } from "@layouthero/renderer";
import { pngBytesToDataUrl } from "../projects/useProjectThumbnails.ts";
import { MAX_VIEW_EDGE, widthViewDocument } from "./widthViews.ts";

export interface WidthPicture {
  width: number;
  height: number;
  document: Document | null;
  scene: Pick<RendererScene, "nodes">;
  /** Names of the layers that could not be drawn at this width. */
  leftOut?: string[];
  error?: string;
}

/** A renderer of its own for as long as the caller is shown; freed when it goes. */
export function useViewRenderer(loadRenderer: (signal?: AbortSignal) => Promise<RustRenderer>): { renderer: RustRenderer | null; failed: string | null } {
  const [renderer, setRenderer] = React.useState<RustRenderer | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  React.useEffect(() => {
    const controller = new AbortController();
    let loaded: RustRenderer | null = null;
    loadRenderer(controller.signal).then(
      (next) => {
        if (controller.signal.aborted) return next.dispose();
        loaded = next;
        setRenderer(next);
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setFailed(error instanceof Error ? error.message : String(error));
      },
    );
    return () => {
      controller.abort();
      loaded?.dispose();
      setRenderer(null);
    };
  }, [loadRenderer]);
  return { renderer, failed };
}

// A width view owns its renderer. Its most recent projection can also supply the pixels.
const canvasProjection = new WeakMap<RustRenderer, WidthPicture>();

/** The boxes of the screen `rootId` with the root frame `width` wide; no pixels yet. */
export function layoutAtWidth(renderer: RustRenderer, document: Document, pageId: string, rootId: string, width: number, prepareCanvas = false): WidthPicture {
  canvasProjection.delete(renderer);
  try {
    const copy = widthViewDocument(document, pageId, rootId, width);
    if (!copy) throw new Error(rootId);
    const root = copy.manifest.pages[0]!.nodes[0]!;
    // A screen that hugs its content is as tall as that in any viewport: one look in the tallest one is enough.
    const hugs = root.size_mode[1] === "hug";
    let height = hugs ? MAX_VIEW_EDGE : Math.min(MAX_VIEW_EDGE, Math.max(1, Math.ceil(root.geometry.height)));
    const fullEffects = prepareCanvas && renderer.showRegion !== undefined;
    let projectedHeight = height;
    const boxes = (tall: number) => {
      projectedHeight = tall;
      return renderer.projectFrame
        ? renderer.projectFrame(copy, width, tall, { profile: "shapes", raster: false, ...(fullEffects ? { fullEffects } : {}) })
        : renderer.projectShapes(copy, width, tall);
    };
    let scene = boxes(height);
    // A hug-height screen grows when it gets narrower and may be shorter than authored: show exactly it.
    const box = scene.nodes.find((n) => n.id === rootId);
    const needed = Math.min(MAX_VIEW_EDGE, Math.max(1, Math.ceil(box?.height ?? height)));
    if (needed !== height) {
      height = needed;
      if (!hugs) scene = boxes(height);
    }
    const leftOut = layersLeftOut(copy, scene).map((layer) => layer.name);
    const view = { width, height, document: copy, scene: { nodes: scene.nodes }, leftOut };
    // A paint at a different layout height needs its own projection.
    if (fullEffects && renderer.projectFrame && height === projectedHeight) canvasProjection.set(renderer, view);
    return view;
  } catch (error) {
    return { width, height: 1, document: null, scene: { nodes: [] }, error: error instanceof Error ? error.message : String(error) };
  }
}

/** As many pixels as the screen has where it is shown; the region is left out when that is one for one. */
function pixelsOf({ width, height }: WidthPicture, shownWidth: number | undefined) {
  const density = window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
  const wanted = ((shownWidth || width) / width) * density;
  const across = Math.max(1, Math.round(width * Math.min(wanted, MAX_VIEW_EDGE / Math.max(width, height))));
  const scale = across / width;
  const region = scale === 1 ? undefined : { x: 0, y: 0, width: across, height: Math.min(MAX_VIEW_EDGE, Math.max(1, Math.round(height * scale))), scale };
  return { across, region };
}

/** A picture of the whole view with as many pixels as the screen has where it is shown. */
export function drawWidthPicture(renderer: RustRenderer, view: WidthPicture, shownWidth: number | undefined): string {
  const { document, width, height } = view;
  if (!document) return "";
  const { region } = pixelsOf(view, shownWidth);
  canvasProjection.delete(renderer);
  const png =
    !region || !renderer.projectShapesRegion
      ? renderer.projectShapes(document, width, height).png
      : renderer.projectShapesRegion(document, width, height, region).png;
  return png.byteLength > 0 ? pngBytesToDataUrl(png) : "";
}

let canvasTakesPixels: boolean | undefined;
/** Whether a picture can be put on a canvas as the engine's pixels. A PNG of a tall screen takes four times as long. */
export function paintsPixels(renderer: RustRenderer): boolean {
  canvasTakesPixels ??= typeof ImageData === "function" && window.document.createElement("canvas").getContext("2d") !== null;
  return canvasTakesPixels && renderer.projectFrame !== undefined;
}

/** The same picture as `drawWidthPicture`, without the way through a PNG. */
function paintWidthPicture(renderer: RustRenderer, view: WidthPicture, canvas: HTMLCanvasElement, shownWidth: number | undefined): void {
  const { document, width, height } = view;
  const context = canvas.getContext("2d");
  if (!document || !context) return;
  const { region } = pixelsOf(view, shownWidth);
  const retained = canvasProjection.get(renderer) === view && renderer.showRegion;
  if (!retained) canvasProjection.delete(renderer);
  const frame = retained
    ? renderer.showRegion!(region ?? { x: 0, y: 0, width, height })
    : renderer.projectFrame!(document, width, height, { profile: "shapes", fullEffects: true, ...(region ? { region } : {}) });
  canvas.width = frame.width;
  canvas.height = frame.height;
  context.putImageData(new ImageData(new Uint8ClampedArray(frame.rgba), frame.width, frame.height), 0, 0);
}

type ShownViews = readonly { key: string; view: WidthPicture }[];

/** How large each view is shown, as one text: the frames under `row` carry `data-picture` with the key of their view. */
function useShownSizes(views: ShownViews, row: React.RefObject<HTMLElement | null>): string {
  // The views share the row, so how large each one is shown depends on the window and the panels.
  const [shown, setShown] = React.useState("");
  React.useLayoutEffect(() => {
    const read = () => {
      const frames = Array.from(row.current?.querySelectorAll<HTMLElement>("[data-picture]") ?? []);
      setShown(JSON.stringify([window.devicePixelRatio, Object.fromEntries(frames.map((el) => [el.dataset.picture, el.getBoundingClientRect().width]))]));
    };
    read();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    if (row.current) {
      observer?.observe(row.current);
      row.current.querySelectorAll<HTMLElement>("[data-picture]").forEach((el) => observer?.observe(el));
    }
    return () => observer?.disconnect();
  }, [views, row]);
  return shown;
}

const sizesOf = (shown: string): Record<string, number> => (shown ? (JSON.parse(shown) as [number, Record<string, number>])[1] : {});

/**
 * The pictures of `views`, drawn for the size each one has where it is shown. `epoch` moves when a decoded image or
 * font must be drawn.
 */
export function useWidthPictures(
  renderer: RustRenderer | null,
  views: ShownViews,
  row: React.RefObject<HTMLElement | null>,
  epoch: number,
): Record<string, { src: string; error?: string }> {
  const shown = useShownSizes(views, row);
  return React.useMemo(() => {
    const out: Record<string, { src: string; error?: string }> = {};
    if (!renderer || !shown) return out;
    const sizes = sizesOf(shown);
    for (const { key, view } of views) {
      try {
        out[key] = { src: drawWidthPicture(renderer, view, sizes[key]) };
      } catch (error) {
        out[key] = { src: "", error: error instanceof Error ? error.message : String(error) };
      }
    }
    return out;
    // epoch: a decoded image must be drawn.
  }, [renderer, views, shown, epoch]);
}

/**
 * The same pictures on the canvases under `row` (`canvas[data-picture-canvas]`), painted when their view, their size
 * or `epoch` changes and not otherwise: "Now" stays while "After" follows a tick. A canvas counts its paintings in
 * `data-painted`.
 */
export function usePaintedPictures(
  renderer: RustRenderer | null,
  views: ShownViews,
  row: React.RefObject<HTMLElement | null>,
  epoch: number,
): void {
  const shown = useShownSizes(views, row);
  const painted = React.useRef(new WeakMap<HTMLCanvasElement, { view: WidthPicture; across: number; epoch: number }>());
  React.useLayoutEffect(() => {
    if (!renderer || !shown) return;
    const sizes = sizesOf(shown);
    for (const { key, view } of views) {
      const canvas = row.current?.querySelector<HTMLCanvasElement>(`canvas[data-picture-canvas="${key}"]`);
      if (!canvas) continue;
      const { across } = pixelsOf(view, sizes[key]);
      const last = painted.current.get(canvas);
      if (last && last.view === view && last.across === across && last.epoch === epoch) continue;
      try {
        paintWidthPicture(renderer, view, canvas, sizes[key]);
        painted.current.set(canvas, { view, across, epoch });
        canvas.dataset.painted = String(Number(canvas.dataset.painted ?? 0) + 1);
      } catch (error) {
        console.error(error);
      }
    }
  }, [renderer, views, shown, epoch, row]);
}
