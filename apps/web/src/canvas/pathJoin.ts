// V5-F07 A018: two path layers become one. The first chosen keeps its name, stroke and fill and takes the curves of
// the other in its own frame; where both have open ends, the two nearest are joined. The other layer goes. One batch,
// so one undo step.

import {
  curvesInBox,
  joinEnds,
  linksFromNode,
  nearestEnds,
  openInPoints,
  pointCount,
  readRuns,
  type Document,
  type Node,
  type PathRun,
} from "@layouthero/core";
import type { MessageKey } from "../i18n/index.ts";
import { drawnPath } from "./drawnPath.ts";
import { pathCommand, surfaceWithRuns } from "./pathDoc.ts";
import { PATH_EDIT_LIMIT } from "./pathEdit.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

/** A layer whose points can be moved into another: drawn curves, and nothing that computes or borrows them. */
const isPath = (node: Node): boolean =>
  Boolean(node.surface?.curves?.length) &&
  !node.surface?.drawing_box &&
  !node.surface?.network &&
  !node.surface?.boolean &&
  !node.shape &&
  node.children.length === 0;

/** Why these layers cannot be joined, or null. */
export function pathJoinReason(nodes: readonly Node[]): MessageKey | null {
  if (nodes.length !== 2 || !nodes.every(isPath)) return "surface.cmd.needTwoPaths";
  // A hidden path joined into a shown one would be shown.
  if (!nodes.every((node) => node.visible)) return "surface.cmd.sourceHidden";
  // A path grows no further than what is edited one by one: past that it could not be opened again.
  const points = nodes.reduce((sum, node) => sum + pointCount(readRuns(node.surface!.curves!)), 0);
  return points > PATH_EDIT_LIMIT ? "surface.cmd.joinTooLong" : null;
}

export interface PathJoinLosses {
  /** The layer that goes. */
  name: string;
  into: string;
  overrides: number;
  links: number;
}

/** What goes with the second layer, for the person to be told before it does. */
export function pathJoinLosses(document: Document, pageId: string, [kept, gone]: readonly Node[]): PathJoinLosses {
  const page = document.manifest.pages.find((item) => item.id.value === pageId)!;
  return { name: gone!.name, into: kept!.name, overrides: Object.keys(gone!.overrides ?? {}).length, links: linksFromNode(page, gone!.id.value).length };
}

/** Whether the layout of its frame says where the layer stands, whatever its own x and y say. */
function placedByLayout(document: Document, node: Node): boolean {
  if (!node.parent_id || node.placement) return false;
  const parent = document.manifest.pages.flatMap((page) => page.nodes).find((item) => item.id.value === node.parent_id!.value);
  return Boolean(parent && parent.layout.kind !== "none");
}

const boxOf = (node: Node, sceneNodes: readonly SceneBox[] | null) => sceneNodes?.find((box) => box.id === node.id.value) ?? node.geometry;

export function buildPathJoin(
  document: Document,
  stored: readonly Node[],
  sceneNodes: readonly SceneBox[] | null,
): { ok: true; batch: CanvasBatch; selection: string[] } | { ok: false; message: string; reasonKey?: MessageKey } {
  // Both as they are drawn: points of another box would land elsewhere.
  const [kept, gone] = stored.map((node) => drawnPath(node, boxOf(node, sceneNodes)));
  // A layer that says "open" draws its closed runs open. The joined layer cannot say it for half of its runs, so
  // those runs are opened in their points.
  const runsOf = (node: Node, curves = node.surface!.curves!): PathRun[] => {
    const runs = readRuns(curves);
    return node.surface!.path_open ? openInPoints(runs, -1) : runs;
  };
  const moved = curvesInBox(gone!.surface!.curves!, boxOf(gone!, sceneNodes), boxOf(kept!, sceneNodes));
  const own = runsOf(kept!);
  let runs = [...own, ...runsOf(gone!, moved)];
  const pair = nearestEnds(runs, own.length);
  if (pair) runs = joinEnds(runs, pair[0], pair[1])!.runs;
  const surface = surfaceWithRuns({ ...kept!.surface, path_open: null }, { runs, opened: true });
  if (surface.path_open === null) delete surface.path_open;
  // A joined path stretches when one of the two did.
  if (gone!.surface!.path_box && !surface.path_box) {
    const { width, height } = boxOf(kept!, sceneNodes);
    surface.path_box = { width, height };
  }
  const built = pathCommand(document, kept!, surface);
  if (!built.ok) return built;
  // A layout takes no notice of the new place of a grown box, so both drawings would stand elsewhere.
  if (placedByLayout(document, kept!) && built.batch.operations.some((op) => op.kind === "UpdateNode" && op.patch.geometry)) {
    return { ok: false, message: "surface.cmd.joinMoves", reasonKey: "surface.cmd.joinMoves" };
  }
  return {
    ok: true,
    batch: { ...built.batch, operations: [...built.batch.operations, { kind: "DeleteNode", id: gone!.id }] },
    selection: [kept!.id.value],
  };
}
