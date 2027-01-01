// Prototype preview: one frame rasterised by the real Rust/WASM renderer through the existing
// export-raster path (`exportAreasToPng`). The crop is an in-memory export area on a copy of the
// document; nothing is written to the project and `CanvasViewport` is not involved.

import { documentInUse, parseId, pictureRefs, runsOf, type Document, type Node, type Page, withBoundValues } from "@layouthero/core";
import { byId } from "../canvas/byId.ts";
import type { ProjectedNode, RustRenderer } from "@layouthero/renderer";
import { buildExportAreaDerivedDocument, exportAreasToPng, exportReferencedAssets, type ExportAssetInput } from "../export/exportAreas.ts";
import type { PlayVariants } from "./playNavigation.ts";
import { drawBands, encodePng, layoutOnly, layoutSide, pictureFits, tiledPng, withoutViewportFill, type TiledInput } from "@layouthero/export";
import { assetDataUrl, imageLayerEdges } from "../canvas/assetLayers.ts";
import { documentImageFillAssets } from "../canvas/imageFills.ts";
import { documentFontAssets, syncRendererAssets } from "../canvas/rendererAssets.ts";
import { MAX_RENDER_SURFACE, surfaceForPage } from "../canvas/surface.ts";
import { isInsideFrame, type HotspotRect } from "./hotspots.ts";
import { controlKey, controlsOfFrame, lookedDocument, shownDocument, type PlayControl } from "./controls.ts";
import { cuttingFrames, shownPart } from "./shownPart.ts";
import { layerLinksInFrame, pageHasLayerLinks, pageHasTextLinks, textLinksInFrame, type PlayLayerLink, type PlayTextLink } from "./textLinks.ts";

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
  /** Boxes of the controls shown by this frame, by `controlKey`, in CSS px from the frame's corner. */
  controlRects?: Record<string, HotspotRect>;
  /** Boxes of every layer shown by this frame, in CSS px from the frame's corner: where a `node:` link lands. */
  allRects?: Record<string, HotspotRect>;
  /** Links of the texts of the frame (`text.runs.1`). */
  textLinks?: PlayTextLink[];
  /** Links of the layers of the frame (`links.site.1`). */
  layerLinks?: PlayLayerLink[];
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

/** Where a layer is seen, from the corner of the frame; null when the frames around it show none of it. */
function placedBox(box: ProjectedNode, frameRect: { x: number; y: number }, limits: readonly ProjectedNode[]): HotspotRect | null {
  const seen = shownPart({ x: box.x, y: box.y, width: box.width, height: box.height, ...(box.rotation ? { rotation: box.rotation } : {}) }, limits);
  return seen && { ...seen, x: seen.x - frameRect.x, y: seen.y - frameRect.y };
}

/**
 * The box of every control shown by this frame, by `controlKey`, in CSS px from the frame's corner.
 * Built once: the scene's ways are keyed by their stored ids, following the session ids a look
 * renamed (the map chains when two looks share a page instance), and a way matches only in full.
 */
