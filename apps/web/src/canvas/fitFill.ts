// V5-F08, 0.4.7: a double click on a side, and the commands "Fit content" and "Fill parent".
// Text and auto layouts hug their content, a free frame or group takes the bounds of its layers, and a layer that holds
// nothing fills its parent.
import { percentGives, releasePercent } from "./percentByHand.ts";
import { isAnchored, type Document, type Node, type Operation, type SizeMode } from "@layouthero/core";
import { translateNow } from "../i18n/index.ts";
import { withFittedGroups } from "./groupFit.ts";
import { selectionBlock } from "./selection.ts";
import { canvasEdits } from "./drawnRange.ts";
import { isLaidOut } from "./shownGeometry.ts";
import { turnedBounds, turnPoint } from "./turnedBox.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";
import { retargetBatch } from "./widthRetarget.ts";

export interface Axes {
  x: boolean;
  y: boolean;
}

/** How far a side zone reaches from the side, in screen px. */
const REACH = 6;
/** Under this a layer keeps its inside: the two zones of an axis would take more than half of it. */
const SHORT = 4 * REACH;

/** The sides of a box at a point counted from its corner, before its turn; null: none, or beside the box. */
export function sidesAt(point: { x: number; y: number }, size: { width: number; height: number }, zoom: number): Axes | null {
  const [x, y] = [point.x * zoom, point.y * zoom];
  const [width, height] = [size.width * zoom, size.height * zoom];
  const beside = x < -REACH || x > width + REACH || y < -REACH || y > height + REACH;
  if (beside) return null;
  const near = (at: number, length: number) => (length < SHORT ? at < 0 || at > length : at <= REACH || at >= length - REACH);
  const axes = { x: near(x, width), y: near(y, height) };
  return axes.x || axes.y ? axes : null;
}

export type FitFillResult = { ok: true; batch: CanvasBatch; message: string } | { ok: false; message: string };

const round = (value: number) => Math.round(value * 10000) / 10000;

/** A size the layer may have: the engine draws it within these, so nothing else is written. */
const within = (node: Node, axis: 0 | 1, size: number) => Math.min(Math.max(size, node.min[axis]), Math.max(node.max[axis], node.min[axis]));

