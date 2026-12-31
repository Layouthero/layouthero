// Layout off or on, group, ungroup and wrap keep every layer as large as it was, at every width of its screen. A
// command sees only the width worked in, so this step draws the screen at one width of each range, before the edit and
// after it, and writes what differs: into the base values, or into the range.
import { breakpointGaps, DocumentStore, nodeForRange, takesPlaceInFlow, type AxisAnchor, type BreakpointRange, type Document, type Node, type Operation, type Page, type Placement, type SizeMode, type WidthOverrideSet } from "@layouthero/core";
import { keepsPercents, layoutLike } from "./autoLayout.ts";
import { byId } from "./byId.ts";
import { layoutReleased } from "./layoutRelease.ts";
import { percentRoom, percentThatKeeps } from "./percentByHand.ts";
import { sceneBoxes } from "./shownGeometry.ts";
import { canvasSurfaceForPage } from "./surface.ts";
import { throughLocks } from "./throughLocks.ts";
import { widthForRange, widthViewDocument } from "./widthViews.ts";
import type { RustRenderer } from "@layouthero/renderer";
import type { CanvasBatch, SceneBox } from "./types.ts";

/** The boxes of a document with one screen. */
export type Project = (view: Document) => readonly SceneBox[];

const sides = ["width", "height"] as const;

/** The boxes of `renderer`, without the picture: painting it is three quarters of the time. */
export function projectWith(renderer: RustRenderer): Project {
  return (view) => sceneBoxes((renderer.projectFrame ? renderer.projectFrame(view, 1440, 900, { profile: "shapes", raster: false }) : renderer.projectShapes(view, 1440, 900)) as never);
}

/** The pages on which the batch switches a layout off or on, groups, wraps or ungroups, with the layers it names. */
function touched(document: Document, operations: readonly Operation[]): { page: Page; ids: string[] }[] {
  return document.manifest.pages.flatMap((page) => {
    const layers = byId(page.nodes.map((node) => ({ id: node.id.value, node })));
    const made = new Set(operations.flatMap((op) => (op.kind === "CreateNode" && (op.node.kind === "group" || op.node.kind === "frame") ? [op.node.id.value] : [])));
    const gone = new Set(operations.flatMap((op) => (op.kind === "DeleteNode" ? [op.id.value] : [])));
    const ids = operations.flatMap((op): string[] => {
      if (op.kind === "SetLayout") {
        const node = layers.get(op.id.value)?.node;
        return node && (node.layout.kind === "none") !== (op.layout.kind === "none") ? [op.id.value] : [];
      }
      if (op.kind !== "MoveNode") return [];
      const node = layers.get(op.id.value)?.node;
      if (!node) return [];
      const into = op.parent_id && made.has(op.parent_id.value);
      return into || (node.parent_id && gone.has(node.parent_id.value)) ? [op.id.value] : [];
    });
    return ids.length > 0 ? [{ page, ids }] : [];
  });
}

/** Whether these operations change sizes at other widths, unless this step goes with them. */
export function needsRangeSizes(document: Document, operations: readonly Operation[]): boolean {
  return Boolean(document.manifest.breakpoints?.length) && touched(document, operations).length > 0;
}

/** A width for the base values and one for each range; the width the screen has stands for its own. */
function views(ranges: readonly BreakpointRange[], own: number): { range: string | null; width: number }[] {
  const holds = (range: { from: number; to: number | null }) => own >= range.from && (range.to === null || own < range.to);
  const gaps = breakpointGaps(ranges);
  const gap = gaps.find(holds) ?? gaps.at(-1);
  const base = gap ? [{ range: null, width: holds(gap) ? own : widthForRange({ min_width: gap.from, max_width: gap.to }) }] : [];
  return [...base, ...ranges.map((range) => ({ range: range.id.value, width: holds({ from: range.min_width, to: range.max_width }) ? own : widthForRange(range) }))];
}

/** A layer as one view shows it, and what holds it there. */
interface Shown { node: Node; parent: Node | undefined; view: Document; page: Page; scene: readonly SceneBox[] }

