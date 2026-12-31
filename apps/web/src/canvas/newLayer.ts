/**
 * P1-B-05, P1-B-06: where a new layer goes and which colour it gets, for everything that makes one on the canvas:
 * the drawing tools, the pen, an inserted component and an inserted picture.
 */
import { shownPage } from "./drawnRange.ts";
import { DEFAULT_ICON_COLOR, contrastRatio, effectiveArtworkTheme, resolveNodePaint, seenInPlace, type ColorValue, type Document, type Node, type Page, type Paint } from "@layouthero/core";
import { deepHitStack } from "./deepSelect.ts";
import { dropFinder, drawnBoxes, type DropFinder, type PageLine } from "./dropTarget.ts";
import { ChildOrder, makeWorld, parentRect, round } from "./hierarchyCommand.ts";
import { boundsForIds } from "./selection.ts";
import { rectInParent } from "./turnedBox.ts";
import type { CanvasBatch, Rect, SceneBox } from "./types.ts";

/** Adds the one new layer of a batch to the canvas; answers what was wrong, or null. */
export type InsertOnCanvas = (batch: CanvasBatch, size: { width: number; height: number }, name: string) => string | null;

/** The frame that takes the layer in (null is the page) and, in an auto layout, its place there. */
export interface NewLayerPlace {
  parentId: string | null;
  before: string | null;
  line: PageLine | null;
}

export function placeAt(finder: DropFinder, x: number, y: number, parentId: string | null = finder.frameAt(x, y)): NewLayerPlace {
  const slot = parentId === null ? null : finder.slotAt(parentId, x, y);
  return { parentId, before: slot?.before ?? null, line: slot?.line ?? null };
}

/** Puts the one new layer of `batch` into its frame, with the box it has on the page. */
export function putInFrame(batch: CanvasBatch, page: Page, sceneNodes: readonly SceneBox[] | null, place: NewLayerPlace, rect: Rect): CanvasBatch {
  const parent = parentRect(makeWorld(page, sceneNodes), place.parentId);
  const local = rectInParent(rect, parent);
  const parent_id = place.parentId === null ? null : { value: place.parentId };
  const geometry = { x: round(local.x), y: round(local.y), width: rect.width, height: rect.height, rotation: round(0 - (parent.rotation ?? 0)) };
  let id: string | undefined;
  const operations = batch.operations.map((operation) => {
    if (id !== undefined) return operation;
    if (operation.kind === "CreateNode" && operation.node.parent_id === null) {
      id = operation.node.id.value;
      return { ...operation, node: { ...operation.node, parent_id, geometry } };
    }
    if (operation.kind === "CreateInstance") {
      id = operation.id.value;
      return { ...operation, parent_id, geometry };
    }
    return operation;
  });
  if (id !== undefined && place.before !== null) {
    const order = new ChildOrder(page);
    order.listOf(place.parentId).push(id);
    const index = order.place(id, place.parentId, place.parentId, place.before);
    if (index !== null) operations.push({ kind: "MoveNode", id: { value: id }, parent_id, index });
  }
  return { ...batch, operations };
}

/** The colour that shows at a point of the page; null when it is a picture, a gradient or the bare canvas. */
export function colourAt(document: Document, page: Page, sceneNodes: readonly SceneBox[], x: number, y: number): ColorValue | null {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  for (const { id } of deepHitStack(shownPage(document, page, sceneNodes), sceneNodes, x, y)) {
    const colour = colourOf(document, byId.get(id)!);
    if (colour === "none") continue;
    return colour;
  }
  return null;
}

/** The solid colour of a layer, "none" when it lets through what is under it, null when it has no one colour. */
function colourOf(document: Document, node: Node): ColorValue | "none" | null {
  if (node.kind === "text" || node.kind === "group") return "none";
  if (node.kind === "image" || node.kind === "instance") return null;
  const fills = (node.surface?.fills ?? []).filter((fill) => fill.visible && fill.opacity > 0);
  const top = fills.at(-1);
  if (top) {
    if (top.paint.kind !== "solid") return null;
    const { r, g, b, a } = top.paint.color;
    return a === 255 && top.opacity === 1 ? { r, g, b, a } : null;
  }
  const paint = resolveNodePaint(document, node, effectiveArtworkTheme(document));
  if (paint.kind !== "solid" || paint.a === 0) return "none";
  return paint.a === 255 ? { r: paint.r, g: paint.g, b: paint.b, a: 255 } : null;
}

const solid = (r: number, g: number, b: number): Extract<Paint, { kind: "solid" }> => ({ kind: "solid", r, g, b, a: 255 });
const WHITE = solid(255, 255, 255);
const BLACK = solid(0, 0, 0);
/** A quiet grey that shows on white and on dark, and two darker ones for the greys in between. */
const NEUTRALS = [solid(217, 217, 227), solid(142, 139, 166), solid(75, 72, 96)];
/** Two areas side by side can be told apart from here on; white against the first grey has 1.4. */
const TOLD_APART = 1.25;

