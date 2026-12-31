// V5-F14: one picture of layers or of an export area. The editor, the worker, the command line and the MCP tool
// draw it here, with the engine, at the size asked for. A document is never changed.
import {
  bundledFace,
  parseProjectFace,
  DEFAULT_PDF_SETTINGS,
  DEFAULT_SVG_SETTINGS,
  documentInUse,
  EXPORT_AREA_SCALES,
  isolateLayers,
  megapixels,
  PICTURE_ENGINE_SCALES,
  PICTURE_LIMITS,
  pictureLimitProblem,
  pictureScaleProblem,
  pictureSize,
  planExportAreaTargets,
  turnedBounds,
  withheldLayerIds,
  type Document,
  type ExportAreaScale,
  type Node,
  type PictureColor,
  type PictureRequest,
} from "@layouthero/core";
import { layersLeftOut, type RendererScene, type RustRenderer, type ShapeNode, type ShapeScene } from "@layouthero/renderer";
import { shadowGrownRect, type InkBox } from "./shadowBounds";
import { buildExportAreaDerivedDocument, drawArea, planArea, type AreaPlan } from "./areaPicture";
import { layersOutside, ownReach, seeThrough, type Size } from "./areaReach";
import { cjkFaceByName } from "./cjkCss";
import type { PictureEncoder } from "./encoders";
import { PDF_LIMITS, pdfJpeg, writePdf } from "./pdfVector";
import { storedImage, SVG_LIMITS, writeSvg } from "./svg";
import { expandInstances, pageLayerOf } from "./expandInstances";
import { drawRgba, drawTiles, encodePng, layoutOnly, layoutSide, TILE_SIDE, withoutViewportFill, type Tile } from "./tiles";

export interface Picture {
  ok: true;
  /** The name of the layer or area, for the file. */
  name: string;
  width: number;
  height: number;
  scale: number;
  /** `width * height * 4` bytes, not premultiplied. */
  rgba: Uint8Array;
  /** How many layers are grey boxes, in a picture with `withhold`; absent when none is. */
  greyed?: number;
  /** The chosen layers that are hidden and not in the picture, by name; absent when none is. */
  hidden?: string[];
  /** The layers the engine could not draw, by name; absent when none is. */
  leftOut?: string[];
}

export type PictureFailure = { ok: false; message: string; cancelled?: true; tooLarge?: true };

type Box = { x: number; y: number; width: number; height: number };

const failure = (message: string): PictureFailure => ({ ok: false, message });
const nothingToDraw = (name: string) => `There is nothing to draw in ${name}.`;
const noPage = (pageId: string) => `Page ${pageId} is not part of this document.`;
const noArea = (areaId: string, pageId: string) => `Export area ${areaId} was not found on page ${pageId}.`;
const tooLarge = (message: string): PictureFailure => ({ ok: false, message, tooLarge: true });
/** Room for the noise of turned boxes: a box does not grow a pixel for a millionth of one. */
const SLACK = 1 / 256;

const around = (boxes: readonly Box[]): Box => {
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
};

const whole = ({ x, y, width, height }: Box): Box => {
  const left = Math.floor(x + SLACK);
  const top = Math.floor(y + SLACK);
  return { x: left, y: top, width: Math.max(1, Math.ceil(x + width - SLACK) - left), height: Math.max(1, Math.ceil(y + height - SLACK) - top) };
};

/**
 * `box`, stretched to `ink` only where the ink passes the whole px of the box. The page of a PDF is as large as
 * the layers are, to a part of a px; a picture of pixels has a box of whole px, which this leaves as it is.
 */
const reaching = (box: Box, ink: Box): Box => {
  const own = whole(box);
  const left = ink.x < own.x ? ink.x : box.x;
  const top = ink.y < own.y ? ink.y : box.y;
  const right = ink.x + ink.width > own.x + own.width ? ink.x + ink.width : box.x + box.width;
  const bottom = ink.y + ink.height > own.y + own.height ? ink.y + ink.height : box.y + box.height;
  return { x: left, y: top, width: right - left, height: bottom - top };
};

/** A side of the page of a PDF in px: not a whole number where the layers are not, to 0.01 px. */
const exactSide = (px: number): number => Math.max(0.01, Math.round(px * 100) / 100);

/** Moves the page so that the point is its origin. Only roots carry page coordinates. */
function moved(document: Document, x: number, y: number): Document {
  const pages = document.manifest.pages.map((page) => ({
    ...page,
    nodes: page.nodes.map((node) => (node.parent_id ? node : { ...node, geometry: { ...node.geometry, x: node.geometry.x - x, y: node.geometry.y - y } })),
  }));
  return { ...document, manifest: { ...document.manifest, pages } };
}

/** A layer drawn alone has no window to fill: a root keeps the size the file gives it. */
function withStoredSizes(document: Document): Document {
  const pages = document.manifest.pages.map((page) => ({
    ...page,
    nodes: page.nodes.map((node) =>
      node.parent_id || !node.size_mode.includes("fill")
        ? node
        : { ...node, size_mode: node.size_mode.map((mode) => (mode === "fill" ? "fixed" : mode)) as Node["size_mode"] },
    ),
  }));
  return { ...document, manifest: { ...document.manifest, pages } };
}

/**
 * How far the drawn layers can reach past their boxes. A parent spreads what its children already spread, so the
 * reaches add up along a chain of parents; layers beside each other do not add up. Components count where they
 * are used, as the layers the engine makes of them.
 */
