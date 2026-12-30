/**
 * P1-B-05: which frame a point of the canvas belongs to, and which place in it.
 *
 * One answer for everything that puts a layer on the canvas: drawing, dragging, copying, pasting and inserting.
 */
import type { Node, Page } from "@layouthero/core";
import { paddingWithStrokeRoom, takesPlaceInFlow } from "@layouthero/core";
import { paintOrder, selectionBlockIn } from "./selection.ts";
import { boxShowsAt, centreOf, turnPoint, uprightPoint, type TurnedBox } from "./turnedBox.ts";
import type { Rect, SceneBox } from "./types.ts";

/** A line on the page, from end to end. */
export interface PageLine {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** A place among the layers of a frame that puts its layers in order itself. */
export interface FlowSlot {
  /** The layer that will come next; null when the place is the last one. */
  before: string | null;
  /** Where the place is shown; null when the frame has no box on the canvas. */
  line: PageLine | null;
}

export interface DropFinder {
  /** The topmost, deepest open frame at the point; null for the page itself. */
  frameAt: (x: number, y: number) => string | null;
  /** The place at the point among the layers of `parentId`; null when that parent has no auto layout. */
  slotAt: (parentId: string, x: number, y: number) => FlowSlot | null;
}

/** Whether the parent puts this layer in its place, so that its own x and y do not count. */
export function placedByParent(parent: Pick<Node, "layout"> | undefined, node: Pick<Node, "placement">): boolean {
  return parent !== undefined && parent.layout.kind !== "none" && node.placement == null;
}

/**
 * The boxes of the picture. Before the first one there are only those that the document gives the layers of the page
 * itself: without them what is inserted or drawn in that moment would go to the page and not into the frame.
 */
export function drawnBoxes(page: Page, sceneNodes: readonly SceneBox[] | null | undefined): readonly SceneBox[] {
  if (sceneNodes) return sceneNodes;
  const roots = new Set(page.ordered_root_ids.map(({ value }) => value));
  return page.nodes.flatMap((node) => (node.visible && roots.has(node.id.value) ? [{ id: node.id.value, ...node.geometry, painted: true }] : []));
}

/**
 * Reads the page once; the answers hold as long as the page and the scene do.
 *
 * `moving` are the layers on their way: neither they nor what is in them can take them in, and they do not count
 * among the layers of a frame. `size` is their common size: a frame smaller than that both ways is passed over,
 * because the layers would only be cut off in it.
 */
export function dropFinder(
  page: Page,
  sceneNodes: readonly SceneBox[],
  moving: readonly string[] = [],
  size?: { width: number; height: number },
): DropFinder {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const boxes = new Map(sceneNodes.map((box) => [box.id, box]));
  const away = new Set(moving);
  const frames: Array<{ id: string; chain: Array<{ node: Node; box: TurnedBox }> }> = [];
  /** The frames around each layer, from the outside in. A frame shows its layers only inside its own box. */
  const around = new Map<string, Array<{ node: Node; box: TurnedBox }>>();
  for (const id of paintOrder(page)) {
    const node = byId.get(id)!;
    const parentId = node.parent_id?.value ?? null;
    const outer = (parentId === null ? undefined : around.get(parentId)) ?? [];
    if (parentId !== null && away.has(parentId)) away.add(id);
    const box = boxes.get(id);
    const chain = node.kind === "frame" && box ? [...outer, { node, box }] : outer;
    around.set(id, chain);
    if (node.kind !== "frame" || !box || away.has(id) || node.surface?.boolean) continue;
    if (size && size.width > box.width && size.height > box.height) continue;
    if (!selectionBlockIn(byId, id).ok) continue;
    frames.push({ id, chain });
  }

  const frameAt = (x: number, y: number): string | null => {
    for (let index = frames.length - 1; index >= 0; index -= 1) {
      const { id, chain } = frames[index]!;
      if (chain.every(({ node, box }) => boxShowsAt(node, box, x, y))) return id;
    }
    return null;
  };

  const slotAt = (parentId: string, x: number, y: number): FlowSlot | null => {
    const parent = byId.get(parentId);
    if (!parent || parent.layout.kind === "none") return null;
    const layout = parent.layout;
    const frame = boxes.get(parentId);
    const others = parent.children.map((child) => child.value).filter((id) => !away.has(id));
    if (!frame) return { before: null, line: null };
    const point = uprightPoint(frame, x, y);
    const upright = (box: SceneBox): Rect => {
      const centre = uprightPoint(frame, box.x + box.width / 2, box.y + box.height / 2);
      return { x: centre.x - box.width / 2, y: centre.y - box.height / 2, width: box.width, height: box.height };
    };
    const flow = others.flatMap((id) => {
      const node = byId.get(id);
      const box = boxes.get(id);
      return node && takesPlaceInFlow(node) && box ? [{ id, box: upright(box) }] : [];
    });
    const down = layout.kind === "column";
    const lines = layout.kind === "wrap" || layout.kind === "grid";
    // Reversed, the flow runs from the far end: the layer that comes next in flow order
    // is the one on the visual left (or above), so the comparison turns round.
    const reversed = (layout.kind === "row" || layout.kind === "column" || layout.kind === "wrap") && layout.reverse === true;
    const comesAfter = ({ box }: { box: Rect }): boolean => {
      if (down) return reversed ? point.y > box.y + box.height / 2 : point.y < box.y + box.height / 2;
      if (!lines) return reversed ? point.x > box.x + box.width / 2 : point.x < box.x + box.width / 2;
      return point.y < box.y || (point.y < box.y + box.height && (reversed ? point.x > box.x + box.width / 2 : point.x < box.x + box.width / 2));
    };
    const at = flow.findIndex(comesAfter);
    const next = at < 0 ? null : flow[at]!;
    const previous = flow[(at < 0 ? flow.length : at) - 1] ?? null;
    const padding = paddingWithStrokeRoom(layout, parent);
    const inner: Rect = {
      x: frame.x + padding.left,
      y: frame.y + padding.top,
      width: Math.max(1, frame.width - padding.left - padding.right),
      height: Math.max(1, frame.height - padding.top - padding.bottom),
    };
    /** Halfway between two neighbours, half a gap away from the only one, at the start of an empty frame. */
    const middle = (before: number | null, after: number | null, start: number, from: number, to: number): number => {
      const half = Math.max(2, layout.gap / 2);
      const value = before !== null && after !== null ? (before + after) / 2 : after !== null ? after - half : before !== null ? before + half : start;
      return Math.min(Math.max(value, from), to);
    };
    let line: PageLine;
    if (down) {
      const y0 = middle(previous && previous.box.y + previous.box.height, next && next.box.y, inner.y, frame.y, frame.y + frame.height);
      line = { x0: inner.x, y0, x1: inner.x + inner.width, y1: y0 };
    } else {
      // In several lines the place belongs to the line of the layer that it is next to.
      const side = lines && next && previous && next.box.y >= previous.box.y + previous.box.height ? null : previous;
      const beside = next ?? previous;
      const x0 = middle(side && side.box.x + side.box.width, next && next.box.x, inner.x, frame.x, frame.x + frame.width);
      const [top, height] = lines && beside ? [beside.box.y, beside.box.height] : [inner.y, inner.height];
      line = { x0, y0: top, x1: x0, y1: top + height };
    }
    const turn = frame.rotation ?? 0;
    const from = turnPoint({ x: line.x0, y: line.y0 }, centreOf(frame), turn);
    const to = turnPoint({ x: line.x1, y: line.y1 }, centreOf(frame), turn);
    return { before: next?.id ?? null, line: { x0: from.x, y0: from.y, x1: to.x, y1: to.y } };
  };

  return { frameAt, slotAt };
}