/**
 * What gives `node` back its drawn lengths in the base values or in one range. A side that hugs, or fills a layout,
 * does not read a stored length, and the layout decides it: nothing is written for it. Where the batch switches the
 * layout of the parent on (`on`), a percent stays a percent: with the number that keeps the size if the command keeps
 * percents, as it is otherwise. Elsewhere a size is stored in its place. `fix` names a frame whose layout the batch
 * switches off: such a frame cannot hug.
 */
function written(shown: Shown, range: string | null, size: { width?: number; height?: number }, on: "keep" | "leave" | null, fix: boolean): Operation[] {
  const { node, parent, view, page, scene } = shown;
  const laidOut = Boolean(parent && parent.layout.kind !== "none" && !node.placement);
  const mode: [SizeMode, SizeMode] = [node.size_mode[0]!, node.size_mode[1]!];
  const stored: { width?: number; height?: number } = {};
  let rel = node.size_rel;
  let related = false;
  for (const [axis, side] of sides.entries()) {
    const length = size[side];
    if (length === undefined) continue;
    // Between two pins the length comes from them, and they are written where the layer is placed.
    if (node.placement?.[axis === 0 ? "x" : "y"].kind === "stretch") continue;
    const own = node.size_rel?.[side];
    if (own && on && parent) {
      if (on === "leave") continue;
      const room = percentRoom(view, page, node, parent, own.of, axis as 0 | 1, scene);
      // Padding can leave no room to take a share of: the size is stored then.
      if (room > 0 && length <= room * 10) {
        const percent = percentThatKeeps(length, room);
        if (percent !== own.percent) [rel, related] = [{ ...rel, [side]: { ...own, percent } }, true];
        continue;
      }
    }
    if (mode[axis] === "hug" && fix) mode[axis] = "fixed";
    else if (mode[axis] === "hug" || (mode[axis] === "fill" && laidOut)) continue;
    stored[side] = length;
    if (own) {
      const rest = Object.fromEntries(Object.entries(rel ?? {}).filter(([name]) => name !== side));
      [rel, related] = [Object.keys(rest).length > 0 ? rest : null, true];
    }
  }
  const moded = mode.some((value, axis) => value !== node.size_mode[axis]);
  const resized = Object.keys(stored).length > 0;
  if (!resized && !related && !moded) return [];
  if (range) {
    const set: WidthOverrideSet = { ...(resized ? { size: stored } : {}), ...(moded ? { size_mode: mode } : {}), ...(related ? { size_rel: rel ?? null } : {}) };
    return [{ kind: "SetWidthOverride", id: node.id, range_ids: [{ value: range }], set }];
  }
  return [
    ...(related ? [{ kind: "SetLayoutItem" as const, id: node.id, set: { size_rel: rel ?? null } }] : []),
    ...(resized || moded ? [{ kind: "UpdateNode" as const, id: node.id, patch: { ...(resized ? { geometry: { ...node.geometry, ...stored } } : {}), ...(moded ? { size_mode: mode } : {}) } }] : []),
  ];
}

type Sizes = { width?: number; height?: number };
const stored = (value: number) => Math.max(0.001, Math.round(value * 10_000) / 10_000);

/** `placement` with the same pins, so that it puts the box `rect` there in a parent of `size`. */
function pinnedAt(placement: Placement, rect: SceneBox, size: { width: number; height: number }): Placement {
  const axis = (anchor: AxisAnchor, at: number, length: number, room: number): AxisAnchor => {
    if (anchor.kind === "stretch") return { kind: "stretch", start: stored0(at), end: stored0(room - at - length) };
    return { kind: anchor.kind, offset: stored0(anchor.kind === "start" ? at : anchor.kind === "end" ? room - at - length : at - (room - length) / 2) };
  };
  return { x: axis(placement.x, rect.x, rect.width, size.width), y: axis(placement.y, rect.y, rect.height, size.height) };
}
const stored0 = (value: number) => Math.round(value * 100) / 100;

