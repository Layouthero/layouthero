// Selection actions for masks (ED28) and boolean operations (ED29).
// Each action is one batch, so one undo step. Validation stays in `setNodeSurfaceCommand`.

import { shownPage } from "./drawnRange.ts";
import {
  effectiveArtworkTheme,
  resolveNodePaint,
  setNodeSurfaceCommand,
  type BooleanOp,
  type Document,
  type FillLayer,
  type Node,
  type NodeSurface,
  type Operation,
  normalizedSurface,
} from "@layouthero/core";
import { translateNow, type MessageKey } from "../i18n/index.ts";
import { groupSelectionCommand } from "./hierarchyCommand.ts";
import { previewDocument } from "./previewDocument.ts";
import { byId } from "./byId.ts";
import { buildPathJoin, pathJoinReason } from "./pathJoin.ts";
import { flattenReason, outlineStrokeReason } from "./outlineStroke.ts";
import { paintOrder, selectionBlockIn, topmostIds } from "./selection.ts";
import { cloneSurface, newSolidFill } from "./surfaceEdit.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

export type SelectionSurfaceBuild =
  /** `selection` is there when the action made a layer of its own, which is what the user goes on with. */
  | { ok: true; batch: CanvasBatch; selection?: string[] }
  | { ok: false; message: string; reasonKey?: MessageKey };

export type SelectionSurfaceActionId =
  | "mask-make"
  | "mask-make-vector"
  | "mask-release"
  | "bool-union"
  | "bool-subtract"
  | "bool-intersect"
  | "bool-xor"
  | "bool-release"
  | "path-join"
  | "outline-stroke"
  | "flatten";

export const SELECTION_SURFACE_ACTIONS: readonly SelectionSurfaceActionId[] = [
  "mask-make",
  "mask-make-vector",
  "mask-release",
  "bool-union",
  "bool-subtract",
  "bool-intersect",
  "bool-xor",
  "bool-release",
  "path-join",
  "outline-stroke",
  "flatten",
];

export type SelectionSurfaceAvailability = Record<SelectionSurfaceActionId, MessageKey | null>;

interface Context {
  nodes: Node[];
  missing: boolean;
}

function selectedNodes(document: Document, pageId: string, selection: readonly string[]): Context {
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  const nodes: Node[] = [];
  let missing = !page;
  const all = page && byId(page.nodes);
  for (const id of selection) {
    const node = all?.get(id);
    if (node) nodes.push(node);
    else missing = true;
  }
  return { nodes, missing };
}

function blocked(document: Document, pageId: string, nodes: readonly Node[]): boolean {
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  if (!page) return true;
  const shown = byId(shownPage(document, page).nodes);
  return nodes.some((node) => !selectionBlockIn(shown, node.id.value).ok);
}

function booleanOpOf(id: SelectionSurfaceActionId): BooleanOp | null {
  switch (id) {
    case "bool-union":
      return "union";
    case "bool-subtract":
      return "subtract";
    case "bool-intersect":
      return "intersect";
    case "bool-xor":
      return "xor";
    default:
      return null;
  }
}

const BOOLEAN_NAMES: Record<BooleanOp, MessageKey> = {
  union: "surface.boolName.union",
  subtract: "surface.boolName.subtract",
  intersect: "surface.boolName.intersect",
  xor: "surface.boolName.xor",
};

/** A path the engine cannot fill: it is marked open, has an open region, or its curves do not close. */
function isOpenPath(node: Node): boolean {
  const surface = node.surface;
  // An icon is painted as its set draws it; the engine takes what it paints.
  if (!surface || surface.drawing_box) return false;
  if (surface.path_open || surface.network?.regions.some((region) => region.open)) return true;
  const curves = surface.curves;
  if (!curves || curves.length === 0) return false;
  const first = curves[0]!.p0;
  const last = curves[curves.length - 1]!.p1;
  return Math.hypot(first.x - last.x, first.y - last.y) > 1e-6;
}

