// V5-F08: which guide lies under the pointer, and where a dragged guide lands.
import type { Guide, Node, Page } from "@layouthero/core";
import type { GuideLine } from "./guideLines.ts";
import { uprightPoint, type TurnedBox } from "./turnedBox.ts";

/** A guide of the page (`owner` null) or of a frame. */
export interface GuideRef {
  owner: string | null;
  id: string;
}

/** How near to a line, in screen px, a press takes it. */
export const GUIDE_HIT_PX = 3;

export const sameGuide = (a: GuideRef | null, b: GuideRef | null): boolean =>
  a !== null && b !== null && a.owner === b.owner && a.id === b.id;

export function guidesOf(page: Page, owner: string | null): readonly Guide[] {
  if (owner === null) return page.guides ?? [];
  return page.nodes.find((node) => node.id.value === owner)?.guides ?? [];
}

export function findGuide(page: Page, ref: GuideRef): { guide: Guide; frame: Node | null } | null {
  const guide = guidesOf(page, ref.owner).find((item) => item.id.value === ref.id);
  if (!guide) return null;
  const frame = ref.owner === null ? null : (page.nodes.find((node) => node.id.value === ref.owner) ?? null);
  return { guide, frame };
}

/** The line nearest to the canvas point, or null; of two equally near lines the one drawn later. */
export function hitGuide(lines: readonly GuideLine[], x: number, y: number, zoom: number): GuideLine | null {
  let best: GuideLine | null = null;
  let distance = GUIDE_HIT_PX / zoom;
  for (const line of lines) {
    // The point as the turned frame counts it, so a turned line is met where it is drawn.
    const point = line.turn
      ? uprightPoint({ x: line.turn.x, y: line.turn.y, width: 0, height: 0, rotation: line.turn.degrees }, x, y)
      : { x, y };
    const [along, across] = line.axis === "x" ? [point.x, point.y] : [point.y, point.x];
    if (line.span && (across < line.span[0] || across > line.span[1])) continue;
    const away = Math.abs(along - line.position);
    if (away <= distance) {
      best = line;
      distance = away;
    }
  }
  return best;
}

/** The position of a guide dragged to a canvas point, in whole px of its owner: the page, or a frame's own sides. */
export function guidePositionAt(axis: Guide["axis"], frame: TurnedBox | null, x: number, y: number): number {
  const point = frame ? uprightPoint(frame, x, y) : { x, y };
  return Math.round(point[axis] - (frame ? frame[axis] : 0)) || 0;
}
