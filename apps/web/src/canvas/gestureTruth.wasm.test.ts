/**
 * @vitest-environment node
 *
 * A gesture does exactly what the person asked: the layer ends where and as large as asked, everything else
 * stays, and one undo gives back the document before. Each case runs the function the canvas or the inspector
 * calls (never operations written by hand), applies its batch to both cores (the plain `DocumentStore` and the
 * following store, both with the raw operations), sends it through `F.send` as `routes/Design.tsx` does, reads
 * the boxes from the engine, and checks one undo. A refusal the editor intends is written down as the
 * expected answer, with the line that says it.
 *
 * Omitted gestures, and why: flip and match size have no function outside a component (no `flip` or
 * match-size command exists in `apps/web/src/canvas` or `packages/core`), so there is nothing to call.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  canonicalJson,
  documentForRange,
  DocumentStore,
  createFollowingStore,
  fromJson,
  parseId,
  toJson,
  validateStrict,
  type Document,
  type Node,
  type Operation,
} from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import * as F from "./lookTruth.fixture.ts";
import { buildArrange } from "./arrange.ts";
import { autoLayoutCommand } from "./autoLayout.ts";
import { retargetBatch } from "./widthRetarget.ts";
import { nudgeLayers } from "./nudge.ts";
import { canvasEdits } from "./drawnRange.ts";
import { limitsOf, resizeLayers } from "./keyResize.ts";
import { releasePercent } from "./percentByHand.ts";
import { computeResizedRect, heldAtLimits, resizeTurnedRect } from "./resizeRect.ts";
import { resizeOperations, scaledRect, turnOperations, turnedRect } from "./scaleLayers.ts";
import { turnPoint, turnedBounds } from "./turnedBox.ts";
import { handleAt } from "./resizeHandles.ts";
import { fixedSide, geometryFieldBlockReason, moveNodeOrderCommand, typedPinnedOperations, updateNodeCommand, updateNodesGeometryCommand } from "./nodeCommand.ts";
import { shownGeometry } from "./shownGeometry.ts";
import { dropCommand } from "./dropCommand.ts";
import { dropFinder } from "./dropTarget.ts";
import { groupSelectionCommand, keyboardReparentCommand, reparentCommand, ungroupSelectionCommand } from "./hierarchyCommand.ts";
import { createComponentFromNodeCommand } from "./componentCommand.ts";
import type { SceneBox } from "./types.ts";

const TOL = 0.05;
const PAGE = "pg";

function canonical(document: Document): string {
  const wire = JSON.parse(toJson(document)) as { manifest: Record<string, unknown> };
  delete wire.manifest.revision;
  delete wire.manifest.created_at;
  delete wire.manifest.updated_at;
  return canonicalJson(wire);
}

const close = (got: number, want: number): boolean => Math.abs(got - want) <= TOL;
const boxOf = (boxes: readonly SceneBox[], id: string): SceneBox => boxes.find((box) => box.id === id)!;

interface Built {
  name: string;
  document: Document;
  targets: string[];
  selection: string[];
  watch: string;
  parentLayout: string;
  rootTarget?: boolean;
  singleChild?: boolean;
}

const attempt = (store: DocumentStore, ...operations: Operation[]): void => {
  const result = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations });
  if (!result.ok) throw new Error(`${operations.map((op) => op.kind).join("+")}: ${result.error.message}`);
};

const add = (store: DocumentStore, node: Node, pageId = PAGE): void =>
  attempt(store, { kind: "CreateNode", node, ...(node.parent_id ? {} : { page_id: parseId(pageId) }) });

const rect = (id: string, parent: string | null, at: [number, number, number, number], over: Record<string, unknown> = {}): Node =>
  F.leaf(id, "rect", parent, at, over);

const frame = (id: string, parent: string | null, at: [number, number, number, number], over: Record<string, unknown> = {}): Node =>
  F.leaf(id, "frame", parent, at, { layout: { kind: "none" }, ...over });

const PAD = { top: 10, right: 10, bottom: 10, left: 10 };
const rowLayout = { kind: "row", gap: 10, padding: PAD, align: "start" } as const;
const columnLayout = { kind: "column", gap: 10, padding: PAD, align: "start" } as const;
const wrapLayout = { kind: "wrap", gap: 10, row_gap: 10, padding: PAD, align: "start" } as const;
const gridLayout = { kind: "grid", columns: 3, gap: 10, row_gap: 10, padding: PAD, align: "start" } as const;

/** Three children of one parent, the first the target; the second and third are the siblings. */
const trio = (store: DocumentStore, parent: string | null, positions: Array<[number, number, number, number]>, targetOver: Record<string, unknown> = {}): void => {
  add(store, rect("target", parent, positions[0]!, targetOver));
  add(store, rect("sib1", parent, positions[1]!));
  add(store, rect("sib2", parent, positions[2]!));
};

const fresh = (): DocumentStore => F.storeOf(F.emptyDocument());

function makeComponent(store: DocumentStore, source: string): string {
  const made = createComponentFromNodeCommand({ document: store.getDocument() as Document, pageId: PAGE, sourceNodeId: source, name: "Made" });
  if (!made.ok) throw new Error(`component: ${made.message}`);
  attempt(store, ...made.batch.operations);
  return made.componentId!;
}

