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
import { getLocaleSnapshot, translateNow, type MessageKey } from "../i18n/index.ts";
import { layerWord } from "../i18n/shownName.ts";
import { splitChangeable, withLeftOut } from "./changeable.ts";
import { shownPage } from "./drawnRange.ts";
import { describeSelectionBlock, selectionBlock, topmostIds } from "./selection.ts";
import { lineOf, otherGaps, spaceOut, tidyUp, type TidyBox } from "./tidy.ts";
import { turnPoint, turnedBounds } from "./turnedBox.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

export type ArrangeAction =
  /** `to`: one layer of the selection that stays, and the others are aligned to it. */
  | { kind: "align"; mode: AlignMode; to?: string }
  | { kind: "distribute"; axis: DistributeAxis }
  /** Even rows and columns, or one gap along a row or column (tidy.ts). */
  | { kind: "tidy" }
  | { kind: "space"; gap: number }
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
  if (isAnchored(byId.get(node.id.value) ?? node)) return fail("arrange.anchored", { name: node.name });
  const parent = byId.get(node.parent_id.value);
  if (parent && parent.layout.kind !== "none") return fail("arrange.autoLayout", { name: node.name, parent: parent.name });
  return null;
}

/** True when two neighbors of a row or column lie on each other. */
function overlaps(boxes: readonly TidyBox[], axis: "x" | "y"): boolean {
  const size = axis === "x" ? "width" : "height";
  const line = [...boxes].sort((a, b) => a[axis] - b[axis]);
  return line.some((box, index) => index > 0 && box[axis] < line[index - 1]![axis] + line[index - 1]![size] - 1e-3);
}

