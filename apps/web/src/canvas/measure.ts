import type { SnapBox, SnapGuide } from "./snap.ts";
import type { Rect } from "./types.ts";

/**
 * UX07: distance measurement between the selection bounds and a hovered node.
 * Everything here is in DOCUMENT coordinates. The camera zoom is never an input,
 * so the same two rectangles give the same labels at 25%, 100% and 400%.
 */
export interface Measurement {
  /** "x" = horizontal line (left/right gap), "y" = vertical line (top/bottom gap). */
  axis: "x" | "y";
  side: "left" | "right" | "top" | "bottom";
  /** Line end points in document coordinates. */
  from: { x: number; y: number };
  to: { x: number; y: number };
  /** Distance in document px (unrounded). */
  value: number;
  /** Display text, rounded by formatMeasure. */
  label: string;
}

/** One decimal at most, trailing zero trimmed ("12", "12.5"). -0 never leaks. */
export function formatMeasure(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return String(rounded === 0 ? 0 : rounded);
}

function contains(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

function make(
  axis: Measurement["axis"],
  side: Measurement["side"],
  from: { x: number; y: number },
  to: { x: number; y: number },
  value: number,
): Measurement {
  return { axis, side, from, to, value, label: formatMeasure(value) };
}

/**
 * Distances from `selection` to `other`.
 * - `other` encloses the selection (parent/ancestor): containment distances to its four edges.
 * - the selection encloses `other`: the same four distances from the inner rect to the selection edges.
 * - otherwise: a gap per axis where the rectangles do not overlap; overlapping axes give no line.
 */
export function measureBetween(selection: Rect, other: Rect): Measurement[] {
  const out: Measurement[] = [];
  const inner = contains(other, selection) ? selection : contains(selection, other) ? other : null;
  if (inner) {
    const outer = inner === selection ? other : selection;
    const midX = inner.x + inner.width / 2;
    const midY = inner.y + inner.height / 2;
    out.push(make("x", "left", { x: outer.x, y: midY }, { x: inner.x, y: midY }, inner.x - outer.x));
    out.push(
      make("x", "right", { x: inner.x + inner.width, y: midY }, { x: outer.x + outer.width, y: midY }, outer.x + outer.width - (inner.x + inner.width)),
    );
    out.push(make("y", "top", { x: midX, y: outer.y }, { x: midX, y: inner.y }, inner.y - outer.y));
    out.push(
      make("y", "bottom", { x: midX, y: inner.y + inner.height }, { x: midX, y: outer.y + outer.height }, outer.y + outer.height - (inner.y + inner.height)),
    );
    return out;
  }
  const sRight = selection.x + selection.width;
  const sBottom = selection.y + selection.height;
  const oRight = other.x + other.width;
  const oBottom = other.y + other.height;
  const overlapTop = Math.max(selection.y, other.y);
  const overlapBottom = Math.min(sBottom, oBottom);
  const overlapLeft = Math.max(selection.x, other.x);
  const overlapRight = Math.min(sRight, oRight);
  const midY = overlapBottom > overlapTop ? (overlapTop + overlapBottom) / 2 : selection.y + selection.height / 2;
  const midX = overlapRight > overlapLeft ? (overlapLeft + overlapRight) / 2 : selection.x + selection.width / 2;
  if (sRight <= other.x) out.push(make("x", "right", { x: sRight, y: midY }, { x: other.x, y: midY }, other.x - sRight));
  else if (oRight <= selection.x) out.push(make("x", "left", { x: oRight, y: midY }, { x: selection.x, y: midY }, selection.x - oRight));
  if (sBottom <= other.y) out.push(make("y", "bottom", { x: midX, y: sBottom }, { x: midX, y: other.y }, other.y - sBottom));
  else if (oBottom <= selection.y) out.push(make("y", "top", { x: midX, y: oBottom }, { x: midX, y: selection.y }, selection.y - oBottom));
  return out;
}

const ON_LINE = 0.01;

/**
 * The gaps along the snap guides of a drag: from the dragged box to the nearest layer on either side that
 * lies on the same guide. With no layer there, the distances to the edges of the frame around the box.
 * The gap to a layer is drawn in the middle of what the two boxes share, away from the guide, so that the
 * line shows only what the number says.
 */
export function guideGaps(moved: Rect, guides: readonly SnapGuide[], targets: readonly SnapBox[]): Measurement[] {
  return guides.flatMap(({ axis, value }) => {
    // A guide of the axis x is an upright line, so the gaps on it are measured along y.
    const along = axis === "x" ? "y" : "x";
    const [start, end] = along === "y" ? [moved.y, moved.y + moved.height] : [moved.x, moved.x + moved.width];
    const [low, high] = axis === "x" ? [moved.x, moved.x + moved.width] : [moved.y, moved.y + moved.height];
    let before: { at: number; line: number } | null = null;
    let after: { at: number; line: number } | null = null;
    let frame: { from: number; to: number } | null = null;
    for (const target of targets) {
      if (target.edgesOnly) continue;
      const [cross, size] = axis === "x" ? [target.x, target.width] : [target.y, target.height];
      if (![cross, cross + size / 2, cross + size].some((line) => Math.abs(line - value) <= ON_LINE)) continue;
      const [from, to] = along === "y" ? [target.y, target.y + target.height] : [target.x, target.x + target.width];
      const [sharedFrom, sharedTo] = [Math.max(low, cross), Math.min(high, cross + size)];
      const line = sharedTo > sharedFrom ? (sharedFrom + sharedTo) / 2 : value;
      if (to <= start) before = before && before.at >= to ? before : { at: to, line };
      else if (from >= end) after = after && after.at <= from ? after : { at: from, line };
      else if (contains(target, moved) && (frame === null || to - from < frame.to - frame.from)) frame = { from, to };
    }
    if (before === null && after === null && frame) [before, after] = [{ at: frame.from, line: value }, { at: frame.to, line: value }];
    const point = (line: number, at: number) => (along === "y" ? { x: line, y: at } : { x: at, y: line });
    return [
      ...(before !== null && start - before.at > ON_LINE ? [make(along, along === "y" ? "top" : "left", point(before.line, before.at), point(before.line, start), start - before.at)] : []),
      ...(after !== null && after.at - end > ON_LINE ? [make(along, along === "y" ? "bottom" : "right", point(after.line, end), point(after.line, after.at), after.at - end)] : []),
    ];
  });
}