const PLACES: Array<{ name: string; build: () => Built }> = [
  {
    name: "free on the page",
    build() {
      const store = fresh();
      trio(store, null, [[40, 40, 40, 24], [120, 40, 40, 24], [230, 40, 40, 24]]);
      add(store, rect("watch", null, [40, 140, 40, 24]));
      return { document: store.getDocument() as Document, targets: ["target"], selection: ["target", "sib1", "sib2"], watch: "watch", parentLayout: "none", rootTarget: true };
    },
  },
  {
    name: "in a free frame",
    build() {
      const store = fresh();
      add(store, frame("parent", null, [0, 0, 300, 120]));
      trio(store, "parent", [[10, 10, 40, 24], [70, 10, 40, 24], [140, 10, 40, 24]]);
      add(store, rect("watch", null, [400, 40, 40, 24]));
      return { document: store.getDocument() as Document, targets: ["target"], selection: ["target", "sib1", "sib2"], watch: "watch", parentLayout: "none" };
    },
  },
  {
    name: "in a row",
    build() {
      const store = fresh();
      add(store, frame("parent", null, [0, 0, 300, 80], { layout: rowLayout }));
      trio(store, "parent", [[0, 0, 40, 24], [0, 0, 40, 24], [0, 0, 40, 24]]);
      add(store, rect("watch", null, [400, 40, 40, 24]));
      return { document: store.getDocument() as Document, targets: ["target"], selection: ["target", "sib1", "sib2"], watch: "watch", parentLayout: "row" };
    },
  },
  {
    name: "in a column",
    build() {
      const store = fresh();
      add(store, frame("parent", null, [0, 0, 120, 300], { layout: columnLayout }));
      trio(store, "parent", [[0, 0, 40, 24], [0, 0, 40, 24], [0, 0, 40, 24]]);
      add(store, rect("watch", null, [200, 40, 40, 24]));
      return { document: store.getDocument() as Document, targets: ["target"], selection: ["target", "sib1", "sib2"], watch: "watch", parentLayout: "column" };
    },
  },
  {
    name: "in a wrap",
    build() {
      const store = fresh();
      add(store, frame("parent", null, [0, 0, 200, 120], { layout: wrapLayout }));
      trio(store, "parent", [[0, 0, 40, 24], [0, 0, 40, 24], [0, 0, 40, 24]]);
      add(store, rect("watch", null, [300, 40, 40, 24]));
      return { document: store.getDocument() as Document, targets: ["target"], selection: ["target", "sib1", "sib2"], watch: "watch", parentLayout: "wrap" };
    },
  },
  {
    name: "in a grid with equal columns",
    build() {
      const store = fresh();
      add(store, frame("parent", null, [0, 0, 300, 120], { layout: gridLayout }));
      trio(store, "parent", [[0, 0, 40, 24], [0, 0, 40, 24], [0, 0, 40, 24]]);
      add(store, rect("watch", null, [400, 40, 40, 24]));
      return { document: store.getDocument() as Document, targets: ["target"], selection: ["target", "sib1", "sib2"], watch: "watch", parentLayout: "grid" };
    },
  },
  {
    name: "in a grid with own tracks and a cell",
    build() {
      const store = fresh();
      add(store, frame("parent", null, [0, 0, 300, 120], {
        layout: { ...gridLayout, column_tracks: [{ kind: "px", value: 60 }, { kind: "px", value: 40 }, { kind: "fr", value: 1 }] },
      }));
      trio(store, "parent", [[0, 0, 40, 24], [0, 0, 40, 24], [0, 0, 40, 24]]);
      attempt(store, { kind: "SetGridCell", id: parseId("target"), grid_cell: { column: 2, row: 1 } });
      add(store, rect("watch", null, [400, 40, 40, 24]));
      return { document: store.getDocument() as Document, targets: ["target"], selection: ["target", "sib1", "sib2"], watch: "watch", parentLayout: "grid" };
    },
  },
  ...(["start", "end", "center"] as const).map((kind) => ({
    name: `pinned ${kind}`,
    build() {
      const store = fresh();
      add(store, frame("parent", null, [0, 0, 200, 140]));
      const anchor = kind === "center" ? { kind, offset: 0 } : { kind, offset: 10 };
      trio(store, "parent", [[0, 0, 40, 24], [70, 10, 40, 24], [140, 10, 40, 24]], { placement: { x: anchor, y: anchor } });
      add(store, rect("watch", null, [300, 40, 40, 24]));
      return { document: store.getDocument() as Document, targets: ["target"], selection: ["target", "sib1", "sib2"], watch: "watch", parentLayout: "none" };
    },
  })),
  {
    name: "pinned stretch on x",
    build() {
      const store = fresh();
      add(store, frame("parent", null, [0, 0, 200, 140]));
      trio(store, "parent", [[0, 0, 40, 24], [70, 10, 40, 24], [140, 10, 40, 24]], {
        placement: { x: { kind: "stretch", start: 10, end: 10 }, y: { kind: "start", offset: 10 } }, size_mode: ["fill", "fixed"] },
      );
      add(store, rect("watch", null, [300, 40, 40, 24]));
      return { document: store.getDocument() as Document, targets: ["target"], selection: ["target", "sib1", "sib2"], watch: "watch", parentLayout: "none" };
    },
  },
  {
    name: "pinned stretch on y",
    build() {
      const store = fresh();
      add(store, frame("parent", null, [0, 0, 200, 140]));
      trio(store, "parent", [[0, 0, 40, 24], [70, 10, 40, 24], [140, 10, 40, 24]], {
        placement: { x: { kind: "start", offset: 10 }, y: { kind: "stretch", start: 10, end: 10 } }, size_mode: ["fixed", "fill"] },
      );
      add(store, rect("watch", null, [300, 40, 40, 24]));
      return { document: store.getDocument() as Document, targets: ["target"], selection: ["target", "sib1", "sib2"], watch: "watch", parentLayout: "none" };
    },
  },
  {
    name: "size in percent",
    build() {
      const store = fresh();
      add(store, frame("parent", null, [0, 0, 200, 140]));
      trio(store, "parent", [[10, 10, 40, 24], [70, 10, 40, 24], [140, 10, 40, 24]], { size_rel: { width: { percent: 50, of: "parent" } } });
      add(store, rect("watch", null, [300, 40, 40, 24]));
      return { document: store.getDocument() as Document, targets: ["target"], selection: ["target", "sib1", "sib2"], watch: "watch", parentLayout: "none" };
    },
  },
  {
    name: "hug",
    build() {
      const store = fresh();
      add(store, frame("target", null, [40, 40, 110, 44], { layout: rowLayout, size_mode: ["hug", "hug"] }));
      add(store, rect("inner1", "target", [10, 10, 40, 24]));
      add(store, rect("inner2", "target", [60, 10, 40, 24]));
      add(store, rect("sib1", null, [200, 40, 40, 24]));
      add(store, rect("sib2", null, [310, 40, 40, 24]));
      add(store, rect("watch", null, [40, 140, 40, 24]));
      return { document: store.getDocument() as Document, targets: ["target"], selection: ["target", "sib1", "sib2"], watch: "watch", parentLayout: "none", rootTarget: true };
    },
  },
  {
    name: "fill",
    build() {
      const store = fresh();
      add(store, frame("parent", null, [0, 0, 300, 80], { layout: rowLayout }));
      trio(store, "parent", [[0, 0, 40, 24], [0, 0, 40, 24], [0, 0, 40, 24]], { size_mode: ["fill", "fixed"] });
      add(store, rect("watch", null, [400, 40, 40, 24]));
      return { document: store.getDocument() as Document, targets: ["target"], selection: ["target", "sib1", "sib2"], watch: "watch", parentLayout: "row" };
    },
  },
  {
    name: "with a smallest and largest size",
    build() {
      const store = fresh();
      add(store, frame("parent", null, [0, 0, 300, 120]));
      trio(store, "parent", [[10, 10, 40, 24], [70, 10, 40, 24], [140, 10, 40, 24]], { min: [30, 20], max: [100, 60] });
      add(store, rect("watch", null, [400, 40, 40, 24]));
      return { document: store.getDocument() as Document, targets: ["target"], selection: ["target", "sib1", "sib2"], watch: "watch", parentLayout: "none" };
    },
  },
  {
    name: "rotated by 30 degrees",
    build() {
      const store = fresh();
      add(store, frame("parent", null, [0, 0, 300, 200]));
      trio(store, "parent", [[80, 80, 40, 24], [160, 10, 40, 24], [230, 10, 40, 24]], { geometry: { x: 80, y: 80, width: 40, height: 24, rotation: 30 } });
      add(store, rect("watch", null, [400, 40, 40, 24]));
      return { document: store.getDocument() as Document, targets: ["target"], selection: ["target", "sib1", "sib2"], watch: "watch", parentLayout: "none" };
    },
  },
  {
    name: "inside a component",
    build() {
      const store = fresh();
      add(store, frame("source", null, [0, 0, 200, 120]));
      trio(store, "source", [[10, 10, 40, 24], [70, 10, 40, 24], [140, 10, 40, 24]]);
      add(store, rect("watch", null, [300, 40, 40, 24]));
      makeComponent(store, "source");
      return { document: store.getDocument() as Document, targets: ["target"], selection: ["target", "sib1", "sib2"], watch: "watch", parentLayout: "none" };
    },
  },
  {
    name: "an instance",
    build() {
      const store = fresh();
      add(store, frame("source", null, [500, 400, 120, 80]));
      add(store, rect("inner", "source", [10, 10, 40, 24]));
      const component = makeComponent(store, "source");
      attempt(store, {
        kind: "CreateInstance",
        id: parseId("target"),
        component_id: parseId(component),
        page_id: parseId(PAGE),
        geometry: { x: 40, y: 40, width: 120, height: 80, rotation: 0 },
      });
      add(store, rect("sib1", null, [200, 40, 40, 24]));
      add(store, rect("sib2", null, [310, 40, 40, 24]));
      add(store, rect("watch", null, [40, 140, 40, 24]));
      return { document: store.getDocument() as Document, targets: ["target"], selection: ["target", "sib1", "sib2"], watch: "watch", parentLayout: "none", rootTarget: true };
    },
  },
  {
    name: "in a frame that hugs it",
    build() {
      const store = fresh();
      add(store, frame("parent", null, [40, 40, 150, 60], { layout: rowLayout, size_mode: ["hug", "hug"] }));
      trio(store, "parent", [[10, 10, 40, 24], [60, 10, 40, 24], [110, 10, 40, 24]]);
      add(store, rect("watch", null, [300, 40, 40, 24]));
      return { document: store.getDocument() as Document, targets: ["target"], selection: ["target", "sib1", "sib2"], watch: "watch", parentLayout: "row" };
    },
  },
  {
    name: "two layers at once from two parents",
    build() {
      const store = fresh();
      add(store, frame("parentA", null, [0, 0, 200, 120]));
      add(store, rect("t1", "parentA", [10, 10, 40, 24]));
      add(store, frame("parentB", null, [300, 0, 200, 120]));
      add(store, rect("t2", "parentB", [10, 10, 40, 24]));
      add(store, rect("watch", null, [40, 200, 40, 24]));
      return { document: store.getDocument() as Document, targets: ["t1", "t2"], selection: ["t1", "t2"], watch: "watch", parentLayout: "none", singleChild: true };
    },
  },
];

const isLayout = (place: Built): boolean => place.parentLayout !== "none";
const isPinned = (place: Built): boolean => place.name.startsWith("pinned");
const isGrid = (place: Built): boolean => place.parentLayout === "grid";
const isCell = (place: Built): boolean => place.name.includes("cell");

interface RunResult {
  /** The document the batch applies to (drop-into adds its frame first). */
  base: Document;
  operations: Operation[];
}

interface Gesture {
  name: string;
  /** Null when the editor refuses. */
  run: (renderer: RustRenderer, built: Built) => RunResult | null;
  /** The refusal the editor intends for this place, with the line that says it; null when it must accept. */
  refusal: (built: Built) => string | null;
  /** Box problems, checked last. */
  check: (built: Built, before: SceneBox[], after: SceneBox[], afterDoc: Document) => string[];
}

const pageOf = (document: Document) => F.pageOf(document, PAGE);
const nodeOf = (document: Document, id: string) => pageOf(document).nodes.find((node) => node.id.value === id)!;
const expectBox = (problems: string[], label: string, got: SceneBox, want: Partial<SceneBox>): void => {
  for (const [key, value] of Object.entries(want)) {
    const actual = (got as unknown as Record<string, number>)[key]!;
    if (!close(actual, value as number)) problems.push(`${label}: ${key} ${actual}, asked ${value}`);
  }
};

const drag = (built: Built, dx: number, dy: number, dest?: { x: number; y: number }): RunResult | null => {
  const document = built.document;
  const scene = boxesCache.get(document)!;
  const page = pageOf(document);
  const tops = built.targets;
  const finder = dropFinder(page, scene, tops);
  const first = boxOf(scene, tops[0]!);
  const start = { x: first.x + first.width / 2, y: first.y + first.height / 2 };
  const end = dest ?? { x: start.x + dx, y: start.y + dy };
  const result = dropCommand({
    document,
    pageId: PAGE,
    sceneNodes: scene,
    ids: tops,
    dx: end.x - start.x,
    dy: end.y - start.y,
    from: finder.frameAt(start.x, start.y),
    to: finder.frameAt(end.x, end.y),
    finder,
    at: end,
  });
  return result.ok ? { base: document, operations: result.batch.operations } : null;
};

/** Scene boxes per built document, computed once the renderer is open. */
const boxesCache = new Map<Document, SceneBox[]>();


/** A handle drag: the expected box is the dragged box, from the gesture alone. */
function handleGesture(handle: "nw" | "w" | "n" | "e"): Gesture {
  const point = (box: SceneBox): [number, number] =>
    handle === "nw" ? [box.x, box.y]
    : handle === "w" ? [box.x, box.y + box.height / 2]
    : handle === "n" ? [box.x + box.width / 2, box.y]
    : [box.x + box.width, box.y + box.height / 2];
  return {
    name: `resize handle ${handle} to 137 x 53`,
    run: (_renderer, built) => {
      const document = built.document;
      const scene = boxesCache.get(document)!;
      const page = pageOf(document);
      const id = built.targets[0]!;
      const initial = boxOf(scene, id);
      // A side handle exists only when the box is big enough on screen; at 0.33 px a 40 x 24 box shows corners only.
      for (const zoom of handle === "nw" ? [0.33, 3.7] : [3.7]) {
        const [px, py] = point(initial);
        const picked = handleAt(initial, zoom, px, py);
        if (picked !== handle) throw new Error(`handleAt at zoom ${zoom} picked ${picked}, not ${handle}`);
      }
      const rotation = (nodeOf(document, id).geometry.rotation % 360 + 360) % 360;
      const dx = handle === "nw" || handle === "w" ? initial.width - 137 : 137 - initial.width;
      const dy = handle === "nw" || handle === "n" ? initial.height - 53 : 0;
      const rect = rotation === 0
        ? computeResizedRect(initial, handle, dx, dy, false)
        : (() => { const d = turnPoint({ x: dx, y: dy }, { x: 0, y: 0 }, rotation); return resizeTurnedRect(initial, rotation, handle, d.x, d.y, false, false); })();
      return { base: document, operations: resizeOperations(page, scene, new Map([[id, heldAtLimits(initial, rect, rotation, limitsOf(document, nodeOf(document, id)), false)]])) };
    },
    refusal: () => null,
    check(built, before, after) {
      const problems: string[] = [];
      const id = built.targets[0]!;
      const was = boxOf(before, id);
      const now = boxOf(after, id);
      const dx = handle === "nw" || handle === "w" ? was.width - 137 : 137 - was.width;
      const dy = handle === "nw" || handle === "n" ? was.height - 53 : 0;
      const want: Partial<SceneBox> = {};
      if (handle === "nw" || handle === "w") want.width = 137;
      if (handle === "nw" || handle === "n") want.height = 53;
      if (isLayout(built) || built.name.includes("rotated")) {
        // A layout places the layer (its size is still asked); a turned box is asked by its sides.
        expectBox(problems, `resize ${handle}`, now, want);
        return problems;
      }
      if (built.name === "with a smallest and largest size") {
        // A limit holds the size, not the edge the pointer dragged.
        if (want.width !== undefined) want.width = Math.min(want.width, 100);
        if (want.height !== undefined) want.height = Math.min(want.height, 60);
        // The opposite side stays where it was.
        want.x = handle === "nw" || handle === "w" ? was.x + was.width - want.width! : was.x;
        want.y = handle === "nw" || handle === "n" ? was.y + was.height - want.height! : was.y;
        expectBox(problems, `resize ${handle} at a limit`, now, want);
        return problems;
      }
      if (handle === "nw" || handle === "w") want.x = was.x + dx;
      if (handle === "nw" || handle === "n") want.y = was.y + dy;
      if (handle === "e") want.x = was.x;
      if (handle === "w") want.y = was.y;
      if (handle === "n") want.x = was.x;
      if (handle === "e") want.y = was.y;
      expectBox(problems, `resize ${handle}`, now, want);
      return problems;
    },
  };
}


