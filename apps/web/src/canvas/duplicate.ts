import { createId, MAX_COORDINATE, parseId, pointToCopies, withUsableText, type Document, type Node, type Operation, type Page } from "@layouthero/core";
import { ChildOrder, shiftPlacement } from "./hierarchyCommand.ts";
import { paintOrder, selectionBlock, topmostIds } from "./selection.ts";
import { isLaidOut } from "./shownGeometry.ts";
import { shownPage } from "./drawnRange.ts";
import { turnedBounds, turnPoint } from "./turnedBox.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";
import { translateNow } from "../i18n/index.ts";

export interface DuplicateOffset {
  x: number;
  y: number;
}

/** Offset used when there is no remembered vector or the remembered one is stale. */
export const DEFAULT_DUPLICATE_OFFSET: DuplicateOffset = { x: 24, y: 0 };

export interface DuplicateMemory {
  /** Revision produced by the last duplicate command. */
  revision: number;
  /** IDs of the top-level copies created by the last duplicate command. */
  selectionIds: string[];
  offset: DuplicateOffset;
}

export type DuplicateCommandResult =
  | {
      ok: true;
      batch: CanvasBatch;
      newIds: string[];
      offset: DuplicateOffset;
      memory: DuplicateMemory;
    }
  | { ok: false; message: string };

