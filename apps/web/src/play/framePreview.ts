// Prototype preview: one frame rasterised by the real Rust/WASM renderer through the existing
// export-raster path (`exportAreasToPng`). The crop is an in-memory export area on a copy of the
// document; nothing is written to the project and `CanvasViewport` is not involved.

import { parseId, type Document, type Node, type Page, withBoundValues } from "@layouthero/core";
import type { ProjectedNode, RustRenderer } from "@layouthero/renderer";
import { buildExportAreaDerivedDocument, exportAreasToPng, type ExportAssetInput } from "../export/exportAreas.ts";
import { layoutOnly, pictureFits, tiledPng, withoutViewportFill } from "../export/tiledPng.ts";
import { assetDataUrl } from "../canvas/assetLayers.ts";
import { MAX_RENDER_SURFACE, surfaceForPage } from "../canvas/surface.ts";
import { isInsideFrame, type HotspotRect } from "./hotspots.ts";
import { pageHasTextLinks, textLinksInFrame, type PlayTextLink } from "./textLinks.ts";

export interface DocumentFrame {
  id: string;
  name: string;
  pageId: string;
  pageName: string;
}

/** Every frame node of the document, page by page, in document order. */
export function collectDocumentFrames(document: Document): DocumentFrame[] {
  const out: DocumentFrame[] = [];
  const seen = new Set<string>();
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (node.kind !== "frame" || seen.has(node.id.value)) continue;
      seen.add(node.id.value);
      out.push({ id: node.id.value, name: node.name, pageId: page.id.value, pageName: page.name });
    }
  }
  return out;
}

/** Smaller than this in either direction is a part laid beside the pages (a button, a card), not a screen. */
const LEAST_SCREEN = { width: 320, height: 440 };

/**
 * The frame to begin with when nobody has chosen one: the nearest in width to the window, so a phone gets the
 * phone layout. Frames named after the same thing as the first one ("Landing / Desktop", "Landing / Mobile")
 * come before the rest; a difference under a tenth of the window does not outweigh the order of the project.
 */
export function nearestStartFrame<T extends DocumentFrame>(stored: Document, choices: readonly T[], windowWidth: number): T | null {
  // Sizes and visibility are those that are seen: a variable may give them.
  const document = withBoundValues(stored);
  const first = choices[0];
  if (!first) return null;
  const nodes = new Map(document.manifest.pages.flatMap((page) => page.nodes).map((node) => [node.id.value, node]));
  const subject = (frame: DocumentFrame) => (frame.name.includes("/") ? frame.name.split("/")[0]!.trim().toLowerCase() : null);
  const family = subject(first) === null ? [] : choices.filter((frame) => subject(frame) === subject(first));
  const away = (family.length > 1 ? family : choices).flatMap((frame) => {
    const { width, height } = nodes.get(frame.id)?.geometry ?? { width: 0, height: 0 };
    return width >= LEAST_SCREEN.width && height >= LEAST_SCREEN.height ? [{ frame, by: Math.abs(width - windowWidth) }] : [];
  });
  const least = Math.min(...away.map((entry) => entry.by));
  return away.find((entry) => entry.by <= least + windowWidth / 10)?.frame ?? first;
}

/**
 * Frames to start the preview from: those named by the brief first, then every visible frame that is
 * not inside another frame. The brief is not needed for the preview.
 */
export function startFrameChoices(
  stored: Document,
  linked: readonly { frameId: string; screenName: string }[],
): Array<DocumentFrame & { screenName: string | null }> {
  const document = withBoundValues(stored);
  const frames = collectDocumentFrames(document);
  const named = new Set(linked.map((entry) => entry.frameId));
  const byId = new Map(document.manifest.pages.flatMap((page) => page.nodes).map((node) => [node.id.value, node]));
  const isScreen = (frame: DocumentFrame) => {
    let node = byId.get(frame.id);
    for (let depth = 0; node && depth < 1000; depth += 1) {
      if (!node.visible || (depth > 0 && node.kind === "frame")) return false;
      node = node.parent_id ? byId.get(node.parent_id.value) : undefined;
    }
    return true;
  };
  return [
    ...linked.flatMap(({ frameId, screenName }) => frames.filter((frame) => frame.id === frameId).map((frame) => ({ ...frame, screenName }))),
    ...frames.filter((frame) => !named.has(frame.id) && isScreen(frame)).map((frame) => ({ ...frame, screenName: null })),
  ];
}