export function buildArrange(input: {
  document: Document;
  pageId: string;
  selection: readonly string[];
  sceneNodes: readonly SceneBox[] | null;
  action: ArrangeAction;
  /** Positions on whole px (pixel snapping is on). */
  whole?: boolean;
}): ArrangeResult {
  const { document, pageId, action } = input;
  const page = document.manifest.pages.find((item) => item.id.value === pageId);
  if (!page) return fail("arrange.noSelection");
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  // What a layer is now (hidden, pinned, in a layout) is what the canvas shows; what is written starts from the base.
  const shown = shownPage(document, page, input.sceneNodes);
  const shownById = new Map(shown.nodes.map((node) => [node.id.value, node]));
  const chosen = topmostIds(page, input.selection).filter((id) => byId.has(id));
  if (chosen.length === 0) return fail("arrange.noSelection");
  const reference = action.kind === "align" && action.to && chosen.length > 1 && chosen.includes(action.to) ? byId.get(action.to) : undefined;
  // Around a locked layer these make room, or keep one gap to it, so they get every chosen layer and say what stayed.
  const partly = action.kind === "tidy" || action.kind === "space" || reference !== undefined;
  // V5-F11: for the others locked and hidden layers stay, the rest changes, and the message counts them.
  const { ids, leftOut } = partly ? { ids: chosen, leftOut: [] } : splitChangeable(shown, chosen);
  const nodes = ids.map((id) => byId.get(id)!);
  if (nodes.length === 0) {
    const block = selectionBlock(shown, chosen[0]!);
    if (!block.ok) return { ok: false, message: describeSelectionBlock(page, chosen[0]!, block.reason) };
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
    message: withLeftOut(getLocaleSnapshot(), message, leftOut.length),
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
  // Straight after a project is opened the engine is still on its way, and no layer has a place yet.
  if (!input.sceneNodes) return fail("arrange.notReady");
  const scene = new Map(input.sceneNodes.map((box) => [box.id, box]));
  /** Writes where each layer now covers the page, as moves of its own geometry. */
  const moveTo = (from: readonly BoundsItem[], to: ReadonlyMap<string, { x: number; y: number }>) => {
    for (const item of from) {
      const place = to.get(item.id);
      if (!place) continue;
      const node = byId.get(item.id)!;
      const move = { x: place.x - item.bounds.x, y: place.y - item.bounds.y };
      // The authored position counts along the sides of the parent, which may be turned on the page.
      const turn = (node.parent_id && scene.get(node.parent_id.value)?.rotation) || 0;
      const { x: dx, y: dy } = turnPoint(move, { x: 0, y: 0 }, -turn);
      if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) continue;
      update(node, { x: round(node.geometry.x + dx, 4), y: round(node.geometry.y + dy, 4) });
    }
  };

  if (partly) {
    const items: BoundsItem[] = [];
    const stays = new Set<string>();
    let laidOut = 0;
    let locked = 0;
    let hidden = 0;
    for (const node of nodes) {
      const id = node.id.value;
      const box = scene.get(id);
      const block = selectionBlock(shown, id);
      // A hidden layer is not on the canvas: it is left out and said as hidden, not as locked.
      if (node !== reference && !block.ok && block.reason.startsWith("hidden")) hidden += 1;
      else if (node !== reference && positionBlock(shownById, node)) laidOut += 1;
      else if (box) {
        items.push({ id, bounds: turnedBounds(box) });
        if (node !== reference && !block.ok) {
          stays.add(id);
          locked += 1;
        }
      } else return fail("arrange.notDrawn", { name: node.name });
    }
    const moving = items.filter((item) => !stays.has(item.id) && item.id !== reference?.id.value);
    const notes = () => [
      locked > 0 ? translateNow("arrange.lockedStayed", { count: locked }) : "",
      hidden > 0 ? translateNow("arrange.hiddenStayed", { count: hidden }) : "",
      laidOut > 0 ? translateNow("arrange.layoutLeftOut", { count: laidOut }) : "",
    ];
    const said = (first: string, ...more: string[]) => done([first, ...notes(), ...more].filter(Boolean).join(" "));
    const boxes = items.map((item) => ({ id: item.id, ...item.bounds }));
    const whole = Boolean(input.whole);
    if (reference) {
      const target = items.find((item) => item.id === reference.id.value)!.bounds;
      const aligned = alignBounds(moving, (action as { mode: AlignMode }).mode, target);
      moveTo(moving, new Map(aligned.map((item) => [item.id, item.bounds])));
      return said(translateNow("arrange.alignedTo", { name: reference.name, count: operations.length }));
    }
    // Each parent's layers are arranged among themselves, so that none leaves its frame.
    const parentOf = (id: string) => byId.get(id)!.parent_id?.value ?? null;
    const groups = new Map<string | null, TidyBox[]>();
    for (const box of boxes) {
      const group = groups.get(parentOf(box.id));
      if (group) group.push(box);
      else groups.set(parentOf(box.id), [box]);
    }
    // Locked layers beside them are in the way whether or not they are chosen; a locked one usually cannot be.
    const lockedBeside = (parent: string | null) => page.nodes.flatMap((node) => {
      const box = node.locked && node.visible && (node.parent_id?.value ?? null) === parent ? scene.get(node.id.value) : undefined;
      return box ? [{ id: node.id.value, ...turnedBounds(box) }] : [];
    });
    const places = new Map<string, { x: number; y: number }>();
    const free = (group: readonly TidyBox[]) => group.filter((box) => !stays.has(box.id));

    if (action.kind === "tidy") {
      const worked = [...groups].filter(([, group]) => free(group).length > 1);
      if (worked.length === 0) return fail("arrange.needTwoFree");
      let [rows, columns] = [0, 0];
      for (const [parent, group] of worked) {
        const tidied = tidyUp(free(group), whole, lockedBeside(parent));
        for (const [id, place] of tidied.places) places.set(id, place);
        [rows, columns] = [tidied.rows, tidied.columns];
      }
      moveTo(moving, places);
      return said(worked.length === 1
        ? translateNow("arrange.tidied", { rows, columns, count: operations.length })
        : translateNow("arrange.tidiedEach", { count: operations.length }));
    }
    const asked = (action as { gap: number }).gap;
    if (!Number.isFinite(asked)) return fail("arrange.badGap");
    const gap = whole ? Math.round(asked) : asked;
    const worked = [...groups].filter(([, group]) => group.length > 1 && free(group).length > 0);
    if (worked.length === 0) return fail("arrange.needTwoFree");
    const name = (id: string) => layerWord(byId.get(id)!.name);
    const others: string[] = [];
    let overlapped = false;
    for (const [parent, group] of worked) {
      const line = lineOf(group);
      if (!line) return fail("arrange.notLine");
      const spaced = spaceOut(group, line.axis, gap, whole, stays, lockedBeside(parent));
      const after = group.map((box) => ({ ...box, ...spaced.get(box.id) }));
      overlapped ||= gap >= 0 && overlaps(group, line.axis) && !overlaps(after, line.axis);
      others.push(...otherGaps(after, line.axis, gap, whole).map(([a, b]) => `${name(a.id)} – ${name(b.id)}`));
      for (const [id, place] of spaced) places.set(id, place);
    }
    moveTo(moving, places);
    return said(
      translateNow("arrange.spaced", { gap, count: operations.length }),
      overlapped ? translateNow("arrange.separated") : "",
      others.length > 0 ? translateNow("arrange.gapInTheWay", { pairs: others.slice(0, 3).join(", ") + (others.length > 3 ? ", …" : "") }) : "",
    );
  }

  const items: BoundsItem[] = [];
  for (const node of nodes) {
    const blocked = positionBlock(shownById, node);
    if (blocked) return blocked;
    const box = scene.get(node.id.value);
    if (!box) return fail("arrange.notDrawn", { name: node.name });
    items.push({ id: node.id.value, bounds: turnedBounds(box) });
  }

  let arranged: BoundsItem[];
  if (action.kind === "distribute") {
    arranged = distributeBounds(items, action.axis, "spacing");
  } else {
    // A layer that stays still gives the selection its edge.
    const held = leftOut.flatMap((id) => (scene.has(id) ? [turnedBounds(scene.get(id)!)] : []));
    let reference = unionBounds([...items.map((item) => item.bounds), ...held]);
    if (chosen.length === 1) {
      // One layer aligns inside its parent; a root layer has nothing to align to.
      const parentId = nodes[0]!.parent_id?.value;
      const parentBox = parentId ? scene.get(parentId) : undefined;
      if (!parentBox) return fail("arrange.needTwo");
      reference = turnedBounds(parentBox);
    }
    arranged = alignBounds(items, action.mode, reference);
  }

  moveTo(items, new Map(arranged.map((item) => [item.id, item.bounds])));
  return done(
    translateNow(action.kind === "align" ? "arrange.aligned" : "arrange.distributed", { count: operations.length }),
  );
}