/** One typed number, as InspectorPanel.commitGeometry sends it. */
function typedGesture(field: "x" | "y" | "height", wanted: (before: SceneBox) => number): Gesture {
  return {
    name: `typed ${field}`,
    run: (_renderer, built) => {
      const document = built.document;
      const page = pageOf(document);
      const scene = boxesCache.get(document)!;
      const id = built.targets[0]!;
      const node = nodeOf(document, id);
      if (geometryFieldBlockReason(page, node, field === "height" ? "height" : field)) return null;
      const shown = shownGeometry(page, node, scene);
      const value = field === "height" ? wanted(boxOf(scene, id)) : shown[field] + (field === "x" ? 11 : 7);
      if (node.placement) return { base: document, operations: typedPinnedOperations(page, node, scene, field, () => value) };
      const built_ = updateNodeCommand({ document, pageId: PAGE, id, patch: { geometry: { ...node.geometry, [field]: value }, ...fixedSide(node, field) } });
      if (!built_.ok) return null;
      return { base: document, operations: built_.batch.operations };
    },
    refusal: (built) => {
      const node = nodeOf(built.document, built.targets[0]!);
      if ((field === "x" || field === "y") && geometryFieldBlockReason(pageOf(built.document), node, field)) return "nodeCommand.ts: geometryFieldBlockReason — a layout parent places the layer, so a typed X or Y does nothing";
      return null;
    },
    check(built, before, after) {
      const problems: string[] = [];
      const id = built.targets[0]!;
      const was = boxOf(before, id);
      const want: Partial<SceneBox> = field === "x" ? { x: was.x + 11 } : field === "y" ? { y: was.y + 7 } : { height: wanted(was) };
      expectBox(problems, `typed ${field}`, boxOf(after, id), want);
      return problems;
    },
  };
}

