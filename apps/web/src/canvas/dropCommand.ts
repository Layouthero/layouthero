/**
 * P1-B-05, P1-B-08: a drag on the canvas as ONE validated batch: layers or their copies get the frame they were
 * dropped in, the place in it and the geometry that keeps them where the pointer left them.
 *
 * The picture during the drag and the edit at its end come from the same function, so they cannot differ.
 */
import { MAX_COORDINATE, parseId, type Document, type Node, type Operation, type Placement, type SizeMode } from "@layouthero/core";
import { translateNow } from "../i18n/index.ts";
import { copySubtree } from "./duplicate.ts";
import { placedByParent, type DropFinder, type PageLine } from "./dropTarget.ts";
import { validateGeometry } from "./frameCommand.ts";
import { ChildOrder, findPage, makeWorld, parentRect, round, shiftPlacement, worldRect } from "./hierarchyCommand.ts";
import { splitChangeable } from "./changeable.ts";
import { describeSelectionBlock, paintOrder, selectionBlock, topmostIds } from "./selection.ts";
import { rectInParent } from "./turnedBox.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

export interface DropInput {
  document: Document;
  pageId: string;
  sceneNodes: readonly SceneBox[] | null;
  /** The dragged layers; one inside another goes with it. */
  ids: readonly string[];
  /** The way from the start, on the page. */
  dx: number;
  dy: number;
  /** The frame under the pointer when it went down, and now; null is the page. */
  from: string | null;
  to: string | null;
  finder: DropFinder;
  /** The pointer on the page. */
  at: { x: number; y: number };
  /** Set to drop copies: the new id of every copied layer. */
  copyOf?: (sourceId: string) => string | undefined;
  /**
   * For the picture during the drag: layers on their way to a place in an auto layout stay under the pointer, on top
   * of the page. "always" keeps every dragged layer there, so that crossing a frame does not lay a large page out.
   */
  floating?: boolean | "always";
}

export type DropResult =
  | {
      ok: true;
      batch: CanvasBatch;
      /** The moved layers, or their copies. */
      selection: string[];
      /** How many of the dragged layers are locked or hidden and stayed. */
      leftOut: number;
      /** The frame that took the layers in when it is not the one they came from. */
      newParent: { id: string | null; name: string } | null;
      /** The frame that shows itself as the target, and the place in it. */
      target: string | null;
      line: PageLine | null;
    }
  | { ok: false; message: string };

/** The fields of a layer that a drop changes. */
type Change = Partial<Pick<Node, "geometry" | "size_mode" | "placement">>;

