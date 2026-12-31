import { percentGives, percentsLeftBehind, releasePercent } from "./percentByHand.ts";
import { baseLength, forgetUnshownSizes, keptInRange, rangeSides, standing, type Side } from "./rangeBase.ts";
import { isLaidOut } from "./shownGeometry.ts";
import {
  withHiddenCopies,
  contentBySlot,
  createId,
  hasSlotIds,
  parseId,
  projectedRangeId,
  slotComponent,
  slotIndexOf,
  slotPlacement,
  type ComponentSlot,
  type AxisAnchor,
  type Document,
  type Layout,
  type Node,
  type Operation,
  type Page,
  type Placement,
  type SizeMode,
} from "@layouthero/core";
import { translateNow } from "../i18n/index.ts";
import { nextFrameName, validateGeometry } from "./frameCommand.ts";
import { canvasEdits, shownPage } from "./drawnRange.ts";
import { carryRanges, modesAfter, pinnedAt } from "./rangeMove.ts";
import { describeSelectionBlock, paintOrder, selectionBlock, topmostIds } from "./selection.ts";
import { rectInParent, type TurnedBox } from "./turnedBox.ts";
import type { CanvasBatch, Rect, SceneBox } from "./types.ts";

/**
 * UX05: group, ungroup and reparent as ONE validated batch (one undo step).
 * Only existing core operations are composed (CreateNode, MoveNode, UpdateNode, DeleteNode);
 * no new node kind and no format change. Geometry of a child is local to its parent, so every
 * reparent rewrites x/y to keep the world position (unless the new parent has auto layout).
 */

export type HierarchyResult =
  | {
      ok: true;
      batch: CanvasBatch;
      /** Selection after the operation. */
      selection: string[];
      message: string;
      /** True when the new parent has auto layout and therefore places the layers itself. */
      layoutPlaced: boolean;
    }
  | { ok: false; message: string };

type SceneIndex = ReadonlyMap<string, SceneBox>;

const CONTAINER_KINDS = new Set<string>(["frame", "group"]);

/** Kinds that can receive layers by drag or keyboard reparent. Instances own slots and are excluded. */
export function isReparentContainer(node: Pick<Node, "kind">): boolean {
  return CONTAINER_KINDS.has(node.kind);
}

export function findPage(document: Document, pageId: string): Page | undefined {
  return document.manifest.pages.find((item) => item.id.value === pageId);
}

export function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function shifted(anchor: AxisAnchor, by: number): AxisAnchor {
  if (anchor.kind === "stretch") return { kind: "stretch", start: round(anchor.start + by), end: round(anchor.end - by) };
  return { kind: anchor.kind, offset: round(anchor.kind === "end" ? anchor.offset - by : anchor.offset + by) };
}

/** A pinned layer keeps the sides it is pinned to when it is moved. */
export function shiftPlacement(placement: Placement, dx: number, dy: number): Placement {
  return { x: shifted(placement.x, dx), y: shifted(placement.y, dy) };
}

function sceneIndex(scene: readonly SceneBox[] | null | undefined): SceneIndex {
  return new Map((scene ?? []).map((box) => [box.id, box]));
}

export interface World {
  byId: Map<string, Node>;
  scene: SceneIndex;
}

export function makeWorld(page: Page, scene: readonly SceneBox[] | null | undefined): World {
  return { byId: new Map(page.nodes.map((node) => [node.id.value, node])), scene: sceneIndex(scene) };
}

/** World top-left of a node: engine scene box when known, else the sum of local geometry up the chain. */
function worldOrigin(world: World, id: string): { x: number; y: number } {
  const boxed = world.scene.get(id);
  if (boxed) return { x: boxed.x, y: boxed.y };
  let x = 0;
  let y = 0;
  const seen = new Set<string>();
  let current = world.byId.get(id);
  while (current && !seen.has(current.id.value)) {
    seen.add(current.id.value);
    x += current.geometry.x;
    y += current.geometry.y;
    current = current.parent_id ? world.byId.get(current.parent_id.value) : undefined;
  }
  return { x, y };
}

/** The layer's box on the page, with its turn there when the engine reported it. */
export function worldRect(world: World, id: string): TurnedBox {
  const node = world.byId.get(id)!;
  const origin = worldOrigin(world, id);
  const boxed = world.scene.get(id);
  return {
    x: origin.x,
    y: origin.y,
    width: boxed?.width ?? node.geometry.width,
    height: boxed?.height ?? node.geometry.height,
    rotation: boxed?.rotation ?? 0,
  };
}

const PAGE: TurnedBox = { x: 0, y: 0, width: 0, height: 0 };

/** The top frame of the screen a layer is on; null for the page itself. */
export function screenOf(world: World, id: string | null): string | null {
  let at = id === null ? undefined : world.byId.get(id);
  while (at?.parent_id && world.byId.get(at.parent_id.value)) at = world.byId.get(at.parent_id.value);
  return at?.id.value ?? null;
}

/** The box that places a layer's children: a parent layer, or the page itself. */
export function parentRect(world: World, parentId: string | null | undefined): TurnedBox {
  return parentId ? worldRect(world, parentId) : PAGE;
}

export function batchOf(document: Document, operations: Operation[]): CanvasBatch {
  return { expected_revision: document.manifest.revision, operations };
}

export function hasAutoLayout(node: Node | undefined): boolean {
  return node !== undefined && node.layout.kind !== "none";
}

export function siblingsOf(page: Page, parentId: string | null): string[] {
  if (parentId === null) return page.ordered_root_ids.map((id) => id.value);
  const parent = page.nodes.find((node) => node.id.value === parentId);
  return parent ? parent.children.map((id) => id.value) : [];
}

/**
 * The order of layers while the operations of one batch move them. An index that is counted before the first
 * move is wrong for the second one, so every place is given by the layer that comes next.
 */
export class ChildOrder {
  private readonly lists = new Map<string, string[]>();
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  listOf(parentId: string | null): string[] {
    const key = parentId ?? "";
    let list = this.lists.get(key);
    if (!list) {
      list = siblingsOf(this.page, parentId);
      this.lists.set(key, list);
    }
    return list;
  }