/**
 * What the batch puts layers around: the groups and frames it makes, the groups it takes layers out of or puts them
 * into (`gathering`, without the frames that lay out), and the layers that change their parent, by the new one.
 */
function around(document: Document, operations: readonly Operation[]): { made: Set<string>; gathering: Set<string>; received: Map<string, Set<string>> } {
  const layers = byId(document.manifest.pages.flatMap((page) => page.nodes).map((node) => ({ id: node.id.value, node })));
  const made = new Set(operations.flatMap((op) => (op.kind === "CreateNode" && (op.node.kind === "group" || op.node.kind === "frame") ? [op.node.id.value] : [])));
  const gathering = new Set(operations.flatMap((op): string[] => {
    if (op.kind === "CreateNode") return made.has(op.node.id.value) && op.node.layout.kind === "none" ? [op.node.id.value] : [];
    if (op.kind !== "MoveNode") return [];
    return [op.parent_id?.value, layers.get(op.id.value)?.node.parent_id?.value].filter((id): id is string => id !== undefined && layers.get(id)?.node.kind === "group");
  }));
  const received = new Map<string, Set<string>>();
  for (const op of operations) {
    if (op.kind !== "MoveNode" || !op.parent_id) continue;
    const node = layers.get(op.id.value)?.node;
    if (!node || node.parent_id?.value === op.parent_id.value) continue;
    received.set(op.parent_id.value, (received.get(op.parent_id.value) ?? new Set()).add(op.id.value));
  }
  return { made, gathering, received };
}

/**
 * Where layers that came into `holder` stand elsewhere in this view than before the edit: pins are read from the edges
 * of the new box, and the gap of a new layout from the sizes this view draws.
 */
function placed(holder: Node, fresh: boolean, children: readonly Node[], before: ReadonlyMap<string, SceneBox>, after: ReadonlyMap<string, SceneBox>, range: string | null, size: { width: number; height: number }): Operation[] {
  const box = after.get(holder.id.value)!;
  const moved = (id: string) => {
    const [was, is] = [before.get(id), after.get(id)];
    return Boolean(was && is && (Math.abs(was.x - is.x) > 0.01 || Math.abs(was.y - is.y) > 0.01));
  };
  const resized = (id: string) => sides.some((side) => Math.abs((before.get(id)?.[side] ?? 0) - (after.get(id)?.[side] ?? 0)) > 0.01) && before.has(id) && after.has(id);
  const within = (id: string) => ({ ...before.get(id)!, x: before.get(id)!.x - box.x, y: before.get(id)!.y - box.y });
  // A pinned layer stands where its pins say, in a layout as in a free frame.
  const pins = children.flatMap((child): Operation[] => {
    const placement = (range ? nodeForRange(child, range) : child).placement;
    if (!placement || !(moved(child.id.value) || resized(child.id.value))) return [];
    const at = pinnedAt(placement, within(child.id.value), size);
    return throughLocks(child, [range ? { kind: "SetWidthOverride", id: child.id, range_ids: [{ value: range }], set: { placement: at } } : { kind: "SetPlacement", id: child.id, placement: at }]);
  });
  if (holder.layout.kind === "none") return pins;
  // Only the gap of a layout the batch itself makes: one that was there is the person's.
  if (!fresh || !range || children.some((child) => !before.has(child.id.value))) return pins;
  const flowing = children.filter((child) => takesPlaceInFlow(nodeForRange(child, range)));
  if (!flowing.some((child) => moved(child.id.value))) return pins;
  const { layout } = layoutLike(flowing.map((child) => within(child.id.value)), null);
  const shown = nodeForRange(holder, range).layout;
  return layout.kind === shown.kind && JSON.stringify(layout) !== JSON.stringify(shown) ? [...pins, { kind: "SetWidthOverride", id: holder.id, range_ids: [{ value: range }], set: { layout } }] : pins;
}