export function fitOrFill(input: {
  document: Document;
  pageId: string;
  id: string;
  /** "auto" fits what has content and fills with the rest. */
  how: "auto" | "fit" | "fill";
  axes: Axes;
  sceneNodes: readonly SceneBox[] | null;
  /** The range chosen in the inspector, if one is chosen. */
  chosenRangeId?: string | null;
}): FitFillResult {
  const fail = (key: Parameters<typeof translateNow>[0], params?: Record<string, string>): FitFillResult => ({ ok: false, message: translateNow(key, params) });
  const stored = input.document.manifest.pages.find((item) => item.id.value === input.pageId);
  // The layers as the canvas shows them: a new size goes where the size that is seen comes from.
  const edits = stored && canvasEdits(input.document, stored, input.sceneNodes, input.chosenRangeId);
  const page = edits?.page;
  const node = page?.nodes.find((item) => item.id.value === input.id);
  if (!edits || !page || !node) return fail("cmd.node.nodeIsNotOnThis", { id: input.id });
  if (!selectionBlock(page, input.id).ok) return fail("fitFill.locked");
  // An instance shows its component: a double click on it must not stretch it, and its own layers are only slot content.
  if (node.kind === "instance" && input.how !== "fill") return fail("fitFill.instance");
  const byId = new Map(page.nodes.map((item) => [item.id.value, item]));
  const children = node.children.flatMap(({ value }) => byId.get(value) ?? []);
  const hugs = node.kind === "text" || node.layout.kind !== "none";
  const holds = hugs || children.length > 0;
  const fit = input.how === "fit" || (input.how === "auto" && holds);
  const axes = [input.axes.x, input.axes.y] as const;
  const sizeMode = (of: Node, mode: SizeMode): [SizeMode, SizeMode] => [axes[0] ? mode : of.size_mode[0], axes[1] ? mode : of.size_mode[1]];
  const { revision: expected_revision } = input.document.manifest;
  const range = edits.rangeOf(input.id);
  /** `own` are the edits of the layer itself, `inside` those of the layers in it, of which only X and Y change. */
  const done = (own: (Operation | null)[], message: string, inside: (Operation | null)[] = []): FitFillResult => {
    const operations = own.filter((one) => one !== null);
    const sent = range && operations.length > 0 ? retargetBatch(input.document, { expected_revision, operations }, range).operations : operations;
    return { ok: true, batch: withFittedGroups(input.document, { expected_revision, operations: [...sent, ...inside.filter((one) => one !== null)] }, input.sceneNodes), message };
  };
  /** Nothing to write: no step of undo for it. */
  const update = (of: Node, patch: Pick<Partial<Node>, "geometry" | "size_mode">): Operation | null => {
    const same = (!patch.size_mode || patch.size_mode.every((mode, index) => mode === of.size_mode[index])) &&
      (!patch.geometry || (["x", "y", "width", "height"] as const).every((field) => patch.geometry![field] === of.geometry[field]));
    return same ? null : { kind: "UpdateNode", id: of.id, patch };
  };

  // A size that fits or fills is no percent any more, also where the mode below the percent is that one already.
  const release = releasePercent(node, (["width", "height"] as const).filter((side, axis) => axes[axis] && percentGives(node, side)));

  if (fit) {
    if (!holds) return fail("fitFill.noContent");
    if (hugs) return done([release, update(node, { size_mode: sizeMode(node, "hug") })], translateNow("fitFill.fitted"));
    const shown = children.filter((child) => child.visible);
    const scene = new Map((input.sceneNodes ?? []).map((box) => [box.id, box]));
    if (shown.length === 0) return fail("fitFill.noContent");
    // A pinned layer keeps its distance to the sides, so it would move with them.
    if (children.some(isAnchored)) return fail("fitFill.pinnedInside");
    // A text or a layout that hugs its content, or a layer with a percent, is as large as it is drawn, not as stored.
    const boxes = shown.map((child) => {
      const { width, height } = scene.get(child.id.value) ?? child.geometry;
      return turnedBounds({ ...child.geometry, width, height });
    });
    const own = node.geometry;
    const left = axes[0] ? Math.min(...boxes.map((box) => box.x)) : 0;
    const top = axes[1] ? Math.min(...boxes.map((box) => box.y)) : 0;
    const width = axes[0] ? round(within(node, 0, Math.max(...boxes.map((box) => box.x + box.width)) - left)) : own.width;
    const height = axes[1] ? round(within(node, 1, Math.max(...boxes.map((box) => box.y + box.height)) - top)) : own.height;
    // The middle of the new box, counted from the old one and turned with the frame.
    const shift = turnPoint({ x: left + width / 2 - own.width / 2, y: top + height / 2 - own.height / 2 }, { x: 0, y: 0 }, own.rotation);
    const centre = { x: own.x + own.width / 2 + shift.x, y: own.y + own.height / 2 + shift.y };
    const geometry = { ...own, x: round(centre.x - width / 2), y: round(centre.y - height / 2), width, height };
    const base = new Map(stored!.nodes.map((item) => [item.id.value, item]));
    const moved = children.map((child) => {
      const { geometry: at } = base.get(child.id.value)!;
      return update(base.get(child.id.value)!, { geometry: { ...at, x: round(at.x - left), y: round(at.y - top) } });
    });
    // A layer inside keeps its place on the page, but its numbers change with the corner of the frame.
    const locked = children.find((child, index) => child.locked && moved[index]);
    if (locked) return fail("fitFill.lockedInside", { name: locked.name });
    return done([release, update(node, { geometry, size_mode: sizeMode(node, "fixed") })], translateNow("fitFill.fitted"), moved);
  }

  const parent = node.parent_id ? byId.get(node.parent_id.value) : undefined;
  if (!parent) return fail("fitFill.noParent");
  if (isLaidOut(page, node)) return done([release, update(node, { size_mode: sizeMode(node, "fill") })], translateNow("fitFill.filled"));
  if (isAnchored(node)) return fail("fitFill.pinned");
  const room = input.sceneNodes?.find((box) => box.id === parent.id.value) ?? parent.geometry;
  const geometry = {
    ...node.geometry,
    ...(axes[0] ? { x: 0, width: within(node, 0, room.width) } : {}),
    ...(axes[1] ? { y: 0, height: within(node, 1, room.height) } : {}),
  };
  return done([release, update(node, { geometry, size_mode: sizeMode(node, "fixed") })], translateNow("fitFill.filled"));
}