function sameSelection(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/**
 * Reuse the last duplicate vector only while the selection still points at the
 * copies and no document mutation happened since. Any revision change or
 * selection change resets to the default offset.
 */
export function inferDuplicateOffset(input: {
  memory: DuplicateMemory | null;
  selection: readonly string[];
  revision: number;
}): DuplicateOffset {
  const memory = input.memory;
  if (!memory) return { ...DEFAULT_DUPLICATE_OFFSET };
  if (memory.revision !== input.revision) return { ...DEFAULT_DUPLICATE_OFFSET };
  if (!sameSelection(memory.selectionIds, input.selection)) return { ...DEFAULT_DUPLICATE_OFFSET };
  const { x, y } = memory.offset;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { ...DEFAULT_DUPLICATE_OFFSET };
  if (x === 0 && y === 0) return { ...DEFAULT_DUPLICATE_OFFSET };
  return { x, y };
}

export function rememberDuplicate(
  selectionIds: readonly string[],
  revision: number,
  offset: DuplicateOffset,
): DuplicateMemory {
  return { revision, selectionIds: [...selectionIds], offset: { ...offset } };
}

function findPage(document: Document, pageId: string): Page | undefined {
  return document.manifest.pages.find((page) => page.id.value === pageId);
}

/** Copies of a layer and everything in it, the layer itself first; it keeps its parent. `idOf` gives the new ids. */
export function copySubtree(byId: ReadonlyMap<string, Node>, id: string, idOf: (sourceId: string) => string | undefined): Node[] {
  const copies: Node[] = [];
  const visit = (sourceId: string, parentId: string | null): void => {
    const source = byId.get(sourceId);
    const newId = idOf(sourceId);
    if (!source || newId === undefined) return;
    const copy = structuredClone(source);
    copy.id = { value: newId };
    copy.parent_id = parentId === null ? null : { value: parentId };
    copy.children = source.children.flatMap((child) => {
      const value = byId.has(child.value) ? idOf(child.value) : undefined;
      return value === undefined ? [] : [{ value }];
    });
    pointToCopies(copy, idOf);
    copies.push(withUsableText(copy));
    for (const child of source.children) visit(child.value, newId);
  };
  visit(id, byId.get(id)?.parent_id?.value ?? null);
  return copies;
}

/**
 * Moves the top layer of a copy. It stands beside its original at every width: X and Y are shared by them all, and
 * the pins move with it in the base and in each range that has pins of its own.
 */
export function shiftCopy(top: Node, dx: number, dy: number): void {
  const round = (value: number) => Math.round(value * 10000) / 10000 + 0;
  top.geometry = { ...top.geometry, x: round(top.geometry.x + dx), y: round(top.geometry.y + dy) };
  if (top.placement) top.placement = shiftPlacement(top.placement, dx, dy);
  if (top.width_overrides) {
    top.width_overrides = top.width_overrides.map((own) => (own.set.placement ? { ...own, set: { ...own.set, placement: shiftPlacement(own.set.placement, dx, dy) } } : own));
  }
}

/** Whether a layer stands within the coordinates a design may have, by its numbers and by the pins of every width. */
export function withinCoordinates(node: Node): boolean {
  const pins = [node.placement, ...(node.width_overrides ?? []).map(({ set }) => set.placement)].filter((one) => one != null);
  const values = pins.flatMap(({ x, y }) => [x, y].flatMap((anchor) => (anchor.kind === "stretch" ? [anchor.start, anchor.end] : [anchor.offset])));
  return [node.geometry.x, node.geometry.y, ...values].every((value) => Math.abs(value) <= MAX_COORDINATE);
}

/** One new id for each layer that is copied, and none for the rest; asked twice, the answer is the same. */
export function copyIds(page: Page, ids: readonly string[], makeId: () => string = () => createId().value): (sourceId: string) => string | undefined {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const map = new Map<string, string>();
  const visit = (id: string): void => {
    const node = byId.get(id);
    if (!node || map.has(id)) return;
    map.set(id, makeId());
    for (const child of node.children) visit(child.value);
  };
  for (const id of ids) visit(id);
  return (sourceId) => map.get(sourceId);
}

/**
 * Build one batch that duplicates the selected layers with everything in them. Copies receive fresh stable
 * ids and keep all other fields; each lies right above its original, moved by `offset`. What is in a copy
 * keeps its place in it. A parent with auto layout puts the copy next to the original itself.
 */
export function duplicateSelectionCommand(input: {
  document: Document;
  pageId: string;
  selection: readonly string[];
  memory: DuplicateMemory | null;
  makeId?: () => string;
  /** Explicit move of the copies (bypasses the remembered/default offset). */
  offset?: DuplicateOffset;
  /** The boxes of the canvas: they say which width range each screen is drawn with. */
  sceneNodes?: readonly SceneBox[] | null;
}): DuplicateCommandResult {
  const page = findPage(input.document, input.pageId);
  if (!page) return { ok: false, message: translateNow("cmd.duplicate.pageIsNotInThis", { pageId: input.pageId }) };
  if (input.selection.length === 0) return { ok: false, message: translateNow("cmd.node.noLayersSelected") };

  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const sources = topmostIds(page, [...new Set(input.selection)].filter((id) => byId.has(id)));
  if (sources.length === 0) return { ok: false, message: translateNow("cmd.duplicate.selectedLayersAreNotOn") };
  const shown = shownPage(input.document, page, input.sceneNodes);
  for (const id of sources) {
    const block = selectionBlock(shown, id);
    if (!block.ok) return { ok: false, message: translateNow("cmd.duplicate.cannotBeDuplicated", { name: byId.get(id)!.name, reason: block.reason }) };
  }

  const offset = input.offset
    ? { ...input.offset }
    : inferDuplicateOffset({
        memory: input.memory,
        selection: input.selection,
        revision: input.document.manifest.revision,
      });
  const idOf = copyIds(page, sources, input.makeId);
  const order = paintOrder(page);
  const places = new ChildOrder(page);
  const operations: Operation[] = [];
  for (const id of [...sources].sort((a, b) => order.indexOf(a) - order.indexOf(b))) {
    const copies = copySubtree(byId, id, idOf);
    const top = copies[0]!;
    shiftCopy(top, offset.x, offset.y);
    if (!withinCoordinates(top)) return { ok: false, message: translateNow("cmd.duplicate.copyPositionExceedsTheCoordinate") };
    for (const node of copies) operations.push({ kind: "CreateNode", node, page_id: parseId(input.pageId) });
    const parentId = top.parent_id?.value ?? null;
    const before = places.after(id, parentId, new Set());
    places.listOf(parentId).push(top.id.value);
    const index = places.place(top.id.value, parentId, parentId, before);
    if (index !== null) operations.push({ kind: "MoveNode", id: top.id, parent_id: top.parent_id, index });
  }

  const newIds = sources.map((id) => idOf(id)!);
  const memory = rememberDuplicate(newIds, input.document.manifest.revision + 1, offset);
  return {
    ok: true,
    batch: { expected_revision: input.document.manifest.revision, operations },
    newIds,
    offset,
    memory,
  };
}

/** As many copies as one step of "make a grid" may add. */
export const REPEAT_LIMIT = 200;

/** From one layer of a grid to the next; with `whole` in whole px, so that the copies stand as the original does. */
export function repeatStep(size: number, gap: number, whole: boolean): number {
  return whole ? Math.ceil(size - 1e-3) + Math.round(gap) : size + gap;
}

export type RepeatCommandResult = { ok: true; batch: CanvasBatch; newIds: string[]; message: string } | { ok: false; message: string };

/**
 * V5-F08: one layer repeated into `columns` and `rows`, `gap` apart on the page. The layer itself is the first of the
 * grid; the copies follow it row by row, right above it. All of it is one batch.
 */
export function repeatCommand(input: {
  document: Document;
  pageId: string;
  id: string;
  columns: number;
  rows: number;
  gap: number;
  sceneNodes: readonly SceneBox[] | null;
  /** Pixel snapping is on. */
  whole?: boolean;
  makeId?: () => string;
}): RepeatCommandResult {
  const { columns, rows, gap } = input;
  const page = findPage(input.document, input.pageId);
  const byId = new Map(page?.nodes.map((node) => [node.id.value, node]));
  const source = byId.get(input.id);
  if (!page || !source) return { ok: false, message: translateNow("cmd.node.nodeIsNotOnThis", { id: input.id }) };
  if (!Number.isInteger(columns) || !Number.isInteger(rows) || columns < 1 || rows < 1 || !Number.isFinite(gap) || gap < 0) {
    return { ok: false, message: translateNow("repeat.badNumbers") };
  }
  if (columns * rows < 2) return { ok: false, message: translateNow("repeat.one") };
  if (columns * rows - 1 > REPEAT_LIMIT) return { ok: false, message: translateNow("repeat.tooMany", { limit: REPEAT_LIMIT }) };
  const shown = shownPage(input.document, page, input.sceneNodes);
  const block = selectionBlock(shown, input.id);
  if (!block.ok) return { ok: false, message: translateNow("cmd.duplicate.cannotBeDuplicated", { name: source.name, reason: block.reason }) };
  if (isLaidOut(shown, shown.nodes.find((node) => node.id.value === input.id)!)) return { ok: false, message: translateNow("repeat.placedByLayout") };

  // The step of the grid is what the layer covers on the page, and the gap; a turned parent counts in its own axes.
  const scene = new Map((input.sceneNodes ?? []).map((box) => [box.id, box]));
  const covered = turnedBounds(scene.get(input.id) ?? source.geometry);
  const turn = (source.parent_id && scene.get(source.parent_id.value)?.rotation) || 0;
  const [across, down] = [repeatStep(covered.width, gap, Boolean(input.whole)), repeatStep(covered.height, gap, Boolean(input.whole))];
  const places = new ChildOrder(page);
  const parentId = source.parent_id?.value ?? null;
  const operations: Operation[] = [];
  const newIds: string[] = [];
  let above = input.id;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      if (row === 0 && column === 0) continue;
      const by = turnPoint({ x: column * across, y: row * down }, { x: 0, y: 0 }, -turn);
      const idOf = copyIds(page, [input.id], input.makeId);
      const copies = copySubtree(byId, input.id, idOf);
      const top = copies[0]!;
      shiftCopy(top, by.x, by.y);
      if (!withinCoordinates(top)) return { ok: false, message: translateNow("cmd.duplicate.copyPositionExceedsTheCoordinate") };
      for (const node of copies) operations.push({ kind: "CreateNode", node, page_id: parseId(input.pageId) });
      const before = places.after(above, parentId, new Set());
      places.listOf(parentId).push(top.id.value);
      const index = places.place(top.id.value, parentId, parentId, before);
      if (index !== null) operations.push({ kind: "MoveNode", id: top.id, parent_id: top.parent_id, index });
      newIds.push(top.id.value);
      above = top.id.value;
    }
  }
  return {
    ok: true,
    batch: { expected_revision: input.document.manifest.revision, operations },
    newIds,
    message: translateNow("repeat.done", { count: newIds.length }),
  };
}