export interface FrameRaster {
  frameId: string;
  /** `data:image/png` URL of the rendered frame. */
  src: string;
  /** Frame size in CSS px (the layout size, not the raster size). */
  width: number;
  height: number;
  /** Raster pixels per CSS px. */
  scale: number;
  /** Boxes of the prototype link sources shown by this frame, in CSS px from the frame's corner. */
  nodeRects?: Record<string, HotspotRect>;
  /** Links of the texts of the frame (`text.runs.1`). */
  textLinks?: PlayTextLink[];
  /** Names of the layers of the frame that could not be drawn. */
  leftOut?: string[];
}

export type FrameRasterResult = { ok: true; raster: FrameRaster } | { ok: false; error: string };

const PLAY_AREA_ID = "play-frame-preview";

/** Laid-out boxes of the page's layers. Works for a page of any size: nothing is drawn. */
function layoutBoxes(renderer: RustRenderer, document: Document, page: Page): Map<string, ProjectedNode> {
  if (!renderer.projectFrame) {
    const surface = surfaceForPage(page);
    return new Map(surface.ok ? renderer.projectShapes(document, surface.width, surface.height).nodes.map((box) => [box.id, box]) : []);
  }
  const far = (axis: "x" | "y", side: "width" | "height") =>
    Math.max(1, ...page.nodes.map((node) => Math.ceil(node.geometry[axis] + node.geometry[side])));
  const [width, height] = [far("x", "width"), far("y", "height")];
  return new Map(layoutOnly(renderer, withoutViewportFill(document, width, height), width, height).nodes.map((box) => [box.id, box]));
}

/** World rectangle of a frame. Root frames carry world coordinates; a nested frame is read from the render scene. */
function frameWorldRect(renderer: RustRenderer, document: Document, pageId: string, node: Node): { x: number; y: number; width: number; height: number } | null {
  if (!node.parent_id) {
    const { x, y, width, height } = node.geometry;
    return { x, y, width, height };
  }
  const page = document.manifest.pages.find((entry) => entry.id.value === pageId);
  if (!page) return null;
  const box = layoutBoxes(renderer, document, page).get(node.id.value);
  return box ? { x: box.x, y: box.y, width: box.width, height: box.height } : null;
}

/** Link-source boxes inside `frame`, from the boxes of the render scene. */
function linkSourceRects(
  boxes: ReadonlyMap<string, ProjectedNode>,
  page: Page,
  frame: Node,
  frameRect: { x: number; y: number },
): Record<string, HotspotRect> {
  const links = page.prototype?.links ?? [];
  const out: Record<string, HotspotRect> = {};
  for (const link of links) {
    const source = page.nodes.find((entry) => entry.id.value === link.source_node_id.value);
    const box = source ? boxes.get(source.id.value) : undefined;
    if (!source || !box || !isInsideFrame(page, source, frame.id.value)) continue;
    out[source.id.value] = { x: box.x - frameRect.x, y: box.y - frameRect.y, width: box.width, height: box.height };
  }
  return out;
}

/**
 * The same frame drawn once more for exactly as many pixels as it takes on the screen. A picture that the browser
 * makes smaller is soft; this one is not touched. The renderer still holds the images of the first picture. Null
 * when there is nothing to gain: the picture would be too large, or this engine draws at whole scales only.
 */
export async function drawFrameAtWidth(input: {
  document: Document;
  frameId: string;
  renderer: RustRenderer;
  /** Device pixels. */
  width: number;
}): Promise<{ src: string; width: number; height: number } | null> {
  input = { ...input, document: withBoundValues(input.document) };
  const found = collectDocumentFrames(input.document).find((frame) => frame.id === input.frameId);
  const node = input.document.manifest.pages.find((page) => page.id.value === found?.pageId)?.nodes.find((entry) => entry.id.value === input.frameId);
  if (!found || !node || !input.renderer.projectFrame) return null;
  const rect = frameWorldRect(input.renderer, input.document, found.pageId, node);
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;
  const scale = input.width / rect.width;
  const height = Math.max(1, Math.round(rect.height * scale));
  const derived = pictureFits(input.width, height) ? buildExportAreaDerivedDocument(input.document, found.pageId, rect, 1) : null;
  if (!derived) return null;
  const bytes = await tiledPng({
    renderer: input.renderer,
    document: withoutViewportFill(derived, rect.width, rect.height),
    width: Math.ceil(rect.width),
    height: Math.ceil(rect.height),
    region: { x: 0, y: 0, width: input.width, height },
    scale,
  });
  return { src: assetDataUrl("image/png", bytes), width: input.width, height };
}

