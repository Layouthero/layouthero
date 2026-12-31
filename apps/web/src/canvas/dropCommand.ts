/**
 * P1-B-05, P1-B-08: a drag on the canvas as ONE validated batch: layers or their copies get the frame they were
 * dropped in, the place in it and the geometry that keeps them where the pointer left them.
 *
 * The picture during the drag and the edit at its end come from the same function, so they cannot differ.
 */
import { MAX_COORDINATE, normalizedGridCell, nodeForRange, parseId, setOverrideValues, takesPlaceInFlow, type Document, type GridCell, type Node, type Operation, type Placement } from "@layouthero/core";
import type { RendererGrid } from "@layouthero/renderer";
import { translateNow } from "../i18n/index.ts";
import { copySubtree, shiftCopy, withinCoordinates } from "./duplicate.ts";
import { placedByParent, type DropFinder, type PageLine } from "./dropTarget.ts";
import { byId } from "./byId.ts";
import { cellRangeFor } from "./cellRange.ts";
import { canvasEdits } from "./drawnRange.ts";
import { carryRanges, modesAfter } from "./rangeMove.ts";
import { gridDrop } from "./gridDrop.ts";
import { validateGeometry } from "./frameCommand.ts";
import { ChildOrder, findPage, makeWorld, parentRect, round, sameScreen, shiftPlacement, worldRect } from "./hierarchyCommand.ts";
import { splitChangeable } from "./changeable.ts";
import { describeSelectionBlock, paintOrder, selectionBlock, topmostIds } from "./selection.ts";
import { centreOf, rectInParent, turnPoint } from "./turnedBox.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";
import { percentsLeftBehind, releasePercent } from "./percentByHand.ts";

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
  /** The engine's lines for grids, for a drop on an empty cell. */
  grids?: readonly RendererGrid[];
  /** The range chosen in the inspector, if one is chosen. */
  chosenRangeId?: string | null;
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
      /** The cell the drop places the layer in, when it is an empty cell of a grid; the rectangle is in the grid's upright coordinates on the page. */
      cell: { rect: { x: number; y: number; width: number; height: number }; rotation: number; column: number; row: number } | null;
    }
  | { ok: false; message: string };

/** The fields of a layer that a drop changes. */
type Change = Partial<Pick<Node, "geometry" | "size_mode" | "placement" | "size_rel">>;

