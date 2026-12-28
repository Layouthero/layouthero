// V5-F14: one picture of layers or of an export area. The editor, the worker, the command line and the MCP tool
// draw it here, with the engine, at the size asked for. A document is never changed.
import {
  documentInUse,
  EXPORT_AREA_SCALES,
  isolateLayers,
  megapixels,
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
import { layersLeftOut, type RendererScene, type RustRenderer } from "@layouthero/renderer";
import { shadowGrownRect, type InkBox } from "./shadowBounds";
import { buildExportAreaDerivedDocument, drawArea, planArea, type AreaPlan } from "./areaPicture";
import { layersOutside, ownReach, seeThrough, type Size } from "./areaReach";
import type { PictureEncoder } from "./encoders";
import { expandInstances, pageLayerOf } from "./expandInstances";
import { drawRgba, drawTiles, encodePng, layoutOnly, TILE_SIDE, withoutViewportFill } from "./tiles";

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
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const strip of strips) {
    if (strip.width <= 0 || strip.height <= 0) continue;
    const tiles = drawTiles(
      { renderer, document, ...input.viewport, region: strip, ...(signal ? { signal } : {}) },
      { x: 0, y: 0, width: probe.width, height: probe.height },
    );
    for await (const tile of tiles) {
      for (let row = 0; row < tile.rows; row += 1) {
        for (let column = 0; column < tile.columns; column += 1) {
          if (tile.rgba[(tile.first + row * tile.stride + column) * 4 + 3] === 0) continue;
          const atX = strip.x + tile.left + column;
          const atY = strip.y + tile.top + row;
          left = Math.min(left, atX);
          right = Math.max(right, atX + 1);
          top = Math.min(top, atY);
          bottom = Math.max(bottom, atY + 1);
        }
      }
    }
  }
  return right > left ? { x: probe.x + left, y: probe.y + top, width: right - left, height: bottom - top } : null;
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
  /** How many layers are grey boxes. */
  greyed: number;
  /** The chosen layers left out because they are hidden. */
  hidden?: string[];
  /** The layers of the picture the engine could not draw. */
  leftOut?: string[];
}

function sizeProblem(request: PictureRequest, { width, height, scale = 1 }: Size & { scale?: number }, maxPixels: number | undefined): string | null {
  return (
    pictureLimitProblem(request.format, width, height) ??
    pictureScaleProblem(scale, width, height) ??
    (maxPixels !== undefined && width * height > maxPixels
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
  return { ok: true, name: target.areaName, document: area.drawn, viewport: { width: target.width, height: target.height }, width, height, scale, drawScale: 1, at: { x, y }, area, greyed, leftOut };
}

/**
 * Finds what to draw and how large the picture is. `renderer` has the images and fonts of the document.
 */
async function plan(input: PictureInput, grey: ReadonlySet<string>): Promise<Plan | PictureFailure> {
  const { document, request, renderer, signal, maxPixels, imageProblem } = input;
  const scaleOfAreas = request.size.by === "scale" ? EXPORT_AREA_SCALES.find((item) => item === request.size.value) : undefined;
  if (request.source.kind === "area" && scaleOfAreas !== undefined) return planTodaysArea(input, grey, request.source.area_id, scaleOfAreas);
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
    box = whole(around(picked.map(boxOf)));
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
    box = whole(shadowGrownRect(box, nodes, scene.nodes));
    // The room the shadows add shows them, not what lies beside the area.
    if (box.x !== own.x || box.y !== own.y || box.width !== own.width || box.height !== own.height) source = seeThrough(source, layersOutside(source, scene.nodes, own));
  } else if (request.outside) {
    const ids = drawnIds!;
    // The layers inside an instance have no node in the scene: the instance says how far they stick out.
    const boxes = scene.nodes.filter((node) => ids.has(node.id.split("/")[0]!)).flatMap((node) => [boxOf(node), ...(node.spill ? [node.spill] : [])]);
    const spread = whole(around([box, ...boxes]));
    const reach = Math.min(reachOf(source, ids, new Map(scene.nodes.map((node) => [node.id, node])), grey), 4096);
    if (reach > 0 || spread.width > box.width || spread.height > box.height) {
      // The engine draws the room around the box, and the picture takes what has ink there.
      const probe = { x: spread.x - reach, y: spread.y - reach, width: spread.width + 2 * reach, height: spread.height + 2 * reach };
      const ink = await inkAround({ document: source, renderer, viewport, probe, inside: box, ...(signal ? { signal } : {}) });
      if (ink) box = around([box, ink]);
    }
  }

  const size = pictureSize(box, request.size);
  const over = problemOf(size);
  if (over) return tooLarge(over);
  return { ok: true, name, document: moved(source, box.x, box.y), viewport, ...size, drawScale: size.scale, at: { x: 0, y: 0 }, greyed, hidden, leftOut };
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
  /** Writes the formats other than PNG, for `pictureFile`. See encoders.ts. */
  encode?: PictureEncoder;
  /** Called by `pictureFile` when the picture is drawn and the file is about to be written. */
  onWrite?: () => void;
  /**
   * For a picture that an agent is to see: private and confidential layers are flat grey boxes of their own size,
   * without content and effects, so that the layout does not move. A person's own picture draws everything.
   */
  withhold?: boolean;
}

async function render(planned: Plan, { request, renderer, signal }: PictureInput): Promise<Picture | PictureFailure> {
  const { name, width, height, scale } = planned;
  const rgba = await drawRgba({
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
    signal?.throwIfAborted();
    renderer.withhold?.([...grey]);
    const found = await plan(drawn, grey);
    if (!found.ok) return found;
    const made = await make(found, drawn);
    signal?.throwIfAborted();
    return made;
  } catch (cause) {
    if (signal?.aborted) return { ok: false, message: "The picture was cancelled.", cancelled: true };
    throw cause;
  } finally {
    if (grey.size > 0) renderer.withhold?.([]);
  }
}

/** Draws the pixels of the picture the request describes. The caller has registered the images of the document with the renderer. */
export function drawPicture(input: PictureInput): Promise<Picture | PictureFailure> {
  return planned(input, render);
}

export interface PictureFile {
  ok: true;
  name: string;
  width: number;
  height: number;
  scale: number;
  bytes: Uint8Array;
  greyed?: number;
  /** The chosen layers that are hidden and not in the picture, by name; absent when none is. */
  hidden?: string[];
  /** The layers the engine could not draw, by name; absent when none is. */
  leftOut?: string[];
}

/** The file of the picture. A PNG of an area with today's settings has the bytes the area export writes. */
export function pictureFile(input: PictureInput): Promise<PictureFile | PictureFailure> {
  const { request, renderer, signal, encode } = input;
  return planned<PictureFile>(input, async (found, drawn) => {
    const { name, width, height, scale, area } = found;
    if (area && request.format === "png" && request.background === "transparent" && request.resampling === "smooth") {
      const scene = await drawArea(renderer, area, signal);
      return { ok: true, name, width, height, scale, bytes: scene.png!, ...counted(found) };
    }
    const { format, quality, lossless } = request;
    if (format !== "png" && !encode) return failure(`${format.toUpperCase()} pictures cannot be written here.`);
    const picture = await render(found, drawn);
    if (!picture.ok) return picture;
    signal?.throwIfAborted();
    input.onWrite?.();
    const bytes = format === "png" ? await picturePng(picture) : await encode!(picture, { format, quality, lossless });
    return { ok: true, name, width, height, scale, bytes, ...counted(found) };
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