/** The fill of a new layer: it can be seen on `under`, the colour it is drawn on (null when not known). */
export function newLayerPaint(kind: Node["kind"], under: ColorValue | null, onPage: boolean): Paint {
  if (kind === "text") return under && contrastRatio(BLACK, under) < contrastRatio(WHITE, under) ? WHITE : BLACK;
  if (kind === "frame" && (onPage || !under)) return WHITE;
  const choices = kind === "frame" ? [WHITE, ...NEUTRALS] : NEUTRALS;
  return (under ? choices.find((paint) => contrastRatio(paint, under) >= TOLD_APART) : undefined) ?? choices[0]!;
}

/** The colour of a new icon: its usual dark ink, or white where that would not be seen. */
export function iconInk(under: ColorValue | null): ColorValue {
  if (!under) return DEFAULT_ICON_COLOR;
  return contrastRatio(DEFAULT_ICON_COLOR, under) < 3 && contrastRatio(WHITE, under) > contrastRatio(DEFAULT_ICON_COLOR, under) ? { r: 255, g: 255, b: 255, a: 255 } : DEFAULT_ICON_COLOR;
}

const css = ({ r, g, b }: ColorValue): string => `rgb(${r} ${g} ${b})`;

/** The colours of the text editor: those of the text and of what lies under it, as long as they can be read. */
export function editorColours(document: Document, page: Page, sceneNodes: readonly SceneBox[], node: Node, rect: Rect): { colour: string; ground: string } | undefined {
  const paint = resolveNodePaint(document, node, effectiveArtworkTheme(document));
  if (paint.kind !== "solid") return undefined;
  const under = colourAt(document, page, sceneNodes, rect.x + rect.width / 2, rect.y + rect.height / 2);
  const ground = under && contrastRatio(paint, under) >= 1.5 ? under : contrastRatio(paint, WHITE) >= 3 ? WHITE : BLACK;
  return { colour: css({ ...paint, a: 255 }), ground: css(ground) };
}

/** Where a layer of this size goes when it is dropped at a point: under the pointer, in the frame that lies there. */
export function spotAt(finder: DropFinder, size: { width: number; height: number }, x: number, y: number): FreeSpot {
  return { place: placeAt(finder, x, y), rect: { x: Math.round(x - size.width / 2), y: Math.round(y - size.height / 2), width: size.width, height: size.height } };
}

/** The size a new instance has in the frame that takes it, or on the page: the modes there may give it another one. */
export function sizeInPlace(document: Document, page: Page, batch: CanvasBatch, parentId: string | null, size: { width: number; height: number }): { width: number; height: number } {
  const made = batch.operations.find((operation) => operation.kind === "CreateInstance");
  const component = made && document.components.find((item) => item.id.value === made.component_id.value);
  const root = component?.nodes.find((node) => node.id.value === component.root_node_id.value);
  if (!root) return size;
  const { width, height } = seenInPlace(document, root, page.nodes.find((node) => node.id.value === parentId) ?? page).geometry;
  return { width, height };
}

/** A dropped instance as large as it is seen in the frame that takes it, still under the pointer. */
export function spotInModes(document: Document, page: Page, batch: CanvasBatch, { place, rect }: FreeSpot): FreeSpot {
  const { width, height } = sizeInPlace(document, page, batch, place.parentId, rect);
  return { place, rect: { x: Math.round(rect.x + (rect.width - width) / 2), y: Math.round(rect.y + (rect.height - height) / 2), width, height } };
}

/** Room around a layer that is put next to others. */
const GAP = 24;
const EDGE = 0.01;

export interface FreeSpot {
  place: NewLayerPlace;
  rect: Rect;
}

/**
 * Where an inserted layer of this size goes (P1-B-05): the middle of what is in view, in the selected frame or the
 * frame that lies there, and never over the work without being asked: where layers lie already, the first free
 * place beside them, and beside the content of the page when the frame is full.
 */