export function dropCommand(input: DropInput): DropResult {
  const { document, pageId, finder, at, copyOf } = input;
  const page = findPage(document, pageId);
  if (!page) return { ok: false, message: translateNow("cmd.node.pageIsNotInThis", { pageId }) };
  const world = makeWorld(page, input.sceneNodes);
  const tops = new Set(topmostIds(page, [...new Set(input.ids)].filter((id) => world.byId.has(id))));
  if (tops.size === 0) return { ok: false, message: translateNow("cmd.node.noLayersSelected") };
  // V5-F11: locked and hidden layers stay where they are, and the drag takes the others.
  const { ids: order, leftOut } = splitChangeable(page, paintOrder(page).filter((id) => tops.has(id)));
  if (order.length === 0) {
    const id = [...tops][0]!;
    const block = selectionBlock(page, id);
    if (!block.ok) return { ok: false, message: describeSelectionBlock(page, id, block.reason) };
  }

  const places = new ChildOrder(page);
  const operations: Operation[] = [];
  const selection: string[] = [];
  let entered = false;
  let line: PageLine | null = null;
  let flowParent: string | null = null;
  for (const id of order) {
    const node = world.byId.get(id)!;
    const ownParent = node.parent_id?.value ?? null;
    const parentNode = ownParent === null ? undefined : world.byId.get(ownParent);
    // A part of a boolean shape stays its part: the shape changes with it.
    const bound = Boolean(parentNode?.surface?.boolean) && !copyOf;
    const elsewhere = input.to !== input.from && !bound;
    const inFlow = placedByParent(parentNode, node);
    const parentId = elsewhere ? input.to : ownParent;
    /** The layer that comes next in the new parent, where the order is the user's choice. */
    let before: string | null | undefined;
    if (elsewhere) {
      const slot = parentId === null ? null : finder.slotAt(parentId, at.x, at.y);
      if (slot) [before, line, flowParent] = [slot.before, slot.line, parentId];
      else before = null;
    } else if (inFlow && (ownParent === input.to || order.length === 1)) {
      const slot = finder.slotAt(ownParent!, at.x, at.y)!;
      [before, line, flowParent] = [slot.before, slot.line, ownParent];
    } else if (inFlow && !copyOf) {
      continue; // The auto layout of its own parent holds it; it is not the frame under the pointer.
    }
    const flows = parentId !== null && parentId === flowParent;
    const floats = input.floating === "always" ? !bound : flows && input.floating === true;

    const newParent = floats ? null : parentId;
    const drawn = worldRect(world, id);
    const parentBox = parentRect(world, newParent);
    const local = rectInParent({ ...drawn, x: drawn.x + input.dx, y: drawn.y + input.dy }, parentBox);
    const change: Change = {};
    const leaves = newParent !== ownParent;
    if (node.placement && !leaves) {
      const start = rectInParent(drawn, parentBox);
      change.placement = shiftPlacement(node.placement, local.x - start.x, local.y - start.y);
    } else {
      if (node.placement) change.placement = null;
      let { width, height } = node.geometry;
      if (leaves && node.size_mode.includes("fill")) {
        // The size came from the parent that it leaves.
        const [across, down] = node.size_mode;
        if (across === "fill") width = round(drawn.width);
        if (down === "fill") height = round(drawn.height);
        const fixed = (mode: SizeMode): SizeMode => (mode === "fill" ? "fixed" : mode);
        change.size_mode = [fixed(across), fixed(down)];
      }
      if (!flows || floats) {
        const turn = leaves ? (parentRect(world, ownParent).rotation ?? 0) - (parentBox.rotation ?? 0) : 0;
        change.geometry = { x: round(local.x), y: round(local.y), width, height, rotation: round(node.geometry.rotation + turn) };
      } else if (width !== node.geometry.width || height !== node.geometry.height) {
        change.geometry = { ...node.geometry, width, height };
      }
      if (change.geometry) {
        const error = validateGeometry(change.geometry);
        if (error) return { ok: false, message: error };
      }
    }

    if (copyOf) {
      const copies = copySubtree(world.byId, id, copyOf);
      const top = copies[0];
      if (!top) return { ok: false, message: translateNow("cmd.duplicate.selectedLayersAreNotOn") };
      Object.assign(top, change, { parent_id: newParent === null ? null : { value: newParent } });
      if (top.placement == null) delete top.placement;
      for (const copy of copies) operations.push({ kind: "CreateNode", node: copy, page_id: parseId(pageId) });
      const newId = top.id.value;
      const next = floats ? null : before === undefined ? places.after(id, newParent, new Set()) : before;
      places.listOf(newParent).push(newId);
      const index = places.place(newId, newParent, newParent, next);
      if (index !== null) operations.push({ kind: "MoveNode", id: { value: newId }, parent_id: top.parent_id, index });
      selection.push(newId);
    } else {
      // The pin goes first: a layer of the page cannot have one.
      if (change.placement !== undefined) {
        operations.push({ kind: "SetPlacement", id: { value: id }, placement: change.placement ?? null });
      }
      if (leaves || floats || before !== undefined) {
        const index = places.place(id, ownParent, newParent, floats ? null : (before ?? null));
        if (index !== null) operations.push({ kind: "MoveNode", id: { value: id }, parent_id: newParent === null ? null : { value: newParent }, index });
      }
      const { geometry, size_mode } = change;
      const old = node.geometry;
      const moved = geometry && (["x", "y", "width", "height", "rotation"] as const).some((key) => geometry[key] !== old[key]);
      if (moved || size_mode) {
        operations.push({ kind: "UpdateNode", id: { value: id }, patch: { ...(moved ? { geometry } : {}), ...(size_mode ? { size_mode } : {}) } });
      }
      selection.push(id);
    }
    if (change.placement && !withinLimit(change.placement)) return { ok: false, message: translateNow("cmd.frame.frameGeometryExceedsTheCoordinate") };
    if (elsewhere) entered = true;
  }

  const name = input.to === null ? translateNow("cmd.hier.pageRoot") : (world.byId.get(input.to)?.name ?? "");
  return {
    ok: true,
    batch: { expected_revision: document.manifest.revision, operations },
    selection,
    leftOut: leftOut.length,
    newParent: entered ? { id: input.to, name } : null,
    target: entered ? input.to : flowParent,
    line,
  };
}

export function withinLimit({ x, y }: Placement): boolean {
  const values = [x, y].flatMap((anchor) => (anchor.kind === "stretch" ? [anchor.start, anchor.end] : [anchor.offset]));
  return values.every((value) => Math.abs(value) <= MAX_COORDINATE);
}
