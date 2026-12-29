// V5-F08: where the guides of a page are drawn on the canvas. They are lines of the editor only:
// no export, preview or picture reads them.
import type { Guide, Node, Page } from "@layouthero/core";
import { isNodeEffectivelyVisible } from "./layoutGrid.ts";
import type { Rect, SceneBox } from "./types.ts";

export interface GuideLine {
  /** The frame the guide belongs to; null for a guide of the page. */
  owner: string | null;
  id: string;
  axis: "x" | "y";
  /** The canvas coordinate on `axis`. */
  position: number;
  /** null: the guide color of the editor. */
  color: string | null;
  /** From and to on the other axis; null runs across the whole view. */
  span: [number, number] | null;
  /** The turn of the frame the line crosses, around the frame's centre. */
  turn: { degrees: number; x: number; y: number } | null;
  locked?: true;
}

/** One guide as it is drawn: of the page (`frame` null), or of a frame with the box and turn it has on screen. */
export function guideLine(owner: string | null, guide: Guide, frame: (Rect & { rotation?: number }) | null): GuideLine {
  const color = guide.color ? `rgb(${guide.color.r} ${guide.color.g} ${guide.color.b})` : null;
  const across = guide.axis === "x";
  return {
    owner,
    id: guide.id.value,
    axis: guide.axis,
    position: (frame ? (across ? frame.x : frame.y) : 0) + guide.position,
    color,
    span: !frame ? null : across ? [frame.y, frame.y + frame.height] : [frame.x, frame.x + frame.width],
    turn: frame?.rotation ? { degrees: frame.rotation, x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 } : null,
    ...(guide.locked ? { locked: true as const } : {}),
  };
}

export function collectGuideLines(
  page: Page,
  sceneNodes: readonly SceneBox[] | null,
  rectOverride?: (nodeId: string) => Rect | null,
  rotationOverride?: (nodeId: string) => number,
): GuideLine[] {
  const lines: GuideLine[] = (page.guides ?? []).map((guide) => guideLine(null, guide, null));
  // Like the grids, this runs on every render of the viewport: index the page only when it has guides.
  const frames = page.nodes.filter((node): node is Node => node.kind === "frame" && (node.guides?.length ?? 0) > 0);
  if (frames.length === 0) return lines;
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const sceneById = new Map((sceneNodes ?? []).map((node) => [node.id, node]));
  const visible = new Map<string, boolean>();
  for (const frame of frames) {
    if (!isNodeEffectivelyVisible(byId, frame, visible)) continue;
    const id = frame.id.value;
    const scene = sceneById.get(id);
    const box = rectOverride?.(id) ?? scene ?? frame.geometry;
    const rotation = rotationOverride?.(id) ?? (scene ? scene.rotation : frame.geometry.rotation) ?? 0;
    const shown = { x: box.x, y: box.y, width: box.width, height: box.height, rotation };
    for (const guide of frame.guides ?? []) lines.push(guideLine(id, guide, shown));
  }
  return lines;
}