const GESTURES: Gesture[] = [
  {
    name: "drag by 11, 7",
    run: (_renderer, built) => drag(built, 11, 7),
    refusal: () => null,
    check(built, before, after) {
      const problems: string[] = [];
      for (const id of built.targets) {
        const was = boxOf(before, id);
        const now = boxOf(after, id);
        if (isLayout(built)) expectBox(problems, `drag ${id} in a layout`, now, { x: was.x, y: was.y, width: was.width, height: was.height });
        else expectBox(problems, `drag ${id}`, now, { x: was.x + 11, y: was.y + 7, width: was.width, height: was.height });
      }
      return problems;
    },
  },
  {
    name: "resize handle to 137 x 53",
    run: (renderer, built) => {
      const document = built.document;
      const scene = boxesCache.get(document)!;
      const page = pageOf(document);
      const id = built.targets[0]!;
      const initial = boxOf(scene, id);
      // The handle the pointer lands on, at the zooms a person can pick.
      for (const zoom of [0.33, 3.7]) {
        const picked = handleAt(initial, zoom, initial.x + initial.width, initial.y + initial.height);
        if (picked !== "se") throw new Error(`handleAt at zoom ${zoom} picked ${picked}, not se`);
      }
      const rotation = (nodeOf(document, id).geometry.rotation % 360 + 360) % 360;
      const rect = rotation === 0
        ? computeResizedRect(initial, "se", 137 - initial.width, 53 - initial.height, false)
        : (() => { const d = turnPoint({ x: 137 - initial.width, y: 53 - initial.height }, { x: 0, y: 0 }, rotation); return resizeTurnedRect(initial, rotation, "se", d.x, d.y, false, false); })();
      return { base: document, operations: resizeOperations(page, scene, new Map([[id, heldAtLimits(initial, rect, rotation, limitsOf(document, nodeOf(document, id)), false)]])) };
    },
    refusal: () => null,
    check(built, before, after) {
      const problems: string[] = [];
      const id = built.targets[0]!;
      const was = boxOf(before, id);
      const now = boxOf(after, id);
      if (built.name === "with a smallest and largest size") expectBox(problems, "resize at a limit", now, { width: 100, height: 53 });
      else expectBox(problems, "resize", now, { width: 137, height: 53 });
      // The handle in the lower right corner was dragged: the upper left one stays, whatever the layer is pinned to.
      if (!built.name.includes("rotated")) expectBox(problems, "resize keeps the top left", now, { x: was.x, y: was.y });
      return problems;
    },
  },
  handleGesture("nw"),
  handleGesture("w"),
  handleGesture("n"),
  handleGesture("e"),
  {
    name: "arrow right by 1",
    run: (_renderer, built) => {
      const result = nudgeLayers({ document: built.document, page: pageOf(built.document), selection: built.targets, dx: 1, dy: 0, locale: "en" });
      return result.batch ? { base: built.document, operations: result.batch.operations } : null;
    },
    refusal: (built) => (isLayout(built) && !isCell(built)
      ? "nudge.ts: placedByParent / isLaidOut — a layer its parent puts in place is held"
      : null),
    check(built, before, after, afterDoc) {
      const problems: string[] = [];
      if (isCell(built)) {
        const cell = nodeOf(afterDoc, built.targets[0]!).grid_cell;
        if (cell?.column !== 3) problems.push(`arrow in a grid: cell column ${cell?.column}, asked 3`);
        return problems;
      }
      for (const id of built.targets) expectBox(problems, `arrow ${id}`, boxOf(after, id), { x: boxOf(before, id).x + 1, y: boxOf(before, id).y, width: boxOf(before, id).width, height: boxOf(before, id).height });
      return problems;
    },
  },
  {
    name: "key resize by 11, 7",
    run: (_renderer, built) => {
      const result = resizeLayers({ document: built.document, page: pageOf(built.document), sceneNodes: boxesCache.get(built.document)!, selection: built.targets, dw: 11, dh: 7, locale: "en" });
      return result.batch ? { base: built.document, operations: result.batch.operations } : null;
    },
    refusal: () => null,
    check(built, before, after) {
      const problems: string[] = [];
      for (const id of built.targets) {
        const was = boxOf(before, id);
        expectBox(problems, `key resize ${id}`, boxOf(after, id), { width: was.width + 11, height: was.height + 7 });
      }
      return problems;
    },
  },
  {
    name: "typed width 137",
    run: (_renderer, built) => {
      const document = built.document;
      const id = built.targets[0]!;
      const node = nodeOf(document, id);
      // InspectorPanel.commitGeometry: one field, a typed side becomes fixed, its percent goes with it; for a layer with pins it goes into them.
      if (node.placement) return { base: document, operations: typedPinnedOperations(pageOf(document), node, boxesCache.get(document)!, "width", () => 137) };
      const built_ = updateNodeCommand({ document, pageId: PAGE, id, patch: { geometry: { ...node.geometry, width: 137 }, ...fixedSide(node, "width") } });
      if (!built_.ok) return null;
      const operations = [...built_.batch.operations];
      if (node.size_rel?.width) {
        const rest: Record<string, unknown> = {};
        if (node.size_rel.height) rest.height = node.size_rel.height;
        operations.push({ kind: "SetLayoutItem", id: parseId(id), set: { size_rel: Object.keys(rest).length ? rest : null } } as Operation);
      }
      return { base: document, operations };
    },
    refusal: () => null,
    check(built, before, after) {
      const problems: string[] = [];
      const id = built.targets[0]!;
      const was = boxOf(before, id);
      if (built.name === "with a smallest and largest size") expectBox(problems, "typed width at a limit", boxOf(after, id), { width: 100 });
      else expectBox(problems, "typed width", boxOf(after, id), { width: 137 });
      return problems;
    },
  },
  typedGesture("x", () => 0),
  typedGesture("y", () => 0),
  typedGesture("height", () => 53),
  {
    name: "typed step of 10 on two layers",
    run: (_renderer, built) => {
      const page = pageOf(built.document);
      const scene = boxesCache.get(built.document)!;
      const made = updateNodesGeometryCommand({ document: built.document, pageId: PAGE, ids: built.selection, field: "x", delta: 10, shown: (node) => shownGeometry(page, node, scene)["x"], sceneNodes: scene });
      return made.ok ? { base: built.document, operations: made.batch.operations } : null;
    },
    refusal: (built) => (isLayout(built) ? "nodeCommand.ts: geometryFieldBlockReason — a layout parent places the layer, so a typed X step does nothing" : null),
    check(built, before, after) {
      const problems: string[] = [];
      for (const id of built.selection) expectBox(problems, `typed step ${id}`, boxOf(after, id), { x: boxOf(before, id).x + 10 });
      return problems;
    },
  },
  {
    name: "two layers resized by the common corner",
    run: (_renderer, built) => {
      const document = built.document;
      const scene = boxesCache.get(document)!;
      const page = pageOf(document);
      const ids = built.selection.slice(0, 2);
      const boxes = ids.map((id) => boxOf(scene, id));
      const initial = {
        x: Math.min(...boxes.map((box) => box.x)),
        y: Math.min(...boxes.map((box) => box.y)),
        width: Math.max(...boxes.map((box) => box.x + box.width)) - Math.min(...boxes.map((box) => box.x)),
        height: Math.max(...boxes.map((box) => box.y + box.height)) - Math.min(...boxes.map((box) => box.y)),
      };
      const rect = computeResizedRect(initial, "se", 137 - initial.width, 53 - initial.height, false);
      const targets = new Map(ids.map((id) => [id, scaledRect({ ...boxOf(scene, id), rotation: boxOf(scene, id).rotation ?? 0 }, initial, rect)]));
      return { base: document, operations: resizeOperations(page, scene, targets) };
    },
    refusal: () => null,
    check(built, before, after) {
      const problems: string[] = [];
      const ids = built.selection.slice(0, 2);
      const boxes = ids.map((id) => boxOf(before, id));
      const initial = {
        x: Math.min(...boxes.map((box) => box.x)),
        y: Math.min(...boxes.map((box) => box.y)),
        width: Math.max(...boxes.map((box) => box.x + box.width)) - Math.min(...boxes.map((box) => box.x)),
        height: Math.max(...boxes.map((box) => box.y + box.height)) - Math.min(...boxes.map((box) => box.y)),
      };
      const rect = computeResizedRect(initial, "se", 137 - initial.width, 53 - initial.height, false);
      for (const id of ids) {
        const want = scaledRect({ ...boxOf(before, id), rotation: boxOf(before, id).rotation ?? 0 }, initial, rect);
        if (isLayout(built)) expectBox(problems, `two resized ${id}`, boxOf(after, id), { width: want.width, height: want.height });
        else expectBox(problems, `two resized ${id}`, boxOf(after, id), { x: want.x, y: want.y, width: want.width, height: want.height });
      }
      return problems;
    },
  },
  {
    name: "two layers turned together by 30 degrees",
    run: (_renderer, built) => {
      const document = built.document;
      const scene = boxesCache.get(document)!;
      const page = pageOf(document);
      const ids = built.selection.slice(0, 2);
      const boxes = ids.map((id) => boxOf(scene, id));
      const centre = { x: (Math.min(...boxes.map((box) => box.x)) + Math.max(...boxes.map((box) => box.x + box.width))) / 2, y: (Math.min(...boxes.map((box) => box.y)) + Math.max(...boxes.map((box) => box.y + box.height))) / 2 };
      // As CanvasViewport does: turnOperations turns the boxes it is given.
      const targets = new Map(ids.map((id) => [id, { ...boxOf(scene, id), rotation: boxOf(scene, id).rotation ?? 0 }]));
      return { base: document, operations: turnOperations(page, scene, targets, centre, 30) };
    },
    refusal: () => null,
    check(built, before, after) {
      const problems: string[] = [];
      const ids = built.selection.slice(0, 2);
      const boxes = ids.map((id) => boxOf(before, id));
      const centre = { x: (Math.min(...boxes.map((box) => box.x)) + Math.max(...boxes.map((box) => box.x + box.width))) / 2, y: (Math.min(...boxes.map((box) => box.y)) + Math.max(...boxes.map((box) => box.y + box.height))) / 2 };
      for (const id of ids) {
        const was = boxOf(before, id);
        const now = boxOf(after, id);
        const want = (((was.rotation ?? 0) + 30) % 360 + 360) % 360;
        const got = ((now.rotation ?? 0) % 360 + 360) % 360;
        if (!close(got, want)) problems.push(`two turned ${id}: rotation ${got}, asked ${want}`);
        if (isLayout(built) || nodeOf(built.document, id).placement) expectBox(problems, `two turned ${id}`, now, { x: was.x, y: was.y });
        else {
          const moved = turnPoint({ x: was.x + was.width / 2, y: was.y + was.height / 2 }, centre, 30);
          expectBox(problems, `two turned ${id}`, now, { x: moved.x - was.width / 2, y: moved.y - was.height / 2 });
        }
      }
      return problems;
    },
  },
  {
    name: "align left",
    run: (_renderer, built) => {
      const made = buildArrange({ document: built.document, pageId: PAGE, selection: built.selection, sceneNodes: boxesCache.get(built.document)!, action: { kind: "align", mode: "left" } });
      return made.ok ? { base: built.document, operations: made.batch.operations } : null;
    },
    refusal: (built) => (isLayout(built)
      ? "arrange.ts: positionBlock — a layer of an auto layout is refused"
      : isPinned(built)
        ? "arrange.ts: positionBlock — an anchored (pinned) layer is refused"
        : null),
    check(built, before, after) {
      const problems: string[] = [];
      const left = Math.min(...built.selection.map((id) => boxOf(before, id).x));
      expectBox(problems, "align left", boxOf(after, built.targets[0]!), { x: left });
      return problems;
    },
  },
  {
    name: "distribute horizontal",
    run: (_renderer, built) => {
      const made = buildArrange({ document: built.document, pageId: PAGE, selection: built.selection, sceneNodes: boxesCache.get(built.document)!, action: { kind: "distribute", axis: "horizontal" } });
      return made.ok ? { base: built.document, operations: made.batch.operations } : null;
    },
    refusal: (built) => (built.selection.length < 3
      ? "arrange.ts: distribute needs three layers"
      : isLayout(built)
        ? "arrange.ts: positionBlock — a layer of an auto layout is refused"
        : isPinned(built)
          ? "arrange.ts: positionBlock — an anchored (pinned) layer is refused"
          : null),
    check(built, _before, after) {
      const problems: string[] = [];
      const [a, b, c] = built.selection.map((id) => turnedBounds(boxOf(after, id))).sort((x, y) => x.x - y.x);
      const gap1 = b!.x - (a!.x + a!.width);
      const gap2 = c!.x - (b!.x + b!.width);
      if (!close(gap1, gap2)) problems.push(`distribute: gaps ${gap1} and ${gap2}`);
      return problems;
    },
  },
  {
    name: "tidy",
    run: (_renderer, built) => {
      const made = buildArrange({ document: built.document, pageId: PAGE, selection: built.selection, sceneNodes: boxesCache.get(built.document)!, action: { kind: "tidy" } });
      return made.ok ? { base: built.document, operations: made.batch.operations } : null;
    },
    refusal: (built) => (built.name.includes("two layers") ? "arrange.ts: tidy needs two free layers in one parent (needTwoFree)" : isLayout(built) ? "arrange.ts: tidy leaves layout layers out (needTwoFree when all are left out)" : null),
    check(built, before, after) {
      const problems: string[] = [];
      if (built.name.includes("rotated")) {
        const id = built.targets[0]!;
        expectBox(problems, "tidy keeps the size", boxOf(after, id), { width: boxOf(before, id).width, height: boxOf(before, id).height });
        return problems;
      }
      if (isPinned(built)) {
        expectBox(problems, "tidy leaves a pinned layer", boxOf(after, built.targets[0]!), { x: boxOf(before, built.targets[0]!).x, y: boxOf(before, built.targets[0]!).y });
        return problems;
      }
      const sorted = built.selection.map((id) => boxOf(after, id)).sort((x, y) => x.x - y.x);
      const gap1 = sorted[1]!.x - (sorted[0]!.x + sorted[0]!.width);
      const gap2 = sorted[2]!.x - (sorted[1]!.x + sorted[1]!.width);
      if (!close(gap1, gap2)) problems.push(`tidy: gaps ${gap1} and ${gap2}`);
      const ys = sorted.map((box) => box.y);
      if (!close(ys[0]!, ys[1]!) || !close(ys[1]!, ys[2]!)) problems.push(`tidy: rows ${ys.join(", ")}`);
      return problems;
    },
  },
  {
    name: "space gap 7",
    run: (_renderer, built) => {
      const made = buildArrange({ document: built.document, pageId: PAGE, selection: built.selection, sceneNodes: boxesCache.get(built.document)!, action: { kind: "space", gap: 7 } });
      return made.ok ? { base: built.document, operations: made.batch.operations } : null;
    },
    refusal: (built) => (built.name.includes("two layers") ? "arrange.ts: space needs two free layers in one parent (needTwoFree)" : built.name.includes("rotated") ? "arrange.ts: space needs a line (lineOf) — a turned layer stands in no row or column" : isLayout(built) ? "arrange.ts: space leaves layout layers out (needTwoFree when all are left out)" : null),
    check(built, before, after) {
      const problems: string[] = [];
      if (isPinned(built)) {
        expectBox(problems, "space leaves a pinned layer", boxOf(after, built.targets[0]!), { x: boxOf(before, built.targets[0]!).x, y: boxOf(before, built.targets[0]!).y });
        return problems;
      }
      const sorted = built.selection.map((id) => turnedBounds(boxOf(after, id))).sort((x, y) => x.x - y.x);
      const gap1 = sorted[1]!.x - (sorted[0]!.x + sorted[0]!.width);
      const gap2 = sorted[2]!.x - (sorted[1]!.x + sorted[1]!.width);
      if (!close(gap1, 7) || !close(gap2, 7)) problems.push(`space: gaps ${gap1} and ${gap2}, asked 7`);
      return problems;
    },
  },
  {
    name: "rotate handle by 30 degrees",
    run: (_renderer, built) => {
      const document = built.document;
      const scene = boxesCache.get(document)!;
      const page = pageOf(document);
      const id = built.targets[0]!;
      const box = boxOf(scene, id);
      const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const targets = new Map([[id, turnedRect({ ...box, rotation: box.rotation ?? 0 }, centre, 30)]]);
      return { base: document, operations: turnOperations(page, scene, targets, centre, 30) };
    },
    refusal: () => null,
    check(built, before, after) {
      const problems: string[] = [];
      const id = built.targets[0]!;
      const was = boxOf(before, id);
      const now = boxOf(after, id);
      const want = (((was.rotation ?? 0) + 30) % 360 + 360) % 360;
      const got = ((now.rotation ?? 0) % 360 + 360) % 360;
      if (!close(got, want)) problems.push(`rotate handle: rotation ${got}, asked ${want}`);
      if (isLayout(built) || isPinned(built)) expectBox(problems, "rotate handle keeps the place", now, { x: was.x, y: was.y });
      else expectBox(problems, "rotate handle keeps the centre", now, { x: now.x, y: now.y });
      return problems;
    },
  },
  {
    name: "rotate by 30 degrees (button)",
    run: (_renderer, built) => {
      const made = buildArrange({ document: built.document, pageId: PAGE, selection: built.targets, sceneNodes: boxesCache.get(built.document)!, action: { kind: "rotate", degrees: 30 } });
      return made.ok ? { base: built.document, operations: made.batch.operations } : null;
    },
    refusal: () => null,
    check(built, before, after) {
      const problems: string[] = [];
      const id = built.targets[0]!;
      const want = (((boxOf(before, id).rotation ?? 0) + 30) % 360 + 360) % 360;
      const got = ((boxOf(after, id).rotation ?? 0) % 360 + 360) % 360;
      if (!close(got, want)) problems.push(`rotate: rotation ${got}, asked ${want}`);
      return problems;
    },
  },
  {
    name: "drop into a frame",
    run: (_renderer, built) => {
      const store = F.storeOf(built.document);
      add(store, frame("dest", null, [600, 400, 200, 160]));
      const document = store.getDocument() as Document;
      boxesCache.set(document, F.boxesOf(renderer, document));
      const result = drag({ ...built, document }, 0, 0, { x: 700, y: 480 });
      return result ? { ...result, base: document } : null;
    },
    refusal: () => null,
    check(built, before, after, afterDoc) {
      const problems: string[] = [];
      const id = built.targets[0]!;
      const parent = nodeOf(afterDoc, id).parent_id?.value;
      if (parent !== "dest") problems.push(`drop into a frame: parent ${parent}, asked dest`);
      const now = boxOf(after, id);
      expectBox(problems, "drop into a frame", now, { x: 700 - now.width / 2, y: 480 - now.height / 2, width: boxOf(before, id).width, height: boxOf(before, id).height });
      return problems;
    },
  },
  {
    name: "move out of a frame",
    run: (_renderer, built) => {
      if (built.rootTarget) return { base: built.document, operations: [] };
      const made = reparentCommand({
        document: built.document,
        pageId: PAGE,
        ids: built.targets,
        parentId: null,
        index: pageOf(built.document).ordered_root_ids.length,
        sceneNodes: boxesCache.get(built.document)!,
      });
      return made.ok ? { base: built.document, operations: made.batch.operations } : null;
    },
    refusal: () => null,
    check(built, before, after, afterDoc) {
      const problems: string[] = [];
      const id = built.targets[0]!;
      if (nodeOf(afterDoc, id).parent_id !== null) problems.push(`move out: parent ${nodeOf(afterDoc, id).parent_id?.value}, asked page`);
      expectBox(problems, "move out keeps the place", boxOf(after, id), { x: boxOf(before, id).x, y: boxOf(before, id).y, width: boxOf(before, id).width, height: boxOf(before, id).height });
      return problems;
    },
  },
  {
    name: "reorder in a layout",
    run: (_renderer, built) => {
      if (built.singleChild) return { base: built.document, operations: [] };
      const id = built.targets[0]!;
      const node = nodeOf(built.document, id);
      const siblings = node.parent_id ? nodeOf(built.document, node.parent_id.value).children : pageOf(built.document).ordered_root_ids;
      const made = moveNodeOrderCommand({ document: built.document, pageId: PAGE, id, newIndex: siblings.length - 1 });
      return made.ok ? { base: built.document, operations: made.batch.operations } : null;
    },
    refusal: () => null,
    check(built, before, after, afterDoc) {
      const problems: string[] = [];
      const id = built.targets[0]!;
      const node = nodeOf(afterDoc, id);
      const siblings = node.parent_id ? nodeOf(afterDoc, node.parent_id.value).children : pageOf(afterDoc).ordered_root_ids;
      if (siblings.at(-1)?.value !== id) problems.push(`reorder: last ${siblings.at(-1)?.value}, asked ${id}`);
      if (built.singleChild) return problems;
      if (built.name === "fill") {
        const shift = 10 - boxOf(before, "sib1").x;
        expectBox(problems, "reorder takes the last slot", boxOf(after, id), { x: boxOf(before, "sib2").x + shift + boxOf(before, "sib2").width + 10, width: boxOf(before, id).width });
      } else if (built.parentLayout === "row" || built.parentLayout === "column" || built.parentLayout === "wrap" || (isGrid(built) && !isCell(built))) {
        // Equal-sized children: the last slot is where the last sibling stood.
        const lastBefore = boxOf(before, built.selection.at(-1)!);
        expectBox(problems, "reorder takes the last slot", boxOf(after, id), { x: lastBefore.x, y: lastBefore.y });
      } else {
        // A cell pins the layer, and a free parent only changes paint order: the boxes stay.
        expectBox(problems, "reorder keeps the boxes", boxOf(after, id), { x: boxOf(before, id).x, y: boxOf(before, id).y });
      }
      return problems;
    },
  },
];