/** The frames whose layout the batch switches on (and whether percents are kept there) or off. */
function switched(document: Document, operations: readonly Operation[]): { on: Map<string, "keep" | "leave">; off: Set<string> } {
  const [on, off] = [new Map<string, "keep" | "leave">(), new Set<string>()];
  for (const op of operations) {
    if (op.kind !== "SetLayout") continue;
    const was = document.manifest.pages.flatMap((page) => page.nodes).find((node) => node.id.value === op.id.value)?.layout.kind;
    if (was === undefined || (was === "none") === (op.layout.kind === "none")) continue;
    if (was === "none") on.set(op.id.value, keepsPercents(op) ? "keep" : "leave");
    else off.add(op.id.value);
  }
  return { on, off };
}

/**
 * The width a screen stands with on the canvas. One that fills is as wide as the canvas draws the page, whatever width
 * it stores.
 */
function screenWidth(page: Page, root: Node, drawn: readonly SceneBox[] | null | undefined): number {
  if (root.size_mode[0] !== "fill") return root.geometry.width;
  const box = drawn?.find((item) => item.id === root.id.value);
  if (box) return box.width;
  const surface = canvasSurfaceForPage(page);
  return surface.ok ? surface.width : root.geometry.width;
}

/**
 * `batch` with what keeps the sizes at every width. `drawn` are the boxes on the canvas. `except` names layers whose
 * size the batch says itself.
 */
export function withRangeSizes(document: Document, batch: CanvasBatch, project: Project, drawn: readonly SceneBox[] | null | undefined, except: ReadonlySet<string> = new Set()): CanvasBatch {
  const ranges = document.manifest.breakpoints;
  if (!ranges?.length) return batch;
  const pages = touched(document, batch.operations);
  if (pages.length === 0) return batch;
  const scratch = new DocumentStore({ document, maxHistoryEntries: 0, freezeSnapshots: false });
  const apply = (operations: readonly Operation[]) => scratch.applyBatch({ expected_revision: scratch.getRevision(), operations: [...operations] }).ok;
  // A batch the store refuses is refused as it is, with its own words.
  if (!apply(batch.operations)) return batch;
  const { on, off } = switched(document, batch.operations);
  const { made, gathering, received } = around(document, batch.operations);
  const added: Operation[] = [];
  for (const { page, ids } of pages) {
    const layers = byId(page.nodes.map((node) => ({ id: node.id.value, node })));
    const rootOf = (id: string) => {
      let node = layers.get(id)!.node;
      while (node.parent_id) node = layers.get(node.parent_id.value)!.node;
      return node;
    };
    for (const root of new Set(ids.map(rootOf))) {
      const inScreen = [root.id.value];
      for (let at = 0; at < inScreen.length; at += 1) inScreen.push(...(layers.get(inScreen[at]!)?.node.children.map((child) => child.value) ?? []));
      // And what the batch puts around layers of this screen.
      const here = new Set(inScreen);
      for (const op of batch.operations) {
        if (op.kind === "MoveNode" && op.parent_id && made.has(op.parent_id.value) && here.has(op.id.value) && !here.has(op.parent_id.value)) {
          here.add(op.parent_id.value);
          inScreen.push(op.parent_id.value);
        }
      }
      const at = views(ranges, screenWidth(page, root, drawn));
      const seenAt = (from: Document, width: number) => {
        const view = widthViewDocument(from, page.id.value, root.id.value, width);
        return view ? { view, scene: project(view) } : null;
      };
      const before = at.map(({ width }) => seenAt(document, width)).map((item) => item && byId(item.scene));
      // Twice: a layer that hugs follows what was written for the layers in it.
      for (let round = 0; round < 2; round += 1) {
        at.forEach(({ range, width }, index) => {
          const now = seenAt(scratch.getDocument() as Document, width);
          if (!now) return;
          const after = byId(now.scene);
          const shownPage = now.view.manifest.pages.find((item) => item.id.value === page.id.value)!;
          const nodes = byId((scratch.getDocument() as Document).manifest.pages.find((item) => item.id.value === page.id.value)!.nodes.map((node) => ({ id: node.id.value, node })));
          const shown = byId(shownPage.nodes.map((node) => ({ id: node.id.value, node: range && nodes.has(node.id.value) ? nodeForRange(nodes.get(node.id.value)!.node, range) : (nodes.get(node.id.value)?.node ?? node) })));
          const operations = inScreen.flatMap((id): Operation[] => {
            const node = nodes.get(id)?.node;
            const is = after.get(id);
            if (!node || !is || except.has(id)) return [];
            const size: Sizes = {};
            const resize = () => {
              const own = shown.get(id)!.node;
              const parent = node.parent_id ? shown.get(node.parent_id.value)?.node : undefined;
              return Object.keys(size).length === 0 ? [] : throughLocks(node, written({ node: own, parent, view: now.view, page: shownPage, scene: now.scene }, range, size, (node.parent_id && on.get(node.parent_id.value)) || null, off.has(id)));
            };
            const was = before[index]!.get(id);
            const children = node.children.flatMap((child) => nodes.get(child.value)?.node ?? []);
            const came = children.filter((child) => received.get(id)?.has(child.id.value));
            // A box around layers is as large as they are at this width, not as large as it was. A new one holds them
            // where they stood.
            const inside = children.flatMap((child) => (made.has(id) ? before[index]! : after).get(child.id.value) ?? []);
            if (gathering.has(id) && inside.length > 0 && inside.every((box) => !box.rotation)) {
              const union = {
                width: stored(Math.max(...inside.map((box) => box.x + box.width)) - Math.min(...inside.map((box) => box.x))),
                height: stored(Math.max(...inside.map((box) => box.y + box.height)) - Math.min(...inside.map((box) => box.y))),
              };
              for (const side of sides) if (Math.abs(union[side] - is[side]) > 0.01) size[side] = union[side];
              return [...resize(), ...placed(node, made.has(id), came, before[index]!, after, range, union)];
            }
            if (was) {
              for (const side of sides) {
                // The width of the screen is what tells the views apart.
                if (id === root.id.value && side === "width") continue;
                if (Math.abs(was[side] - is[side]) > 0.01) size[side] = stored(was[side]);
              }
            }
            return [...resize(), ...(came.length > 0 ? placed(node, made.has(id), came, before[index]!, after, range, is) : [])];
          });
          if (operations.length > 0 && apply(operations)) added.push(...operations);
        });
        if (added.length === 0) break;
      }
    }
  }
  return added.length === 0 ? batch : { ...batch, operations: [...batch.operations, ...added] };
}