export async function rasterizeFrame(input: {
  document: Document;
  frameId: string;
  renderer: RustRenderer;
  assets?: readonly ExportAssetInput[];
  /** 1 for a small picture of the frame; by default 2 whenever it fits. */
  maxScale?: 1 | 2;
}): Promise<FrameRasterResult> {
  input = { ...input, document: withBoundValues(input.document) };
  const found = collectDocumentFrames(input.document).find((frame) => frame.id === input.frameId);
  if (!found) return { ok: false, error: "FRAME_NOT_FOUND" };
  const page = input.document.manifest.pages.find((entry) => entry.id.value === found.pageId);
  const node = page?.nodes.find((entry) => entry.id.value === input.frameId);
  if (!page || !node) return { ok: false, error: "FRAME_NOT_FOUND" };
  const rect = frameWorldRect(input.renderer, input.document, found.pageId, node);
  if (!rect || rect.width <= 0 || rect.height <= 0) return { ok: false, error: "FRAME_NO_SIZE" };

  // Sharper on dense screens whenever the 2x raster stays inside the renderer's surface limit.
  const scale: 1 | 2 = input.maxScale !== 1 && rect.width * 2 <= MAX_RENDER_SURFACE && rect.height * 2 <= MAX_RENDER_SURFACE ? 2 : 1;
  // In-memory copy: the area exists only for this call.
  const withArea: Document = {
    ...input.document,
    manifest: {
      ...input.document.manifest,
      pages: input.document.manifest.pages.map((entry) =>
        entry.id.value === found.pageId
          ? { ...entry, export_areas: [{ id: parseId(PLAY_AREA_ID), name: found.name || "Frame", rect }] }
          : entry,
      ),
    },
  };
  const result = await exportAreasToPng({
    document: withArea,
    pageId: found.pageId,
    scale,
    renderer: input.renderer,
    ...(input.assets ? { assets: input.assets } : {}),
  });
  if (!result.ok) return { ok: false, error: result.error };
  const file = result.files[0];
  if (!file) return { ok: false, error: "FRAME_NO_RASTER" };
  // The PNG bytes may be a view into renderer memory: encode them before the renderer is used again.
  const src = assetDataUrl(file.mimeType, file.bytes);
  // The scene is read only when the page has something to click: a link of the prototype or of a text.
  const hasTextLinks = pageHasTextLinks(page);
  const boxes = hasTextLinks || (page.prototype?.links ?? []).length > 0 ? layoutBoxes(input.renderer, input.document, page) : new Map<string, ProjectedNode>();
  const nodeRects = linkSourceRects(boxes, page, node, rect);
  const textLinks = hasTextLinks ? textLinksInFrame(page, boxes.values(), input.frameId, rect) : [];
  const leftOut = result.warnings.flatMap((warning) => (warning.kind === "layers-left-out" ? warning.layers : []));
  return {
    ok: true,
    raster: {
      frameId: input.frameId,
      src,
      width: rect.width,
      height: rect.height,
      scale,
      ...(Object.keys(nodeRects).length > 0 ? { nodeRects } : {}),
      ...(textLinks.length > 0 ? { textLinks } : {}),
      ...(leftOut.length > 0 ? { leftOut } : {}),
    },
  };
}

/**
 * Frame to start the preview from for the current selection: the selected frame, or the nearest
 * frame above the first selected layer that sits inside one. `null` when the selection is in no frame.
 */
export function frameForSelection(document: Document, pageId: string, selection: readonly string[]): string | null {
  const page = document.manifest.pages.find((entry) => entry.id.value === pageId);
  if (!page) return null;
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  for (const id of selection) {
    let node = byId.get(id);
    for (let depth = 0; node && depth < 1000; depth += 1) {
      if (node.kind === "frame") return node.id.value;
      node = node.parent_id ? byId.get(node.parent_id.value) : undefined;
    }
  }
  return null;
}
