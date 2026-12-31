// A layer that goes to another parent takes the values of its width ranges along. A value that means something in
// the new parent stays in its range. One that means nothing there (pins on the page, a fill where no layout gives a
// size, a percent of the old parent, a cell of the old grid) becomes the value that keeps the size, in the same
// range. The base values are the business of the command that moves the layer.
import { clearOverrideValues, nodeForRange, setOverrideValues, type AxisAnchor, type Node, type Operation, type OverridableProperty, type Placement, type SizeMode, type WidthOverrideSet } from "@layouthero/core";
import { percentGives, percentsLeftBehind } from "./percentByHand.ts";
import { forgetUnshownSizes, standing } from "./rangeBase.ts";

const SIDES = ["width", "height"] as const;
type Side = (typeof SIDES)[number];
type Box = { x: number; y: number; width: number; height: number };

const round = (value: number): number => Math.round(value * 100) / 100 + 0;

/** `placement` with the same pins, so that it puts the box `rect` there in a parent of `size`. */
export function pinnedAt(placement: Placement, rect: Box, size: { width: number; height: number }): Placement {
  const axis = (anchor: AxisAnchor, at: number, length: number, room: number): AxisAnchor => {
    if (anchor.kind === "stretch") return { kind: "stretch", start: round(at), end: round(room - at - length) };
    const offset = anchor.kind === "start" ? at : anchor.kind === "end" ? room - at - length : at - (room - length) / 2;
    return { kind: anchor.kind, offset: round(offset) };
  };
  return { x: axis(placement.x, rect.x, rect.width, size.width), y: axis(placement.y, rect.y, rect.height, size.height) };
}

export interface Destination {
  /** The new parent; null for the page itself. */
  parent: Node | null;
  /** The size the new parent is drawn with; not read for the page. */
  room: { width: number; height: number };
  /** The box of the layer in the new parent, as the canvas shows it. */
  box: Box;
  /** Whether a layout held the layer where it stood. */
  wasLaidOut: boolean;
  /** Whether range pins stay (moved to the new place) where the new parent is free. A paste that drops pins does not. */
  keepPins: boolean;
  /**
   * Where the layer stood, its box in that parent, when the move stays inside its screen. The other widths of the
   * screen are still there to look at then.
   */
  from?: { parent: Node; box: { x: number; y: number } } | null;
}

export interface Carried {
  /** For a layer that moves: these go before its MoveNode. */
  operations: Operation[];
  /** For a copy: the range values it is created with. */
  entries: Node["width_overrides"];
  /** The length to store for a side that the base fills or sizes by a percent and must fix. */
  baseSize: Record<Side, number>;
  /**
   * The base pins of the new place, where the shown range had a say of its own about pins: the base ones place the
   * other widths, which keep standing where they stood. Null: the base pins go, as with any layer that leaves.
   */
  basePlacement: Placement | null;
}

/** The modes of a layer that leaves its parent: a side that the parent filled is fixed, one between two pins that stay still fills. */
export function modesAfter(node: Node, pins: Placement | null | undefined): [SizeMode, SizeMode] {
  return node.size_mode.map((mode, axis): SizeMode => (mode === "fill" && pins?.[axis === 0 ? "x" : "y"].kind !== "stretch" ? "fixed" : mode)) as [SizeMode, SizeMode];
}

/** Where pins put a layer of this size in a parent of this size. */
function pinnedBox({ x, y }: Placement, size: { width: number; height: number }, room: { width: number; height: number }): Box {
  const axis = (anchor: AxisAnchor, length: number, space: number): [number, number] => {
    if (anchor.kind === "stretch") return [anchor.start, space - anchor.start - anchor.end];
    return [anchor.kind === "start" ? anchor.offset : anchor.kind === "end" ? space - anchor.offset - length : (space - length) / 2 + anchor.offset, length];
  };
  const [left, width] = axis(x, size.width, room.width);
  const [top, height] = axis(y, size.height, room.height);
  return { x: left, y: top, width, height };
}

