// A side with a percent size (`layout.item.1` `size_rel`) takes its length from the parent, so a size dragged, typed or
// set with the keys changes nothing while the percent stays. As a side that hugs or fills becomes fixed, such a side
// lets its percent go. Runs where `withOwnSize` runs, on every batch of the editor.

import type { Document, Node, Operation, SizeRel } from "@layouthero/core";
import type { CanvasBatch } from "./types.ts";

const SIDES = ["width", "height"] as const;
type Side = (typeof SIDES)[number];

/** The edit that takes the percent off `sides`, or null where there is none. */
export function releasePercent(node: Node, sides: readonly Side[]): Operation | null {
  const old = node.size_rel;
  if (!old || !sides.some((side) => old[side])) return null;
  const rest: SizeRel = {};
  for (const side of SIDES) if (old[side] && !sides.includes(side)) rest[side] = old[side];
  return { kind: "SetLayoutItem", id: node.id, set: { size_rel: Object.keys(rest).length > 0 ? rest : null } };
}

/** `node` with the size it has on the page and without a percent: it stands where nothing gives one. */
export function withoutPercent(node: Node): Node {
  if (!node.size_rel) return node;
  const { size_rel: _percent, ...rest } = node;
  return rest;
}

/**
 * The sides whose percent does not go along to another parent (null: the page itself): one of the old parent, and one
 * that nothing gave. A percent of the main frame stays while there is one.
 */
export function percentsLeftBehind(node: Node, newParent: string | null): Side[] {
  const parent = node.parent_id?.value ?? null;
  if (parent === newParent && parent !== null) return [];
  return SIDES.filter((side) => node.size_rel?.[side] && (newParent === null || parent === null || node.size_rel[side]!.of === "parent"));
}

/** Whether a percent gives the side now: without a parent, or with pins, none does. */
export function percentGives(node: Node, side: Side): boolean {
  return Boolean(node.size_rel?.[side] && node.parent_id && !node.placement);
}

/**
 * The percent of `room` that keeps a side `size` px long, so that choosing a percent does not move the design: with as
 * few decimals as the size needs to stay the same to 0.01 px. Half where there is no room to take a share of.
 */
export function percentThatKeeps(size: number, room: number | null): number {
  if (room === null || !(room > 0) || !(size >= 0)) return 50;
  const exact = Math.min(1000, (size / room) * 100);
  for (let decimals = 0; decimals < 4; decimals += 1) {
    const percent = Number(exact.toFixed(decimals));
    if (Math.abs(((percent - exact) / 100) * room) < 0.005) return percent;
  }
  return Number(exact.toFixed(4));
}

export function withReleasedPercents(document: Document, batch: CanvasBatch): CanvasBatch {
  const resized = batch.operations.filter((operation) => operation.kind === "UpdateNode" && operation.patch.geometry);
  if (resized.length === 0) return batch;
  // A batch that says itself what happens to the percent is left alone, and a layer without a parent or with pins has none to follow.
  const said = new Set(batch.operations.flatMap((operation) => (operation.kind === "SetLayoutItem" && operation.set.size_rel !== undefined ? [operation.id.value] : [])));
  const percents = new Map<string, Node>();
  for (const owner of [...document.manifest.pages, ...document.components]) {
    for (const node of owner.nodes) if (node.size_rel && node.parent_id && !node.placement && !said.has(node.id.value)) percents.set(node.id.value, node);
  }
  if (percents.size === 0) return batch;
  const operations = batch.operations.flatMap((operation): Operation[] => {
    const node = operation.kind === "UpdateNode" ? percents.get(operation.id.value) : undefined;
    const geometry = operation.kind === "UpdateNode" ? operation.patch.geometry : undefined;
    if (!node || !geometry) return [operation];
    const release = releasePercent(node, SIDES.filter((side) => geometry[side] !== node.geometry[side]));
    return release ? [release, operation] : [operation];
  });
  return operations.length === batch.operations.length ? batch : { ...batch, operations };
}
