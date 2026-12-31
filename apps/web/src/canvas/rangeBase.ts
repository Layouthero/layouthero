// Switching a layout off and grouping write base values. What a width range says for a layer stays with the range:
// it does not become the base value, and a size it never showed does not start to apply.
import { widthOverrideFor, type Document, type Node, type Operation, type Page, type SizeMode, type WidthOverrideSet } from "@layouthero/core";
import { byId } from "./byId.ts";
import { percentGives, percentRoom } from "./percentByHand.ts";

export type Side = "width" | "height";
const sides = ["width", "height"] as const;

/** How a layer stands: whether a layout holds it, and its base modes and percents. */
export interface Stands {
  laidOut: boolean;
  mode: readonly SizeMode[];
  rel: Node["size_rel"];
}

/**
 * Whether a size stored in the range is drawn: never on a side that hugs or is a percent of a parent, and in a layout
 * not on a side that fills. A pinned layer and a layer of the page take no percent.
 */
function shows(set: WidthOverrideSet, at: Stands, axis: 0 | 1): boolean {
  const mode = set.size_mode?.[axis] ?? at.mode[axis];
  const rel = set.size_rel !== undefined ? set.size_rel?.[sides[axis]!] : at.rel?.[sides[axis]!];
  return !rel && (at.laidOut ? mode === "fixed" : mode !== "hug");
}

/** How `node` stands now, with `rel` for its percents. */
export function standing(node: Node, laidOut: boolean, rel: Node["size_rel"] | null): Stands {
  return { laidOut, mode: node.size_mode, rel: node.parent_id && !node.placement ? (rel ?? undefined) : undefined };
}

/** The sides whose length on the canvas comes from the range itself. */
export function rangeSides(node: Node, rangeId: string | null, laidOut: boolean): Side[] {
  const set = rangeId ? widthOverrideFor(node, rangeId)?.set : undefined;
  if (!set) return [];
  const base = standing(node, laidOut, node.size_rel);
  return sides.filter((side, axis) => {
    const at = axis as 0 | 1;
    const fixed = node.size_mode[at] === "fixed" && !percentGives(node, side);
    const bounded = (set.min !== undefined && set.min[at] !== node.min[at]) || (set.max !== undefined && set.max[at] !== node.max[at]);
    return (
      (set.size?.[side] !== undefined && shows(set, base, at)) ||
      (set.size_mode !== undefined && set.size_mode[at] !== node.size_mode[at]) ||
      (set.size_rel !== undefined && JSON.stringify(set.size_rel?.[side]) !== JSON.stringify(node.size_rel?.[side])) ||
      (fixed && bounded)
    );
  });
}

/** The length of a side at the base width: the stored one, or for a percent that share of the stored room. */
export function baseLength(document: Document, page: Page, node: Node, side: Side): number {
  const rel = percentGives(node, side) ? node.size_rel![side] : undefined;
  if (!rel) return node.geometry[side];
  const layers = byId(page.nodes.map((item) => ({ id: item.id.value, item })));
  let basis = node.parent_id ? layers.get(node.parent_id.value)?.item : undefined;
  if (rel.of === "main_frame") while (basis?.parent_id) basis = layers.get(basis.parent_id.value)?.item;
  if (!basis) return node.geometry[side];
  return Math.round(percentRoom(document, page, node, basis, rel.of, side === "width" ? 0 : 1) * rel.percent) / 100;
}

/**
 * Sizes that a range stores for a side that was never drawn, and that would be drawn once the layer stands as `after`
 * says. They go. `held` names the ranges that keep a layout of their own, where nothing changes.
 */
export function forgetUnshownSizes(node: Node, before: Stands, after: Stands, held?: (rangeId: string) => boolean): Operation[] {
  return (node.width_overrides ?? []).flatMap(({ range_ids, set }): Operation[] => {
    const size = set.size;
    const changed = held ? range_ids.filter((id) => !held(id.value)) : range_ids;
    if (!size || changed.length === 0) return [];
    const gone = sides.filter((side, axis) => size[side] !== undefined && !shows(set, before, axis as 0 | 1) && shows(set, after, axis as 0 | 1));
    if (gone.length === 0) return [];
    const kept = Object.fromEntries(Object.entries(size).filter(([side]) => !gone.includes(side as Side)));
    const operations: Operation[] = [{ kind: "ClearWidthOverride", id: node.id, range_ids: changed, properties: ["size"] }];
    if (Object.keys(kept).length > 0) operations.push({ kind: "SetWidthOverride", id: node.id, range_ids: changed, set: { size: kept } });
    return operations;
  });
}

/**
 * A side that the range sized by fill or by a percent is drawn from the stored size once no layout holds the layer.
 * The stored size is the base one, so the range gets the drawn length as its own.
 */
export function keptInRange(node: Node, rangeId: string | null, own: readonly Side[], before: Stands, drawn: Record<Side, number>): Operation[] {
  const set = rangeId ? widthOverrideFor(node, rangeId)?.set : undefined;
  if (!set) return [];
  const size = Object.fromEntries(
    own.filter((side) => !(set.size?.[side] !== undefined && shows(set, before, side === "width" ? 0 : 1))).map((side) => [side, Math.round(drawn[side] * 100) / 100]),
  );
  return Object.keys(size).length > 0 ? [{ kind: "SetWidthOverride", id: node.id, range_ids: [{ value: rangeId! }], set: { size } }] : [];
}