/**
 * Why a layer cannot be a boolean argument or a mask, or null. The engine combines the pixels a
 * source paints, so a source that paints no area would be ignored without a word.
 */
export function unsupportedSourceReason(node: Node): MessageKey | null {
  if (!node.visible) return "surface.cmd.sourceHidden";
  if (node.kind === "image") return "surface.cmd.sourceImage";
  if (isOpenPath(node)) return "surface.cmd.sourceOpenPath";
  const drawsItself = node.kind === "text" || node.kind === "instance" || node.children.length > 0;
  const fills = node.surface?.fills;
  const filled = fills && fills.length > 0 ? fills.some((fill) => fill.visible) : node.paint.kind !== "none";
  return drawsItself || filled ? null : "surface.cmd.sourceNoFill";
}

/** The parts of a boolean shape, back to front: those of the one selected group or frame, or the selected layers. */
function booleanParts(document: Document, pageId: string, nodes: readonly Node[]): Node[] | null {
  const page = document.manifest.pages.find((item) => item.id.value === pageId)!;
  const all = byId(page.nodes);
  const [only] = nodes;
  if (nodes.length === 1 && only) {
    if (only.kind !== "frame" && only.kind !== "group") return null;
    const children = only.children.flatMap(({ value }) => all.get(value) ?? []);
    return children.length >= 2 ? children : null;
  }
  const tops = new Set(topmostIds(page, nodes.map((node) => node.id.value)));
  // A layer and one inside it are not two shapes side by side.
  if (tops.size !== nodes.length) return null;
  return paintOrder(page).filter((id) => tops.has(id)).map((id) => all.get(id)!);
}

/** The fill of a layer as fills of a surface; null when it has none that can be taken over. */
function fillsOf(document: Document, node: Node): FillLayer[] | null {
  const fills = node.surface?.fills;
  if (fills && fills.length > 0) return structuredClone(fills);
  const paint = resolveNodePaint(document, node, effectiveArtworkTheme(document));
  if (paint.kind !== "solid" || paint.a === 0) return null;
  const { r, g, b, a } = paint;
  return [{ ...newSolidFill([]), paint: { kind: "solid", color: { r, g, b, a } } }];
}

/** Reason key per action, or null when the action can run on this selection. */
export function selectionSurfaceAvailability(
  document: Document,
  pageId: string,
  selection: readonly string[],
): SelectionSurfaceAvailability {
  const { nodes, missing } = selectedNodes(document, pageId, selection);
  const none = (key: MessageKey): SelectionSurfaceAvailability => ({
    "mask-make": key,
    "mask-make-vector": key,
    "mask-release": key,
    "bool-union": key,
    "bool-subtract": key,
    "bool-intersect": key,
    "bool-xor": key,
    "bool-release": key,
    "path-join": key,
    "outline-stroke": key,
    flatten: key,
  });
  if (selection.length === 0) return none("surface.cmd.noSelection");
  if (missing || nodes.length === 0) return none("surface.cmd.noSelection");
  if (blocked(document, pageId, nodes)) return none("surface.cmd.locked");
  const single = nodes.length === 1 ? nodes[0]! : null;
  const parts = booleanParts(document, pageId, nodes);
  const booleanReason: MessageKey | null = parts
    ? (parts.map(unsupportedSourceReason).find((reason) => reason !== null) ?? null)
    : "surface.cmd.needBooleanGroup";
  const maskReason: MessageKey | null =
    nodes.length >= 2 ? unsupportedSourceReason(nodes[nodes.length - 1]!) : "surface.cmd.needTwo";
  return {
    "mask-make": maskReason,
    "mask-make-vector": maskReason,
    "mask-release": nodes.some((node) => node.surface?.mask) ? null : "surface.cmd.noMask",
    "bool-union": booleanReason,
    "bool-subtract": booleanReason,
    "bool-intersect": booleanReason,
    "bool-xor": booleanReason,
    "bool-release": single?.surface?.boolean ? null : "surface.cmd.noBoolean",
    "path-join": pathJoinReason(nodes),
    "outline-stroke": outlineStrokeReason(nodes),
    flatten: flattenReason(nodes),
  };
}

