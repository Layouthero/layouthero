/**
 * A layer with pins stands, and a side between two of them is as long, as the pins say: its own X, Y and that side do
 * nothing. A box set by hand, with a handle or a typed number, therefore goes into the pins.
 */
import type { AxisAnchor, Node, Operation, Page, Placement } from "@layouthero/core";
import { byId } from "./byId.ts";
import { rectInParent } from "./turnedBox.ts";
import type { Rect, SceneBox } from "./types.ts";

const round = (value: number) => Math.round(value * 1000) / 1000 + 0;
const AXES = [["x", "width"], ["y", "height"]] as const;

/** The anchors after the left (or top) edge moved by `shift` and the side grew by `by`. */
export function anchorAfter(anchor: AxisAnchor, shift: number, by: number): AxisAnchor {
  switch (anchor.kind) {
    case "start":
      return { kind: "start", offset: round(anchor.offset + shift) };
    case "end":
      return { kind: "end", offset: round(anchor.offset - shift - by) };
    case "center":
      return { kind: "center", offset: round(anchor.offset + shift + by / 2) };
    case "stretch":
      return { kind: "stretch", start: round(anchor.start + shift), end: round(anchor.end - shift - by) };
  }
}

/** The pins of a layer in a box that is stretched by `sx`, `sy` with all that lies in it. */
export function scaledPins({ x, y }: Placement, sx: number, sy: number): Placement {
  const scaled = (anchor: AxisAnchor, by: number): AxisAnchor =>
    anchor.kind === "stretch"
      ? { kind: "stretch", start: round(anchor.start * by), end: round(anchor.end * by) }
      : { kind: anchor.kind, offset: round(anchor.offset * by) };
  return { x: scaled(x, sx), y: scaled(y, sy) };
}

/** `between`: what the two pins of a side leave of the parent. A smallest or largest size may draw it longer or shorter. */
export type PinnedBox = Rect & { between?: { width?: number; height?: number } };

/** Where a pinned layer is in its parent: as drawn, and one that is hidden as its pins say. */
export function pinnedBox(page: Page, node: Node, sceneNodes: readonly SceneBox[] | null | undefined): PinnedBox {
  const scene = sceneNodes ? byId(sceneNodes) : null;
  const parent = node.parent_id ? byId(page.nodes).get(node.parent_id.value) : undefined;
  const around = (parent && scene?.get(parent.id.value)) ?? parent?.geometry ?? { x: 0, y: 0, width: 0, height: 0 };
  const between: NonNullable<PinnedBox["between"]> = {};
  for (const [at, side] of AXES) {
    const anchor = node.placement![at];
    // In an instance the pins hold on to a slot, which is not the box of the instance.
    if (anchor.kind === "stretch" && parent?.kind !== "instance") between[side] = around[side] - anchor.start - anchor.end;
  }
  const box = scene?.get(node.id.value);
  if (box) {
    const { x, y } = rectInParent(box, around);
    return { x, y, width: box.width, height: box.height, between };
  }
  const out: Rect = { ...node.geometry };
  for (const [at, side] of AXES) {
    const anchor = node.placement![at];
    if (anchor.kind === "stretch") out[side] = around[side] - anchor.start - anchor.end;
    const free = around[side] - out[side];
    out[at] = anchor.kind === "stretch" ? anchor.start : anchor.kind === "start" ? anchor.offset : anchor.kind === "end" ? free - anchor.offset : free / 2 + anchor.offset;
  }
  return { ...out, between };
}

/** The edits that bring a pinned layer from the box `shown` to `wanted`, both in its parent. It keeps the sides it is pinned to. */
export function pinnedOperations(node: Node, shown: PinnedBox, wanted: Rect): Operation[] {
  const old = node.placement!;
  const geometry = { ...node.geometry };
  const size_mode: Node["size_mode"] = [...node.size_mode];
  const placement: Placement = { ...old };
  AXES.forEach(([at, side], axis) => {
    const shift = wanted[at] - shown[at];
    const by = wanted[side] - shown[side];
    const grows = Math.abs(by) >= 0.001;
    if (!grows && Math.abs(shift) < 0.001) return;
    placement[at] = anchorAfter(old[at], shift, grows ? wanted[side] - (shown.between?.[side] ?? shown[side]) : 0);
    if (!grows) return;
    geometry[side] = round(wanted[side]);
    // Between two pins the side goes on filling what they leave.
    if (old[at].kind !== "stretch") size_mode[axis as 0 | 1] = "fixed";
  });
  const operations: Operation[] = [];
  const mode = size_mode.some((value, axis) => value !== node.size_mode[axis]);
  if (mode || geometry.width !== node.geometry.width || geometry.height !== node.geometry.height) {
    operations.push({ kind: "UpdateNode", id: { value: node.id.value }, patch: { geometry, ...(mode ? { size_mode } : {}) } });
  }
  if (JSON.stringify(placement) !== JSON.stringify(old)) operations.push({ kind: "SetPlacement", id: { value: node.id.value }, placement });
  return operations;
}

/** The box after one of its numbers is typed. A layer pinned to the right or the middle grows from there. */
export function pinnedTyped(node: Node, shown: Rect, field: keyof Rect, value: number): Rect {
  const wanted = { ...shown, [field]: value };
  for (const [at, side] of AXES) {
    if (field !== side) continue;
    const kind = node.placement![at].kind;
    if (kind === "end") wanted[at] = shown[at] + shown[side] - value;
    if (kind === "center") wanted[at] = shown[at] + (shown[side] - value) / 2;
  }
  return wanted;
}