function reachOf(document: Document, ids: ReadonlySet<string>, laidOut: ReadonlyMap<string, Size>, grey: ReadonlySet<string>): number {
  const byId = new Map(expandInstances(document).document.manifest.pages[0]!.nodes.map((node) => [node.id.value, node]));
  const known = new Map<string, number>();
  const walk = (id: string): number => {
    const node = byId.get(id);
    // A grey box is its box: nothing of it or in it reaches further.
    if (!node || grey.has(id)) return 0;
    const have = known.get(id);
    if (have !== undefined) return have;
    known.set(id, 0); // A loop in a damaged tree ends here.
    const reach = ownReach(node, laidOut.get(id) ?? node.geometry) + node.children.reduce((most, child) => Math.max(most, walk(child.value)), 0);
    known.set(id, reach);
    return reach;
  };
  return Math.ceil([...ids].reduce((most, id) => Math.max(most, walk(id)), 0));
}

type Ink = { left: number; top: number; right: number; bottom: number };

const noInk = (): Ink => ({ left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });

/** Grows `ink` to the pixels of the tile that are not fully transparent; `x` and `y` are where its region starts. */
function addInk(ink: Ink, tile: Tile, x = 0, y = 0): void {
  for (let row = 0; row < tile.rows; row += 1) {
    for (let column = 0; column < tile.columns; column += 1) {
      if (tile.rgba[(tile.first + row * tile.stride + column) * 4 + 3] === 0) continue;
      const atX = x + tile.left + column;
      const atY = y + tile.top + row;
      ink.left = Math.min(ink.left, atX);
      ink.right = Math.max(ink.right, atX + 1);
      ink.top = Math.min(ink.top, atY);
      ink.bottom = Math.max(ink.bottom, atY + 1);
    }
  }
}

const inkBox = ({ left, top, right, bottom }: Ink): Box | null => (right > left ? { x: left, y: top, width: right - left, height: bottom - top } : null);

/**
 * The box of the pixels that are not fully transparent in `probe` around `inside`; both are in px of the page. The
 * tiles are looked at one at a time, so a large probe costs time and no memory. What is inside counts anyway.
 */
async function inkAround(input: Omit<PictureInput, "request" | "maxPixels" | "imageProblem"> & { viewport: Plan["viewport"]; probe: Box; inside: Box }): Promise<Box | null> {
  const { probe, inside, renderer, signal } = input;
  const x = inside.x - probe.x;
  const y = inside.y - probe.y;
  const strips: Box[] = [
    { x: 0, y: 0, width: probe.width, height: y },
    { x: 0, y: y + inside.height, width: probe.width, height: probe.height - y - inside.height },
    { x: 0, y, width: x, height: inside.height },
    { x: x + inside.width, y, width: probe.width - x - inside.width, height: inside.height },
  ];
  const document = moved(input.document, probe.x, probe.y);
  const ink = noInk();
  for (const strip of strips) {
    if (strip.width <= 0 || strip.height <= 0) continue;
    const tiles = drawTiles(
      { renderer, document, ...input.viewport, region: strip, ...(signal ? { signal } : {}) },
      { x: 0, y: 0, width: probe.width, height: probe.height },
    );
    for await (const tile of tiles) addInk(ink, tile, strip.x, strip.y);
  }
  const found = inkBox(ink);
  return found && { ...found, x: probe.x + found.x, y: probe.y + found.y };
}

/** Lays the color under the picture; the result is opaque. */
export function layOnBackground(rgba: Uint8Array, { r, g, b }: PictureColor): void {
  const under = [r, g, b];
  for (let at = 0; at < rgba.length; at += 4) {
    const alpha = rgba[at + 3]!;
    if (alpha === 255) continue;
    for (let channel = 0; channel < 3; channel += 1) rgba[at + channel] = Math.round((rgba[at + channel]! * alpha + under[channel]! * (255 - alpha)) / 255);
    rgba[at + 3] = 255;
  }
}

const GAPS: Readonly<Record<string, (name: string) => string>> = {
  ASSET_MISSING: (name) => `The picture of ${name} needs an image that is not in this design.`,
  ASSET_UNDECODABLE: (name) => `The picture of ${name} needs an image that cannot be read.`,
  ASSET_SVG: (name) => `The picture of ${name} has an SVG image, and SVG images are drawn only in the editor. Export this picture there.`,
  FONT_FILE_MISSING: (name) => `The picture of ${name} needs a font file that is not in this design.`,
  // With boxes where the emoji belong it would not be the design.
  EMOJI_FONT_MISSING: (name) => `The picture of ${name} needs the emoji font, which did not load.`,
  CJK_FONT_MISSING: (name) => `The picture of ${name} needs the font of its Chinese, Japanese or Korean letters, which did not load.`,
};

/** Whether one of the layers `ids` stands in a component instance on the page: only what a slot holds does. */
function inSlot(page: Document["manifest"]["pages"][number], ids: readonly string[]): boolean {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  return ids.some((id) => {
    let at = byId.get(id)?.parent_id;
    for (let steps = 0; at && steps < page.nodes.length; steps += 1) {
      const parent = byId.get(at.value);
      if (parent?.kind === "instance") return true;
      at = parent?.parent_id;
    }
    return false;
  });
}

/** The names of the layers of the picture that the engine could not draw, as the area export warns of them. */
function undrawn(document: Document, scene: Pick<RendererScene, "nodes" | "diagnostics">, inPicture: (id: string) => boolean, grey: ReadonlySet<string>): string[] {
  return layersLeftOut(document, scene).filter((layer) => inPicture(layer.id) && !grey.has(layer.id)).map((layer) => layer.name);
}