export function controlRectsFor(
  boxes: Iterable<ProjectedNode>,
  controls: readonly PlayControl[],
  frameRect: { x: number; y: number },
  sessionIds?: ReadonlyMap<string, string>,
  /** The page of the frame: a control is pressed only where the frames around it show it. */
  page?: Page,
): Record<string, HotspotRect> {
  const inverse = new Map([...(sessionIds ?? [])].map(([stored, session]) => [session, stored]));
  const storedId = (session: string): string => {
    let current = session;
    const seen = new Set<string>();
    while (inverse.has(current) && !seen.has(current)) {
      seen.add(current);
      current = inverse.get(current)!;
    }
    return current;
  };
  const byWay = new Map<string, ProjectedNode>();
  const boxById = new Map<string, ProjectedNode>();
  for (const box of boxes) {
    boxById.set(box.id, box);
    if (box.path) byWay.set(`${box.path[0]}/${box.path.slice(1).map(storedId).join("/")}`, box);
  }
  const nodes = new Map(page?.nodes.map((node) => [node.id.value, node]) ?? []);
  const out: Record<string, HotspotRect> = {};
  for (const control of controls) {
    const box = control.path.length === 0 ? boxById.get(control.instanceId) : byWay.get(controlKey(control));
    const instance = nodes.get(control.instanceId);
    const seen = box && placedBox(box, frameRect, instance ? cuttingFrames(nodes, boxById, instance) : []);
    if (seen) out[controlKey(control)] = seen;
  }
  return out;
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
  const nodes = byId(page.nodes);
  const out: Record<string, HotspotRect> = {};
  for (const link of links) {
    const source = nodes.get(link.source_node_id.value);
    const box = source ? boxes.get(source.id.value) : undefined;
    if (!source || !box || !isInsideFrame(page, source, frame.id.value)) continue;
    const seen = placedBox(box, frameRect, cuttingFrames(nodes, boxes, source));
    if (seen) out[source.id.value] = seen;
  }
  return out;
}

/** Whether any value of an override or a component value names a layer (`node:`) with a `to` or a run `link`. */
function valueHoldsNodeLink(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  if (typeof record["to"] === "string" && record["to"].startsWith("node:")) return true;
  if (Array.isArray(record["runs"])) {
    if (record["runs"].some((run) => typeof run === "object" && run !== null && typeof (run as Record<string, unknown>)["link"] === "string" && ((run as Record<string, unknown>)["link"] as string).startsWith("node:"))) return true;
  }
  return Object.values(record).some(valueHoldsNodeLink);
}

/** Whether one layer holds a link to a layer: its own, a run of its text, or one in an override. */
function nodeHoldsNodeLink(node: Node): boolean {
  if (typeof node.link?.to === "string" && node.link.to.startsWith("node:")) return true;
  if (runsOf(node.text).some((run) => typeof run.link === "string" && run.link.startsWith("node:"))) return true;
  return Object.values(node.overrides ?? {}).some(valueHoldsNodeLink);
}

/** Whether the document holds a link to a layer (`node:`) anywhere: a page or a component. */
export function documentHasNodeLink(document: Document): boolean {
  for (const page of document.manifest.pages) for (const node of page.nodes) if (nodeHoldsNodeLink(node)) return true;
  for (const component of document.components) {
    for (const node of component.nodes) if (nodeHoldsNodeLink(node)) return true;
    for (const property of component.properties ?? []) if (valueHoldsNodeLink(property.default)) return true;
    for (const variant of component.variants ?? []) for (const value of Object.values(variant.properties ?? {})) if (valueHoldsNodeLink(value)) return true;
  }
  return false;
}

/** Whether `rasterizeFrame` needs laid-out boxes at all: a prototype link, a text or layer link, or a `node:` link. */
export function layoutBoxesNeeded(document: Document, page: Page): boolean {
  return (page.prototype?.links.length ?? 0) > 0 || pageHasTextLinks(page) || pageHasLayerLinks(document, page) || documentHasNodeLink(document);
}

/** Boxes of every layer shown by `frameId`, in CSS px from the frame's corner. One index for all boxes. */
export function allRectsFromBoxes(
  boxes: ReadonlyMap<string, ProjectedNode>,
  page: Page,
  frameId: string,
  frameRect: { x: number; y: number },
): Record<string, HotspotRect> {
  const nodes = byId(page.nodes);
  const out: Record<string, HotspotRect> = {};
  for (const box of boxes.values()) {
    const layer = nodes.get(box.id);
    if (layer && isInsideFrame(page, layer, frameId)) out[box.id] = { x: box.x - frameRect.x, y: box.y - frameRect.y, width: box.width, height: box.height };
  }
  return out;
}