let renderer: RustRenderer;

function allowedIds(built: Built, gesture: Gesture, before: Document, after: Document): Set<string> {
  const allowed = new Set<string>(built.selection);
  const subtree = (document: Document, id: string): string[] => {
    const found = [id];
    for (const child of nodeOf(document, id).children) found.push(...subtree(document, child.value));
    return found;
  };
  for (const id of built.targets) for (const sub of subtree(before, id)) allowed.add(sub);
  // A layout parent reflows its children when one of them leaves, moves or is reordered.
  const parents = new Set<string>();
  for (const id of built.targets) {
    const parent = nodeOf(before, id).parent_id?.value;
    if (parent) parents.add(parent);
    const afterParent = nodeOf(after, id).parent_id?.value;
    if (afterParent) parents.add(afterParent);
  }
  for (const parent of parents) {
    const node = nodeOf(before, parent);
    if (node.size_mode.includes("hug")) allowed.add(parent);
    if (node.layout.kind !== "none") for (const child of node.children) allowed.add(child.value);
  }
  if (gesture.name.startsWith("reorder")) {
    for (const parent of parents) for (const child of nodeOf(before, parent).children) allowed.add(child.value);
  }
  return allowed;
}

function runCase(gesture: Gesture, built: Built): string[] {
  const problems: string[] = [];
  const beforeValid = validateStrict(built.document);
  if (!beforeValid.ok) problems.push(`design before: ${beforeValid.error.message}`);
  const before = boxesCache.get(built.document)!;
  const refusal = gesture.refusal(built);
  const result = gesture.run(renderer, built);
  if (!result) {
    if (!refusal) problems.push(`${gesture.name} refused, but it must accept`);
    return problems;
  }
  if (refusal) {
    problems.push(`${gesture.name} accepted, but the editor refuses here: ${refusal}`);
    return problems;
  }
  if (result.operations.length === 0) {
    if (!(built.rootTarget || built.singleChild || isLayout(built) || gesture.name === "tidy" || gesture.name === "space gap 7")) problems.push(`${gesture.name} made no operations`);
    return problems;
  }
  const beforeCanon = canonical(result.base);
  // Core one: the editor's send.
  const main = F.storeOf(result.base);
  const sent = F.send(main, { operations: result.operations }, boxesCache.get(result.base) ?? null);
  if (!sent.ok) {
    problems.push(`editor send refused: ${sent.error.message}`);
    return problems;
  }
  const afterDoc = main.getDocument() as Document;
  const afterValid = validateStrict(afterDoc);
  if (!afterValid.ok) problems.push(`design after: ${afterValid.error.message}`);
  // Both cores take the raw operations and give the same document: the plain store and the following store.
  // (The editor's `F.send` above wraps them with `editorBatch`, which may turn a typed instance size into an
  // own size; that is the send's own work, not a difference of the cores.)
  const plain = new DocumentStore({ document: fromJson(toJson(result.base)) });
  const plainResult = plain.applyBatch({ expected_revision: plain.getRevision(), operations: result.operations });
  const following = createFollowingStore({ document: fromJson(toJson(result.base)) });
  const followingResult = following.applyBatch({ expected_revision: following.getRevision(), operations: result.operations });
  if (!plainResult.ok) problems.push(`plain core refused: ${plainResult.error.message}`);
  if (!followingResult.ok) problems.push(`following core refused: ${followingResult.error.message}`);
  if (plainResult.ok && followingResult.ok) {
    // Following a component's source propagates into the template by design (followingStore.ts): there the page
    // itself must still agree, the template may follow.
    const pageOnly = (document: Document): string => {
      const wire = JSON.parse(toJson(document)) as { manifest: Record<string, unknown> };
      delete wire.manifest.revision;
      delete wire.manifest.created_at;
      delete wire.manifest.updated_at;
      return canonicalJson(wire.manifest.pages);
    };
    const same = built.name.includes("component")
      ? pageOnly(plain.getDocument() as Document) === pageOnly(following.getDocument() as Document)
      : canonical(plain.getDocument() as Document) === canonical(following.getDocument() as Document);
    if (!same) problems.push("the two cores give different documents");
  }
  // One undo gives back exactly the document before.
  const undone = main.undo();
  if (!undone.ok || canonical(main.getDocument() as Document) !== beforeCanon) problems.push("one undo does not give back the document before");
  else if (!main.redo().ok || canonical(main.getDocument() as Document) !== canonical(afterDoc)) problems.push("redo does not give back the document after");
  // Box checks last.
  const after = F.boxesOf(renderer, afterDoc);
  problems.push(...gesture.check(built, before, after, afterDoc));
  const allowed = allowedIds(built, gesture, result.base, afterDoc);
  for (const was of before) {
    if (allowed.has(was.id)) continue;
    const now = after.find((box) => box.id === was.id);
    if (!now) continue;
    if (!close(now.x, was.x) || !close(now.y, was.y) || !close(now.width, was.width) || !close(now.height, was.height))
      problems.push(`other layer ${was.id} moved: ${was.x},${was.y} ${was.width}x${was.height} -> ${now.x},${now.y} ${now.width}x${now.height}`);
  }
  return problems;
}

describe.skipIf(!F.hasWasm)("gestures do what the person asked", () => {
  beforeAll(async () => {
    renderer = await F.openRenderer();
  });
  afterAll(() => renderer?.dispose());

  for (const gesture of GESTURES) {
    describe(gesture.name, () => {
      for (const place of PLACES) {
        it(`on ${place.name}`, () => {
          const built = place.build();
          built.name = place.name;
          boxesCache.set(built.document, F.boxesOf(renderer, built.document));
          expect(runCase(gesture, built)).toEqual([]);
        });
      }
    });
  }
});

export { GESTURES, PLACES, runCase, boxesCache, type Built, type Gesture };

/** Random designs for part 2: frames in every layout, children free, percent, pinned, min/max and turned. */
function randomDesign(seed: number): Document {
  const rnd = F.seeded(seed);
  const int = (max: number) => Math.floor(rnd() * max);
  const pick = <T,>(list: readonly T[]): T => list[int(list.length)]!;
  const chance = (p: number) => rnd() < p;
  const store = fresh();
  const layouts = [
    { kind: "none" } as const,
    { kind: "row", gap: int(4) * 4, padding: PAD, align: "start" } as const,
    { kind: "column", gap: int(4) * 4, padding: PAD, align: "start" } as const,
    { kind: "wrap", gap: int(4) * 4, row_gap: int(3) * 4, padding: PAD, align: "start" } as const,
    { kind: "grid", columns: 2 + int(2), gap: int(4) * 4, row_gap: int(3) * 4, padding: PAD, align: "start" } as const,
  ];
  let count = 0;
  const id = (prefix: string) => `${prefix}${++count}`;
  const frames: string[] = [];
  for (let f = 0; f < 3 + int(3); f++) {
    const frameId = id("f");
    frames.push(frameId);
    add(store, frame(frameId, null, [f * 260, 0, 230, 200], { layout: pick(layouts) }));
    for (let c = 0; c < 2 + int(3); c++) {
      const childId = id("n");
      const over: Record<string, unknown> = {};
      if (chance(0.2)) over.size_rel = { width: { percent: 20 + int(50), of: "parent" } };
      if (chance(0.15)) over.placement = { x: { kind: pick(["start", "end", "center"] as const), offset: int(12) }, y: { kind: "start", offset: int(12) } };
      if (chance(0.15)) { over.min = [10 + int(20), 8 + int(16)]; over.max = [80 + int(60), 60 + int(40)]; }
      if (chance(0.15)) over.geometry = { x: 10 + int(80), y: 10 + int(80), width: 20 + int(50), height: 14 + int(30), rotation: pick([15, 30]) };
      add(store, rect(childId, frameId, [10 + int(80), 10 + int(80), 20 + int(50), 14 + int(30)], over));
    }
  }
  for (let r = 0; r < 1 + int(2); r++) add(store, rect(id("r"), null, [r * 120, 320, 20 + int(50), 14 + int(30)]));
  return store.getDocument() as Document;
}