  /** Take `id` out of `from` and put it before `before` (last when null). Gives the index for MoveNode, or null when it lies there already. */
  place(id: string, from: string | null, to: string | null, before: string | null): number | null {
    const source = this.listOf(from);
    const at = source.indexOf(id);
    if (at >= 0) source.splice(at, 1);
    const target = this.listOf(to);
    const next = before === null ? -1 : target.indexOf(before);
    const index = next < 0 ? target.length : next;
    target.splice(index, 0, id);
    return from === to && index === at ? null : index;
  }

  /** The layer after `id` in `parentId` that is not one of `without`. */
  after(id: string, parentId: string | null, without: ReadonlySet<string>): string | null {
    const list = this.listOf(parentId);
    return list.slice(list.indexOf(id) + 1).find((next) => !without.has(next)) ?? null;
  }
}

export function isDescendantOrSelf(world: World, ancestorId: string, nodeId: string): boolean {
  const seen = new Set<string>();
  let current: string | null = nodeId;
  while (current !== null) {
    if (current === ancestorId) return true;
    if (seen.has(current)) return false;
    seen.add(current);
    current = world.byId.get(current)?.parent_id?.value ?? null;
  }
  return false;
}

function nextGroupName(page: Page): string {
  const count = page.nodes.filter((node) => node.kind === "group").length;
  return translateNow("cmd.hier.groupName", { n: count + 1 });
}

type KeptSize = Partial<Pick<Rect, "width" | "height">>;

type Modes = Partial<Pick<Node, "size_mode">>;

/**
 * What a layer that goes to another parent leaves behind of its percents, and the drawn size that takes their place.
 * The percent gave the length also of a side that is set to fill, so such a side is fixed from now on: with "fill" left
 * on it, the next auto layout would give it another length.
 */
function percentsGone(world: World, node: Node, newParent: string | null): { release: Operation[]; size: KeptSize; modes: Modes } {
  const sides = percentsLeftBehind(node, newParent);
  const release = releasePercent(node, sides);
  const drawn = worldRect(world, node.id.value);
  const size: KeptSize = {};
  for (const side of sides) if (percentGives(node, side)) size[side] = round(drawn[side]);
  const mode = node.size_mode.map((of, axis): SizeMode => (of === "fill" && size[axis === 0 ? "width" : "height"] !== undefined ? "fixed" : of)) as [SizeMode, SizeMode];
  return { release: release ? [release] : [], size, modes: mode.some((of, axis) => of !== node.size_mode[axis]) ? { size_mode: mode } : {} };
}

/** The same in an auto layout, which gives the place: only the size is written. */
function sizeUpdate(node: Node, size: KeptSize, modes: Modes = {}): Operation[] {
  const changed = (["width", "height"] as const).some((side) => size[side] !== undefined && size[side] !== node.geometry[side]);
  return changed || modes.size_mode ? [{ kind: "UpdateNode", id: { value: node.id.value }, patch: { ...(changed ? { geometry: { ...node.geometry, ...size } } : {}), ...modes } }] : [];
}

/** The sides that a layer filled in the parent it leaves are fixed from now on: see `drawnSides` for their length. */
function filledNoMore(node: Node, pins?: Placement | null): Modes {
  return node.size_mode.includes("fill") ? { size_mode: modesAfter(node, pins) } : {};
}

/** Keep the layer where the picture shows it when `rect`, its box in the new parent, takes over. */
export function localGeometryUpdate(
  world: World,
  node: Node,
  rect: Rect,
  parentTurn: number,
  size: KeptSize = {},
  modes: Modes = {},
): { ok: true; op: Operation | null } | { ok: false; message: string } {
  const x = round(rect.x);
  const y = round(rect.y);
  const turn = parentRect(world, node.parent_id?.value).rotation ?? 0;
  const rotation = turn === parentTurn ? node.geometry.rotation : round(node.geometry.rotation + turn - parentTurn);
  const geometry = { ...node.geometry, ...size, x, y, rotation };
  if ((Object.keys(geometry) as (keyof typeof geometry)[]).every((key) => geometry[key] === node.geometry[key])) {
    return { ok: true, op: modes.size_mode ? { kind: "UpdateNode", id: { value: node.id.value }, patch: { ...modes } } : null };
  }
  const error = validateGeometry(geometry);
  if (error) return { ok: false, message: error };
  return { ok: true, op: { kind: "UpdateNode", id: { value: node.id.value }, patch: { geometry, ...modes } } };
}

/** The pins that a box around these layers takes: theirs, when they all pin the same sides. */
function commonPins(nodes: readonly Node[]): Placement | null {
  const first = nodes[0]?.placement;
  if (!first) return null;
  return nodes.every((node) => node.placement?.x.kind === first.x.kind && node.placement.y.kind === first.y.kind) ? first : null;
}

/**
 * What leaving its place among its neighbours writes for a layer, at the base width: the sides that a width range
 * gives it, the sizes to write, and what takes the ranges' unshown sizes away.
 */
function atBase(document: Document, page: Page, world: World, node: Node, laidOutAfter: boolean, newParent: string | null, sizes: KeptSize, sceneNodes: readonly SceneBox[] | null | undefined, modes: Modes = {}) {
  const laidOut = isLaidOut(page, node);
  const rangeId = projectedRangeId(document, page.id.value, node.id.value, sceneNodes);
  const own: Partial<Record<Side, number>> = {};
  for (const side of rangeSides(node, rangeId, laidOut)) own[side] = baseLength(document, page, node, side);
  const size: KeptSize = { ...sizes };
  for (const side of ["width", "height"] as const) if (size[side] !== undefined && own[side] !== undefined) size[side] = own[side];
  const released = percentsLeftBehind(node, newParent);
  const rel = node.size_rel && Object.fromEntries(Object.entries(node.size_rel).filter(([side]) => !released.includes(side as Side)));
  const before = standing(node, laidOut, node.size_rel);
  const forget = forgetUnshownSizes(node, before, { laidOut: laidOutAfter, mode: modes.size_mode ?? node.size_mode, rel });
  const sides = Object.keys(own) as Side[];
  if (!laidOutAfter) forget.push(...keptInRange(node, rangeId, sides, before, worldRect(world, node.id.value)));
  return { own, size, forget, rangeId };
}