/** Why the image `assetRef` cannot be drawn by the renderer of this picture; null when it can. */
export type ImageProblem = (assetRef: string) => "missing" | "unreadable" | "svg" | null;

/**
 * The private and confidential layers of a design and all they hold, hidden ones too unless `includeHidden`: by
 * their ids in the document, and by the ids of the layers that component instances are made of.
 */
export function withheldFromPictures(document: Document, options: { includeHidden?: boolean } = {}): Set<string> {
  return new Set([...withheldLayerIds(document, options), ...withheldLayerIds(expandInstances(document).document, options)]);
}

/** The design without the effects of the grey layers, which are not drawn and so make no picture larger. */
function withoutEffects(document: Document, grey: ReadonlySet<string>): Document {
  const bare = (node: Node): Node => {
    if (!grey.has(node.id.value) || !node.surface) return node;
    // What the layout reads, and what keeps the parts of a boolean or a mask from being painted by themselves.
    const { text_composition, boolean, mask } = node.surface;
    return { ...node, surface: { ...(text_composition ? { text_composition } : {}), ...(boolean ? { boolean } : {}), ...(mask ? { mask } : {}) } };
  };
  const pages = document.manifest.pages.map((page) => ({ ...page, nodes: page.nodes.map(bare) }));
  const components = document.components.map((component) => ({ ...component, nodes: component.nodes.map(bare) }));
  return { ...document, components, manifest: { ...document.manifest, pages } };
}

/** The layers of the first page as they are drawn, and of each the layer of the page that draws it. */
function shownLayers(document: Document) {
  const onPage = new Set(document.manifest.pages[0]!.nodes.map((node) => node.id.value));
  const nodes = expandInstances(document).document.manifest.pages[0]!.nodes;
  const byId = new Map(nodes.map((node) => [node.id.value, node]));
  /** The layer of the page that draws `node`; null when it is not shown. */
  const owner = (node: Node): string | null => {
    let found: string | null = null;
    let at: Node | undefined = node;
    for (let steps = 0; at && steps <= nodes.length; steps += 1) {
      if (!at.visible) return null;
      if (found === null && onPage.has(at.id.value)) found = at.id.value;
      at = at.parent_id ? byId.get(at.parent_id.value) : undefined;
    }
    return found;
  };
  return { nodes, byId, owner };
}

/** How many grey boxes the picture has: one for a layer and all that is in it. */
function greyedIn(document: Document, inPicture: (id: string) => boolean, grey: ReadonlySet<string>): number {
  if (grey.size === 0) return 0;
  const { nodes, owner } = shownLayers(document);
  return nodes.filter((node) => {
    if (!grey.has(node.id.value) || (node.parent_id && grey.has(node.parent_id.value))) return false;
    const id = owner(node);
    return id !== null && inPicture(id);
  }).length;
}

/**
 * The engine names an image layer whose picture it lacks, but not a fill or a stroke painted with an image: those
 * are looked up here, also inside component instances. `inPicture` takes the id of a layer of the page.
 */
function paintGap(document: Document, inPicture: (id: string) => boolean, imageProblem: ImageProblem): ((name: string) => string) | null {
  const { nodes, owner } = shownLayers(document);
  for (const node of nodes) {
    const paints = [
      ...(node.surface?.fills ?? []).filter((fill) => fill.visible && fill.opacity > 0).map((fill) => fill.paint),
      ...(node.surface?.strokes ?? []).filter((stroke) => stroke.visible && stroke.thickness > 0).flatMap((stroke) => stroke.paint ?? []),
    ];
    for (const paint of paints) {
      if (paint.kind !== "image" || paint.status === "broken" || !paint.asset_ref) continue;
      const problem = imageProblem(paint.asset_ref);
      const id = problem && owner(node);
      if (id && inPicture(id)) return (problem === "missing" ? GAPS.ASSET_MISSING : problem === "svg" ? GAPS.ASSET_SVG : GAPS.ASSET_UNDECODABLE)!;
    }
  }
  return null;
}

/** The words for what the engine says it lacks: of an image it cannot read, `imageProblem` knows whether it is an SVG. */
function engineGap(document: Document, { code, nodeId }: { code: string; nodeId: string | null }, imageProblem: ImageProblem): ((name: string) => string) | undefined {
  const gap = GAPS[code];
  if (gap !== GAPS.ASSET_UNDECODABLE || !nodeId) return gap;
  const ref = shownLayers(document).byId.get(nodeId)?.asset_ref;
  return ref && imageProblem(ref) === "svg" ? GAPS.ASSET_SVG : gap;
}

interface Plan {
  ok: true;
  name: string;
  /** What is drawn, with the corner of the picture at the origin of its page. */
  document: Document;
  /** The window the layout runs in. */
  viewport: { width: number; height: number };
  width: number;
  height: number;
  /** What the person chose; `drawScale` is how much the engine still has to enlarge `document`. */
  scale: number;
  drawScale: number;
  /** Where the picture starts in `document`, in pixels of the picture. */
  at: { x: number; y: number };
  /** Set for an area at one of the scales of the area export: it is drawn as that export draws it. */
  area?: AreaPlan;
  /** The box of the picture in px of `document`, before the size is chosen; for a file of shapes. */
  view?: Box;
  /** The layers that are drawn when layers were chosen; an export area takes all that lies in it. */
  drawn?: ReadonlySet<string>;
  /** How many layers are grey boxes. */
  greyed: number;
  /** The chosen layers left out because they are hidden. */
  hidden?: string[];
  /** The layers of the picture the engine could not draw. */
  leftOut?: string[];
  /** The layers that are grey boxes. */
  grey: ReadonlySet<string>;
}