/**
 * Make the renderer hold the pictures and fonts of every document given, at once: a part of a frame is
 * compared with the frame at rest, so both need theirs, and a look may have some nothing else shows.
 */
async function holdAssets(renderer: RustRenderer, documents: readonly Document[], pageId: string, assets: readonly ExportAssetInput[], scale: number): Promise<void> {
  const urls: Record<string, string> = {};
  const needed = new Set<string>();
  const edges = new Map<string, number>();
  for (const document of documents) {
    for (const asset of exportReferencedAssets(document, pageId, assets)) urls[asset.sha256] ??= assetDataUrl(asset.mimeType, asset.bytes);
    for (const sha of [...documentImageFillAssets(document), ...documentFontAssets(document)]) needed.add(sha);
    for (const [sha, edge] of imageLayerEdges(document)) {
      needed.add(sha);
      edges.set(sha, Math.max(edge * scale, edges.get(sha) ?? 0));
    }
  }
  const synced = syncRendererAssets(renderer, urls, needed, edges);
  if (synced.settled) await synced.settled;
}

/** A frame of a shown document and where it lies; null for one that cannot be drawn in device pixels. */
function frameToDraw(document: Document, frameId: string, renderer: RustRenderer) {
  const found = collectDocumentFrames(document).find((frame) => frame.id === frameId);
  const node = document.manifest.pages.find((page) => page.id.value === found?.pageId)?.nodes.find((entry) => entry.id.value === frameId);
  if (!found || !node || !renderer.projectFrame) return null;
  const rect = frameWorldRect(renderer, document, found.pageId, node);
  return rect && rect.width > 0 && rect.height > 0 ? { pageId: found.pageId, rect } : null;
}

/**
 * The frame with the looks, when they give it another size: a frame that hugs its content grows and shrinks with
 * it, as it does in an export. Null when its size stays. The size is what layout changes it by, added to the size
 * the frame is shown at, and never less than what layout gives it, so the look is seen whole.
 */
function grownFrame(
  renderer: RustRenderer,
  rest: Document,
  looked: Document,
  frame: NonNullable<ReturnType<typeof frameToDraw>>,
  frameId: string,
): { rect: { x: number; y: number; width: number; height: number }; boxes: Map<string, ProjectedNode>; page: Page; node: Node } | null {
  const pageOf = (document: Document) => document.manifest.pages.find((entry) => entry.id.value === frame.pageId);
  const [before, page] = [pageOf(rest), pageOf(looked)];
  const node = page?.nodes.find((entry) => entry.id.value === frameId);
  // Only a frame whose size follows its content, or its place, can change: the others are spared the layout.
  if (!before || !page || !node || (node.size_mode[0] === "fixed" && node.size_mode[1] === "fixed")) return null;
  const was = layoutBoxes(renderer, rest, before).get(frameId);
  const boxes = layoutBoxes(renderer, looked, page);
  const now = boxes.get(frameId);
  if (!was || !now) return null;
  const size = (shown: number, from: number, to: number) => (Math.abs(to - from) < 0.01 ? shown : Math.max(shown + to - from, to));
  const width = size(frame.rect.width, was.width, now.width);
  const height = size(frame.rect.height, was.height, now.height);
  if (width === frame.rect.width && height === frame.rect.height) return null;
  return { rect: { x: frame.rect.x + now.x - was.x, y: frame.rect.y + now.y - was.y, width, height }, boxes, page, node };
}

/** The pixels of a frame for `width` device px across: the sharp picture and a look are drawn by this alone. */
function devicePixels(document: Document, renderer: RustRenderer, frame: NonNullable<ReturnType<typeof frameToDraw>>, width: number): TiledInput | null {
  const { rect, pageId } = frame;
  const scale = width / rect.width;
  const height = Math.max(1, Math.round(rect.height * scale));
  const derived = pictureFits(width, height) ? buildExportAreaDerivedDocument(document, pageId, rect, 1) : null;
  if (!derived) return null;
  return {
    renderer,
    document: withoutViewportFill(derived, rect.width, rect.height),
    width: Math.ceil(rect.width),
    height: Math.ceil(rect.height),
    region: { x: 0, y: 0, width, height },
    scale,
  };
}