export function dropCommand(input: DropInput): DropResult {
  const { document, pageId, finder, at, copyOf } = input;
  const page = findPage(document, pageId);
  if (!page) return { ok: false, message: translateNow("cmd.node.pageIsNotInThis", { pageId }) };
  const world = makeWorld(page, input.sceneNodes);
  const tops = new Set(topmostIds(page, [...new Set(input.ids)].filter((id) => world.byId.has(id))));
  if (tops.size === 0) return { ok: false, message: translateNow("cmd.node.noLayersSelected") };
  // V5-F11: locked and hidden layers stay where they are, and the drag takes the others.
  /** The layers as the canvas shows them: each with the layout, the cell and the pins of the range it is drawn with. */
  const edits = canvasEdits(document, page, input.sceneNodes, input.chosenRangeId);
  const { ids: order, leftOut } = splitChangeable(edits.page, paintOrder(page).filter((id) => tops.has(id)));
  if (order.length === 0) {
    const id = [...tops][0]!;
    const block = selectionBlock(edits.page, id);
    if (!block.ok) return { ok: false, message: describeSelectionBlock(page, id, block.reason) };
  }
  const shownById = byId(edits.page.nodes);
  /** The range of the frame that gets the layers. */
  const shownRangeId = edits.drawnOf(input.to ?? order[0]!);
  /** Where a cell is written for this layer: the chosen range, the shown one with its own cell, else the base. */
  const cellTarget = (id: string): { range: string | null; node: Node } => {
    const base = world.byId.get(id)!;
    const range = cellRangeFor({ document, node: base, chosenRangeId: input.chosenRangeId, shownRangeId });
    return { range, node: range ? nodeForRange(base, range) : base };
  };
  /** A cell written as an operation, into its range when there is one, else into the base. */
  const cellOperation = (id: string, range: string | null, cell: GridCell | undefined): Operation =>
    range
      ? { kind: "SetWidthOverride", id: { value: id }, range_ids: [{ value: range }], set: { grid_cell: cell ?? null } }
      : { kind: "SetGridCell", id: { value: id }, grid_cell: cell ?? null };
  const inInstance = (id: string): boolean => {
    const seen = new Set<string>();
    let current = world.byId.get(id);
    while (current && !seen.has(current.id.value)) {
      if (current.kind === "instance") return true;
      seen.add(current.id.value);
      current = current.parent_id ? world.byId.get(current.parent_id.value) : undefined;
    }
    return false;
  };
  /** The cell to keep from the layer's own `grid_cell`: its row span and alignment, never its old place. */
  const ownCell = (node: Node, place?: { column: number; row: number }): GridCell | undefined =>
    normalizedGridCell({
      ...(node.grid_cell?.rows !== undefined ? { rows: node.grid_cell.rows } : {}),
      ...(node.grid_cell?.justify !== undefined ? { justify: node.grid_cell.justify } : {}),
      ...(node.grid_cell?.align !== undefined ? { align: node.grid_cell.align } : {}),
      ...(place ?? {}),
    });

  const places = new ChildOrder(page);
  const operations: Operation[] = [];
  const selection: string[] = [];
  let entered = false;
  let line: PageLine | null = null;
  let flowParent: string | null = null;
  let resultCell: { rect: { x: number; y: number; width: number; height: number }; rotation: number; column: number; row: number } | null = null;
  for (const id of order) {
    const node = world.byId.get(id)!;
    const ownParent = node.parent_id?.value ?? null;
    const parentNode = ownParent === null ? undefined : world.byId.get(ownParent);
    // A part of a boolean shape stays its part: the shape changes with it.
    const bound = Boolean(parentNode?.surface?.boolean) && !copyOf;
    const elsewhere = input.to !== input.from && !bound;
    const pins = shownById.get(id)!.placement;
    const inFlow = placedByParent(ownParent === null ? undefined : shownById.get(ownParent), { placement: pins });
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

    // V5-W02, B091: a single layer dropped on an empty cell of a grid takes that cell, in the
    // same batch. A grid inside a component instance is not edited here, as with the track headers.
    let cellHit: { column: number; row: number } | null = null;
    let cellSameParent = false;
    {
      const shownParent = parentId === null ? undefined : shownById.get(parentId);
      const gridBox = parentId === null ? undefined : world.scene.get(parentId);
      if (
        order.length === 1 && !bound && parentId !== null && input.to === parentId && !pins && shownParent?.layout.kind === "grid" && gridBox && !inInstance(parentId)
      ) {
        const shownChildren = shownParent!.children
          .flatMap((child) => shownById.get(child.value) ?? [])
          .filter((child) => child.id.value !== id && takesPlaceInFlow(child));
        const hit = gridDrop({
          grid: shownParent!,
          box: gridBox,
          children: shownChildren,
          lines: input.grids?.find((item) => item.id === parentId),
          at,
          dragged: shownById.get(id)!,
          byId: world.byId,
          sceneNodes: input.sceneNodes ?? [],
          breakpoints: document.manifest.breakpoints ?? undefined,
          ...(flows ? { slotBefore: before ?? null } : {}),
        });
        if (hit) {
          cellHit = { column: hit.column, row: hit.row };
          // The area is in the grid's upright coordinates. The rect is returned with its centre
          // already turned about the grid's centre (as `slotAt` turns its line), so that the
          // viewport only turns the rectangle about its own centre.
          const uprightCentre = { x: gridBox.x + hit.area.x + hit.area.width / 2, y: gridBox.y + hit.area.y + hit.area.height / 2 };
          const centre = turnPoint(uprightCentre, centreOf(gridBox), gridBox.rotation ?? 0);
          resultCell = { rect: { x: centre.x - hit.area.width / 2, y: centre.y - hit.area.height / 2, width: hit.area.width, height: hit.area.height }, rotation: gridBox.rotation ?? 0, ...cellHit };
          if (!floats) {
            if (ownParent !== parentId) before = null; // From another parent it goes to the end of the list, then gets its cell.
            else cellSameParent = true; // In the same parent the order does not change.
          }
        }
      }
    }
    // A drop on a layer reorders as today; while the layer had a cell, column and row go away.
    const clearsCell = !cellHit && !floats && flows && shownById.get(parentId ?? "")?.layout.kind === "grid" && shownById.get(id)?.grid_cell?.column !== undefined;

    const newParent = floats ? null : parentId;
    const drawn = worldRect(world, id);
    const parentBox = parentRect(world, newParent);
    const local = rectInParent({ ...drawn, x: drawn.x + input.dx, y: drawn.y + input.dy }, parentBox);
    const change: Change = {};
    const leaves = newParent !== ownParent;
    /** What the width ranges say, carried to the new parent. */
    const carried = leaves && node.width_overrides?.length
      ? carryRanges(node, edits.drawnOf(id), {
          parent: newParent === null ? null : (world.byId.get(newParent) ?? null),
          room: { width: parentBox.width, height: parentBox.height },
          box: { x: local.x, y: local.y, width: drawn.width, height: drawn.height },
          keepPins: true,
          from: sameScreen(world, node, newParent, drawn),
          wasLaidOut: inFlow,
        })
      : null;
    /** The length a base side takes when it is fixed from now on. */
    const fixedLength = (side: "width" | "height"): number => carried?.baseSize[side] ?? round(drawn[side]);
    if (pins && !leaves) {
      const start = rectInParent(drawn, parentBox);
      change.placement = shiftPlacement(pins, local.x - start.x, local.y - start.y);
    } else {
      // Pins belong to the parent that the layer leaves. In its own parent the base keeps them for the other widths.
      if (node.placement && leaves) change.placement = carried?.basePlacement ?? null;
      let { width, height } = node.geometry;
      if (leaves && node.size_mode.includes("fill")) {
        // The size came from the parent that it leaves.
        const [across, down] = node.size_mode;
        if (across === "fill") width = fixedLength("width");
        if (down === "fill") height = fixedLength("height");
        change.size_mode = modesAfter(node, change.placement);
      }
      // A percent of the parent that it leaves goes too; a percent of the main frame stays while there is one.
      const percents = leaves && !node.placement ? percentsLeftBehind(node, newParent) : [];
      const release = releasePercent(node, percents);
      if (release?.kind === "SetLayoutItem") {
        change.size_rel = release.set.size_rel ?? null;
        if (percents.includes("width")) width = fixedLength("width");
        if (percents.includes("height")) height = fixedLength("height");
      }
      if (!flows || floats || (carried && newParent !== null && world.byId.get(newParent)?.layout.kind === "none")) {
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
      if (!leaves && !flows) {
        // Beside its original, at every width.
        const start = rectInParent(drawn, parentBox);
        shiftCopy(top, local.x - start.x, local.y - start.y);
        if (!withinCoordinates(top)) return { ok: false, message: translateNow("cmd.frame.frameGeometryExceedsTheCoordinate") };
      } else {
        if (carried) top.width_overrides = carried.entries;
        Object.assign(top, change, { parent_id: newParent === null ? null : { value: newParent } });
        if (top.placement == null) delete top.placement;
        if (top.size_rel == null) delete top.size_rel;
      }
      // A copy carries the new cell (or the cleared one) in its CreateNode, in the base or in
      // its width override for the range, by the same rule as a SetGridCell.
      if (cellHit || clearsCell) {
        const { range, node: target } = cellTarget(id);
        const cell = ownCell(target, cellHit ?? undefined);
        if (range) {
          // Another range that shares the entry keeps its own cell.
          top.width_overrides = setOverrideValues(top.width_overrides, [{ value: range }], { grid_cell: cell ?? null });
        } else if (cell) {
          top.grid_cell = cell;
        } else {
          delete top.grid_cell;
        }
      }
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
        const pinned: Operation = { kind: "SetPlacement", id: { value: id }, placement: change.placement ?? null };
        operations.push(...(leaves ? [pinned] : edits.send([pinned])));
      }
      if (carried) operations.push(...carried.operations);
      // The percent goes first too: on the page itself there is no parent to take one of.
      if (change.size_rel !== undefined) operations.push({ kind: "SetLayoutItem", id: { value: id }, set: { size_rel: change.size_rel } });
      if (!cellSameParent && (leaves || floats || before !== undefined)) {
        const index = places.place(id, ownParent, newParent, floats ? null : (before ?? null));
        if (index !== null) operations.push({ kind: "MoveNode", id: { value: id }, parent_id: newParent === null ? null : { value: newParent }, index });
      }
      const { geometry, size_mode } = change;
      const old = node.geometry;
      const moved = geometry && (["x", "y", "width", "height", "rotation"] as const).some((key) => geometry[key] !== old[key]);
      if (moved || size_mode) {
        operations.push({ kind: "UpdateNode", id: { value: id }, patch: { ...(moved ? { geometry } : {}), ...(size_mode ? { size_mode } : {}) } });
      }
      if (cellHit && !floats) {
        const { range, node: target } = cellTarget(id);
        const cell = ownCell(target, cellHit);
        if (JSON.stringify(normalizedGridCell(target.grid_cell)) !== JSON.stringify(cell)) {
          operations.push(cellOperation(id, range, cell));
        }
      } else if (clearsCell) {
        const { range, node: target } = cellTarget(id);
        operations.push(cellOperation(id, range, ownCell(target)));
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
    cell: resultCell,
  };
}

export function withinLimit({ x, y }: Placement): boolean {
  const values = [x, y].flatMap((anchor) => (anchor.kind === "stretch" ? [anchor.start, anchor.end] : [anchor.offset]));
  return values.every((value) => Math.abs(value) <= MAX_COORDINATE);
}