type RandomGesture = (ctx: {
  document: Document;
  scene: SceneBox[];
  target: string;
  rnd: () => number;
}) => { operations: Operation[]; expect: (before: SceneBox[], after: SceneBox[], afterDoc: Document) => string[] } | null;

const clampTo = (value: number, node: Node, axis: 0 | 1): number => Math.min(Math.max(value, Math.max(1, node.min[axis])), node.max[axis]);

const RANDOM_GESTURES: RandomGesture[] = [
  // Drag by a fractional amount.
  (ctx) => {
    const page = pageOf(ctx.document);
    const box = boxOf(ctx.scene, ctx.target);
    const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const dx = ctx.rnd() < 0.5 ? 11.37 : -7.5;
    const dy = ctx.rnd() < 0.5 ? 7.25 : -3.5;
    const end = { x: start.x + dx, y: start.y + dy };
    const finder = dropFinder(page, ctx.scene, [ctx.target]);
    const result = dropCommand({ document: ctx.document, pageId: PAGE, sceneNodes: ctx.scene, ids: [ctx.target], dx, dy, from: finder.frameAt(start.x, start.y), to: finder.frameAt(end.x, end.y), finder, at: end });
    if (!result.ok || result.batch.operations.length === 0) return null;
    return { operations: result.batch.operations, expect: (before, after) => { const p: string[] = []; expectBox(p, "random drag", boxOf(after, ctx.target), { x: boxOf(before, ctx.target).x + dx, y: boxOf(before, ctx.target).y + dy }); return p; } };
  },
  // Resize by a handle to a wanted size: fractions, half a pixel, and 20,000 px.
  (ctx) => {
    const page = pageOf(ctx.document);
    const box = boxOf(ctx.scene, ctx.target);
    const node = nodeOf(ctx.document, ctx.target);
    const wanted = ctx.rnd() < 0.3 ? [0.5, 53] : ctx.rnd() < 0.2 ? [20000, 53] : [137, 53];
    const rotation = (node.geometry.rotation % 360 + 360) % 360;
    for (const zoom of [0.33, 3.7]) if (handleAt(box, zoom, box.x + box.width, box.y + box.height) !== "se") return null;
    const rect = rotation === 0
      ? computeResizedRect(box, "se", wanted[0] - box.width, wanted[1] - box.height, false)
      : (() => { const d = turnPoint({ x: wanted[0] - box.width, y: wanted[1] - box.height }, { x: 0, y: 0 }, rotation); return resizeTurnedRect(box, rotation, "se", d.x, d.y, false, false); })();
    return { operations: resizeOperations(page, ctx.scene, new Map([[ctx.target, heldAtLimits(box, rect, rotation, limitsOf(ctx.document, node), false)]])), expect: (before, after) => { const p: string[] = []; expectBox(p, "random resize", boxOf(after, ctx.target), { width: clampTo(wanted[0], nodeOf(ctx.document, ctx.target), 0), height: clampTo(wanted[1], nodeOf(ctx.document, ctx.target), 1) }); return p; } };
  },
  // One arrow key.
  (ctx) => {
    const result = nudgeLayers({ document: ctx.document, page: pageOf(ctx.document), selection: [ctx.target], dx: 1, dy: 0, locale: "en" });
    if (!result.batch) return null;
    return { operations: result.batch.operations, expect: (before, after) => { const p: string[] = []; expectBox(p, "random arrow", boxOf(after, ctx.target), { x: boxOf(before, ctx.target).x + 1 }); return p; } };
  },
  // A key resize, including a half pixel and a shrink past the smallest size.
  (ctx) => {
    const dw = ctx.rnd() < 0.5 ? 11 : 0.5;
    const dh = ctx.rnd() < 0.5 ? 7 : -100;
    const result = resizeLayers({ document: ctx.document, page: pageOf(ctx.document), sceneNodes: ctx.scene, selection: [ctx.target], dw, dh, locale: "en" });
    if (!result.batch) return null;
    const beforeBox = boxOf(ctx.scene, ctx.target);
    const node = nodeOf(ctx.document, ctx.target);
    return { operations: result.batch.operations, expect: (_before, after) => { const p: string[] = []; expectBox(p, "random key resize", boxOf(after, ctx.target), { width: clampTo(beforeBox.width + dw, node, 0), height: clampTo(beforeBox.height + dh, node, 1) }); return p; } };
  },
  // A typed width: 137, half a pixel, or 20,000 px.
  (ctx) => {
    const node = nodeOf(ctx.document, ctx.target);
    const wanted = ctx.rnd() < 0.3 ? 0.5 : ctx.rnd() < 0.25 ? 20000 : 137;
    const built = updateNodeCommand({ document: ctx.document, pageId: PAGE, id: ctx.target, patch: { geometry: { ...node.geometry, width: wanted }, ...fixedSide(node, "width") } });
    if (!built.ok) return null;
    const operations = [...built.batch.operations];
    if (node.size_rel?.width) {
      const rest: Record<string, unknown> = {};
      if (node.size_rel.height) rest.height = node.size_rel.height;
      operations.push({ kind: "SetLayoutItem", id: parseId(ctx.target), set: { size_rel: Object.keys(rest).length ? rest : null } } as Operation);
    }
    return { operations, expect: (_before, after) => { const p: string[] = []; expectBox(p, "random typed width", boxOf(after, ctx.target), { width: clampTo(wanted, node, 0) }); return p; } };
  },
  // Turn by 30 degrees.
  (ctx) => {
    const made = buildArrange({ document: ctx.document, pageId: PAGE, selection: [ctx.target], sceneNodes: ctx.scene, action: { kind: "rotate", degrees: 30 } });
    if (!made.ok) return null;
    return { operations: made.batch.operations, expect: (before, after) => { const p: string[] = []; const want = (((boxOf(before, ctx.target).rotation ?? 0) + 30) % 360 + 360) % 360; const got = ((boxOf(after, ctx.target).rotation ?? 0) % 360 + 360) % 360; if (!close(got, want)) p.push(`random rotate: ${got}, asked ${want}`); return p; } };
  },
  // Drop into another free frame.
  (ctx) => {
    const page = pageOf(ctx.document);
    const parentId = nodeOf(ctx.document, ctx.target).parent_id?.value ?? null;
    const dest = page.nodes.find((node) => node.kind === "frame" && node.layout.kind === "none" && node.id.value !== parentId);
    if (!dest) return null;
    const box = boxOf(ctx.scene, ctx.target);
    const destBox = boxOf(ctx.scene, dest.id.value);
    const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const end = { x: destBox.x + destBox.width / 2, y: destBox.y + destBox.height / 2 };
    const finder = dropFinder(page, ctx.scene, [ctx.target]);
    if (finder.frameAt(start.x, start.y) === dest.id.value || finder.frameAt(end.x, end.y) !== dest.id.value) return null;
    const result = dropCommand({ document: ctx.document, pageId: PAGE, sceneNodes: ctx.scene, ids: [ctx.target], dx: end.x - start.x, dy: end.y - start.y, from: finder.frameAt(start.x, start.y), to: finder.frameAt(end.x, end.y), finder, at: end });
    if (!result.ok || result.batch.operations.length === 0) return null;
    return { operations: result.batch.operations, expect: (_before, after, afterDoc) => { const p: string[] = []; if (nodeOf(afterDoc, ctx.target).parent_id?.value !== dest.id.value) p.push("random drop into a frame: wrong parent"); const now = boxOf(after, ctx.target); expectBox(p, "random drop into a frame", now, { x: end.x - now.width / 2, y: end.y - now.height / 2 }); return p; } };
  },
  // Move out of its frame.
  (ctx) => {
    const node = nodeOf(ctx.document, ctx.target);
    if (!node.parent_id || node.placement) return null;
    const made = reparentCommand({ document: ctx.document, pageId: PAGE, ids: [ctx.target], parentId: null, index: pageOf(ctx.document).ordered_root_ids.length, sceneNodes: ctx.scene });
    if (!made.ok || made.batch.operations.length === 0) return null;
    return { operations: made.batch.operations, expect: (before, after, afterDoc) => { const p: string[] = []; if (nodeOf(afterDoc, ctx.target).parent_id !== null) p.push("random move out: still parented"); expectBox(p, "random move out", boxOf(after, ctx.target), { x: boxOf(before, ctx.target).x, y: boxOf(before, ctx.target).y, width: boxOf(before, ctx.target).width, height: boxOf(before, ctx.target).height }); return p; } };
  },
];