/** The retained Play scene, at the same origin and layout size as its still picture. */
export function projectMotionFrame(input: {
  document: Document;
  frameId: string;
  renderer: RustRenderer;
  variants: PlayVariants;
  looks: Readonly<Record<string, string>>;
}) {
  const { renderer } = input;
  if (!renderer.projectFrame || !renderer.keepMotionProjection) return null;
  const rest = shownDocument(input.document, input.variants);
  const frame = frameToDraw(rest, input.frameId, renderer);
  if (!frame) return null;
  const looked = Object.keys(input.looks).length === 0 ? rest :
    lookedDocument(input.document, input.variants, input.looks).document;
  const { rect } = looked === rest ? frame : grownFrame(renderer, rest, looked, frame, input.frameId) ?? frame;
  const derived = buildExportAreaDerivedDocument(looked, frame.pageId, rect, 1);
  if (!derived) return null;
  const refs = pictureRefs([derived.manifest.pages, derived.components]);
  if (!derived.animated_pictures?.some((hash) => refs.has(hash))) return null;
  const width = Math.ceil(rect.width);
  const height = Math.ceil(rect.height);
  renderer.projectFrame(withoutViewportFill(derived, width, height), layoutSide(width), layoutSide(height), {
    profile: "shapes",
    raster: false,
    fullEffects: true,
    region: { x: 0, y: 0, width: 1, height: 1 },
  });
  return { scene: renderer.keepMotionProjection(), width: rect.width, height: rect.height };
}

/**
 * The same frame drawn once more for exactly as many pixels as it takes on the screen. A picture that the browser
 * makes smaller is soft; this one is not touched. Null when there is nothing to gain: the picture would be too
 * large, or this engine draws at whole scales only.
 */
export async function drawFrameAtWidth(input: {
  document: Document;
  frameId: string;
  renderer: RustRenderer;
  /** The stored pictures and fonts; without them the renderer draws with those it still holds. */
  assets?: readonly ExportAssetInput[];
  /** Device pixels. */
  width: number;
}): Promise<{ src: string; width: number; height: number } | null> {
  const document = withBoundValues(input.document);
  const frame = frameToDraw(document, input.frameId, input.renderer);
  const pixels = frame && devicePixels(document, input.renderer, frame, input.width);
  if (!frame || !pixels) return null;
  if (input.assets) await holdAssets(input.renderer, [document], frame.pageId, input.assets, input.width / frame.rect.width);
  const bytes = await tiledPng(pixels);
  return { src: assetDataUrl("image/png", bytes), width: pixels.region.width, height: pixels.region.height };
}

/**
 * The part of a frame a set of looks changes, as a picture of its own. All numbers are device px of the
 * whole picture of the frame (`pictureWidth` by `pictureHeight`), so it is laid over it pixel on pixel.
 */
export interface LookPicture {
  src: string;
  x: number;
  y: number;
  width: number;
  height: number;
  pictureWidth: number;
  pictureHeight: number;
  /** Every pixel of the part is opaque; else the picture under it must be cut away, not just covered. */
  opaque: boolean;
  /**
   * Picture px along its edges (top, right, bottom, left) that are only there to be sampled and are not
   * shown: where the browser stretches a smaller picture, the outermost ones would be mixed wrongly.
   */
  hidden?: readonly [number, number, number, number];
  /** Set when the look makes the frame another size: the picture is then the whole frame, and these are its places. */
  grown?: GrownFrame;
}

/** A frame that hugs its content, with a look in it, in CSS px from its corner. */
export interface GrownFrame {
  width: number;
  height: number;
  controlRects: Record<string, HotspotRect>;
  nodeRects: Record<string, HotspotRect>;
  textLinks: PlayTextLink[];
  layerLinks?: PlayLayerLink[];
  allRects?: Record<string, HotspotRect>;
}

