// Auto layout or a grid switched off: the layers it placed keep the position and the size they were drawn with. What is
// stored for them is whatever it was before the layout took over, often the same corner for all.
import { projectedRangeId, takesPlaceInFlow, widthOverrideFor, type Document, type Node, type Operation, type Page, type SizeMode } from "@layouthero/core";
import { byId } from "./byId.ts";
import { releasePercent } from "./percentByHand.ts";
import { baseLength, forgetUnshownSizes, keptInRange, rangeSides, standing } from "./rangeBase.ts";
import { isLaidOut, shownGeometry } from "./shownGeometry.ts";
import { throughLocks } from "./throughLocks.ts";
import type { SceneBox } from "./types.ts";

/**
 * What goes with `SetLayout` none on `frame`, so that nothing moves on the canvas. `ranged` says that a width range is
 * being edited: the values then go to that range, as drawn.
 */
export function layoutReleased(document: Document, page: Page, frame: Node, drawn: readonly SceneBox[], ranged = false): Operation[] {
  if (frame.layout.kind === "none") return [];
  const layers = byId(page.nodes.map((node) => ({ id: node.id.value, node })));
  const rangeId = ranged ? null : projectedRangeId(document, page.id.value, frame.id.value, drawn);
  // A range with a layout of its own for the frame keeps it.
  const keepsLayout = (id: string) => (widthOverrideFor(frame, id)?.set.layout?.kind ?? "none") !== "none";
  const held = (node: Node, modes: readonly SizeMode[], laidOut: boolean, stays: boolean): Operation[] => {
    // Finer than the inspector shows: a parent and its layers, each rounded, would drift apart.
    const shown = shownGeometry(page, node, drawn, 10_000);
    // A copy stored 0 wide takes its component's width, so one squeezed to nothing keeps a trace.
    if (node.kind === "instance") Object.assign(shown, { width: Math.max(shown.width, 0.001), height: Math.max(shown.height, 0.001) });
    const geometry = { ...shown };
    const own = rangeSides(node, rangeId, laidOut);
    for (const side of own) geometry[side] = baseLength(document, page, node, side);
    // A percent of the frame itself goes on giving its size. A size written over it would take the percent away.
    if (node === frame) for (const side of ["width", "height"] as const) if (node.size_rel?.[side]) geometry[side] = node.geometry[side];
    const moved = JSON.stringify(geometry) !== JSON.stringify(node.geometry);
    const mode: Node["size_mode"] = [modes[0]!, modes[1]!];
    const resized = mode[0] !== node.size_mode[0] || mode[1] !== node.size_mode[1];
    const operations: Operation[] = moved || resized ? [{ kind: "UpdateNode", id: node.id, patch: { ...(moved ? { geometry } : {}), ...(resized ? { size_mode: mode } : {}) } }] : [];
    if (!stays) operations.push(...keptInRange(node, rangeId, own, standing(node, laidOut, node.size_rel), shown));
    return operations;
  };
  // A frame that hugs would take no room from layers that stand anywhere: it keeps the size it had.
  const kept = frame.size_mode.map((mode): SizeMode => (mode === "hug" ? "fixed" : mode));
  const framed = isLaidOut(page, frame);
  const operations = held(frame, kept, framed, framed);
  if (!ranged) operations.push(...forgetUnshownSizes(frame, standing(frame, framed, frame.size_rel), { ...standing(frame, framed, frame.size_rel), mode: kept }));
  for (const child of frame.children) {
    const node = layers.get(child.value)?.node;
    if (!node) continue;
    const own: Operation[] = [];
    // A percent in a grid is a share of the cell, and there are no cells any more. A percent of this frame would be
    // of its whole box, padding and all; the drawn size stays instead.
    const sides = takesPlaceInFlow(node) ? (["width", "height"] as const).filter((side) => node.size_rel?.[side] && (frame.layout.kind === "grid" || node.size_rel[side]!.of === "parent")) : [];
    const released = releasePercent(node, sides);
    const rel = node.size_rel && Object.fromEntries(Object.entries(node.size_rel).filter(([side]) => !(sides as string[]).includes(side)));
    if (!ranged && !node.placement) {
      own.push(...forgetUnshownSizes(node, standing(node, true, node.size_rel), standing(node, false, rel), keepsLayout));
    }
    // A pinned or hidden layer is not placed by the layout.
    if (takesPlaceInFlow(node)) {
      if (released) own.push(released);
      // Fill stays said: without a layout the stored size is drawn, and with a layout again it fills.
      own.push(...held(node, node.size_mode, true, false));
    }
    operations.push(...throughLocks(node, own));
  }
  return operations;
}