describe.skipIf(!F.hasWasm)("random gestures keep the promise", () => {
  let randomRenderer: RustRenderer;
  beforeAll(async () => {
    randomRenderer = await F.openRenderer();
  });
  afterAll(() => randomRenderer?.dispose());

  for (let seed = 1; seed <= 200; seed++) {
    it(`seed ${seed}: five random gestures`, () => {
      const rnd = F.seeded(seed * 7919);
      const problems: string[] = [];
      let store = F.storeOf(randomDesign(seed));
      let document = store.getDocument() as Document;
      if (!validateStrict(document).ok) problems.push(`seed ${seed}: random design does not validate`);
      let applied = 0;
      let scene = F.boxesOf(randomRenderer, document);
      for (let step = 0; step < 5; step++) {
        const candidates = pageOf(document).nodes.filter((node) => node.kind === "rect" && (!node.parent_id || nodeOf(document, node.parent_id.value).layout.kind === "none"));
        const gesture = RANDOM_GESTURES[Math.floor(rnd() * RANDOM_GESTURES.length)]!;
        const target = candidates[Math.floor(rnd() * candidates.length)]!;
        if (!target) break;
        const ran = gesture({ document, scene, target: target.id.value, rnd });
        if (!ran || ran.operations.length === 0) continue;
        const beforeCanon = canonical(document);
        const sent = F.send(store, { operations: ran.operations }, scene);
        if (!sent.ok) { problems.push(`seed ${seed} step ${step}: send refused: ${sent.error.message}`); break; }
        applied++;
        const afterDoc = store.getDocument() as Document;
        if (!validateStrict(afterDoc).ok) problems.push(`seed ${seed} step ${step}: design after does not validate`);
        const plain = new DocumentStore({ document: fromJson(toJson(document)) });
        const plainResult = plain.applyBatch({ expected_revision: plain.getRevision(), operations: ran.operations });
        const following = createFollowingStore({ document: fromJson(toJson(document)) });
        const followingResult = following.applyBatch({ expected_revision: following.getRevision(), operations: ran.operations });
        if (!plainResult.ok) problems.push(`seed ${seed} step ${step}: plain core refused`);
        if (!followingResult.ok) problems.push(`seed ${seed} step ${step}: following core refused`);
        if (plainResult.ok && followingResult.ok && canonical(plain.getDocument() as Document) !== canonical(following.getDocument() as Document)) problems.push(`seed ${seed} step ${step}: cores differ`);
        if (!store.undo().ok || canonical(store.getDocument() as Document) !== beforeCanon) problems.push(`seed ${seed} step ${step}: undo does not give back the document before`);
        else if (!store.redo().ok || canonical(store.getDocument() as Document) !== canonical(afterDoc)) problems.push(`seed ${seed} step ${step}: redo does not give back the document after`);
        const after = F.boxesOf(randomRenderer, afterDoc);
        problems.push(...ran.expect(scene, after, afterDoc).map((text) => `seed ${seed} step ${step}: ${text}`));
        for (const was of scene) {
          if (was.id === target.id.value) continue;
          const now = after.find((box) => box.id === was.id);
          if (now && (!close(now.x, was.x) || !close(now.y, was.y) || !close(now.width, was.width) || !close(now.height, was.height))) problems.push(`seed ${seed} step ${step}: other layer ${was.id} moved`);
        }
        document = afterDoc;
        scene = after;
      }
      if (applied === 0) problems.push(`seed ${seed}: no gesture applied`);
      expect(problems).toEqual([]);
    });
  }
});

/** Point 4: reparenting from the layer list. */
let reparentRenderer: RustRenderer;
function runOps(document: Document, operations: Operation[], check: (before: readonly SceneBox[], after: readonly SceneBox[], afterDoc: Document) => string[]): string[] {
  const problems: string[] = [];
  const beforeValid = validateStrict(document);
  if (!beforeValid.ok) problems.push(`design before: ${beforeValid.error.message}`);
  const before = F.boxesOf(reparentRenderer, document);
  const beforeCanon = canonical(document);
  const main = F.storeOf(document);
  const sent = F.send(main, { operations }, before);
  if (!sent.ok) return [`editor send refused: ${sent.error.message}`];
  const afterDoc = main.getDocument() as Document;
  const afterValid = validateStrict(afterDoc);
  if (!afterValid.ok) problems.push(`design after: ${afterValid.error.message}`);
  const plain = new DocumentStore({ document: fromJson(toJson(document)) });
  const following = createFollowingStore({ document: fromJson(toJson(document)) });
  const plainResult = plain.applyBatch({ expected_revision: plain.getRevision(), operations });
  const followingResult = following.applyBatch({ expected_revision: following.getRevision(), operations });
  if (!plainResult.ok) problems.push(`plain core refused: ${plainResult.error.message}`);
  if (!followingResult.ok) problems.push(`following core refused: ${followingResult.error.message}`);
  if (plainResult.ok && followingResult.ok && canonical(plain.getDocument() as Document) !== canonical(following.getDocument() as Document)) problems.push("the two cores give different documents");
  const undone = main.undo();
  if (!undone.ok || canonical(main.getDocument() as Document) !== beforeCanon) problems.push("one undo does not give back the document before");
  else if (!main.redo().ok || canonical(main.getDocument() as Document) !== canonical(afterDoc)) problems.push("redo does not give back the document after");
  problems.push(...check(before, F.boxesOf(reparentRenderer, afterDoc), afterDoc));
  return problems;
}

function reparentFixture(): Document {
  const store = fresh();
  add(store, frame("src", null, [0, 0, 200, 140]));
  add(store, rect("target", "src", [0, 0, 40, 24], { placement: { x: { kind: "start", offset: 10 }, y: { kind: "start", offset: 10 } } }));
  add(store, rect("srcWatch", "src", [70, 10, 40, 24]));
  add(store, frame("destFree", null, [400, 0, 200, 140]));
  add(store, frame("destRow", null, [0, 260, 400, 80], { layout: rowLayout }));
  add(store, frame("destCol", null, [420, 0, 80, 300], { layout: columnLayout }));
  add(store, frame("destGrid", null, [0, 380, 300, 140], { layout: gridLayout }));
  add(store, F.leaf("destGroup", "group", null, [520, 0, 200, 140], {}));
  add(store, rect("watch", null, [0, 560, 40, 24]));
  return store.getDocument() as Document;
}

describe.skipIf(!F.hasWasm)("layer-list reparenting", () => {
  beforeAll(async () => {
    reparentRenderer = await F.openRenderer();
  });
  afterAll(() => reparentRenderer?.dispose());
  const dests = [
    { name: "into another free frame", id: "destFree", layout: false },
    { name: "into a row", id: "destRow", layout: true },
    { name: "into a column", id: "destCol", layout: true },
    { name: "into a grid", id: "destGrid", layout: true },
    { name: "into a group", id: "destGroup", layout: false },
  ];
  for (const dest of dests) {
    it(`reparentCommand ${dest.name}`, () => {
      if (!F.hasWasm) return;
      const document = reparentFixture();
      const made = reparentCommand({ document, pageId: PAGE, ids: ["target"], parentId: dest.id, index: 0, sceneNodes: F.boxesOf(reparentRenderer, document) });
      expect(made.ok).toBe(true);
      if (!made.ok) return;
      expect(runOps(document, made.batch.operations, (before, after, afterDoc) => {
        const problems: string[] = [];
        const moved = nodeOf(afterDoc, "target");
        if (moved.parent_id?.value !== dest.id) problems.push(`parent is ${moved.parent_id?.value}, asked ${dest.id}`);
        if (moved.placement) problems.push(`placement ${JSON.stringify(moved.placement)} left from the old parent`);
        if (moved.size_mode.includes("fill")) problems.push(`size_mode ${JSON.stringify(moved.size_mode)} left from the old parent`);
        const was = boxOf(before, "target");
        const now = boxOf(after, "target");
        if (dest.layout) expectBox(problems, "moved into a layout keeps the size", now, { width: was.width, height: was.height });
        else expectBox(problems, "moved into a free parent keeps the page box", now, { x: was.x, y: was.y, width: was.width, height: was.height });
        for (const id of ["srcWatch", "watch"]) expectBox(problems, `${id} stays`, boxOf(after, id), { x: boxOf(before, id).x, y: boxOf(before, id).y, width: boxOf(before, id).width, height: boxOf(before, id).height });
        return problems;
      })).toEqual([]);
    });
  }

  it("keyboardReparentCommand in, then out, keeps the page box", () => {
    if (!F.hasWasm) return;
    const store = fresh();
    add(store, frame("outer", null, [0, 0, 400, 200]));
    add(store, frame("prev", "outer", [10, 10, 120, 60]));
    add(store, rect("target", "outer", [150, 10, 40, 24]));
    add(store, rect("watch", "outer", [300, 10, 40, 24]));
    const document = store.getDocument() as Document;
    const scene = F.boxesOf(reparentRenderer, document);
    const into = keyboardReparentCommand({ document, pageId: PAGE, ids: ["target"], direction: "in", sceneNodes: scene });
    expect(into.ok).toBe(true);
    if (!into.ok) return;
    expect(runOps(document, into.batch.operations, (before, after, afterDoc) => {
      const problems: string[] = [];
      if (nodeOf(afterDoc, "target").parent_id?.value !== "prev") problems.push("keyboard in: not inside the previous layer");
      expectBox(problems, "keyboard in keeps the page box", boxOf(after, "target"), { x: boxOf(before, "target").x, y: boxOf(before, "target").y, width: 40, height: 24 });
      return problems;
    })).toEqual([]);
    // Out from inside prev: the layer goes back to outer, just after prev.
    const main = F.storeOf(document);
    const sent = F.send(main, { operations: into.batch.operations }, scene);
    expect(sent.ok).toBe(true);
    const moved = main.getDocument() as Document;
    const out = keyboardReparentCommand({ document: moved, pageId: PAGE, ids: ["target"], direction: "out", sceneNodes: F.boxesOf(reparentRenderer, moved) });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(runOps(moved, out.batch.operations, (before, after, afterDoc) => {
      const problems: string[] = [];
      if (nodeOf(afterDoc, "target").parent_id?.value !== "outer") problems.push("keyboard out: not back in outer");
      const outer = nodeOf(afterDoc, "outer");
      if (outer.children[1]?.value !== "target") problems.push(`keyboard out: children ${outer.children.map((child) => child.value).join(",")}, target should follow prev`);
      expectBox(problems, "keyboard out keeps the page box", boxOf(after, "target"), { x: boxOf(before, "target").x, y: boxOf(before, "target").y, width: 40, height: 24 });
      return problems;
    })).toEqual([]);
  });
});

/** Point 5: group, frame around the selection, auto-layout around it, and ungroup. */
function groupFixture(): Document {
  const store = fresh();
  add(store, frame("parent", null, [0, 0, 300, 120]));
  add(store, rect("a", "parent", [10, 10, 40, 24]));
  add(store, rect("b", "parent", [70, 10, 40, 24]));
  add(store, rect("watch", null, [400, 40, 40, 24]));
  return store.getDocument() as Document;
}

function keptBoxes(problems: string[], before: readonly SceneBox[], after: readonly SceneBox[], ids: readonly string[]): void {
  for (const id of ids) {
    const was = boxOf(before, id);
    expectBox(problems, `${id} keeps its page box`, boxOf(after, id), { x: was.x, y: was.y, width: was.width, height: was.height });
  }
}