/** A file of shapes, SVG or PDF: it has no pixels of its own, so no scale of the engine holds for it. */
const ofShapes = (format: PictureRequest["format"]): boolean => format === "svg" || format === "pdf";

function sizeProblem(request: PictureRequest, { width, height, scale = 1 }: Size & { scale?: number }, maxPixels: number | undefined): string | null {
  return (
    pictureLimitProblem(request.format, width, height) ??
    // Shapes are not pixels: no scale of the engine and no most of a caller holds for them; who takes the file limits its bytes.
    (ofShapes(request.format) ? null : pictureScaleProblem(scale, width, height)) ??
    (maxPixels !== undefined && !ofShapes(request.format) && width * height > maxPixels
      ? `The picture would be ${width} × ${height} pixels. This tool gives at most ${megapixels(maxPixels)} megapixels; ask for a smaller size.`
      : null)
  );
}

const meets = (at: Box, { width, height }: Size): boolean => at.x < width && at.y < height && at.x + at.width > 0 && at.y + at.height > 0;

/** An area at one of the scales of the area export, drawn from the same copy of the page. */
function planTodaysArea({ document, request, renderer, maxPixels, imageProblem }: PictureInput, grey: ReadonlySet<string>, areaId: string, scale: ExportAreaScale): Plan | PictureFailure {
  const planned = planExportAreaTargets({ document, pageId: request.page_id, scale, areaIds: [areaId] });
  if (!planned.ok) {
    const page = document.manifest.pages.find((item) => item.id.value === request.page_id);
    if (!page) return failure(noPage(request.page_id));
    return failure(page.export_areas?.some((item) => item.id.value === areaId) ? planned.message : noArea(areaId, request.page_id));
  }
  const target = planned.targets[0]!;
  const least = sizeProblem(request, target, maxPixels);
  if (least) return tooLarge(least);
  const derived = buildExportAreaDerivedDocument(document, request.page_id, target.rect, scale)!;
  const area = planArea(renderer, derived, target, request.outside);
  const { x, y, width, height } = area.region;
  const over = sizeProblem(request, area.region, maxPixels);
  if (over) return tooLarge(over);
  const boxes = new Map(area.scene.nodes.map((node) => [node.id, turnedBounds(node)]));
  const layerOf = pageLayerOf(derived.manifest.pages[0]!.nodes);
  for (const item of area.scene.diagnostics) {
    const gap = engineGap(derived, item, imageProblem);
    const at = item.nodeId ? boxes.get(layerOf(item.nodeId)) : undefined;
    if (gap && at && meets(at, target)) return failure(gap(target.areaName));
  }
  const inArea = (id: string) => boxes.has(id) && meets(boxes.get(id)!, target);
  const painted = paintGap(derived, inArea, imageProblem);
  if (painted) return failure(painted(target.areaName));
  const greyed = greyedIn(derived, inArea, grey);
  const leftOut = undrawn(derived, area.scene, inArea, grey);
  return { ok: true, name: target.areaName, document: area.drawn, viewport: { width: target.width, height: target.height }, width, height, scale, drawScale: 1, at: { x, y }, area, greyed, grey, leftOut };
}

/**
 * Why a picture cannot be made, as far as that can be said without drawing it: null when nothing is known against
 * it. The size is looked at without what reaches outside the layer, so a picture can still turn out too large.
 */
export async function pictureProblem(input: PictureInput): Promise<PictureFailure | null> {
  const found = await planned<{ ok: true }>({ ...input, request: { ...input.request, outside: false } }, async () => ({ ok: true }));
  return found.ok ? null : found;
}

/**
 * Finds what to draw and how large the picture is. `renderer` has the images and fonts of the document.
 */
