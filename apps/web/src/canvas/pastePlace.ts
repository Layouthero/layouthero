/**
 * P1-B-05: where pasted layers go. The selection names the frame; without one it is the place on the page that
 * decides, as it does for a layer that is dragged there. They keep their place when it is in view, and land in the
 * middle of it when it is not, so that what was pasted can always be seen.
 */
import type { ClipboardPagePlace, Geometry, Node, Operation, Page, Paint } from "@layouthero/core";
import { carryRanges } from "./rangeMove.ts";
import { unionBounds } from "./camera.ts";
import { withoutPercent } from "./percentByHand.ts";
import { dropFinder, drawnBoxes } from "./dropTarget.ts";
import { ChildOrder, makeWorld, parentRect, round, worldRect } from "./hierarchyCommand.ts";
import { freeSpot } from "./newLayer.ts";
import { boxShowsAt, centreOf, rectInParent, turnedBounds, type TurnedBox } from "./turnedBox.ts";
import type { Rect, SceneBox } from "./types.ts";

export interface PasteRequest {
  /** What is pasted, in order: its geometry and, when known, where it was drawn. */
  layers: ReadonlyArray<{ geometry: Geometry; drawn?: ClipboardPagePlace }>;
  /** The layers that these are copies of; a frame does not take a copy of itself in. */
  sources?: readonly string[];
  /** The parent that the user picked; null is the page. */
  parentId?: string | null;
  /**
   * "kept" keeps the place when it can be seen, "same" keeps it in any case (Paste in place), "free" looks for a
   * free place: content from outside has none of its own.
   */
  mode: "kept" | "same" | "free";
}

export interface PastePlace {
  parentId: string | null;
  /** The name of the frame that takes the layers in; null for the page. */
  parentName: string | null;
  /** The geometry of each layer in that parent. */
  geometry: Geometry[];
  /** The layers keep the pins they have; otherwise their new place is given by the geometry alone. */
  keepsPins: boolean;
  /** The parent puts them in order itself. */
  flows: boolean;
  /** The height of a layer that filled its old parent, where the rows of the new one get theirs from the layers. */
  heights?: ReadonlyArray<number | undefined>;
  /** The layer that comes right above them; null puts them on top. */
  before: string | null;
  /** The part of the page that shows them. */
  bounds: Rect;
  /** The colour of a text without one that can be read there. */
  ink?: Paint;
}

/** The parent that the selection asks for; undefined when it asks for none. */
export function chosenParent(page: Page, selection: readonly string[], sources: readonly string[] = []): string | null | undefined {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const chosen = selection.flatMap((id) => byId.get(id) ?? []);
  const [only] = chosen;
  if (!only) return undefined;
  if (chosen.length === 1 && only.kind === "frame" && !only.surface?.boolean && !sources.includes(only.id.value)) return only.id.value;
  const parents = new Set(chosen.map((node) => node.parent_id?.value ?? null));
  return parents.size === 1 ? [...parents][0] : undefined;
}

/**
 * V5-F11: several chosen frames and nothing else, none of them copied: each takes a copy of its own. An instance among
 * them takes none, its content comes from its component. Null when the paste goes to one place, as before.
 */
export function chosenFrames(page: Page, selection: readonly string[], sources: readonly string[]): { frames: string[]; instances: number } | null {
  const nodes = new Map(page.nodes.map((node) => [node.id.value, node]));
  const chosen = [...new Set(selection)].flatMap((id) => nodes.get(id) ?? []);
  const frames = chosen.filter((node) => node.kind === "frame" && !node.surface?.boolean);
  const instances = chosen.filter((node) => node.kind === "instance").length;
  if (chosen.length < 2 || frames.length === 0 || frames.length + instances !== chosen.length) return null;
  if (chosen.some((node) => sources.includes(node.id.value))) return null;
  return { frames: frames.map((node) => node.id.value), instances };
}

/** Whether a layer with a height of "fill" may find a row there that has none: it would be drawn 0 px high. */
function rowsFollowLayers(parent: Node, added: number): boolean {
  const { layout } = parent;
  if (layout.kind !== "grid") return layout.kind === "wrap";
  const tracks = layout.row_tracks ?? [];
  return tracks.some(({ kind }) => kind === "hug") || parent.children.length + added > tracks.length * layout.columns;
}

const overlap = (a: Rect, b: Rect): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

