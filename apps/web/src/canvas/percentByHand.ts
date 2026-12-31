// A side with a percent size (`layout.item.1` `size_rel`) takes its length from the parent, so a size dragged, typed or
// set with the keys changes nothing while the percent stays. As a side that hugs or fills becomes fixed, such a side
// lets its percent go. Runs where `withOwnSize` runs, on every batch of the editor.

import { paddingWithStrokeRoom, placeAsk, placeItems, slotPlacement, takesPlaceInFlow, type Document, type Node, type Operation, type Page, type SizeRel, type SizeRelOf } from "@layouthero/core";
import { byId } from "./byId.ts";
import { forgetUnshownSizes, standing } from "./rangeBase.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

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
 * The room a percent of `basis` takes its share of, as the layout engine reads it: in a grid the cells the layer takes,
 * in a slot of a copy the slot, and everywhere else the drawn size of `basis`. Padding and stroke room are not part of it.
 */
export function percentRoom(document: Document, page: Page | undefined, node: Node, basis: Node, of: SizeRelOf, axis: 0 | 1, drawn?: readonly SceneBox[] | null): number {
  const box = drawn ? byId(drawn).get(basis.id.value) : undefined;
  const inside = (size: number, holder: Node) => {
    const pad = paddingWithStrokeRoom(holder.layout, holder);
    return Math.max(0, size - (axis === 0 ? pad.left + pad.right : pad.top + pad.bottom));
  };
  if (of === "parent" && node.parent_id?.value === basis.id.value) {
    const component = basis.kind === "instance" && page ? document.components.find((item) => item.id.value === basis.component_ref?.value) : undefined;
    if (component) {
      // Which slot a layer stands in is the core's rule; a layer that names none goes into the first one that takes it.
      const layers = byId(page!.nodes.map((item) => ({ id: item.id.value, item })));
      const content = basis.children.flatMap((child) => layers.get(child.value)?.item ?? []);
      const [frameId] = [...slotPlacement(component, content).into].find(([, ids]) => ids.includes(node.id.value)) ?? [];
      const frame = component.nodes.find((item) => item.id.value === frameId);
      const slotId = component.slots?.find((item) => item.node_id.value === frameId)?.id;
      const slot = box?.slots?.find((item) => item.id === slotId);
      if (frame && slot) {
        const held = slotPlacement(component, content).into.get(frame.id.value) ?? [];
        const flowing = held.flatMap((id) => layers.get(id)?.item ?? []).filter(takesPlaceInFlow);
        const cell = frame.layout.kind === "grid" && slot.tracks ? cellRoom(flowing, node.id.value, slot.tracks, axis) : null;
        return cell ?? inside(axis === 0 ? slot.width : slot.height, frame);
      }
    }
    if (page && basis.layout.kind === "grid" && box?.tracks && takesPlaceInFlow(node)) {
      const layers = byId(page.nodes.map((item) => ({ id: item.id.value, item })));
      const flowing = basis.children.flatMap((child) => layers.get(child.value)?.item ?? []).filter(takesPlaceInFlow);
      const cell = cellRoom(flowing, node.id.value, box.tracks, axis);
      if (cell !== null) return cell;
    }
  }
  return inside(box ? (axis === 0 ? box.width : box.height) : axis === 0 ? basis.geometry.width : basis.geometry.height, basis);
}

/** How long the cells of a layer are, among the layers that flow with it through these tracks. */
function cellRoom(flowing: readonly Node[], id: string, tracks: NonNullable<SceneBox["tracks"]>, axis: 0 | 1): number | null {
  const area = placeItems(flowing.map(placeAsk), tracks.columns.length)[flowing.findIndex((item) => item.id.value === id)];
  const along = axis === 0 ? tracks.columns : tracks.rows;
  const first = area && along[axis === 0 ? area.column : area.row];
  const last = area && along[axis === 0 ? area.column + area.columns - 1 : area.row + area.rows - 1];
  return first && last ? last[0] + last[1] - first[0] : null;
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
  return withUnshownSizesForgotten(document, released(document, batch));
}

/**
 * A width a range stores beside a percent is never drawn. Where the batch takes the percent away, by hand or by the rule
 * here, such a size goes too: it would appear in that range. This comes first, so the batch can still give the range a size.
 */
function withUnshownSizesForgotten(document: Document, batch: CanvasBatch): CanvasBatch {
  const taken = batch.operations.flatMap((operation) => (operation.kind === "SetLayoutItem" && operation.set.size_rel !== undefined ? [operation] : []));
  if (taken.length === 0) return batch;
  const owners = [...document.manifest.pages, ...document.components];
  // The batch may make the side fixed as well: the layer then stands with the modes that the batch gives it.
  const modes = new Map(batch.operations.flatMap((operation) => (operation.kind === "UpdateNode" && operation.patch.size_mode ? [[operation.id.value, operation.patch.size_mode] as const] : [])));
  const forget = taken.flatMap(({ id, set }) => {
    const owner = owners.find((item) => item.nodes.some((node) => node.id.value === id.value));
    const node = owner?.nodes.find((item) => item.id.value === id.value);
    if (!node?.width_overrides || !node.size_rel) return [];
    const parent = owner!.nodes.find((item) => item.id.value === node.parent_id?.value);
    const laidOut = Boolean(parent && parent.layout.kind !== "none" && !node.placement);
    const after = standing(node, laidOut, set.size_rel);
    return forgetUnshownSizes(node, standing(node, laidOut, node.size_rel), { ...after, mode: modes.get(id.value) ?? after.mode });
  });
  if (forget.length === 0) return batch;
  // Right before the step that takes the percent: a locked layer is open only around its own steps.
  const first = new Set<string>();
  const operations = batch.operations.flatMap((operation) => {
    if (operation.kind !== "SetLayoutItem" || operation.set.size_rel === undefined || first.has(operation.id.value)) return [operation];
    first.add(operation.id.value);
    return [...forget.filter((item) => "id" in item && item.id?.value === operation.id.value), operation];
  });
  return { ...batch, operations };
}

function released(document: Document, batch: CanvasBatch): CanvasBatch {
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
