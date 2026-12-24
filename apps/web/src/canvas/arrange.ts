/**
 * M6-10.04: align, distribute and rotate the selection. Positions are compared in page coordinates
 * (the area each of the engine's scene boxes covers once turned) and written back as deltas to the
 * parent-relative authored geometry. Every action is one batch.
 */
import { isAnchored, type Document, type Node, type Operation } from "@layouthero/core";
import {
  alignBounds,
  distributeBounds,
  unionBounds,
  type AlignMode,
  type BoundsItem,
  type DistributeAxis,
} from "@layouthero/renderer";
import { translateNow, type MessageKey } from "../i18n/index.ts";
import { describeSelectionBlock, selectionBlock, topmostIds } from "./selection.ts";
import { turnPoint, turnedBounds } from "./turnedBox.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

export type ArrangeAction =
  | { kind: "align"; mode: AlignMode }
  | { kind: "distribute"; axis: DistributeAxis }
  | { kind: "rotate"; degrees: number };

export type ArrangeResult =
  | { ok: true; batch: CanvasBatch; message: string }
  | { ok: false; message: string };

const fail = (key: MessageKey, params?: Record<string, string | number>): ArrangeResult => ({
  ok: false,
  message: translateNow(key, params),
});

const round = (value: number, decimals: number): number => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

/** Degrees in (-180, 180]; decimal noise removed so opposite steps return the same number. */
export function normalizeRotation(degrees: number): number {
  let value = round(degrees % 360, 9);
  if (value > 180) value -= 360;
  else if (value <= -180) value += 360;
  return round(value, 9) + 0;
}

function positionBlock(byId: ReadonlyMap<string, Node>, node: Node): ArrangeResult | null {
  if (!node.parent_id) return null;
  if (isAnchored(node)) return fail("arrange.anchored", { name: node.name });
  const parent = byId.get(node.parent_id.value);
  if (parent && parent.layout.kind !== "none") return fail("arrange.autoLayout", { name: node.name, parent: parent.name });
  return null;
}

export function buildArrange(input: {
  document: Document;
  pageId: string;
  selection: readonly string[];
  sceneNodes: readonly SceneBox[] | null;
  action: ArrangeAction;
}): ArrangeResult {
  const { document, pageId, action } = input;
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  if (!page) return fail("arrange.noSelection");
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const nodes = topmostIds(page, input.selection)
    .map((id) => byId.get(id))
    .filter((node): node is Node => node !== undefined);
  if (nodes.length === 0) return fail("arrange.noSelection");
  for (const node of nodes) {
    const block = selectionBlock(page, node.id.value);
    if (!block.ok) return { ok: false, message: describeSelectionBlock(page, node.id.value, block.reason) };
  }

  const operations: Operation[] = [];
  const update = (node: Node, patch: Partial<Node["geometry"]>) =>
    operations.push({
      kind: "UpdateNode",
      id: { value: node.id.value },
      patch: { geometry: { ...node.geometry, ...patch } },
    });
  const done = (message: string): ArrangeResult => ({
    ok: true,
    batch: { expected_revision: document.manifest.revision, operations },
    message,
  });

  if (action.kind === "rotate") {
    if (!Number.isFinite(action.degrees)) return fail("arrange.badAngle");
    for (const node of nodes) {
      const next = normalizeRotation(node.geometry.rotation + action.degrees);
      if (next === node.geometry.rotation) continue;
      update(node, { rotation: next });
    }
    return done(translateNow("arrange.rotated", { count: operations.length, degrees: action.degrees }));
  }

  if (action.kind === "distribute" && nodes.length < 3) return fail("arrange.needThree");
  const scene = new Map((input.sceneNodes ?? []).map((box) => [box.id, box]));
  const items: BoundsItem[] = [];
  for (const node of nodes) {
    const blocked = positionBlock(byId, node);
    if (blocked) return blocked;
    const box = scene.get(node.id.value);
    if (!box) return fail("arrange.notDrawn", { name: node.name });
    items.push({ id: node.id.value, bounds: turnedBounds(box) });
  }

  let arranged: BoundsItem[];
  if (action.kind === "distribute") {
    arranged = distributeBounds(items, action.axis, "spacing");
  } else {
    let reference = unionBounds(items.map((item) => item.bounds));
    if (nodes.length === 1) {
      // One layer aligns inside its parent; a root layer has nothing to align to.
      const parentId = nodes[0]!.parent_id?.value;
      const parentBox = parentId ? scene.get(parentId) : undefined;
      if (!parentBox) return fail("arrange.needTwo");
      reference = turnedBounds(parentBox);
    }
    arranged = alignBounds(items, action.mode, reference);
  }

  arranged.forEach((item, index) => {
    const node = byId.get(item.id)!;
    const move = { x: item.bounds.x - items[index]!.bounds.x, y: item.bounds.y - items[index]!.bounds.y };
    // The authored position counts along the sides of the parent, which may be turned on the page.
    const turn = (node.parent_id && scene.get(node.parent_id.value)?.rotation) || 0;
    const { x: dx, y: dy } = turnPoint(move, { x: 0, y: 0 }, -turn);
    if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) return;
    update(node, { x: round(node.geometry.x + dx, 4), y: round(node.geometry.y + dy, 4) });
  });
  return done(
    translateNow(action.kind === "align" ? "arrange.aligned" : "arrange.distributed", { count: operations.length }),
  );
}
