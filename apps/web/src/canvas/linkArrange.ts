// V5-F08, 0.4.7: "Arrange by links" (DESIGN-0.4.5.md, feature 9). The top frames that prototype links connect stand in
// columns by the number of links from the start frame, else from the frames nothing leads to. Frames without links and
// locked frames stay, and the arrangement goes below them rather than over them. A hidden frame stays as well, and is
// in nobody's way.
import type { Document } from "@layouthero/core";
import { translateNow } from "../i18n/index.ts";
import type { Places } from "./tidy.ts";
import { turnedBounds } from "./turnedBox.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

const BETWEEN_COLUMNS = 80;
const BETWEEN_FRAMES = 48;
const EPSILON = 1e-3;

export interface LinkFrame {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  locked: boolean;
  /** Not on screen: it counts on the way, is not moved and is in nobody's way. */
  hidden?: boolean;
}

export interface LinkArrangement {
  /** New top left corners of the frames that move. */
  places: Places;
  /** Linked frames that did not move because they are locked. */
  stayed: number;
  /** Frames a link leads from or to. */
  linked: number;
}

/** A locked or hidden frame keeps its place. */
const still = (frame: LinkFrame) => frame.locked || frame.hidden === true;

// Ties are decided by what the arrangement itself keeps, so that a second run finds the same order. A frame a column
// begins with stays above the ones after it, and the frame a ring is entered at stays the leftmost of its ring.
// The corner of a turned frame is not exact once it is stored: less than a hundredth of a pixel apart counts as level.
const apart = (a: number, b: number) => (Math.abs(a - b) < 0.01 ? 0 : a - b);
const byPlace = (a: LinkFrame, b: LinkFrame) => apart(a.y, b.y) || apart(a.x, b.x) || (a.id < b.id ? -1 : 1);
const byLeft = (a: LinkFrame, b: LinkFrame) => Number(still(a)) - Number(still(b)) || apart(a.x, b.x) || byPlace(a, b);

export function arrangeByLinks(input: {
  frames: readonly LinkFrame[];
  /** From frame to frame. A link that stays in one frame counts for nothing. */
  links: ReadonlyArray<readonly [string, string]>;
  start?: string;
  whole: boolean;
}): LinkArrangement {
  const byId = new Map(input.frames.map((frame) => [frame.id, frame]));
  const links = input.links.filter(([from, to]) => from !== to && byId.has(from) && byId.has(to));
  const linked = new Set(links.flat());
  const next = new Map<string, string[]>();
  for (const [from, to] of links) next.set(from, [...(next.get(from) ?? []), to]);
  const frames = input.frames.filter((frame) => linked.has(frame.id)).sort(byPlace);

  // How far each frame is from where the walk begins: first from the start frame, then from the rest.
  const depth = new Map<string, number>();
  const entered = new Map<string, number>();
  const walk = (roots: readonly string[]) => {
    const queue = roots.filter((id) => !depth.has(id));
    for (const id of queue) {
      depth.set(id, 0);
      entered.set(id, entered.size);
    }
    for (let at = 0; at < queue.length; at += 1) {
      for (const to of next.get(queue[at]!) ?? []) {
        if (depth.has(to)) continue;
        depth.set(to, depth.get(queue[at]!)! + 1);
        queue.push(to);
      }
    }
  };
  if (input.start && linked.has(input.start)) walk([input.start]);
  const reached = new Set(links.map(([, to]) => to));
  walk(frames.filter((frame) => !reached.has(frame.id)).map((frame) => frame.id));
  // What is left hangs on rings. A ring that no other frame still waiting leads into is entered at its leftmost frame,
  // so that what a ring leads to comes after it.
  const previous = new Map<string, string[]>();
  for (const [from, to] of links) previous.set(to, [...(previous.get(to) ?? []), from]);
  const waiting = (from: string, edges: ReadonlyMap<string, string[]>) => {
    const seen = new Set([from]);
    for (const id of seen) for (const other of edges.get(id) ?? []) if (!depth.has(other)) seen.add(other);
    return seen;
  };
  const leftmost = [...frames].sort(byLeft);
  for (;;) {
    const entry = leftmost.find((frame) => {
      if (depth.has(frame.id)) return false;
      const after = waiting(frame.id, next);
      return [...waiting(frame.id, previous)].every((id) => after.has(id));
    });
    if (!entry) break;
    walk([entry.id]);
  }

  const moving = frames.filter((frame) => !still(frame));
  const result: LinkArrangement = { places: new Map(), stayed: frames.filter((frame) => frame.locked && !frame.hidden).length, linked: frames.length };
  if (moving.length === 0) return result;

  // The order in a column is the order of the frames that lead there; in the first one, the order they were entered.
  const columns: LinkFrame[][] = [];
  const order = new Map<string, number>();
  const deepest = Math.max(...frames.map((frame) => depth.get(frame.id)!));
  for (let step = 0; step <= deepest; step += 1) {
    const rank = new Map<string, number>(step === 0 ? entered : []);
    for (const [from, to] of links) {
      if (depth.get(from) !== step - 1 || depth.get(to) !== step) continue;
      rank.set(to, Math.min(rank.get(to) ?? Infinity, order.get(from)!));
    }
    const column = frames
      .filter((frame) => depth.get(frame.id) === step)
      .sort((a, b) => Number(still(a)) - Number(still(b)) || (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0) || byPlace(a, b));
    column.forEach((frame, index) => order.set(frame.id, index));
    columns.push(column.filter((frame) => !still(frame)));
  }

  const round = (value: number) => (input.whole ? Math.round(value) : value);
  const after = (value: number) => (input.whole ? Math.ceil(value - EPSILON) : value);
  const left = round(Math.min(...moving.map((frame) => frame.x)));
  const top = round(Math.min(...moving.map((frame) => frame.y)));
  const placed: Array<LinkFrame> = [];
  let x = left;
  for (const column of columns.filter((item) => item.length > 0)) {
    let y = top;
    for (const frame of column) {
      placed.push({ ...frame, x, y });
      y = after(y + frame.height) + BETWEEN_FRAMES;
    }
    x = after(x + Math.max(...column.map((frame) => frame.width))) + BETWEEN_COLUMNS;
  }

  // Down, until nothing that stays is underneath.
  const stays = input.frames.filter((frame) => !frame.hidden && (frame.locked || !linked.has(frame.id)));
  const covers = (a: LinkFrame, b: LinkFrame) => a.x < b.x + b.width - EPSILON && b.x < a.x + a.width - EPSILON && a.y < b.y + b.height - EPSILON && b.y < a.y + a.height - EPSILON;
  const holds = (outer: LinkFrame, inner: LinkFrame) => inner.x >= outer.x - EPSILON && inner.y >= outer.y - EPSILON && inner.x + inner.width <= outer.x + outer.width + EPSILON && inner.y + inner.height <= outer.y + outer.height + EPSILON;
  // A layer that holds two of the screens whole lies behind them: it is not in the way as long as it holds two of them
  // where they go.
  const behind = new Set(stays.filter((stay) => moving.filter((frame) => holds(stay, frame)).length >= 2));
  let down = 0;
  for (;;) {
    const there = placed.map((frame) => ({ ...frame, y: frame.y + down }));
    const under = stays.filter((stay) => there.some((frame) => covers(frame, stay)) && !(behind.has(stay) && there.filter((frame) => holds(stay, frame)).length >= 2));
    if (under.length === 0) break;
    down = after(Math.max(...under.map((stay) => stay.y + stay.height))) + BETWEEN_FRAMES - top;
  }

  for (const frame of placed) {
    const from = byId.get(frame.id)!;
    if (Math.abs(frame.x - from.x) > EPSILON || Math.abs(frame.y + down - from.y) > EPSILON) result.places.set(frame.id, { x: frame.x, y: frame.y + down });
  }
  return result;
}