async function plan(input: PictureInput, grey: ReadonlySet<string>): Promise<Plan | PictureFailure> {
  const { document, request, renderer, signal, maxPixels, imageProblem } = input;
  const scaleOfAreas = request.size.by === "scale" ? EXPORT_AREA_SCALES.find((item) => item === request.size.value) : undefined;
  if (request.source.kind === "area" && scaleOfAreas !== undefined && !ofShapes(request.format)) return planTodaysArea(input, grey, request.source.area_id, scaleOfAreas);
  const used = documentInUse(document);
  const page = used.manifest.pages.find((item) => item.id.value === request.page_id);
  if (!page) return failure(noPage(request.page_id));

  let source: Document;
  let viewport: { width: number; height: number };
  /** The layers that are drawn; an export area takes all that lies in it. */
  let drawnIds: Set<string> | null = null;
  let chosen: string[] = [];
  let hidden: string[] = [];
  let name: string;
  /** The box of the picture before anything reaches outside it, in px of `source`. */
  let box: Box;

  if (request.source.kind === "area") {
    const areaId = request.source.area_id;
    const area = page.export_areas?.find((item) => item.id.value === areaId);
    if (!area) return failure(noArea(areaId, request.page_id));
    const { sections: _sections, export_areas: _areas, prototype: _prototype, ...rest } = page;
    name = area.name;
    box = { x: 0, y: 0, width: area.rect.width, height: area.rect.height };
    viewport = { width: Math.max(1, Math.round(area.rect.width)), height: Math.max(1, Math.round(area.rect.height)) };
    source = moved({ ...used, manifest: { ...used.manifest, pages: [rest] } }, area.rect.x, area.rect.y);
    if (viewport.width > 4096 || viewport.height > 4096) source = withoutViewportFill(source, viewport.width, viewport.height);
  } else {
    // A layer a person put into a slot is a layer of the page inside an instance: it is taken out of the
    // instance as the engine draws it.
    const drawnFrom = inSlot(page, request.source.layer_ids) ? expandInstances(used).document : used;
    const isolated = isolateLayers(drawnFrom, request.page_id, request.source.layer_ids, { frameFill: request.frame_fill });
    if (!isolated.ok) return failure(isolated.message);
    source = withStoredSizes(isolated.document);
    drawnIds = new Set(isolated.drawnIds);
    chosen = isolated.layerIds;
    hidden = isolated.hidden;
    name = page.nodes.find((node) => node.id.value === chosen[0])!.name;
    viewport = { width: 4096, height: 4096 };
    box = { x: 0, y: 0, width: 1, height: 1 };
  }

  const scene = layoutOnly(renderer, source, viewport.width, viewport.height);
  const boxOf = (node: InkBox): Box => turnedBounds(node);
  if (drawnIds) {
    const picked = scene.nodes.filter((node) => chosen.includes(node.id));
    if (picked.length === 0) return failure(nothingToDraw(name));
    box = around(picked.map(boxOf));
    // A page of a PDF holds a part of a px; pixels do not.
    if (request.format !== "pdf") box = whole(box);
  }

  // The size without what reaches outside is the smallest it can be: too large is refused before anything is drawn.
  const least = pictureSize(box, request.size);
  const problemOf = (size: Size) => sizeProblem(request, size, maxPixels);
  const problem = request.size.by === "scale" ? problemOf(least) : null;
  if (problem) return tooLarge(problem);

  const nodes = source.manifest.pages[0]!.nodes;
  const layerOf = pageLayerOf(nodes);
  const inPicture = (id: string): boolean => {
    const own = layerOf(id);
    if (drawnIds) return drawnIds.has(own);
    const found = scene.nodes.find((node) => node.id === own);
    return found !== undefined && meets(boxOf(found), box);
  };
  for (const item of scene.diagnostics) {
    const gap = engineGap(source, item, imageProblem);
    if (gap && item.nodeId && inPicture(item.nodeId)) return failure(gap(name));
  }
  const painted = paintGap(source, inPicture, imageProblem);
  if (painted) return failure(painted(name));
  const greyed = greyedIn(source, inPicture, grey);
  const leftOut = undrawn(source, scene, inPicture, grey);

  if (request.outside && !drawnIds) {
    const own = box;
    const grown = whole(shadowGrownRect(box, nodes, scene.nodes));
    // An area of a part of a px keeps it in a PDF; pixels are whole.
    box = request.format === "pdf" ? reaching(box, grown) : grown;
    // The room the shadows add shows them, not what lies beside the area.
    if (box.x !== own.x || box.y !== own.y || box.width !== own.width || box.height !== own.height) source = seeThrough(source, layersOutside(source, scene.nodes, own));
  } else if (request.outside) {
    const ids = drawnIds!;
    // The layers inside an instance have no node in the scene: the instance says how far they stick out.
    const boxes = scene.nodes.filter((node) => ids.has(node.id.split("/")[0]!)).flatMap((node) => [boxOf(node), ...(node.spill ? [node.spill] : [])]);
    const own = whole(box);
    const spread = whole(around([box, ...boxes]));
    const reach = Math.min(reachOf(source, ids, new Map(scene.nodes.map((node) => [node.id, node])), grey), 4096);
    if (reach > 0 || spread.width > own.width || spread.height > own.height) {
      // The engine draws the room around the box, and the picture takes what has ink there.
      const probe = { x: spread.x - reach, y: spread.y - reach, width: spread.width + 2 * reach, height: spread.height + 2 * reach };
      const ink = await inkAround({ document: source, renderer, viewport, probe, inside: own, ...(signal ? { signal } : {}) });
      if (ink) box = reaching(box, around([own, ink]));
    }
  }

  const rounded = pictureSize(box, request.size);
  const size = request.format === "pdf" ? { scale: rounded.scale, width: exactSide(box.width * rounded.scale), height: exactSide(box.height * rounded.scale) } : rounded;
  const over = problemOf(size);
  if (over) return tooLarge(over);
  // The engine draws on the whole px of the design, as for pixels, so what it embeds lies as it draws it; the page
  // of a PDF is the part of that which the layers take, and starts beside a whole px where they do.
  const origin = whole(box);
  const view = { x: box.x - origin.x, y: box.y - origin.y, width: box.width, height: box.height };
  return { ok: true, name, document: moved(source, origin.x, origin.y), viewport, ...size, drawScale: size.scale, at: { x: 0, y: 0 }, view, ...(drawnIds ? { drawn: drawnIds } : {}), greyed, grey, hidden, leftOut };
}