/** A side that fills or is stretched keeps the length it was drawn with where nothing fills it any more. */
function drawnSides(node: Node, drawn: Rect): KeptSize {
  const size: KeptSize = {};
  if (node.size_mode[0] === "fill") size.width = round(drawn.width);
  if (node.size_mode[1] === "fill") size.height = round(drawn.height);
  return size;
}

/**
 * What places a layer among its neighbours, from `from` to `to`: its margin, its own alignment, its grid cells and
 * whether it keeps its space. Used where one layer takes the place of another in an auto layout.
 */
function placeAmongNeighbours(from: Node, to: string): Operation[] {
  const set = {
    ...(from.margin ? { margin: from.margin } : {}),
    ...(from.align_self ? { align_self: from.align_self } : {}),
    ...(from.keeps_space ? { keeps_space: true } : {}),
  };
  return [
    ...(Object.keys(set).length > 0 ? [{ kind: "SetLayoutItem" as const, id: { value: to }, set }] : []),
    ...(from.grid_span ? [{ kind: "SetGridSpan" as const, id: { value: to }, grid_span: from.grid_span }] : []),
    ...(from.grid_cell ? [{ kind: "SetGridCell" as const, id: { value: to }, grid_cell: from.grid_cell }] : []),
  ];
}

/** A box around one hidden layer takes no room either: hidden altogether, or at the widths that hide it. */
function hiddenAsIs(from: Node, to: string): Operation[] {
  const id = { value: to };
  return [
    ...(from.visible ? [] : [{ kind: "UpdateNode" as const, id, patch: { visible: false } }]),
    ...(from.width_overrides ?? []).flatMap((entry): Operation[] => (entry.set.visible === undefined ? [] : [{ kind: "SetWidthOverride", id, range_ids: entry.range_ids, set: { visible: entry.set.visible } }])),
  ];
}

/** Takes off `node` what `placeAmongNeighbours` moves. */
function leavesPlace(node: Node): Operation[] {
  const id = { value: node.id.value };
  return [
    ...(node.margin || node.align_self || node.keeps_space ? [{ kind: "SetLayoutItem" as const, id, set: { margin: null, align_self: null, keeps_space: null } }] : []),
    ...(node.grid_span ? [{ kind: "SetGridSpan" as const, id, grid_span: null }] : []),
    ...(node.grid_cell ? [{ kind: "SetGridCell" as const, id, grid_cell: null }] : []),
  ];
}

/**
 * The slot frame of a copy that holds `node`, counted from the copy: the content of a slot counts its numbers and its
 * pins from there, not from the copy's own corner. Null outside a copy and where the engine reported no box.
 */
function slotFrame(document: Document, world: World, holder: Node | undefined, node: Node, holderBox: TurnedBox): { box: Rect; laidOut: boolean } | null {
  if (holder?.kind !== "instance") return null;
  const component = document.components.find((item) => item.id.value === holder.component_ref?.value);
  if (!component) return null;
  const content = holder.children.flatMap((child) => world.byId.get(child.value) ?? []);
  const frameId = [...slotPlacement(component, content).into].find(([, ids]) => ids.includes(node.id.value))?.[0];
  const slot = component.slots?.find((item) => item.node_id.value === frameId);
  const drawn = world.scene.get(holder.id.value)?.slots?.find((item) => item.id === slot?.id);
  if (!drawn) return null;
  const box = rectInParent({ x: drawn.x, y: drawn.y, width: drawn.width, height: drawn.height }, holderBox);
  return { box, laidOut: hasAutoLayout(component.nodes.find((item) => item.id.value === frameId)) };
}

/** Where the numbers of `stored` count from in a copy: its slot frame, else as `drawn` and the numbers say. */
function slotOrigin(holder: Node | undefined, frame: { box: Rect } | null, drawn: Rect, stored: Node): { x: number; y: number } {
  if (frame) return { x: frame.box.x, y: frame.box.y };
  if (holder?.kind !== "instance" || stored.placement) return { x: 0, y: 0 };
  return { x: drawn.x - stored.geometry.x, y: drawn.y - stored.geometry.y };
}

/** `pinnedAt` for a box of `holder`, or of the slot frame that holds it. */
function pinnedIn(placement: Placement, rect: Rect, holderBox: Rect, frame: { box: Rect } | null): Placement {
  if (!frame) return pinnedAt(placement, rect, holderBox);
  return pinnedAt(placement, { ...rect, x: rect.x - frame.box.x, y: rect.y - frame.box.y }, frame.box);
}

/** `slot` as a move into the instance `parent` may name it: only a slot that its component has. */
function slotThere(document: Document, parent: Node, slot: string | undefined): { slot?: string } {
  const component = parent.component_ref && slotComponent(document, parent.component_ref.value);
  return slot !== undefined && component?.slots?.some((item) => item.id === slot) ? { slot } : {};
}

/**
 * Group the selection into a new node: parent = parent of the topmost selected layer. The node is a `group`, a frame
 * for `into: "frame"`, or a frame with the auto layout that `into` finds for the boxes of the layers.
 */