/**
 * Build one batch for a selection action. Surfaces are validated against a working copy,
 * so a rejection (ancestor mask, missing argument) returns the core message and no batch.
 */
export function buildSelectionSurfaceCommand(
  document: Document,
  pageId: string,
  selection: readonly string[],
  id: SelectionSurfaceActionId,
  sceneNodes: readonly SceneBox[] | null = null,
): SelectionSurfaceBuild {
  const availability = selectionSurfaceAvailability(document, pageId, selection);
  const reason = availability[id];
  if (reason) return { ok: false, message: reason, reasonKey: reason };
  const { nodes } = selectedNodes(document, pageId, selection);
  if (id === "path-join") return buildPathJoin(document, nodes, sceneNodes);
  const edits: Array<{ node: Node; surface: NodeSurface | null }> = [];
  const operations: Operation[] = [];
  let working = structuredClone(document);
  let made: string[] | undefined;

  if (id === "mask-make" || id === "mask-make-vector") {
    const kind = id === "mask-make-vector" ? "vector" : "alpha";
    const maskNode = nodes[nodes.length - 1]!;
    for (const node of nodes.slice(0, -1)) {
      const surface = cloneSurface(node.surface);
      surface.mask = { kind, mask_id: maskNode.id.value };
      edits.push({ node, surface });
    }
  } else if (id === "mask-release") {
    for (const node of nodes) {
      if (!node.surface?.mask) continue;
      const surface = cloneSurface(node.surface);
      surface.mask = null;
      edits.push({ node, surface });
    }
  } else if (id === "bool-release") {
    const node = nodes[0]!;
    const surface = cloneSurface(node.surface);
    surface.boolean = null;
    // The fill of a group is the colour of its boolean shape; without one it would be a box over its layers.
    if (node.kind === "group") delete surface.fills;
    edits.push({ node, surface });
  } else {
    const op = booleanOpOf(id)!;
    const parts = booleanParts(document, pageId, nodes)!;
    let node = nodes[0]!;
    if (nodes.length > 1) {
      // Several shapes get a group of their own, in the same step.
      const grouped = groupSelectionCommand({ document, pageId, selection, sceneNodes });
      if (!grouped.ok) return { ok: false, message: grouped.message };
      made = grouped.selection;
      const name = translateNow(BOOLEAN_NAMES[op]);
      operations.push(...grouped.batch.operations.map((operation) => (operation.kind === "CreateNode" ? { ...operation, node: { ...operation.node, name } } : operation)));
      working = structuredClone(previewDocument(document, pageId, operations)!);
      node = working.manifest.pages.flatMap((page) => page.nodes).find((item) => item.id.value === made![0])!;
    }
    const surface = cloneSurface(node.surface);
    surface.boolean = { op, argument_ids: parts.map((part) => part.id.value) };
    if (node.kind === "group" && !surface.fills?.length) {
      // One shape has one colour: that of the shape that is cut, otherwise that of the one on top.
      const fills = fillsOf(document, op === "subtract" ? parts[0]! : parts[parts.length - 1]!);
      if (fills) surface.fills = fills;
    }
    edits.push({ node, surface });
  }

  // Validate each edit on a working copy so later edits see earlier ones.
  for (const edit of edits) {
    const normalized = normalizedSurface(edit.surface) ?? null;
    const built = setNodeSurfaceCommand(working, { value: edit.node.id.value }, normalized);
    if (!built.ok) return { ok: false, message: built.message };
    operations.push(...built.batch.operations);
    const target = working.manifest.pages
      .flatMap((page) => page.nodes)
      .find((item) => item.id.value === edit.node.id.value);
    if (target) {
      if (normalized == null) delete target.surface;
      else target.surface = normalized;
    }
  }
  return {
    ok: true,
    batch: { expected_revision: document.manifest.revision, operations },
    ...(made ? { selection: made } : {}),
  };
}