/**
 * The assistant writes `SetLayout` itself. Where it switches a layout off, the layers stay where they are drawn, as
 * with the inspector; a layer the assistant places or sizes itself keeps what it said.
 */
export function withAssistantLayouts(document: Document, operations: readonly Operation[], drawn: readonly SceneBox[]): Operation[] {
  const said = saidSizes(operations);
  const released = operations.flatMap((op): Operation[] => {
    if (op.kind !== "SetLayout" || op.layout.kind !== "none") return [];
    const page = document.manifest.pages.find((item) => item.nodes.some((node) => node.id.value === op.id.value));
    const frame = page?.nodes.find((node) => node.id.value === op.id.value);
    if (!page || !frame) return [];
    return layoutReleased(document, page, frame, drawn).filter((own) => !("id" in own) || !said.has(own.id.value));
  });
  return released.length === 0 ? [...operations] : [...operations, ...released];
}

/** The layers whose place or size these operations say. */
export function saidSizes(operations: readonly Operation[]): Set<string> {
  return new Set(operations.flatMap((op) => {
    const says = (op.kind === "UpdateNode" && (op.patch.geometry || op.patch.size_mode)) || op.kind === "SetPlacement" || (op.kind === "SetLayoutItem" && op.set.size_rel !== undefined) || op.kind === "SetWidthOverride";
    return says && "id" in op && op.id ? [op.id.value] : [];
  }));
}
