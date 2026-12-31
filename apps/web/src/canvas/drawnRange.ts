// An edit made on the canvas goes where the canvas shows it. A layer that has values of its own in the width range
// its screen is drawn with shows those, so a handle, an arrow key or a drag changes them: written to the base, the
// picture would stand still and another width would change unseen.
import { nodeForRange, rangeOfRoot, widthOverrideFor, type BreakpointRange, type Document, type Node, type Operation, type Page, type WidthOverrideSet } from "@layouthero/core";
import { byId } from "./byId.ts";
import type { SceneBox } from "./types.ts";
import { retargetBatch } from "./widthRetarget.ts";

/** The range the engine draws the layer with: its top frame picks it, by the width the base values give it. */
export function drawnRange(node: Node, nodes: ReadonlyMap<string, Node>, sceneNodes: readonly SceneBox[] | null | undefined, ranges: readonly BreakpointRange[] | null | undefined): BreakpointRange | null {
  if (!ranges?.length) return null;
  let root = node;
  while (root.parent_id) {
    const parent = nodes.get(root.parent_id.value);
    if (!parent) break;
    root = parent;
  }
  return rangeOfRoot(root, sceneNodes ? byId(sceneNodes).get(root.id.value)?.width : undefined, ranges);
}

/** What gives a layer its size and, with pins, its place. */
const BOX: readonly (keyof WidthOverrideSet)[] = ["size", "size_mode", "min", "max", "placement", "size_rel"];

/**
 * The page as the canvas shows it, for every question about it: whether a layer is hidden, pinned or placed by a
 * layout. Each layer has the values of its drawn range; a layer without any is the same object as in `page`.
 * Never write geometry, sizes or pins from these layers: they would carry a value of one range into the base.
 */
export function shownPage(document: Document, page: Page, sceneNodes?: readonly SceneBox[] | null): Page {
  if (!document.manifest.breakpoints?.length || !page.nodes.some((node) => node.width_overrides?.length)) return page;
  return canvasEdits(document, page, sceneNodes).page;
}

export interface CanvasEdits {
  /** The page as the canvas shows it: every layer with the values of its drawn range. */
  page: Page;
  /** The range the layer is drawn with, or null where the base values are. */
  drawnOf: (id: string) => string | null;
  /** The range that takes a new size or new pins of this layer, or null for the base. */
  rangeOf: (id: string) => string | null;
  /** Edits planned on `page`, each in the range or the base that it belongs to. */
  send: (operations: Operation[]) => Operation[];
}

/**
 * How sizes and pins set on the canvas are written. The range drawn takes them when the layer already has a size, a
 * limit or pins of its own there, or when that range is the one chosen in the inspector; else the base does.
 */
export function canvasEdits(document: Document, page: Page, sceneNodes: readonly SceneBox[] | null | undefined, chosenRangeId?: string | null): CanvasEdits {
  const ranges = document.manifest.breakpoints;
  if (!ranges?.length) return { page, drawnOf: () => null, rangeOf: () => null, send: (operations) => operations };
  const nodes = byId(page.nodes);
  const drawn = new Map<string, string | null>();
  const drawnOf = (id: string): string | null => {
    const node = nodes.get(id);
    if (node && !drawn.has(id)) drawn.set(id, drawnRange(node, nodes, sceneNodes, ranges)?.id.value ?? null);
    return drawn.get(id) ?? null;
  };
  const rangeOf = (id: string): string | null => {
    const node = nodes.get(id);
    const range = drawnOf(id);
    if (!node || range === null) return null;
    if (range === chosenRangeId) return range;
    const own = widthOverrideFor(node, range)?.set;
    return own && BOX.some((key) => own[key] !== undefined) ? range : null;
  };
  return {
    page: { ...page, nodes: page.nodes.map((node) => (node.width_overrides?.length ? nodeForRange(node, drawnOf(node.id.value)) : node)) },
    drawnOf,
    rangeOf,
    send: (operations) => {
      const out: Operation[] = [];
      for (let at = 0; at < operations.length; ) {
        const target = (operation: Operation) =>
          operation.kind === "SetPlacement" || operation.kind === "SetLayoutItem" || (operation.kind === "UpdateNode" && operation.patch.geometry) ? operation.id.value : null;
        const id = target(operations[at]!);
        const range = id === null ? null : rangeOf(id);
        let end = at + 1;
        if (range === null) {
          out.push(operations[at]!);
        } else {
          // The edits of one layer stand together and become one value of the range.
          while (end < operations.length && target(operations[end]!) === id) end += 1;
          const part = operations.slice(at, end);
          const sent = retargetBatch(document, { expected_revision: document.manifest.revision, operations: part }, range).operations;
          out.push(...sent);
        }
        at = end;
      }
      return out;
    },
  };
}