export function pastePlace(input: { page: Page; sceneNodes: readonly SceneBox[] | null; view: Rect; selection: readonly string[] } & PasteRequest): PastePlace {
  const { page, view, selection, layers, mode } = input;
  const nodes = drawnBoxes(page, input.sceneNodes);
  const world = makeWorld(page, nodes);
  const boxes = layers.map(({ geometry, drawn }) => drawn?.box ?? geometry);
  const bounds = unionBounds(boxes.map(turnedBounds)) ?? { x: 0, y: 0, width: 0, height: 0 };
  const middle = centreOf(bounds);
  const chosen = input.parentId !== undefined ? input.parentId : chosenParent(page, selection, input.sources);
  const finder = dropFinder(page, nodes, [], bounds);
  const seen = mode === "same" || (mode === "kept" && overlap(bounds, view));
  const parentId = chosen !== undefined ? chosen : finder.frameAt(...(seen ? pair(middle) : pair(centreOf(view))));
  const parent = parentId === null ? undefined : world.byId.get(parentId);
  const found = { parentId, parentName: parent?.name ?? null };

  if (parent && parent.layout.kind !== "none") {
    // Next to the selected layer; the order in such a frame is what the user sees.
    const last = selection.filter((id) => world.byId.get(id)?.parent_id?.value === parentId).at(-1);
    const before = last === undefined ? null : new ChildOrder(page).after(last, parentId, new Set());
    const heights = rowsFollowLayers(parent, layers.length)
      ? // A copy next to its source is like it, also in what gives it its height.
        layers.map(({ drawn }, index) => (world.byId.get(input.sources?.[index] ?? "")?.parent_id?.value === parentId ? undefined : drawn && round(drawn.box.height)))
      : undefined;
    return { ...found, geometry: layers.map(({ geometry }) => geometry), keepsPins: true, flows: true, ...(heights ? { heights } : {}), before, bounds: worldRect(world, parentId!) };
  }

  const settled = (moved: readonly TurnedBox[]): PastePlace => ({
    ...found,
    geometry: moved.map((box) => inBox(parentRect(world, parentId), box)),
    keepsPins: false,
    flows: false,
    before: null,
    bounds: unionBounds(moved.map(turnedBounds)) ?? bounds,
  });
  if (mode !== "free") {
    if (parent) {
      // The same place in the frame: a header goes from one screen to the same corner of the next one.
      const frame = parentRect(world, parentId);
      const inFrame = layers.flatMap(({ geometry, drawn }): Geometry[] =>
        drawn?.parent ? [{ ...inBox(drawn.parent, drawn.box), rotation: geometry.rotation }] : [],
      );
      const all = inFrame.length === layers.length ? unionBounds(inFrame.map(turnedBounds)) : null;
      if (all && boxShowsAt(undefined, { ...all, x: 0, y: 0, width: frame.width, height: frame.height }, ...pair(centreOf(all)))) {
        return { ...found, geometry: inFrame, keepsPins: true, flows: false, before: null, bounds: { ...all, x: frame.x + all.x, y: frame.y + all.y } };
      }
      if (mode === "same" || boxShowsAt(parent, frame, middle.x, middle.y)) return settled(boxes);
    } else if (seen) {
      return settled(boxes);
    }
  }
  const { rect } = freeSpot({ page, sceneNodes: nodes, view, selection, size: bounds, parentId });
  const [dx, dy] = [rect.x - bounds.x, rect.y - bounds.y];
  return settled(boxes.map((box) => ({ ...box, x: box.x + dx, y: box.y + dy })));
}

const pair = ({ x, y }: { x: number; y: number }): [number, number] => [x, y];

/** The geometry that a layer needs in `parent` to be drawn in `box`. */
export function inBox(parent: TurnedBox, box: TurnedBox): Geometry {
  const { x, y, width, height } = rectInParent(box, parent);
  return { x: round(x), y: round(y), width: round(width), height: round(height), rotation: round((box.rotation ?? 0) - (parent.rotation ?? 0)) };
}

/** The operations of a paste with the pasted layers in their place. `rootIds` are in the order of the request. */
export function putPasted(operations: readonly Operation[], page: Page, rootIds: readonly string[], place: PastePlace): Operation[] {
  const at = new Map(rootIds.map((id, index) => [id, place.geometry[index]]));
  const heights = new Map(rootIds.map((id, index) => [id, place.heights?.[index]]));
  const parent = page.nodes.find((node) => node.id.value === place.parentId) ?? null;
  const placed = operations.map((operation): Operation => {
    if (operation.kind !== "CreateNode") return operation;
    const geometry = at.get(operation.node.id.value);
    return geometry ? { ...operation, node: settle(operation.node, geometry, place, parent, heights.get(operation.node.id.value)) } : operation;
  });
  if (place.before === null) return placed;
  const order = new ChildOrder(page);
  const parent_id = place.parentId === null ? null : { value: place.parentId };
  for (const id of rootIds) {
    order.listOf(place.parentId).push(id);
    const index = order.place(id, place.parentId, place.parentId, place.before);
    if (index !== null) placed.push({ kind: "MoveNode", id: { value: id }, parent_id, index });
  }
  return placed;
}

function settle(node: Node, geometry: Geometry, place: PastePlace, parent: Node | null, height?: number): Node {
  // On the page itself there is no parent to take a percent of.
  const next: Node = place.parentId === null ? { ...withoutPercent(node) } : { ...node };
  // Where the pins do not stay, those of the ranges go too, and what else means nothing in the new parent.
  if (next.width_overrides && (place.parentId === null || !place.keepsPins)) {
    const { entries } = carryRanges(node, null, { parent, room: parent?.geometry ?? geometry, box: geometry, keepPins: false, wasLaidOut: false });
    if (entries?.length) next.width_overrides = entries;
    else delete next.width_overrides;
  }
  if (place.flows) {
    if (height === undefined || node.size_mode[1] !== "fill" || node.placement?.y.kind === "stretch") return next;
    return { ...next, size_mode: [node.size_mode[0], "fixed"], geometry: { ...node.geometry, height } };
  }
  if (!place.keepsPins) delete next.placement;
  next.geometry = geometry;
  // The size came from an auto layout; here is none that could give it. A kept pin to both sides gives it still.
  const settled = (axis: "x" | "y", mode: Node["size_mode"][number]) =>
    mode === "fill" && !(place.keepsPins && node.placement?.[axis].kind === "stretch") ? "fixed" : mode;
  const [across, down] = node.size_mode;
  if (across === "fill" || down === "fill") next.size_mode = [settled("x", across), settled("y", down)];
  return next;
}