describe.skipIf(!F.hasWasm)("grouping and ungrouping", () => {
  beforeAll(async () => {
    reparentRenderer = await F.openRenderer();
  });
  afterAll(() => reparentRenderer?.dispose());

  it("group keeps every layer's page box", () => {
    const document = groupFixture();
    const made = groupSelectionCommand({ document, pageId: PAGE, selection: ["a", "b"], sceneNodes: F.boxesOf(reparentRenderer, document) });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(runOps(document, made.batch.operations, (before, after, afterDoc) => {
      const problems: string[] = [];
      keptBoxes(problems, before, after, ["a", "b", "watch"]);
      const group = nodeOf(afterDoc, made.selection[0]!);
      if (group.kind !== "group") problems.push(`made a ${group.kind}, asked a group`);
      if (group.parent_id?.value !== "parent") problems.push(`group parent is ${group.parent_id?.value}, asked parent`);
      expectBox(problems, "group box is the union", boxOf(after, group.id.value), { x: 10, y: 10, width: 100, height: 24 });
      return problems;
    })).toEqual([]);
  });

  it("frame around the selection keeps every layer's page box", () => {
    const document = groupFixture();
    const made = groupSelectionCommand({ document, pageId: PAGE, selection: ["a", "b"], sceneNodes: F.boxesOf(reparentRenderer, document), into: "frame" });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(runOps(document, made.batch.operations, (before, after, afterDoc) => {
      const problems: string[] = [];
      keptBoxes(problems, before, after, ["a", "b", "watch"]);
      const frameNode = nodeOf(afterDoc, made.selection[0]!);
      if (frameNode.kind !== "frame") problems.push(`made a ${frameNode.kind}, asked a frame`);
      expectBox(problems, "frame box is the union", boxOf(after, frameNode.id.value), { x: 10, y: 10, width: 100, height: 24 });
      return problems;
    })).toEqual([]);
  });

  it("auto-layout around the selection keeps every layer's page box", () => {
    const document = groupFixture();
    const made = autoLayoutCommand({ document, pageId: PAGE, selection: ["a", "b"], sceneNodes: F.boxesOf(reparentRenderer, document) });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(runOps(document, made.batch.operations, (before, after, afterDoc) => {
      const problems: string[] = [];
      keptBoxes(problems, before, after, ["a", "b", "watch"]);
      const frameNode = nodeOf(afterDoc, made.selection[0]!);
      if (frameNode.kind !== "frame" || frameNode.layout.kind === "none") problems.push(`auto-layout made a ${frameNode.kind} with layout ${frameNode.layout.kind}`);
      return problems;
    })).toEqual([]);
  });

  it("ungroup right after group gives the same boxes", () => {
    const document = groupFixture();
    const scene = F.boxesOf(reparentRenderer, document);
    const made = groupSelectionCommand({ document, pageId: PAGE, selection: ["a", "b"], sceneNodes: scene });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    const main = F.storeOf(document);
    const sent = F.send(main, made.batch, scene);
    expect(sent.ok).toBe(true);
    const grouped = main.getDocument() as Document;
    const back = ungroupSelectionCommand({ document: grouped, pageId: PAGE, selection: made.selection, sceneNodes: F.boxesOf(reparentRenderer, grouped) });
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(runOps(grouped, back.batch.operations, (before, after, afterDoc) => {
      const problems: string[] = [];
      keptBoxes(problems, F.boxesOf(reparentRenderer, document), after, ["a", "b", "watch"]);
      if (nodeOf(afterDoc, "a").parent_id?.value !== "parent") problems.push("ungrouped a is not back in parent");
      return problems;
    })).toEqual([]);
    // Two undos give back the document before the group.
    const undoMain = F.storeOf(document);
    expect(F.send(undoMain, made.batch, scene).ok).toBe(true);
    expect(F.send(undoMain, back.batch, F.boxesOf(reparentRenderer, undoMain.getDocument() as Document)).ok).toBe(true);
    expect(undoMain.undo().ok).toBe(true);
    expect(undoMain.undo().ok).toBe(true);
    expect(canonical(undoMain.getDocument() as Document)).toBe(canonical(document));
  });
});

/** Point 6: a group resized by the handle stretches everything inside it. */
describe.skipIf(!F.hasWasm)("resizing a group", () => {
  beforeAll(async () => {
    reparentRenderer = await F.openRenderer();
  });
  afterAll(() => reparentRenderer?.dispose());

  it("resizing a group to twice the width doubles every layer's x and width", () => {
    const store = fresh();
    add(store, F.leaf("grp", "group", null, [0, 0, 200, 60], {}));
    add(store, rect("free", "grp", [10, 10, 40, 24]));
    add(store, rect("endPin", "grp", [150, 10, 40, 24], { placement: { x: { kind: "end", offset: 10 }, y: { kind: "start", offset: 10 } } }));
    add(store, rect("stretchPin", "grp", [10, 40, 180, 10], { placement: { x: { kind: "stretch", start: 10, end: 10 }, y: { kind: "start", offset: 40 } }, size_mode: ["fill", "fixed"] }));
    add(store, rect("watch", null, [300, 40, 40, 24]));
    const document = store.getDocument() as Document;
    const scene = F.boxesOf(reparentRenderer, document);
    const groupBox = boxOf(scene, "grp");
    const resized = computeResizedRect(groupBox, "se", groupBox.width, 0, false);
    const operations = resizeOperations(pageOf(document), scene, new Map([["grp", resized]]));
    expect(runOps(document, operations, (before, after) => {
      const problems: string[] = [];
      for (const id of ["free", "endPin", "stretchPin"]) {
        const was = boxOf(before, id);
        expectBox(problems, `${id} doubles`, boxOf(after, id), { x: was.x * 2, width: was.width * 2, y: was.y, height: was.height });
      }
      expectBox(problems, "group doubles", boxOf(after, "grp"), { x: 0, y: 0, width: 400, height: 60 });
      expectBox(problems, "watch stays", boxOf(after, "watch"), { x: 300, y: 40, width: 40, height: 24 });
      return problems;
    })).toEqual([]);
  });
});

/** Point 7: while a width range is shown and chosen, a handle or a typed width changes only that range. */
describe.skipIf(!F.hasWasm)("gestures in a width range", () => {
  beforeAll(async () => {
    reparentRenderer = await F.openRenderer();
  });
  afterAll(() => reparentRenderer?.dispose());

  const rangePlaces = PLACES.filter((place) => ["free on the page", "in a free frame", "in a row", "pinned start", "size in percent", "with a smallest and largest size", "rotated by 30 degrees"].includes(place.name));

  function ranged(place: (typeof PLACES)[number]): { document: Document; target: string; watch: string } {
    const built = place.build();
    const store = new DocumentStore({ document: fromJson(toJson(built.document)) });
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "DefineBreakpoint", breakpoint: { id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 600 } }] });
    if (!result.ok) throw new Error(`DefineBreakpoint: ${result.error.message}`);
    return { document: store.getDocument() as Document, target: built.targets[0]!, watch: built.watch };
  }

  function withOwnSize(document: Document, target: string): Document {
    const store = new DocumentStore({ document });
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "SetWidthOverride", id: parseId(target), range_ids: [parseId("narrow")], set: { size: { width: 48, height: 30 }, size_mode: ["fixed", "fixed"], size_rel: null } }] });
    if (!result.ok) throw new Error(`SetWidthOverride: ${result.error.message}`);
    return store.getDocument() as Document;
  }

  for (const place of rangePlaces) {
    // Two ways to work in a range on the canvas: it is chosen in the inspector, or the layer has a size of its own there.
    for (const chosen of [true, false]) {
      it(`handle se in the narrow range (${chosen ? "chosen" : "own size"}) on ${place.name}`, () => {
        const made = ranged(place);
        const { target, watch } = made;
        const document = chosen ? made.document : withOwnSize(made.document, target);
        const scene = F.boxesOf(reparentRenderer, document);
        const edits = canvasEdits(document, pageOf(document), scene, chosen ? "narrow" : null);
        const shown = nodeOf({ ...document, manifest: { ...document.manifest, pages: [edits.page] } }, target);
        const box = boxOf(scene, target);
        const rotation = (shown.geometry.rotation % 360 + 360) % 360;
        const d = turnPoint({ x: 137 - box.width, y: 53 - box.height }, { x: 0, y: 0 }, rotation);
        const asked = rotation === 0 ? computeResizedRect(box, "se", d.x, d.y, false) : resizeTurnedRect(box, rotation, "se", d.x, d.y, false, false);
        const rect = heldAtLimits(box, asked, rotation, limitsOf(document, shown), false);
        const operations = edits.send(resizeOperations(edits.page, scene, new Map([[target, rect]])));
        expect(runOps(document, operations, (before, after, afterDoc) => {
          const problems: string[] = [];
          for (const id of [target, watch]) {
            const was = nodeOf(document, id).geometry;
            const now = nodeOf(afterDoc, id).geometry;
            // A place is not a value of a width: the turned layer keeps its corner, so X and Y follow.
            const fields = rotation === 0 ? (["x", "y", "width", "height", "rotation"] as const) : (["width", "height", "rotation"] as const);
            for (const field of fields) if (!close(now[field], was[field])) problems.push(`base ${id} ${field} ${now[field]}, asked ${was[field]}`);
          }
          if (JSON.stringify(nodeOf(afterDoc, target).placement) !== JSON.stringify(nodeOf(document, target).placement)) problems.push("the base pins changed");
          if ((nodeOf(afterDoc, watch).width_overrides ?? []).length > 0) problems.push("watch gained a width override");
          expectBox(problems, "drawn size", boxOf(after, target), { width: place.name.includes("smallest") ? 100 : 137, height: 53 });
          if (rotation === 0) expectBox(problems, "the top left stays", boxOf(after, target), { x: boxOf(before, target).x, y: boxOf(before, target).y });
          return problems;
        })).toEqual([]);
      });
    }

    it(`typed width in the narrow range on ${place.name}`, () => {
      const { document, target, watch } = ranged(place);
      const inspected = documentForRange(document, "narrow");
      const rangeBoxes = F.boxesOf(reparentRenderer, inspected);
      const node = nodeOf(inspected, target);
      let operations: Operation[];
      if (node.placement) {
        operations = typedPinnedOperations(pageOf(inspected), node, rangeBoxes, "width", () => 137);
      } else {
        const made = updateNodeCommand({ document: inspected, pageId: PAGE, id: target, patch: { geometry: { ...node.geometry, width: 137 }, ...fixedSide(node, "width") } });
        expect(made.ok).toBe(true);
        if (!made.ok) return;
        // The field takes the percent off with the number, as `commitGeometry` of the inspector does.
        const release = releasePercent(node, ["width"]);
        operations = [...made.batch.operations, ...(release ? [release] : [])];
      }
      const batch = retargetBatch(document, { operations }, "narrow");
      expect(runOps(document, batch.operations, (_before, _after, afterDoc) => {
        const problems: string[] = [];
        for (const id of [target, watch]) {
          const was = nodeOf(document, id).geometry;
          const now = nodeOf(afterDoc, id).geometry;
          for (const field of ["x", "y", "width", "height", "rotation"] as const) {
            if (!close(now[field], was[field])) problems.push(`base ${id} ${field} ${now[field]}, asked ${was[field]}`);
          }
        }
        if ((nodeOf(afterDoc, watch).width_overrides ?? []).length > 0) problems.push("watch gained a width override");
        const rangedAfter = F.boxesOf(reparentRenderer, documentForRange(afterDoc, "narrow"));
        expectBox(problems, "range width takes 137", boxOf(rangedAfter, target), { width: place.name.includes("smallest") ? 100 : 137 });
        return problems;
      })).toEqual([]);
    });
  }
});