export function groupSelectionCommand(input: {
  document: Document;
  pageId: string;
  selection: readonly string[];
  sceneNodes?: readonly SceneBox[] | null;
  makeId?: () => string;
  into?: "group" | "frame" | ((rects: readonly Rect[], frame: null) => { order: number[]; layout: Layout });
}): HierarchyResult {
  const page = findPage(input.document, input.pageId);
  if (!page) return { ok: false, message: translateNow("cmd.node.pageIsNotInThis", { pageId: input.pageId }) };
  const unique = [...new Set(input.selection)];
  if (unique.length === 0) return { ok: false, message: translateNow("cmd.node.noLayersSelected") };
  const world = makeWorld(page, input.sceneNodes);
  const shown = shownPage(input.document, page, input.sceneNodes);
  for (const id of unique) {
    if (!world.byId.has(id)) {
      return { ok: false, message: translateNow("cmd.hier.notOnPage", { id }) };
    }
    const block = selectionBlock(shown, id);
    if (!block.ok) return { ok: false, message: describeSelectionBlock(page, id, block.reason) };
  }

  const tops = new Set(topmostIds(page, unique));
  const order = paintOrder(page).filter((id) => tops.has(id));
  const anchorId = order[order.length - 1]!;
  const anchor = world.byId.get(anchorId)!;
  const parentId = anchor.parent_id?.value ?? null;
  for (const id of order) {
    if (parentId !== null && isDescendantOrSelf(world, id, parentId)) {
      return { ok: false, message: translateNow("cmd.hier.cycle", { name: world.byId.get(id)!.name, target: world.byId.get(parentId)!.name }) };
    }
  }
  if (parentId !== null) {
    const parentBlock = selectionBlock(shown, parentId);
    if (!parentBlock.ok) return { ok: false, message: describeSelectionBlock(page, parentId, parentBlock.reason) };
  }

  const parentBox = parentRect(world, parentId);
  const drawnRects = order.map((id) => rectInParent(worldRect(world, id), parentBox));
  const rects = order.map((id, at) => {
    const node = world.byId.get(id)!;
    const { own, rangeId } = atBase(input.document, page, world, node, false, parentId, {}, input.sceneNodes);
    return rangeId ? { ...drawnRects[at]!, ...own } : drawnRects[at]!;
  });
  const minX = Math.min(...rects.map((rect) => rect.x));
  const minY = Math.min(...rects.map((rect) => rect.y));
  const maxX = Math.max(...rects.map((rect) => rect.x + rect.width));
  const maxY = Math.max(...rects.map((rect) => rect.y + rect.height));
  const holder = parentId === null ? undefined : world.byId.get(parentId);
  const frame = slotFrame(input.document, world, holder, anchor, parentBox);
  const origin = slotOrigin(holder, frame, rects[rects.length - 1]!, anchor);
  const groupGeometry = {
    x: round(minX - origin.x),
    y: round(minY - origin.y),
    width: round(maxX - minX),
    height: round(maxY - minY),
    rotation: 0,
  };
  const geometryError = validateGeometry(groupGeometry);
  if (geometryError) return { ok: false, message: geometryError };

  const container = siblingsOf(page, parentId);
  const anchorIndex = container.indexOf(anchorId);
  const selectedBefore = container.slice(0, anchorIndex).filter((id) => tops.has(id)).length;
  const groupIndex = anchorIndex - selectedBefore;

  // In an instance the group is made beside it and moved in last: its layers have left by then, so a full slot
  // takes it, and it goes to the slot that the topmost of them is in.
  const instance = holder?.kind === "instance" ? holder : undefined;

  const groupId = parseId(input.makeId ? input.makeId() : createId().value);
  const isGroup = (input.into ?? "group") === "group";
  const laidOut = typeof input.into === "function" ? input.into(rects, null) : null;
  const group: Node = {
    id: groupId,
    kind: isGroup ? "group" : "frame",
    name: isGroup ? nextGroupName(page) : nextFrameName(page),
    parent_id: parentId === null || instance ? null : { value: parentId },
    children: [],
    visible: true,
    locked: false,
    geometry: groupGeometry,
    layout: laidOut?.layout ?? { kind: "none" },
    size_mode: laidOut ? ["hug", "hug"] : ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    // A frame cuts what reaches out of it, and these layers were drawn whole: turns, shadows, strokes, blur.
    ...(isGroup ? {} : { clip_content: false }),
  };

  const operations: Operation[] = [
    { kind: "CreateNode", node: group, page_id: parseId(input.pageId) },
  ];
  const moved = order.map((id) => world.byId.get(id)!);
  // One layer in an auto layout: the new node stands among the neighbours as that layer did.
  const standsFor = moved.length === 1 && hasAutoLayout(holder) && !moved[0]!.placement && !laidOut ? moved[0]! : null;
  for (const [index, at] of (laidOut?.order ?? order.map((_, place) => place)).entries()) {
    const id = order[at]!;
    const node = world.byId.get(id)!;
    // While it still stands among the neighbours.
    if (standsFor) operations.push(...leavesPlace(node));
    operations.push({ kind: "MoveNode", id: { value: id }, parent_id: { value: groupId.value }, index });
    const rect = rects[at]!;
    const gone = percentsGone(world, node, groupId.value);
    operations.push(...gone.release);
    const inGroup = { ...rect, x: rect.x - minX, y: rect.y - minY };
    const base = atBase(input.document, page, world, node, Boolean(laidOut), groupId.value, { ...gone.size, ...(laidOut ? {} : drawnSides(node, worldRect(world, id))) }, input.sceneNodes, gone.modes);
    operations.push(...base.forget);
    const update = localGeometryUpdate(world, node, inGroup, parentBox.rotation ?? 0, base.size, gone.modes);
    if (!update.ok) return { ok: false, message: update.message };
    if (update.op) operations.push(update.op);
    if (node.placement && !laidOut) operations.push({ kind: "SetPlacement", id: { value: id }, placement: pinnedAt(node.placement, inGroup, groupGeometry) });
  }
  // Among neighbours the box keeps, in the range, the room the layers took there.
  const rangeId = hasAutoLayout(holder) && !laidOut ? projectedRangeId(input.document, input.pageId, anchorId, input.sceneNodes) : null;
  if (rangeId) {
    const width = round(Math.max(...drawnRects.map((rect) => rect.x + rect.width)) - Math.min(...drawnRects.map((rect) => rect.x)));
    const height = round(Math.max(...drawnRects.map((rect) => rect.y + rect.height)) - Math.min(...drawnRects.map((rect) => rect.y)));
    const size = { ...(width !== groupGeometry.width ? { width } : {}), ...(height !== groupGeometry.height ? { height } : {}) };
    if (Object.keys(size).length > 0) operations.push({ kind: "SetWidthOverride", id: groupId, range_ids: [{ value: rangeId }], set: { size } });
  }
  const cleaned = operations;
  cleaned.push({
    kind: "MoveNode",
    id: { value: groupId.value },
    parent_id: parentId === null ? null : { value: parentId },
    index: groupIndex,
    ...(instance ? slotThere(input.document, instance, anchor.slot) : {}),
  });
  // Pins go with the box around them; in an auto layout, layers that were all pinned stay out of the flow.
  const pins = commonPins(moved) ?? ((hasAutoLayout(holder) || frame?.laidOut) && moved.every((node) => node.placement) ? ({ x: { kind: "start", offset: 0 }, y: { kind: "start", offset: 0 } } satisfies Placement) : null);
  if (pins && holder && !laidOut) {
    operations.push({ kind: "SetPlacement", id: { value: groupId.value }, placement: pinnedIn(pins, { ...groupGeometry, x: minX, y: minY }, parentBox, frame) });
  }
  // In a slot of an instance the slot frame may lay its content out too.
  if (moved.length === 1 && (hasAutoLayout(holder) || instance) && !laidOut) {
    // A copy that its main layer hides counts as a hidden layer: a box around it takes no room either.
    const as = withHiddenCopies(input.document).manifest.pages.find((item) => item.id.value === input.pageId)?.nodes.find((item) => item.id.value === moved[0]!.id.value);
    operations.push(...hiddenAsIs(as ?? moved[0]!, groupId.value));
  }
  if (standsFor) {
    operations.push(...placeAmongNeighbours(standsFor, groupId.value));
    // A side that a percent gave did not fill, whatever its mode says.
    const stood = percentsGone(world, standsFor, groupId.value).modes.size_mode ?? standsFor.size_mode;
    if (stood.includes("fill")) {
      const size_mode: Node["size_mode"] = [stood[0] === "fill" ? "fill" : "fixed", stood[1] === "fill" ? "fill" : "fixed"];
      // Its limits too: the layer may be held shorter than the room, and the box stands where the layer stood.
      const held = (limit: readonly [number, number], free: number): [number, number] => [stood[0] === "fill" ? limit[0] : free, stood[1] === "fill" ? limit[1] : free];
      operations.push({ kind: "UpdateNode", id: { value: groupId.value }, patch: { size_mode, min: held(standsFor.min, 0), max: held(standsFor.max, 10000) } });
      for (const { range_ids, set } of standsFor.width_overrides ?? []) {
        if (!set.min && !set.max) continue;
        operations.push({ kind: "SetWidthOverride", id: { value: groupId.value }, range_ids, set: { ...(set.min ? { min: held(set.min, 0) } : {}), ...(set.max ? { max: held(set.max, 10000) } : {}) } });
      }
    }
  }

  const layoutPlaced = hasAutoLayout(parentId === null ? undefined : world.byId.get(parentId));
  const base = translateNow(isGroup ? "cmd.hier.grouped" : laidOut ? "cmd.hier.laidOut" : "cmd.hier.framed", { count: order.length, name: group.name });
  return {
    ok: true,
    batch: batchOf(input.document, cleaned),
    selection: [groupId.value],
    message: layoutPlaced ? `${base} ${translateNow("cmd.hier.layoutNote", { target: world.byId.get(parentId!)!.name })}` : base,
    layoutPlaced,
  };
}