/**
 * The command: the top frames of the page that are on screen, arranged by the links that go from one to another. A hidden
 * frame counts on the way. A link that stays in its frame (closing it, changing a variant) connects nothing. Other layers of the page stay, and the
 * frames go below them.
 */
export function linkArrangeCommand(input: {
  document: Document;
  pageId: string;
  sceneNodes: readonly SceneBox[] | null;
  whole: boolean;
}): { ok: true; batch: CanvasBatch; message: string } | { ok: false; message: string } {
  const page = input.document.manifest.pages.find((item) => item.id.value === input.pageId);
  const byId = new Map((page?.nodes ?? []).map((node) => [node.id.value, node]));
  const topOf = (id: string) => {
    let node = byId.get(id);
    while (node?.parent_id) node = byId.get(node.parent_id.value);
    return node;
  };
  const drawn = new Map((input.sceneNodes ?? []).map((box) => [box.id, box]));
  // Hidden frames are steps of the way; other hidden layers count for nothing.
  const roots = (page?.nodes ?? []).filter((node) => !node.parent_id && (node.visible || node.kind === "frame"));
  const screens = new Set(roots.filter((node) => node.kind === "frame").map((node) => node.id.value));
  const links = (page?.prototype?.links ?? []).flatMap((link): Array<[string, string]> => {
    if (link.action && link.action !== "open_overlay") return [];
    const from = topOf(link.source_node_id.value)?.id.value;
    const to = topOf(link.target_frame_id.value)?.id.value;
    return from && to && screens.has(from) && screens.has(to) ? [[from, to]] : [];
  });
  const frames = roots.map((node) => {
    const box = drawn.get(node.id.value) ?? node.geometry;
    const bounds = turnedBounds({ x: box.x, y: box.y, width: box.width, height: box.height, rotation: box.rotation });
    return { id: node.id.value, ...bounds, locked: node.locked, hidden: !node.visible };
  });
  const start = page?.prototype?.start_frame_id ? topOf(page.prototype.start_frame_id.value)?.id.value : undefined;
  const { places, stayed, linked } = arrangeByLinks({ frames, links, start, whole: input.whole });
  if (linked === 0) return { ok: false, message: translateNow("arrange.noLinks") };
  const round = (value: number) => Math.round(value * 10000) / 10000;
  const operations = frames.flatMap((frame) => {
    const to = places.get(frame.id);
    if (!to) return [];
    const { id, geometry } = byId.get(frame.id)!;
    return [{ kind: "UpdateNode" as const, id, patch: { geometry: { ...geometry, x: round(geometry.x + to.x - frame.x), y: round(geometry.y + to.y - frame.y) } } }];
  });
  const message = [
    translateNow("arrange.linked", { count: operations.length }),
    stayed > 0 ? translateNow("arrange.lockedStayed", { count: stayed }) : "",
  ].filter(Boolean).join(" ");
  return { ok: true, batch: { expected_revision: input.document.manifest.revision, operations }, message };
}
