// Strokes that take space (`layout.space.1`): `strokes_take_space` on a row, column, wrap or grid. The inner
// part of the frame's own stroke adds to its padding on each side, and the outer part of an item's stroke is
// kept free around that item. Mirrors `stroke_room` of `layout_space.rs`.

import type { Node } from "./index";
import { STROKE_SIDES, type StrokeAlign, type StrokeLayer, type StrokeSide } from "./surface";

export type Sides = Record<StrokeSide, number>;

/** The room the strokes of one layer ask for: `inner` lies inside its box, `outer` around it. */
export interface StrokeRoom {
  inner: Sides;
  outer: Sides;
}

/** How much of the width of a stroke lies inside the box; the rest lies outside it. */
export const innerShare = (align: StrokeAlign): number => (align === "inner" ? 1 : align === "center" ? 0.5 : 0);

/**
 * The visible strokes of a layer that can ask for room. A see-through one counts and a hidden one does not;
 * a text draws its strokes around its letters, so they ask for none.
 */
export function roomStrokes<T extends StrokeLayer>(node: { kind: Node["kind"]; surface?: { strokes?: T[] | null } | null }): T[] {
  if (node.kind === "text") return [];
  return (node.surface?.strokes ?? []).filter((stroke) => stroke.visible && stroke.thickness > 0 && Number.isFinite(stroke.thickness));
}

/** The widest visible stroke of `node` on each side, apart for the part inside the box and the part outside it. */
export function strokeRoom(node: Pick<Node, "kind" | "surface">): StrokeRoom {
  const none = (): Sides => ({ top: 0, right: 0, bottom: 0, left: 0 });
  const room: StrokeRoom = { inner: none(), outer: none() };
  for (const stroke of roomStrokes(node)) {
    const inner = stroke.thickness * innerShare(stroke.align);
    for (const side of STROKE_SIDES) {
      if (stroke.sides && !stroke.sides.includes(side)) continue;
      room.inner[side] = Math.max(room.inner[side], inner);
      room.outer[side] = Math.max(room.outer[side], stroke.thickness - inner);
    }
  }
  return room;
}

/**
 * The padding a frame really holds: its authored padding, plus the inner part of its own stroke
 * when the layout takes strokes for space. Without the switch, the authored padding itself.
 */
export function paddingWithStrokeRoom(
  layout: { kind: string; padding?: Sides; strokes_take_space?: unknown },
  owner: Pick<Node, "kind" | "surface">,
): Sides {
  const padding = layout.padding ?? { top: 0, right: 0, bottom: 0, left: 0 };
  if (layout.kind === "none" || layout.strokes_take_space !== true) return { ...padding };
  const room = strokeRoom(owner).inner;
  return { top: padding.top + room.top, right: padding.right + room.right, bottom: padding.bottom + room.bottom, left: padding.left + room.left };
}

/**
 * The margin a child really keeps: its authored margin, plus the outer part of its own stroke
 * when its parent's layout takes strokes for space. Unset sides count as zero.
 */
export function marginWithStrokeRoom(
  margin: Partial<Sides> | null | undefined,
  child: Pick<Node, "kind" | "surface">,
  parentLayout: { kind: string; strokes_take_space?: unknown } | null | undefined,
): Sides {
  const base = { top: 0, right: 0, bottom: 0, left: 0, ...(margin ?? {}) };
  if (!parentLayout || parentLayout.kind === "none" || parentLayout.strokes_take_space !== true) return base;
  const room = strokeRoom(child).outer;
  return { top: base.top + room.top, right: base.right + room.right, bottom: base.bottom + room.bottom, left: base.left + room.left };
}

/** Validate `strokes_take_space` of a raw layout. Null when valid or absent. */
export function strokesTakeSpaceError(layout: { strokes_take_space?: unknown }, context: string): string | null {
  const raw = layout.strokes_take_space;
  if (raw === undefined || raw === null || typeof raw === "boolean") return null;
  return `${context}.strokes_take_space must be true.`;
}

/** The field to spread into a layout that is written again; only `true` is ever stored. */
export function strokesTakeSpaceField(layout: { strokes_take_space?: unknown }): { strokes_take_space?: true } {
  return layout.strokes_take_space === true ? { strokes_take_space: true } : {};
}