/** Dissolve selected groups: children take the group's z-position in its parent, world position kept. */
export function ungroupSelectionCommand(input: {
  document: Document;
  pageId: string;
  selection: readonly string[];
  sceneNodes?: readonly SceneBox[] | null;
}): HierarchyResult {
  const page = findPage(input.document, input.pageId);
  if (!page) return { ok: false, message: translateNow("cmd.node.pageIsNotInThis", { pageId: input.pageId }) };
  const unique = [...new Set(input.selection)];
  if (unique.length === 0) return { ok: false, message: translateNow("cmd.node.noLayersSelected") };
  const world = makeWorld(page, input.sceneNodes);
  const shown = shownPage(input.document, page, input.sceneNodes);
  for (const id of unique) {
    if (!world.byId.has(id)) return { ok: false, message: translateNow("cmd.hier.notOnPage", { id }) };
    const block = selectionBlock(shown, id);
    if (!block.ok) return { ok: false, message: describeSelectionBlock(page, id, block.reason) };
  }
  const groups = topmostIds(page, unique).filter((id) => world.byId.get(id)!.kind === "group");
  if (groups.length === 0) return { ok: false, message: translateNow("cmd.hier.noGroupInSelection") };

  const sim = new Map<string, string[]>();
  const listFor = (parentId: string | null): string[] => {
    const key = parentId ?? "";
    let list = sim.get(key);
    if (!list) {
      list = siblingsOf(page, parentId);
      sim.set(key, list);
    }
    return list;
  };

  const operations: Operation[] = [];
  const childIds: string[] = [];
  let layoutTarget: string | null = null;
  for (const groupId of groups) {
    const group = world.byId.get(groupId)!;
    const parentId = group.parent_id?.value ?? null;
    for (const child of group.children) {
      const childNode = world.byId.get(child.value);
      if (childNode?.locked) {
        return { ok: false, message: translateNow("cmd.hier.childLocked", { name: group.name, child: childNode.name }) };
      }
    }
    const parentBox = parentRect(world, parentId);
    const parentNode = parentId === null ? undefined : world.byId.get(parentId);
    const placedByLayout = hasAutoLayout(parentNode);
    if (placedByLayout && parentNode) layoutTarget = parentNode.name;
    const list = listFor(parentId);
    const groupIndex = list.indexOf(groupId);
    // Out of an instance first, so that the group does not count against the slot that its layers go back to.
    const instance = parentNode?.kind === "instance" ? parentNode : undefined;
    if (instance) operations.push({ kind: "MoveNode", id: { value: groupId }, parent_id: null });
    // One layer gives back what the group held for it among the neighbours.
    const only = group.children.length === 1 && placedByLayout && !group.placement ? world.byId.get(group.children[0]!.value) : undefined;
    const groupBox = rectInParent(worldRect(world, groupId), parentBox);
    const frame = slotFrame(input.document, world, instance, group, parentBox);
    const origin = slotOrigin(instance, frame, groupBox, group);
    group.children.forEach((child, offset) => {
      const node = world.byId.get(child.value)!;
      operations.push({
        kind: "MoveNode",
        id: { value: child.value },
        parent_id: parentId === null ? null : { value: parentId },
        index: groupIndex + offset,
        ...(instance ? slotThere(input.document, instance, group.slot) : {}),
      });
      const gone = percentsGone(world, node, parentId);
      operations.push(...gone.release);
      const base = atBase(input.document, page, world, node, placedByLayout && !node.placement, parentId, gone.size, input.sceneNodes, gone.modes);
      operations.push(...base.forget);
      const inParent = rectInParent(worldRect(world, child.value), parentBox);
      if (!placedByLayout) {
        const update = localGeometryUpdate(world, node, { ...inParent, x: inParent.x - origin.x, y: inParent.y - origin.y }, parentBox.rotation ?? 0, base.size, gone.modes);
        if (update.ok && update.op) operations.push(update.op);
      } else {
        operations.push(...sizeUpdate(node, base.size, gone.modes));
      }
      // A pin is measured from the parent; the page itself takes none.
      if (node.placement) operations.push({ kind: "SetPlacement", id: { value: child.value }, placement: parentId === null ? null : pinnedIn(node.placement, inParent, parentBox, frame), ...(parentId === null ? { position: { x: round(inParent.x), y: round(inParent.y) } } : {}) });
      if (only && !node.placement) operations.push(...placeAmongNeighbours(group, child.value));
      childIds.push(child.value);
    });
    operations.push({ kind: "DeleteNode", id: { value: groupId } });
    list.splice(groupIndex, 1, ...group.children.map((child) => child.value));
    list.splice(groupIndex + group.children.length, 1);
  }
  // Validate geometry of every moved child before returning a batch.
  for (const groupId of groups) {
    const group = world.byId.get(groupId)!;
    const parentId = group.parent_id?.value ?? null;
    if (hasAutoLayout(parentId === null ? undefined : world.byId.get(parentId))) continue;
    const parentBox = parentRect(world, parentId);
    for (const child of group.children) {
      const update = localGeometryUpdate(world, world.byId.get(child.value)!, rectInParent(worldRect(world, child.value), parentBox), parentBox.rotation ?? 0);
      if (!update.ok) return { ok: false, message: update.message };
    }
  }

  const base = translateNow("cmd.hier.ungrouped", { count: groups.length, children: childIds.length });
  return {
    ok: true,
    batch: batchOf(input.document, operations),
    selection: childIds,
    message: layoutTarget ? `${base} ${translateNow("cmd.hier.layoutNote", { target: layoutTarget })}` : base,
    layoutPlaced: layoutTarget !== null,
  };
}