export interface PictureInput {
  document: Document;
  request: PictureRequest;
  renderer: RustRenderer;
  /** What the renderer lacks of the images the design paints with. */
  imageProblem: ImageProblem;
  signal?: AbortSignal;
  /** Fewer pixels than the format allows, for a caller that cannot take a large picture. */
  maxPixels?: number;
  /** The stored bytes of the images; an SVG holds those of a PNG or a JPEG as they are, a PDF those of a JPEG. */
  originals?: Readonly<Record<string, Uint8Array>>;
  /** Writes the raster formats other than PNG, for `pictureFile`. See encoders.ts. */
  encode?: PictureEncoder;
  /** Called by `pictureFile` when the picture is drawn and the file is about to be written. */
  onWrite?: () => void;
  /**
   * For a picture that an agent is to see: private and confidential layers are flat grey boxes of their own size,
   * without content and effects, so that the layout does not move. A person's own picture draws everything.
   */
  withhold?: boolean;
}

/** The pixels of `box` of a picture `width` pixels wide. */
function cut(rgba: Uint8Array, width: number, box: Box): Uint8Array {
  const out = new Uint8Array(box.width * box.height * 4);
  for (let row = 0; row < box.height; row += 1) {
    const from = ((box.y + row) * width + box.x) * 4;
    out.set(rgba.subarray(from, from + box.width * 4), row * box.width * 4);
  }
  return out;
}

async function render(planned: Plan, { request, renderer, signal }: PictureInput): Promise<Picture | PictureFailure> {
  const { name, scale } = planned;
  let { width, height } = planned;
  let rgba = await drawRgba({
    renderer,
    document: planned.document,
    ...planned.viewport,
    region: { ...planned.at, width, height },
    scale: planned.drawScale,
    resampling: request.resampling,
    // Chosen layers are cut out of the page. An area ends where it ends, as in the export of areas.
    surroundings: request.source.kind === "layers",
    ...(signal ? { signal } : {}),
  });
  // Chosen layers that show nothing are a mistake to say; an area of an empty part of the page is one as today.
  if (request.source.kind === "layers" && rgba.every((value, at) => at % 4 !== 3 || value === 0)) return failure(nothingToDraw(name));
  if (request.trim) {
    const found = noInk();
    addInk(found, { left: 0, top: 0, columns: width, rows: height, rgba, first: 0, stride: width });
    const box = inkBox(found);
    if (!box) return failure(nothingToDraw(name));
    if (box.width !== width || box.height !== height) rgba = cut(rgba, width, box);
    ({ width, height } = box);
  }
  if (request.background !== "transparent") layOnBackground(rgba, request.background);
  return { ok: true, name, width, height, scale, rgba, ...counted(planned) };
}

/** What the caller is to be told beside the picture itself. */
const counted = ({ greyed, hidden, leftOut }: Plan): { greyed?: number; hidden?: string[]; leftOut?: string[] } => ({
  ...(greyed > 0 ? { greyed } : {}),
  ...(hidden?.length ? { hidden } : {}),
  ...(leftOut?.length ? { leftOut } : {}),
});

/** Plans the picture and hands it to `make`; a cancelled run gives a failure and no part of a picture. */
async function planned<T>(input: PictureInput, make: (planned: Plan, input: PictureInput) => Promise<T | PictureFailure>): Promise<T | PictureFailure> {
  const { signal, renderer } = input;
  // Hidden layers are not drawn anyway, and a component may show a layer that is hidden in it.
  const grey = input.withhold ? withheldFromPictures(input.document, { includeHidden: true }) : new Set<string>();
  if (grey.size > 0 && !renderer.withhold) return failure("This engine cannot leave private layers out of a picture.");
  const drawn = grey.size > 0 ? { ...input, document: withoutEffects(input.document, grey) } : input;
  try {
    try {
      signal?.throwIfAborted();
      renderer.withhold?.([...grey]);
      const found = await plan(drawn, grey);
      if (!found.ok) return found;
      const made = await make(found, drawn);
      signal?.throwIfAborted();
      return made;
    } finally {
      if (grey.size > 0) renderer.withhold?.([]);
    }
  } catch (cause) {
    if (signal?.aborted) return { ok: false, message: "The picture was cancelled.", cancelled: true };
    if (grey.size > 0) return failure("The engine could not draw this picture with private layers withheld.");
    throw cause;
  }
}

/** Draws the pixels of the picture the request describes. The caller has registered the images of the document with the renderer. */
export function drawPicture(input: PictureInput): Promise<Picture | PictureFailure> {
  return planned(input, render);
}

export interface PictureFile {
  ok: true;
  name: string;
  /** In px; of a PDF a side may hold a part of a px, as its page does. */
  width: number;
  height: number;
  scale: number;
  bytes: Uint8Array;
  /** For an SVG or a PDF: what it does not hold as shapes. */
  losses?: PictureLoss[];
  /** For an SVG: it holds text that names its fonts and carries none, so it may look different elsewhere. */
  fontsNotInside?: true;
  /** For a PDF: it shows text, and that text is shapes, which cannot be selected, searched or copied. */
  textAsShapes?: true;
  /** How many layers are grey boxes, in a picture with `withhold`; absent when none is. */
  greyed?: number;
  /** The chosen layers that are hidden and not in the picture, by name; absent when none is. */
  hidden?: string[];
  /** The layers the engine could not draw, by name; absent when none is. */
  leftOut?: string[];
}

/** Something of a layer that SVG or PDF cannot express. */
export interface PictureLoss {
  layer: string;
  name: string;
  what: string;
  /** The file holds it as a picture; otherwise it is left out. */
  picture: boolean;
  /** It is there as shapes, though something else was asked for. */
  shapes?: true;
}