/**
 * What was drawn for looks before, of one project: the last frame at rest as pixels, so that the next look
 * costs one draw, not two, and the parts themselves, so that a look seen once costs none.
 */
export interface LookMemory {
  rest: { key: string; bands: Uint8Array[] } | null;
  parts: Map<string, LookPicture | null>;
}

export const lookMemory = (): LookMemory => ({ rest: null, parts: new Map() });

/** The last parts kept; a larger picture than this many characters is drawn again instead. */
const KEPT_PARTS = 32;
const KEPT_PART_LENGTH = 512 * 1024;

/** Larger pictures at rest are not kept: 64 MB of pixels. */
const KEPT_PIXELS = 16 * 1024 * 1024;

/** The rows and columns in which two bands of the same size differ, or null. */
function differenceOf(before: Uint8Array, after: Uint8Array, width: number) {
  const a = new Uint32Array(before.buffer, before.byteOffset, before.byteLength / 4);
  const b = new Uint32Array(after.buffer, after.byteOffset, after.byteLength / 4);
  let left = width;
  let right = 0;
  let top = -1;
  let bottom = 0;
  for (let row = 0, at = 0; at < b.length; row += 1, at += width) {
    let first = 0;
    while (first < width && a[at + first] === b[at + first]) first += 1;
    if (first === width) continue;
    let last = width - 1;
    while (a[at + last] === b[at + last]) last -= 1;
    if (top < 0) top = row;
    bottom = row + 1;
    left = Math.min(left, first);
    right = Math.max(right, last + 1);
  }
  return top < 0 ? null : { left, right, top, bottom };
}

/**
 * The least number of device px that is a whole number of CSS px (2 at two device px each, 5 at 1.25). A
 * browser may paint a picture's edge only on whole CSS px: a part cut on such edges stays where it is.
 */
export function wholeCssStep(pixelRatio: number): number {
  for (let css = 1; css <= 64; css += 1) {
    const device = pixelRatio * css;
    if (Math.abs(device - Math.round(device)) < 1e-3) return Math.max(1, Math.round(device));
  }
  return 1;
}

/**
 * What a set of looks changes in a frame shown `shownWidth` device px across. The frame is drawn at rest
 * and with the looks, by the same path as its sharp picture, and the smallest rectangle that holds every
 * pixel that differs is cut out. So a shadow, a blur, a stroke or a layer that sticks out of its control
 * reaches as far as the engine draws it, and nothing is guessed from boxes. A frame too large for one
 * picture is drawn smaller: a look is never missing. `null` when no pixel differs.
 */