/**
 * Whether the layer list shows the children of `parent` from the last to the first: the one that lies on top comes
 * first, as in other design tools. An auto layout is read from its first layer to its last, so there they stay.
 */
export function listedFromFront(parent: Node | undefined): boolean {
  return !hasAutoLayout(parent);
}

/** Where a command moves layers in the paint order of their parent. */
export type StackMove = "front" | "forward" | "backward" | "back";

/**
 * Move the selected layers in front of, or behind, the layers next to them. Each parent keeps its own order, and
 * layers that move together keep the order between them.
 */
export function stackCommand(input: {
  document: Document;
  pageId: string;
  selection: readonly string[];
  move: StackMove;
  sceneNodes?: readonly SceneBox[] | null;
}): HierarchyResult {
  const page = findPage(input.document, input.pageId);
  if (!page) return { ok: false, message: translateNow("cmd.node.pageIsNotInThis", { pageId: input.pageId }) };
  const ids = topmostIds(page, [...new Set(input.selection)]);
  if (ids.length === 0) return { ok: false, message: translateNow("cmd.node.noLayersSelected") };
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const shown = shownPage(input.document, page, input.sceneNodes);
  for (const id of ids) {
    const block = selectionBlock(shown, id);
    if (!block.ok) return { ok: false, message: describeSelectionBlock(page, id, block.reason) };
  }

  const moved = new Set(ids);
  const towardsFront = input.move === "front" || input.move === "forward";
  const operations: Operation[] = [];
  for (const parentId of new Set(ids.map((id) => byId.get(id)!.parent_id?.value ?? null))) {
    const full = siblingsOf(page, parentId);
    for (const group of stackGroups(input.document, byId, parentId, full)) {
      // Seen from the side the layers move to, so the first one that moves is never in the way of the next.
      const order = [...group];
      if (towardsFront) order.reverse();
      let free = 0;
      for (let at = 0; at < order.length; at += 1) {
        const id = order[at]!;
        if (!moved.has(id)) {
          if (input.move === "forward" || input.move === "backward") free = at;
          continue;
        }
        if (at > free) {
          const index = full.indexOf(order[free]!);
          full.splice(full.indexOf(id), 1);
          full.splice(index, 0, id);
          order.splice(at, 1);
          order.splice(free, 0, id);
          operations.push({
            kind: "MoveNode",
            id: { value: id },
            parent_id: parentId === null ? null : { value: parentId },
            index,
          });
        }
        free += 1;
      }
    }
  }

  const name = ids.length === 1 ? byId.get(ids[0]!)!.name : translateNow("cmd.stack.layers", { count: ids.length });
  if (operations.length === 0) {
    return { ok: false, message: translateNow(towardsFront ? "cmd.stack.atFront" : "cmd.stack.atBack", { name }) };
  }
  return {
    ok: true,
    batch: batchOf(input.document, operations),
    selection: [...input.selection],
    message: translateNow(`cmd.stack.${input.move}`, { name }),
    layoutPlaced: false,
  };
}

export type DropZone = "before" | "after" | "inside";

export interface DropTarget {
  /** New parent id, or null for the page root. */
  parentId: string | null;
  /** Index among the new parent's children after the moved layers are removed. */
  index: number;
  targetName: string;
}

/**
 * Translate "drop at `zone` of row `targetId`" into a parent and a post-removal index.
 * Moved layers are removed from the sibling list first, matching MoveNode's index semantics.
 */