/** The layers of what is drawn, components as the layers the engine makes of them. */
function drawnLayers(document: Document, drawn: ReadonlySet<string> | undefined): Node[] {
  const nodes = expandInstances(document).document.manifest.pages[0]!.nodes;
  return drawn ? nodes.filter((node) => drawn.has(node.id.value.split("/")[0]!)) : nodes;
}

/** The layers that have a shape in the file. */
function layersIn(scene: ShapeScene): Set<string> {
  const found = new Set<string>();
  const walk = (nodes: readonly ShapeNode[]) => {
    for (const node of nodes) {
      if (node.t === "group") walk(node.c);
      else found.add(node.layer);
    }
  };
  walk(scene.nodes);
  return found;
}

/**
 * The part of an SVG or PDF that has something in it, found in the pixels the engine draws of it: its view and its
 * size. A vector file is not cut to the pixels of the chosen size, so it is looked at with a whole number of pixels
 * to a px of the design, one at the least; one with more pixels than a PNG may have, in a smaller copy.
 */
async function trimmedView(found: Plan, { request, renderer, signal }: PictureInput): Promise<{ view: Box; width: number; height: number } | null> {
  const view = found.view!;
  const [least, most] = PICTURE_ENGINE_SCALES;
  const fits = Math.sqrt(PICTURE_LIMITS.png.pixels / (view.width * view.height));
  const scale = Math.min(most, Math.max(least, Math.min(fits, Math.ceil(Math.max(1, found.drawScale)))));
  const ink = noInk();
  const region = { x: 0, y: 0, width: Math.max(1, Math.round((view.x + view.width) * scale)), height: Math.max(1, Math.round((view.y + view.height) * scale)) };
  const tiles = drawTiles({ renderer, document: found.document, ...found.viewport, region, scale, resampling: request.resampling, surroundings: request.source.kind === "layers", ...(signal ? { signal } : {}) });
  for await (const tile of tiles) addInk(ink, tile);
  const box = inkBox(ink);
  if (!box) return null;
  const side = (pixels: number) => Math.max(1, Math.round((pixels / scale) * found.scale));
  return { view: { x: box.x / scale, y: box.y / scale, width: box.width / scale, height: box.height / scale }, width: side(box.width), height: side(box.height) };
}