/** `shownRange` is the range the layer is drawn with before it goes, null for the base. */
export function carryRanges(node: Node, shownRange: string | null, to: Destination): Carried {
  const operations: Operation[] = [];
  let entries = node.width_overrides;
  const parentId = to.parent?.id.value ?? null;
  // A size that a range stores for a side that was never drawn must not start to apply at the new place.
  const before = standing(node, to.wasLaidOut, node.size_rel);
  const gone = percentsLeftBehind(node, parentId);
  const laidOutAfter = to.parent !== null && to.parent.layout.kind !== "none";
  const after = {
    laidOut: laidOutAfter,
    mode: node.size_mode.map((mode): SizeMode => (mode === "fill" && !laidOutAfter ? "fixed" : mode)),
    rel: node.size_rel && Object.fromEntries(Object.entries(node.size_rel).filter(([side]) => !gone.includes(side as Side))),
  };
  for (const operation of forgetUnshownSizes(node, before, after)) {
    operations.push(operation);
    if (operation.kind === "ClearWidthOverride") entries = clearOverrideValues(entries, operation.range_ids, operation.properties);
    else if (operation.kind === "SetWidthOverride") entries = setOverrideValues(entries, operation.range_ids, operation.set);
  }
  const drawn: Record<Side, number> = { width: round(to.box.width), height: round(to.box.height) };
  const shown = (node.width_overrides ?? []).find((entry) => entry.range_ids.some((id) => id.value === shownRange))?.set;
  const own = (side: Side): boolean => {
    if (!shown) return false;
    if (shown.size_mode !== undefined || shown.size_rel?.[side] !== undefined) return true;
    // A stored size under a percent or a fill of the base was not what the canvas showed.
    const hidden = percentGives(node, side) || (to.wasLaidOut && node.size_mode[side === "width" ? 0 : 1] === "fill");
    return shown.size?.[side] !== undefined && !hidden;
  };
  const baseSize: Record<Side, number> = {
    width: own("width") ? node.geometry.width : drawn.width,
    height: own("height") ? node.geometry.height : drawn.height,
  };
  let basePlacement: Placement | null = null;
  if (to.from && to.parent && node.placement && shown?.placement !== undefined && to.parent.layout.kind === "none") {
    const stood = pinnedBox(node.placement, node.geometry, to.from.parent.geometry);
    const moved = { ...stood, x: stood.x + to.box.x - to.from.box.x, y: stood.y + to.box.y - to.from.box.y };
    basePlacement = pinnedAt(node.placement, moved, to.parent.geometry);
  }
  for (const { range_ids, set } of node.width_overrides ?? []) {
    const isShown = range_ids.some((id) => id.value === shownRange);
    const range = isShown ? shownRange! : range_ids[0]!.value;
    const view = nodeForRange(node, range);
    const laidOut = to.parent !== null && nodeForRange(to.parent, range).layout.kind !== "none";
    const cleared: OverridableProperty[] = [];
    const patch: WidthOverrideSet = {};
    const size: { width?: number; height?: number } = {};
    const length = (side: Side): number => (isShown ? drawn[side] : (set.size?.[side] ?? node.geometry[side]));
    let pins = view.placement;
    if (set.placement !== undefined) {
      // "No pins here" still says something where the base keeps pins, and a layout of this range takes the layer in.
      if (basePlacement && (set.placement === null || laidOut)) {
        if (set.placement !== null) patch.placement = null;
        pins = undefined;
      } else if (set.placement === null || laidOut || !to.parent || !to.keepPins) {
        cleared.push("placement");
        pins = undefined;
      } else {
        patch.placement = pinnedAt(set.placement, to.box, to.room);
        pins = patch.placement;
      }
    } else if (!to.keepPins || !to.parent) {
      pins = undefined;
    }
    if (set.size_rel) {
      const gone = percentsLeftBehind(view, to.parent?.id.value ?? null).filter((side) => set.size_rel![side]);
      if (gone.length > 0) {
        const rest = Object.fromEntries(Object.entries(set.size_rel).filter(([side]) => !gone.includes(side as Side)));
        if (Object.keys(rest).length > 0) patch.size_rel = rest;
        else cleared.push("size_rel");
        for (const side of gone) size[side] = length(side);
      }
    }
    if (set.size_mode?.includes("fill") && !laidOut) {
      const modes = set.size_mode.map((mode, axis): SizeMode => {
        if (mode !== "fill" || pins?.[axis === 0 ? "x" : "y"].kind === "stretch") return mode;
        const side = SIDES[axis]!;
        size[side] = length(side);
        return "fixed";
      }) as [SizeMode, SizeMode];
      patch.size_mode = modes;
    } else if (patch.placement && set.size_mode === undefined) {
      // Pins to both sides need a side that fills, and the base may not say so any more.
      const modes = modesAfter(node, patch.placement);
      if (modes.some((mode, axis) => mode === "fill" && modesAfter(node, basePlacement)[axis] !== "fill")) patch.size_mode = modes;
    }
    if (set.grid_cell) {
      const { column: _column, row: _row, ...cell } = set.grid_cell;
      if (Object.keys(cell).length === 0) cleared.push("grid_cell");
      else if (Object.keys(cell).length !== Object.keys(set.grid_cell).length) patch.grid_cell = cell;
    }
    if (Object.keys(size).length > 0) patch.size = size;
    if (cleared.length > 0) {
      operations.push({ kind: "ClearWidthOverride", id: node.id, range_ids, properties: cleared });
      entries = clearOverrideValues(entries, range_ids, cleared);
    }
    if (Object.keys(patch).length > 0) {
      operations.push({ kind: "SetWidthOverride", id: node.id, range_ids, set: patch });
      entries = setOverrideValues(entries, range_ids, patch);
    }
  }
  return { operations, entries, baseSize, basePlacement };
}