export function resolveDropTarget(
  page: Page,
  movedIds: readonly string[],
  targetId: string,
  zone: DropZone,
): { ok: true; target: DropTarget } | { ok: false; message: string } {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const target = byId.get(targetId);
  if (!target) return { ok: false, message: translateNow("cmd.hier.notOnPage", { id: targetId }) };
  const moved = new Set(movedIds);
  if (zone === "inside") {
    if (!isReparentContainer(target)) {
      return { ok: false, message: translateNow("cmd.hier.notContainer", { name: target.name }) };
    }
    const siblings = siblingsOf(page, targetId).filter((id) => !moved.has(id));
    return { ok: true, target: { parentId: targetId, index: siblings.length, targetName: target.name } };
  }
  const parentId = target.parent_id?.value ?? null;
  const siblings = siblingsOf(page, parentId).filter((id) => !moved.has(id));
  const at = siblings.indexOf(targetId);
  if (at < 0) {
    return { ok: false, message: translateNow("cmd.hier.cycle", { name: byId.get([...moved][0] ?? "")?.name ?? "", target: target.name }) };
  }
  const parent = parentId === null ? null : byId.get(parentId);
  return {
    ok: true,
    target: { parentId, index: zone === "before" ? at : at + 1, targetName: parent?.name ?? target.name },
  };
}

/** The slots of the component an instance was made from, when there is more than one to tell apart. */
function severalSlots(document: Document, instance: Node | undefined): readonly ComponentSlot[] {
  if (instance?.kind !== "instance" || !instance.component_ref) return [];
  const slots = slotComponent(document, instance.component_ref.value)?.slots ?? [];
  return slots.length > 1 && hasSlotIds({ slots: [...slots] }) ? slots : [];
}

/** The layers that move in front of and behind one another: in an instance, those of one slot. */
function stackGroups(document: Document, byId: ReadonlyMap<string, Node>, parentId: string | null, siblings: string[]): string[][] {
  const slots = severalSlots(document, parentId === null ? undefined : byId.get(parentId));
  if (slots.length === 0) return [[...siblings]];
  return contentBySlot(slots, siblings.map((id) => byId.get(id)!)).map((layers) => layers.map((layer) => layer.id.value));
}

/**
 * The slot a layer takes when it is put among `before` and `after` in its instance: its own if either is in it,
 * so that a move to the edge of a slot stays there, else the neighbour's.
 */
function slotBeside(slots: readonly ComponentSlot[], node: Node, before: Node | undefined, after: Node | undefined): ComponentSlot | undefined {
  if (slots.length === 0) return undefined;
  const at = (layer: Node) => slotIndexOf(slots, layer.slot);
  const neighbours = [after, before].filter((layer) => layer !== undefined);
  if (neighbours.length === 0 || neighbours.some((layer) => at(layer) === at(node))) return undefined;
  return slots[at(neighbours[0]!)];
}

/** Where a layer stood, when `newParent` is on the same screen: see `carryRanges`. */
export function sameScreen(world: World, node: Node, newParent: string | null, drawn: Rect): { parent: Node; box: { x: number; y: number } } | null {
  const parent = node.parent_id ? world.byId.get(node.parent_id.value) : undefined;
  if (!parent || newParent === null || screenOf(world, parent.id.value) !== screenOf(world, newParent)) return null;
  return { parent, box: rectInParent(drawn, parentRect(world, parent.id.value)) };
}