/** An SVG or a PDF of the picture: the shapes of the engine, written by svg.ts or pdfVector.ts. */
async function shapesFile(found: Plan, input: PictureInput, format: "svg" | "pdf"): Promise<PictureFile | PictureFailure> {
  const { request, renderer, originals = {}, onWrite } = input;
  const { name, scale } = found;
  const Format = format.toUpperCase();
  const { vectorShapes, deflate } = renderer;
  if (!vectorShapes || (format === "pdf" && !deflate)) return failure(`${Format} pictures cannot be written here.`);
  const svg = request.svg ?? DEFAULT_SVG_SETTINGS;
  const settings = format === "svg" ? svg : (request.pdf ?? DEFAULT_PDF_SETTINGS);
  const whole = { view: found.view!, width: found.width, height: found.height };
  const shown = request.trim ? await trimmedView(found, input) : whole;
  if (!shown) return failure(nothingToDraw(name));
  const { view, width, height } = shown;
  // Before the shapes are made, which a page over the limit of its sides would not need.
  const over = pictureLimitProblem(format, width, height);
  if (over) return tooLarge(over);
  const stored = new Map(Object.entries(originals).flatMap(([ref, bytes]) => {
    const image = storedImage(bytes);
    if (!image) return [];
    // A PDF holds a JPEG as it is; the engine draws the rest. In an SVG, one too long to stand in the file as it
    // is goes through the engine too, which makes it smaller if it has to.
    const stands = format === "pdf" ? image.mime === "image/jpeg" && pdfJpeg(image.bytes) !== null : Math.ceil(image.bytes.length / 3) * 4 <= SVG_LIMITS.picture;
    return stands ? [[ref, image] as const] : [];
  }));

  let scene: ShapeScene;
  try {
    scene = vectorShapes.call(renderer, found.document, layoutSide(found.viewport.width), layoutSide(found.viewport.height), {
      originals: [...stored.keys()],
      pictures: settings.pictures,
      pictureScale: settings.picture_scale,
      shown: view,
      text: format === "svg" && svg.text === "text",
      // A PDF has no blur, and no limit of its own for one picture inside it. Both files show the
      // design at this many pixels to a px, so the engine draws what a viewer would enlarge or blur
      // differently as its own picture, for a PDF as for an SVG.
      displayScale: width / view.width,
      ...(format === "pdf" ? { softPictures: true, largestPicture: PDF_LIMITS.bytes } : {}),
      resampling: request.resampling,
    });
  } catch (cause) {
    const said = cause instanceof Error ? cause.message : "";
    const long = /a picture inside the file is too long for other programs: layer (\S+)/.exec(said);
    if (long) {
      const layer = drawnLayers(found.document, found.drawn).find((node) => node.id.value === long[1]);
      return tooLarge(`The picture of ${layer?.name ?? long[1]} is too large for ${format === "svg" ? "an SVG" : "a PDF"}, even as a smaller copy. Use a smaller image, or leave the layer out.`);
    }
    const large = /a picture inside the file would be (\d+) x (\d+) px, more than (\d+) megapixels/.exec(said);
    if (!large) throw cause;
    return tooLarge(`A picture inside the ${Format} would be ${large[1]} × ${large[2]} pixels, more than ${large[3]} megapixels. Choose a smaller picture scale, or leave such parts out.`);
  }
  if (request.source.kind === "layers" && layersIn(scene).size === 0 && scene.losses.length === 0) return failure(nothingToDraw(name));

  const layers = drawnLayers(found.document, found.drawn);
  const byId = new Map(layers.map((node) => [node.id.value, node]));
  const losses = new Map<string, PictureLoss>();
  const lose = (layer: string, what: string, picture: boolean) =>
    losses.set(`${layer}\n${what}\n${picture}`, { layer, name: byId.get(layer)?.name ?? layer, what, picture });
  for (const item of scene.losses) lose(item.layer, item.what, item.picture);
  // A shape whose place the engine could not measure is in the file though it may lie beside the picture.
  for (const loss of losses.values()) if (loss.what === "place not measured") loss.shapes = true;
  for (const layer of scene.outlined ?? []) losses.set(`${layer}\ntext`, { layer, name: byId.get(layer)?.name ?? layer, what: "text", picture: false, shapes: true });
  // The engine leaves out what the picture does not show, so nothing is said about it either.
  const inside = layersIn(scene);
  for (const node of layers) if (!found.grey.has(node.id.value) && inside.has(node.id.value) && node.visible && node.text?.runs?.some((run) => run.link !== undefined)) lose(node.id.value, "link", false);

  const background = request.background !== "transparent" ? { background: request.background } : {};
  const pixelated = request.resampling === "pixels" ? { pixelated: true } : {};
  const done = (bytes: Uint8Array, more: Pick<PictureFile, "fontsNotInside" | "textAsShapes"> = {}): PictureFile => ({ ok: true, name, width, height, scale, bytes, losses: [...losses.values()], ...more, ...counted(found) });
  const refused = (made: { message: string; tooLarge?: true }): PictureFailure => ({ ok: false, message: made.message, ...(made.tooLarge ? { tooLarge: true as const } : {}) });

  onWrite?.();
  if (format === "pdf") {
    const written = await writePdf({
      scene,
      view,
      width,
      height,
      ...background,
      ...pixelated,
      asset: (ref) => stored.get(ref)?.bytes ?? null,
      deflate: (bytes) => deflate!.call(renderer, bytes),
    });
    const lettered = layers.some((node) => !found.grey.has(node.id.value) && inside.has(node.id.value) && node.visible && !!node.text?.characters);
    return written.ok ? done(written.bytes, lettered ? { textAsShapes: true } : {}) : refused(written);
  }
  const source = request.source.kind === "area" ? [request.source.area_id] : [...request.source.layer_ids].sort();
  const written = writeSvg({
    scene,
    // Not the id of the document: the app gives an imported design a new one, and it writes the command line's bytes.
    key: JSON.stringify([request.page_id, request.source.kind, source]),
    view,
    width,
    height,
    ...background,
    asset: (ref) => stored.get(ref) ?? null,
    ...pixelated,
    face: (id) => {
      const bundled = bundledFace(id);
      if (bundled) return bundled;
      const project = parseProjectFace(id);
      const font = project && found.document.fonts?.find((item) => item.sha256 === project.sha256);
      return font ? { family: font.family, weight: project.weight } : cjkFaceByName(id);
    },
    // A grey box has its place among the shapes of the layer around it, and no id of its own.
    ...(svg.layer_ids
      ? { names: new Map(layers.map((node) => [node.id.value, { name: found.grey.has(node.id.value) ? "" : node.name, parent: node.parent_id?.value ?? null, ...(found.grey.has(node.id.value) ? { unnamed: true as const } : {}) }])) }
      : {}),
  });
  if (!written.ok) return refused(written);
  for (const layer of written.late ?? []) lose(layer, "too much picture data for some programs", true);
  return done(new TextEncoder().encode(written.svg), written.svg.includes("<text ") ? { fontsNotInside: true as const } : {});
}

/** The file of the picture. A PNG of an area with today's settings has the bytes the area export writes. */
export function pictureFile(input: PictureInput): Promise<PictureFile | PictureFailure> {
  const { request, renderer, signal, encode } = input;
  return planned<PictureFile>(input, async (found, drawn) => {
    const { name, width, height, scale, area } = found;
    if (area && request.format === "png" && request.background === "transparent" && request.resampling === "smooth" && !request.trim) {
      const scene = await drawArea(renderer, area, signal);
      return { ok: true, name, width, height, scale, bytes: scene.png!, ...counted(found) };
    }
    const { format, quality, lossless } = request;
    if (format === "svg" || format === "pdf") return shapesFile(found, drawn, format);
    if (format !== "png" && !encode) return failure(`${format.toUpperCase()} pictures cannot be written here.`);
    const picture = await render(found, drawn);
    if (!picture.ok) return picture;
    signal?.throwIfAborted();
    input.onWrite?.();
    const bytes = format === "png" ? await picturePng(picture) : await encode!(picture, { format, quality, lossless });
    return { ok: true, name, width: picture.width, height: picture.height, scale, bytes, ...counted(found) };
  });
}

/** The picture as a PNG file. It is written band by band, so the pixels are not held twice. */
export function picturePng({ width, height, rgba }: Picture): Promise<Uint8Array> {
  async function* bands(): AsyncGenerator<Uint8Array> {
    const band = width * 4 * TILE_SIDE;
    for (let at = 0; at < rgba.length; at += band) yield rgba.subarray(at, at + band);
  }
  return encodePng(width, height, bands());
}