export function freeSpot(input: {
  page: Page;
  sceneNodes: readonly SceneBox[] | null;
  view: Rect;
  selection: readonly string[];
  size: { width: number; height: number };
  /** The frame or the page (null) that takes the layer, when that is settled already. */
  parentId?: string | null;
}): FreeSpot {
  const { page, view } = input;
  const size = { width: input.size.width, height: input.size.height };
  const nodes = drawnBoxes(page, input.sceneNodes);
  // A frame of the same size would be covered: that is the one a component was just made from, so its instance goes beside it.
  const finder = dropFinder(page, nodes, [], { width: size.width + EDGE, height: size.height + EDGE });
  const boxes = new Map(nodes.map((box) => [box.id, box]));
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const middleOf = (area: Rect) => ({ x: area.x + area.width / 2, y: area.y + area.height / 2 });
  const chosen = input.selection.length === 1 ? byId.get(input.selection[0]!) : undefined;
  const chosenBox = chosen?.kind === "frame" && !chosen.locked ? boxes.get(chosen.id.value) : undefined;
  const larger = chosenBox && (chosenBox.width > size.width || chosenBox.height > size.height);
  // A layer inside a frame takes the new layer into that frame, beside it; a locked frame takes nothing.
  const chosenParent =
    chosen && !chosen.locked && chosen.parent_id ? byId.get(chosen.parent_id.value) : undefined;
  const inChosen = chosenParent?.kind === "frame" && !chosenParent.locked ? chosenParent : undefined;
  const middle = middleOf(view);
  const parentId =
    input.parentId !== undefined ? input.parentId : chosen && larger ? chosen.id.value : inChosen ? inChosen.id.value : finder.frameAt(middle.x, middle.y);

  const frame = parentId === null ? undefined : boxes.get(parentId);
  const centred = (area: Rect): Rect => {
    const { x, y } = middleOf(area);
    return { x: Math.round(x - size.width / 2), y: Math.round(y - size.height / 2), ...size };
  };
  if (parentId !== null && frame) {
    const at = middleOf(shared(frame, view) ?? frame);
    if (byId.get(parentId)!.layout.kind !== "none") {
      // The auto layout gives the place: after the chosen layer when the chosen layer stands here, the last one otherwise.
      const siblings = byId.get(parentId)!.children.map(({ value }) => value);
      const at = chosen && chosen.parent_id?.value === parentId ? siblings.indexOf(chosen.id.value) : -1;
      return { place: { parentId, before: at >= 0 ? siblings[at + 1] ?? null : null, line: null }, rect: centred(frame) };
    }
    const taken = byId.get(parentId)!.children.flatMap(({ value }) => (byId.get(value)?.visible ? (boxes.get(value) ?? []) : []));
    const wanted = centred(shared(frame, view) ?? frame);
    const kept: Rect = { ...wanted, x: clamp(wanted.x, frame.x, frame.x + frame.width - size.width), y: clamp(wanted.y, frame.y, frame.y + frame.height - size.height) };
    const spot = firstFree(kept, taken, frame);
    if (spot) return { place: placeAt(finder, at.x, at.y, parentId), rect: spot };
    // The user chose this frame, so a full one takes the layer all the same.
    if (input.parentId !== undefined) return { place: placeAt(finder, at.x, at.y, parentId), rect: wanted };
  }
  const roots = page.ordered_root_ids.flatMap(({ value }) => {
    const node = byId.get(value);
    return node?.visible ? [{ id: value, box: boxes.get(value) ?? node.geometry }] : [];
  });
  const onPage: NewLayerPlace = { parentId: null, before: null, line: null };
  const spot = firstFree(centred(view), roots.map(({ box }) => box), view);
  if (spot) return { place: onPage, rect: spot };
  const all = boundsForIds(page, nodes, roots.map(({ id }) => id));
  return { place: onPage, rect: all ? { x: Math.round(all.x + all.width + GAP), y: Math.round(all.y), ...size } : centred(view) };
}

const clamp = (value: number, from: number, to: number): number => Math.max(from, Math.min(value, to));

function shared(a: Rect, b: Rect): Rect | null {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  const [width, height] = [Math.min(a.x + a.width, b.x + b.width) - x, Math.min(a.y + a.height, b.y + b.height) - y];
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

const overlaps = (a: Rect, b: Rect): boolean => shared(a, b) !== null;

/** So many neighbours are weighed against each other; a fuller area has no obvious free place. */
const MAX_NEIGHBOURS = 60;

/** The wanted place, or the one nearest to it that lies free beside the others, inside `area`. */
function firstFree(wanted: Rect, others: readonly Rect[], area: Rect): Rect | null {
  const taken = others.filter((box) => overlaps(box, area));
  const fits = (rect: Rect) =>
    rect.x >= area.x && rect.y >= area.y && rect.x + rect.width <= area.x + area.width && rect.y + rect.height <= area.y + area.height &&
    !taken.some((box) => overlaps(rect, box));
  if (fits(wanted)) return wanted;
  if (taken.length > MAX_NEIGHBOURS) return null;
  const xs = [wanted.x, ...taken.flatMap((box) => [box.x + box.width + GAP, box.x - GAP - wanted.width, box.x])];
  const ys = [wanted.y, ...taken.flatMap((box) => [box.y + box.height + GAP, box.y - GAP - wanted.height, box.y])];
  let best: Rect | null = null;
  let nearest = Infinity;
  for (const x of new Set(xs.map(Math.round))) {
    for (const y of new Set(ys.map(Math.round))) {
      const far = Math.hypot(x - wanted.x, y - wanted.y);
      if (far < nearest && fits({ ...wanted, x, y })) [best, nearest] = [{ ...wanted, x, y }, far];
    }
  }
  return best;
}