/** Reparent layers to `parentId` at `index`. One batch; cycles and locked layers are refused before any mutation. */
export function reparentCommand(input: {
  document: Document;
  pageId: string;
  ids: readonly string[];
  parentId: string | null;
  index: number;
  sceneNodes?: readonly SceneBox[] | null;
}): HierarchyResult {
  const page = findPage(input.document, input.pageId);
  if (!page) return { ok: false, message: translateNow("cmd.node.pageIsNotInThis", { pageId: input.pageId }) };
  const unique = [...new Set(input.ids)];
  if (unique.length === 0) return { ok: false, message: translateNow("cmd.node.noLayersSelected") };
  const world = makeWorld(page, input.sceneNodes);
  for (const id of unique) {
    if (!world.byId.has(id)) return { ok: false, message: translateNow("cmd.hier.notOnPage", { id }) };
  }
  const parent = input.parentId === null ? undefined : world.byId.get(input.parentId);
  if (input.parentId !== null && !parent) {
    return { ok: false, message: translateNow("cmd.hier.notOnPage", { id: input.parentId }) };
  }
  const tops = topmostIds(page, unique);
  const edits = canvasEdits(input.document, page, input.sceneNodes);
  const shown = edits.page;
  const targetName = parent?.name ?? translateNow("cmd.hier.pageRoot");
  for (const id of tops) {
    const node = world.byId.get(id)!;
    if (input.parentId !== null && isDescendantOrSelf(world, id, input.parentId)) {
      return {
        ok: false,
        message:
          id === input.parentId
            ? translateNow("cmd.hier.moveSelf", { name: node.name })
            : translateNow("cmd.hier.cycle", { name: node.name, target: targetName }),
      };
    }
    const block = selectionBlock(shown, id);
    if (!block.ok) return { ok: false, message: describeSelectionBlock(page, id, block.reason) };
  }
  if (input.parentId !== null) {
    const block = selectionBlock(shown, input.parentId);
    if (!block.ok) return { ok: false, message: describeSelectionBlock(page, input.parentId, block.reason) };
  }
  // An instance takes no layer from outside by this way, but its own content changes places in it.
  const withinInstance = parent?.kind === "instance" && tops.every((id) => world.byId.get(id)!.parent_id?.value === input.parentId);
  if (parent && !isReparentContainer(parent) && !withinInstance) {
    return { ok: false, message: translateNow("cmd.hier.notContainer", { name: parent.name }) };
  }

  const order = paintOrder(page).filter((id) => tops.includes(id));
  // Content of an instance stands in its slot frame, so its own numbers stay as they are.
  const placedByLayout = withinInstance || hasAutoLayout(parent);
  const newParent = parentRect(world, input.parentId);
  // A screen may be laid out only at some widths: where it is free as shown, the layer is written its place.
  const freeAsShown = parent !== undefined && shown.nodes.find((node) => node.id.value === input.parentId)!.layout.kind === "none";
  const target = siblingsOf(page, input.parentId);
  // Final position check after removal: same parent and contiguous same slot means no change.
  const remaining = target.filter((id) => !order.includes(id));
  const sameParent = order.every((id) => (world.byId.get(id)!.parent_id?.value ?? null) === input.parentId);
  const finalList = [...remaining.slice(0, input.index), ...order, ...remaining.slice(input.index)];
  const unchanged = sameParent && finalList.length === target.length && finalList.every((id, i) => id === target[i]);
  if (unchanged) {
    return {
      ok: true,
      batch: batchOf(input.document, []),
      selection: [...unique],
      message: translateNow("cmd.hier.noChange", { name: world.byId.get(order[0]!)!.name }),
      layoutPlaced: false,
    };
  }

  const operations: Operation[] = [];
  const places = new ChildOrder(page);
  const before = remaining[input.index] ?? null;
  const slots = withinInstance ? severalSlots(input.document, parent) : [];
  const beside = (id: string | undefined) => (id === undefined ? undefined : world.byId.get(id));
  let into: string | undefined;
  for (const id of order) {
    const node = world.byId.get(id)!;
    const rect = worldRect(world, id);
    const slot = slotBeside(slots, node, beside(remaining[input.index - 1]), beside(remaining[input.index]));
    const index = places.place(id, node.parent_id?.value ?? null, input.parentId, before);
    if (slot) into = slot.name;
    // As with a drag on the canvas: pins and a side that fills belong to the parent that the layer leaves. The pins go
    // first, because a layer of the page cannot have any.
    const leaves = (node.parent_id?.value ?? null) !== input.parentId;
    const freed = leaves && (!placedByLayout || node.placement);
    const local = rectInParent(rect, newParent);
    // What the width ranges say goes along; it is settled before the move, as the pins are.
    const carried = leaves && node.width_overrides?.length
      ? carryRanges(node, edits.drawnOf(id), { parent: parent ?? null, room: { width: newParent.width, height: newParent.height }, box: { x: local.x, y: local.y, width: rect.width, height: rect.height }, keepPins: true, from: sameScreen(world, node, input.parentId, rect), wasLaidOut: isLaidOut(shown, shown.nodes.find((item) => item.id.value === id)!) })
      : null;
    if (leaves && node.placement) operations.push({ kind: "SetPlacement", id: { value: id }, placement: carried?.basePlacement ?? null });
    if (carried) operations.push(...carried.operations);
    if (index !== null || slot) {
      operations.push({
        kind: "MoveNode",
        id: { value: id },
        parent_id: input.parentId === null ? null : { value: input.parentId },
        index: index ?? siblingsOf(page, input.parentId).indexOf(id),
        ...(slot ? { slot: slot.id } : {}),
      });
    }
    const gone = percentsGone(world, node, input.parentId);
    operations.push(...gone.release);
    const size = freed ? { ...gone.size, ...drawnSides(node, carried ? { ...rect, ...carried.baseSize } : rect) } : gone.size;
    if (carried) for (const side of ["width", "height"] as const) if (size[side] !== undefined) size[side] = carried.baseSize[side];
    const modes = freed ? filledNoMore(node, carried?.basePlacement) : gone.modes;
    if (!placedByLayout || (carried && freeAsShown && !withinInstance)) {
      const update = localGeometryUpdate(world, node, local, newParent.rotation ?? 0, size, modes);
      if (!update.ok) return { ok: false, message: update.message };
      if (update.op) operations.push(update.op);
    } else {
      operations.push(...sizeUpdate(node, size, modes));
    }
  }
  const names = order.map((id) => world.byId.get(id)!.name);
  const base =
    input.parentId === null
      ? translateNow("cmd.hier.reparentedRoot", { name: names.length === 1 ? names[0]! : String(names.length) })
      : translateNow("cmd.hier.reparented", { name: names.length === 1 ? names[0]! : String(names.length), target: targetName });
  return {
    ok: true,
    batch: batchOf(input.document, operations),
    selection: order,
    message: into !== undefined
      ? translateNow("cmd.hier.movedToSlot", { name: names.length === 1 ? names[0]! : String(names.length), slot: into })
      : placedByLayout && !withinInstance
        ? `${base} ${translateNow("cmd.hier.layoutNote", { target: targetName })}`
        : base,
    layoutPlaced: placedByLayout,
  };
}

/** Keyboard reparent: `out` = become a sibling right after the current parent, `in` = last child of previous sibling container. */
export function keyboardReparentCommand(input: {
  document: Document;
  pageId: string;
  ids: readonly string[];
  direction: "out" | "in";
  sceneNodes?: readonly SceneBox[] | null;
}): HierarchyResult {
  const page = findPage(input.document, input.pageId);
  if (!page) return { ok: false, message: translateNow("cmd.node.pageIsNotInThis", { pageId: input.pageId }) };
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const tops = topmostIds(page, [...new Set(input.ids)]);
  const first = byId.get(tops[0] ?? "");
  if (!first) return { ok: false, message: translateNow("cmd.node.noLayersSelected") };
  if (input.direction === "out") {
    const parentId = first.parent_id?.value ?? null;
    if (parentId === null) return { ok: false, message: translateNow("cmd.hier.alreadyAtRoot", { name: first.name }) };
    const parent = byId.get(parentId)!;
    const grandId = parent.parent_id?.value ?? null;
    const moved = new Set(tops);
    const siblings = siblingsOf(page, grandId).filter((id) => !moved.has(id));
    const at = siblings.indexOf(parentId);
    return reparentCommand({
      document: input.document,
      pageId: input.pageId,
      ids: tops,
      parentId: grandId,
      index: at + 1,
      sceneNodes: input.sceneNodes,
    });
  }
  const parentId = first.parent_id?.value ?? null;
  const siblings = siblingsOf(page, parentId);
  const at = siblings.indexOf(first.id.value);
  const previous = at > 0 ? byId.get(siblings[at - 1]!) : undefined;
  if (!previous || !isReparentContainer(previous)) {
    return { ok: false, message: translateNow("cmd.hier.noPreviousContainer") };
  }
  const moved = new Set(tops);
  const children = siblingsOf(page, previous.id.value).filter((id) => !moved.has(id));
  return reparentCommand({
    document: input.document,
    pageId: input.pageId,
    ids: tops,
    parentId: previous.id.value,
    index: children.length,
    sceneNodes: input.sceneNodes,
  });
}