export async function drawLookRegion(input: {
  document: Document;
  frameId: string;
  renderer: RustRenderer;
  assets?: readonly ExportAssetInput[];
  /** The looks to draw, by control key to the member component id. */
  looks: Readonly<Record<string, string>>;
  variants: PlayVariants;
  /** Device px across the whole frame, as shown. */
  shownWidth: number;
  /** Device px of the screen in one CSS px: the part is cut on whole CSS px. */
  pixelRatio?: number;
  memory?: LookMemory;
}): Promise<LookPicture | null> {
  if (Object.keys(input.looks).length === 0) return null;
  const asked = JSON.stringify([input.document.manifest.revision, input.frameId, input.variants, Object.entries(input.looks).sort(), input.shownWidth, input.pixelRatio ?? 1]);
  const remembered = input.memory?.parts.get(asked);
  if (remembered !== undefined) return remembered;
  const keep = (part: LookPicture | null) => {
    const parts = input.memory?.parts;
    if (parts && (part?.src.length ?? 0) <= KEPT_PART_LENGTH) {
      parts.set(asked, part);
      if (parts.size > KEPT_PARTS) parts.delete(parts.keys().next().value!);
    }
    return part;
  };
  const rest = shownDocument(input.document, input.variants);
  const applied = lookedDocument(input.document, input.variants, input.looks);
  const looked = applied.document;
  const frame = frameToDraw(rest, input.frameId, input.renderer);
  if (!frame) return null;
  const grown = grownFrame(input.renderer, rest, looked, frame, input.frameId);
  const drawnFrame = grown ? { pageId: frame.pageId, rect: grown.rect } : frame;
  // The same scale as the frame at rest, so a frame that grew is wider by what it grew.
  const scale = Math.max(1, Math.round(input.shownWidth)) / frame.rect.width;
  let across = Math.max(1, Math.round(drawnFrame.rect.width * scale));
  while (across > 1 && !pictureFits(across, Math.round((drawnFrame.rect.height * across) / drawnFrame.rect.width))) across = Math.ceil(across / 2);
  if (input.assets) await holdAssets(input.renderer, [rest, documentInUse(looked)], frame.pageId, input.assets, across / drawnFrame.rect.width);
  const after = devicePixels(looked, input.renderer, drawnFrame, across);
  if (!after) return null;
  const { width: pictureWidth, height: pictureHeight } = after.region;
  if (grown) {
    // Nothing of the frame at rest lines up with it, so the whole frame is the part.
    const bytes = await tiledPng(after);
    const { rect, boxes, page, node } = grown;
    return keep({
      src: assetDataUrl("image/png", bytes),
      x: 0,
      y: 0,
      width: pictureWidth,
      height: pictureHeight,
      pictureWidth,
      pictureHeight,
      // The picture under it is not shown at all, so it needs no cutting out.
      opaque: true,
      grown: {
        width: rect.width,
        height: rect.height,
        controlRects: controlRectsFor(boxes.values(), controlsOfFrame(input.document, input.frameId, input.variants), rect, applied.sessionIds, page),
        nodeRects: linkSourceRects(boxes, page, node, rect),
        textLinks: pageHasTextLinks(page) ? textLinksInFrame(input.document, page, boxes.values(), input.frameId, rect) : [],
        layerLinks: pageHasLayerLinks(input.document, page) ? layerLinksInFrame(input.document, page, boxes.values(), input.frameId, rect) : [],
        ...(documentHasNodeLink(input.document) ? { allRects: allRectsFromBoxes(boxes, page, input.frameId, rect) } : {}),
      },
    });
  }
  const before = devicePixels(rest, input.renderer, frame, across);
  if (!before) return null;

  const key = JSON.stringify([input.document.manifest.revision, input.frameId, input.variants, pictureWidth, pictureHeight]);
  const kept = input.memory?.rest?.key === key ? input.memory.rest.bands : null;
  const resting = kept ? null : drawBands(before);
  const drawn: Uint8Array[] = [];
  // Per band: its rows of RGBA with the look, or those at rest where nothing differs.
  const bands: Uint8Array[] = [];
  let box: { left: number; right: number; top: number; bottom: number } | null = null;
  let rows = 0;
  let bandRows = 0;
  for await (const band of drawBands(after)) {
    const still = kept ? kept[bands.length]! : (await resting!.next()).value!;
    if (!kept) drawn.push(still);
    const found = differenceOf(still, band, pictureWidth);
    if (found) {
      const part = { left: found.left, right: found.right, top: rows + found.top, bottom: rows + found.bottom };
      box = box
        ? { left: Math.min(box.left, part.left), right: Math.max(box.right, part.right), top: Math.min(box.top, part.top), bottom: Math.max(box.bottom, part.bottom) }
        : part;
    }
    bands.push(found ? band : still);
    bandRows ||= band.byteLength / (pictureWidth * 4);
    rows += band.byteLength / (pictureWidth * 4);
  }
  if (!kept && input.memory) input.memory.rest = pictureWidth * pictureHeight <= KEPT_PIXELS ? { key, bands: drawn } : null;
  if (!box) return keep(null);

  // A frame drawn smaller than it is shown has no such grid: the browser resamples it, so the part takes
  // two more pixels all round and shows one of them.
  const resampled = across !== Math.max(1, Math.round(input.shownWidth));
  const step = resampled ? 1 : wholeCssStep(input.pixelRatio ?? 1);
  if (resampled) box = { left: Math.max(0, box.left - 2), top: Math.max(0, box.top - 2), right: Math.min(pictureWidth, box.right + 2), bottom: Math.min(pictureHeight, box.bottom + 2) };
  box = {
    left: Math.floor(box.left / step) * step,
    top: Math.floor(box.top / step) * step,
    right: Math.min(pictureWidth, Math.ceil(box.right / step) * step),
    bottom: Math.min(pictureHeight, Math.ceil(box.bottom / step) * step),
  };
  const width = box.right - box.left;
  const height = box.bottom - box.top;
  const cut = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    const at = box.top + row;
    const band = bands[Math.floor(at / bandRows)]!;
    const from = ((at % bandRows) * pictureWidth + box.left) * 4;
    cut.set(band.subarray(from, from + width * 4), row * width * 4);
  }
  let opaque = true;
  for (let at = 3; opaque && at < cut.length; at += 4) opaque = cut[at] === 255;
  const hidden = resampled ? ([box.top > 0, box.right < pictureWidth, box.bottom < pictureHeight, box.left > 0].map(Number) as [number, number, number, number]) : null;
  return keep({ src: assetDataUrl("image/png", await encodePng(width, height, [cut])), x: box.left, y: box.top, width, height, pictureWidth, pictureHeight, opaque, ...(hidden ? { hidden } : {}) });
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
    // Offline on a first visit the screen is still there to read and click through.
    fontBoxes: true,
  });
  if (!result.ok) return { ok: false, error: result.error };
  const file = result.files[0];
  if (!file) return { ok: false, error: "FRAME_NO_RASTER" };
  // The PNG bytes may be a view into renderer memory: encode them before the renderer is used again.
  const src = assetDataUrl(file.mimeType, file.bytes);
  // Laid-out boxes only when something needs them: a prototype link, a text or layer link, a control, or a
  // `node:` target to scroll to. `allRects` only when a `node:` link exists anywhere in the document.
  const hasTextLinks = pageHasTextLinks(page);
  const hasLayerLinks = pageHasLayerLinks(input.document, page);
  const controls = controlsOfFrame(input.document, input.frameId, {});
  const boxes = layoutBoxesNeeded(input.document, page) || controls.length > 0 ? layoutBoxes(input.renderer, input.document, page) : new Map<string, ProjectedNode>();
  const nodeRects = linkSourceRects(boxes, page, node, rect);
  const controlRects = controlRectsFor(boxes.values(), controls, rect, undefined, page);
  const allRects = documentHasNodeLink(input.document) ? allRectsFromBoxes(boxes, page, input.frameId, rect) : {};
  const textLinks = hasTextLinks ? textLinksInFrame(input.document, page, boxes.values(), input.frameId, rect) : [];
  const layerLinks = hasLayerLinks ? layerLinksInFrame(input.document, page, boxes.values(), input.frameId, rect) : [];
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
      ...(Object.keys(controlRects).length > 0 ? { controlRects } : {}),
      ...(Object.keys(allRects).length > 0 ? { allRects } : {}),
      ...(textLinks.length > 0 ? { textLinks } : {}),
      ...(layerLinks.length > 0 ? { layerLinks } : {}),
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
  const nodes = byId(page.nodes);
  for (const id of selection) {
    let node = nodes.get(id);
    for (let depth = 0; node && depth < 1000; depth += 1) {
      if (node.kind === "frame") return node.id.value;
      node = node.parent_id ? nodes.get(node.parent_id.value) : undefined;
    }
  }
  return null;
}
