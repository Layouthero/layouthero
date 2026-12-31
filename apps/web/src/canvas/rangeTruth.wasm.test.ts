/**
 * @vitest-environment node
 *
 * A gesture does exactly what the person asked, while the canvas shows a width range: the phone frame is
 * 390 wide and the range "Phone" covers 0 to 600, so the engine draws the values of that range. Every edit
 * below is called the way `CanvasViewport.tsx` and the layer list call it, with the scene drawn at 390 px,
 * and is sent through `F.send` (`lookTruth.fixture.ts`, as `routes/Design.tsx` sends it). The drawn box
 * must be the asked one to 0.05 px; the same screen laid out wide (the top frame made wider than the range)
 * must be as before when the value that changed is one the layer has of its own in the range; a layer
 * without a value of its own changes the base and the wide layout follows. X, Y and rotation are shared
 * and may change in the base. One undo gives back the same bytes, both cores say the same, and
 * `validateStrict` passes. Expectations are written from the gesture alone, before the code is looked at:
 * where the code gives another box the case is `it.fails`, with the place in the code and the smallest
 * case named in `FINDINGS`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  canonicalJson,
  DocumentStore,
  createFollowingStore,
  fromJson,
  nodeForRange,
  parseId,
  toJson,
  validateStrict,
  type Document,
  type Node,
  type Operation,
  type Page,
} from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import * as F from "./lookTruth.fixture.ts";
import { buildArrange } from "./arrange.ts";
import { autoLayoutCommand } from "./autoLayout.ts";
import { canvasEdits, shownPage } from "./drawnRange.ts";
import { detachInstanceCommand } from "./componentCommand.ts";
import { createComponentFromNodeCommand } from "./componentCommand.ts";
import { dropCommand } from "./dropCommand.ts";
import { dropFinder } from "./dropTarget.ts";
import { duplicateSelectionCommand } from "./duplicate.ts";
import { fitOrFill } from "./fitFill.ts";
import { groupSelectionCommand, keyboardReparentCommand, reparentCommand, ungroupSelectionCommand } from "./hierarchyCommand.ts";
import { limitsOf, resizeLayers } from "./keyResize.ts";
import { nudgeLayers } from "./nudge.ts";
import { computeResizedRect, heldAtLimits, resizeTurnedRect } from "./resizeRect.ts";
import { withRangeSizes } from "./rangeKeep.ts";
import { resizeOperations, turnOperations } from "./scaleLayers.ts";
import { sceneBoxes } from "./shownGeometry.ts";
import { turnPoint, turnedBounds } from "./turnedBox.ts";
import type { SceneBox } from "./types.ts";

const TOL = 0.05;
const edges = (pins: unknown): string => JSON.stringify(pins, (key, value: unknown) => (key === "offset" || key === "start" || key === "end" ? undefined : value));
const PAGE = "pg";
const PHONE = "phone";
const WIDE = "wide";

function canonical(document: Document): string {
  const wire = JSON.parse(toJson(document)) as { manifest: Record<string, unknown> };
  delete wire.manifest.revision;
  delete wire.manifest.created_at;
  delete wire.manifest.updated_at;
  return canonicalJson(wire);
}
const pageOnly = (document: Document): string => {
  const wire = JSON.parse(toJson(document)) as { manifest: Record<string, unknown> };
  delete wire.manifest.revision;
  delete wire.manifest.created_at;
  delete wire.manifest.updated_at;
  return canonicalJson(wire.manifest.pages);
};
const close = (got: number, want: number): boolean => Math.abs(got - want) <= TOL;
const boxOf = (boxes: readonly SceneBox[], id: string): SceneBox | undefined => boxes.find((box) => box.id === id);
const pageOf = (document: Document): Page => F.pageOf(document, PAGE);
const nodeOf = (document: Document, id: string): Node => pageOf(document).nodes.find((node) => node.id.value === id)!;
const drawnNode = (document: Document, id: string): Node => nodeForRange(nodeOf(document, id), PHONE);
const parentOf = (document: Document, node: Node): Node | undefined => (node.parent_id ? nodeOf(document, node.parent_id.value) : undefined);
const drawnParent = (document: Document, id: string): Node | undefined => {
  const parent = parentOf(document, nodeOf(document, id));
  return parent ? nodeForRange(parent, PHONE) : undefined;
};
const clamp = (value: number, lo: number, hi: number): number => Math.min(Math.max(value, lo), Math.max(hi, lo));

function expectBox(problems: string[], label: string, got: SceneBox | undefined, want: Partial<SceneBox>): void {
  if (!got) {
    problems.push(`${label}: no box`);
    return;
  }
  for (const [key, value] of Object.entries(want)) {
    const actual = (got as unknown as Record<string, number>)[key]!;
    if (!close(actual, value as number)) problems.push(`${label}: ${key} ${actual}, asked ${value}`);
  }
}

const attempt = (store: DocumentStore, ...operations: Operation[]): void => {
  const result = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations });
  if (!result.ok) throw new Error(`${operations.map((op) => op.kind).join("+")}: ${result.error.message}`);
};
const add = (store: DocumentStore, node: Node): void =>
  attempt(store, { kind: "CreateNode", node, ...(node.parent_id ? {} : { page_id: parseId(PAGE) }) });
const rect = (id: string, parent: string | null, at: [number, number, number, number], over: Record<string, unknown> = {}): Node =>
  F.leaf(id, "rect", parent, at, over);
const frameNode = (id: string, parent: string | null, at: [number, number, number, number], over: Record<string, unknown> = {}): Node =>
  F.leaf(id, "frame", parent, at, { layout: { kind: "none" }, ...over });
const own = (store: DocumentStore, id: string, set: Record<string, unknown>): void =>
  attempt(store, { kind: "SetWidthOverride", id: parseId(id), range_ids: [parseId(PHONE)], set } as Operation);

const PAD = { top: 10, right: 10, bottom: 10, left: 10 };
const rowLayout = { kind: "row", gap: 10, padding: PAD, align: "start" } as const;
const grid3Layout = { kind: "grid", columns: 3, gap: 10, row_gap: 10, padding: PAD, align: "start" } as const;
const grid2Layout = { kind: "grid", columns: 2, gap: 10, row_gap: 10, padding: PAD, align: "start" } as const;

interface Built {
  document: Document;
  target: string;
  selection: string[];
  watch: string;
}
interface RangeCase {
  name: string;
  build: () => Built;
}

/** Ranges, the phone screen, and the children of one parent: a previous frame, the target, two siblings. */
function standardParent(store: DocumentStore, parent: string | null, at: [number, number, number, number], layout: unknown = { kind: "none" }, sizeMode?: [string, string]): void {
  add(store, frameNode(parent!, null, at, { layout, ...(sizeMode ? { size_mode: sizeMode } : {}) }));
  add(store, frameNode("prevFrame", parent, [10, 70, 120, 50]));
  add(store, rect("target", parent, [10, 10, 40, 24]));
  add(store, rect("sib", parent, [70, 10, 40, 24]));
  add(store, rect("sib2", parent, [140, 10, 40, 24]));
}

function withRanges(store: DocumentStore): void {
  attempt(store, { kind: "DefineBreakpoint", breakpoint: { id: parseId(PHONE), name: "Phone", min_width: 0, max_width: 600 } });
  attempt(store, { kind: "DefineBreakpoint", breakpoint: { id: parseId(WIDE), name: "Wide", min_width: 600, max_width: null } });
}

function standard(setup?: (store: DocumentStore) => void, parentLayout: unknown = { kind: "none" }, parentSizeMode?: [string, string]): Built {
  const store = F.storeOf(F.emptyDocument());
  withRanges(store);
  standardParent(store, "screen", [0, 0, 390, 400], parentLayout, parentSizeMode);
  add(store, rect("watch", null, [20, 460, 40, 24]));
  if (setup) setup(store);
  return { document: store.getDocument() as Document, target: "target", selection: ["target", "sib", "sib2"], watch: "watch" };
}

const CASES: RangeCase[] = [
  { name: "own size", build: () => standard((store) => own(store, "target", { size: { width: 48, height: 30 }, size_mode: ["fixed", "fixed"] })) },
  { name: "no own value", build: () => standard() },
  { name: "fill in range, fixed in base", build: () => standard((store) => own(store, "target", { size_mode: ["fill", "fixed"] }), rowLayout) },
  { name: "percent in range", build: () => standard((store) => own(store, "target", { size_rel: { width: { percent: 50, of: "parent" } } })) },
  { name: "own min and max", build: () => standard((store) => own(store, "target", { min: [30, 20], max: [100, 60] })) },
  { name: "own pins, none in base", build: () => standard((store) => own(store, "target", { placement: { x: { kind: "start", offset: 10 }, y: { kind: "start", offset: 10 } } })) },
  {
    name: "no pins in range, pins in base",
    build: () => {
      const store = F.storeOf(F.emptyDocument());
      withRanges(store);
      add(store, frameNode("screen", null, [0, 0, 390, 400]));
      add(store, frameNode("prevFrame", "screen", [10, 70, 120, 50]));
      add(store, rect("target", "screen", [0, 0, 40, 24], { placement: { x: { kind: "start", offset: 10 }, y: { kind: "start", offset: 10 } } }));
      add(store, rect("sib", "screen", [70, 10, 40, 24]));
      add(store, rect("sib2", "screen", [140, 10, 40, 24]));
      add(store, rect("watch", null, [20, 460, 40, 24]));
      own(store, "target", { placement: null });
      return { document: store.getDocument() as Document, target: "target", selection: ["target", "sib", "sib2"], watch: "watch" };
    },
  },
  {
    name: "other pins in range",
    build: () => {
      const store = F.storeOf(F.emptyDocument());
      withRanges(store);
      add(store, frameNode("screen", null, [0, 0, 390, 400]));
      add(store, frameNode("prevFrame", "screen", [10, 70, 120, 50]));
      add(store, rect("target", "screen", [0, 0, 40, 24], { placement: { x: { kind: "start", offset: 10 }, y: { kind: "start", offset: 10 } } }));
      add(store, rect("sib", "screen", [70, 10, 40, 24]));
      add(store, rect("sib2", "screen", [140, 10, 40, 24]));
      add(store, rect("watch", null, [20, 460, 40, 24]));
      own(store, "target", { placement: { x: { kind: "end", offset: 10 }, y: { kind: "start", offset: 10 } } });
      return { document: store.getDocument() as Document, target: "target", selection: ["target", "sib", "sib2"], watch: "watch" };
    },
  },
  { name: "own cell in grid", build: () => standard((store) => own(store, "target", { grid_cell: { column: 2, row: 1 } }), grid3Layout) },
  {
    name: "hidden in base, visible in range",
    build: () => standard((store) => {
      const doc = store.getDocument() as Document;
      attempt(store, { kind: "UpdateNode", id: parseId("target"), patch: { visible: false } } as Operation);
      own(store, "target", { visible: true });
      void doc;
    }),
  },
  {
    name: "parent row in range, none in base",
    build: () => {
      const store = F.storeOf(F.emptyDocument());
      withRanges(store);
      add(store, frameNode("screen", null, [0, 0, 390, 400]));
      add(store, frameNode("parent", "screen", [0, 0, 390, 140]));
      add(store, frameNode("prevFrame", "parent", [10, 70, 120, 50]));
      add(store, rect("target", "parent", [10, 10, 40, 24]));
      add(store, rect("sib", "parent", [70, 10, 40, 24]));
      add(store, rect("sib2", "parent", [140, 10, 40, 24]));
      add(store, rect("watch", null, [20, 460, 40, 24]));
      own(store, "parent", { layout: rowLayout });
      return { document: store.getDocument() as Document, target: "target", selection: ["target", "sib", "sib2"], watch: "watch" };
    },
  },
  {
    name: "parent none in range, row in base",
    build: () => {
      const store = F.storeOf(F.emptyDocument());
      withRanges(store);
      add(store, frameNode("screen", null, [0, 0, 390, 400]));
      add(store, frameNode("parent", "screen", [0, 0, 390, 140], { layout: rowLayout }));
      add(store, frameNode("prevFrame", "parent", [10, 70, 120, 50]));
      add(store, rect("target", "parent", [10, 10, 40, 24]));
      add(store, rect("sib", "parent", [70, 10, 40, 24]));
      add(store, rect("sib2", "parent", [140, 10, 40, 24]));
      add(store, rect("watch", null, [20, 460, 40, 24]));
      own(store, "parent", { layout: { kind: "none" } });
      return { document: store.getDocument() as Document, target: "target", selection: ["target", "sib", "sib2"], watch: "watch" };
    },
  },
  {
    name: "parent grid other columns in range",
    build: () => {
      const store = F.storeOf(F.emptyDocument());
      withRanges(store);
      add(store, frameNode("screen", null, [0, 0, 390, 400]));
      add(store, frameNode("parent", "screen", [0, 0, 390, 140], { layout: grid3Layout }));
      add(store, frameNode("prevFrame", "parent", [10, 70, 120, 50]));
      add(store, rect("target", "parent", [10, 10, 40, 24]));
      add(store, rect("sib", "parent", [70, 10, 40, 24]));
      add(store, rect("sib2", "parent", [140, 10, 40, 24]));
      add(store, rect("watch", null, [20, 460, 40, 24]));
      own(store, "parent", { layout: grid2Layout });
      return { document: store.getDocument() as Document, target: "target", selection: ["target", "sib", "sib2"], watch: "watch" };
    },
  },
  {
    name: "instance with own size",
    build: () => {
      const store = F.storeOf(F.emptyDocument());
      withRanges(store);
      add(store, frameNode("source", null, [500, 400, 120, 80]));
      add(store, rect("inner", "source", [10, 10, 40, 24]));
      const made = createComponentFromNodeCommand({ document: store.getDocument() as Document, pageId: PAGE, sourceNodeId: "source", name: "Made" });
      if (!made.ok) throw new Error(`component: ${made.message}`);
      attempt(store, ...made.batch.operations);
      add(store, frameNode("screen", null, [0, 0, 390, 400]));
      add(store, frameNode("prevFrame", "screen", [10, 70, 120, 50]));
      attempt(store, {
        kind: "CreateInstance",
        id: parseId("target"),
        component_id: parseId(made.componentId!),
        page_id: parseId(PAGE),
        parent_id: parseId("screen"),
        geometry: { x: 10, y: 10, width: 120, height: 80, rotation: 0 },
      } as Operation);
      add(store, rect("sib", "screen", [70, 10, 40, 24]));
      add(store, rect("sib2", "screen", [140, 10, 40, 24]));
      add(store, rect("watch", null, [20, 460, 40, 24]));
      own(store, "target", { size: { width: 48, height: 30 }, size_mode: ["fixed", "fixed"] });
      return { document: store.getDocument() as Document, target: "target", selection: ["target"], watch: "watch" };
    },
  },
  {
    name: "in a group",
    build: () => {
      const store = F.storeOf(F.emptyDocument());
      withRanges(store);
      add(store, frameNode("screen", null, [0, 0, 390, 400]));
      add(store, F.leaf("grp", "group", "screen", [0, 0, 200, 80], {}));
      add(store, rect("target", "grp", [10, 10, 40, 24]));
      add(store, rect("sib", "grp", [70, 10, 40, 24]));
      add(store, rect("watch", null, [20, 460, 40, 24]));
      own(store, "target", { size: { width: 48, height: 30 }, size_mode: ["fixed", "fixed"] });
      return { document: store.getDocument() as Document, target: "target", selection: ["target", "sib"], watch: "watch" };
    },
  },
  { name: "frame fills preview width", build: () => standard((store) => own(store, "target", { size: { width: 48, height: 30 }, size_mode: ["fixed", "fixed"] }), { kind: "none" }, ["fill", "fixed"]) },
];

/** The boxes the canvas shows at a preview width. */
function boxesAt(renderer: RustRenderer, document: Document, width: number): SceneBox[] {
  return sceneBoxes(renderer.projectShapes(document, width, 700) as never);
}
/** The same screen laid out wide: the phone screen is made 800 wide first, a filling one is projected at 800.
 * Only the screen is widened: after a move the target may stand on the page, and its own width is not the screen's. */
function wideBoxes(renderer: RustRenderer, document: Document, _targetId: string): SceneBox[] {
  const clone = fromJson(toJson(document)) as Document;
  const screen = pageOf(clone).nodes.find((node) => node.id.value === "screen");
  if (screen && screen.size_mode[0] === "fixed") screen.geometry = { ...screen.geometry, width: 800 };
  return boxesAt(renderer, clone, 800);
}
const rangeTarget = (document: Document, drawn: readonly SceneBox[], chosen: string | null, id: string): string | null =>
  canvasEdits(document, pageOf(document), drawn, chosen).rangeOf(id);
const isLayoutDrawn = (document: Document, id: string): boolean => {
  const parent = drawnParent(document, id);
  return parent !== undefined && parent.layout.kind !== "none" && !drawnNode(document, id).placement;
};
/** The parent's layout is the same in the drawn range and in the base, so a move should keep the wide box too. */
const parentLayoutSame = (document: Document, id: string): boolean => {
  const drawn = drawnParent(document, id)?.layout.kind;
  const base = parentOf(document, nodeOf(document, id))?.layout.kind;
  return drawn === base;
};

type ModeId = "own" | "chosen" | "other";
interface Ctx {
  document: Document;
  drawn: SceneBox[];
  wide: SceneBox[];
  chosen: string | null;
  mode: ModeId;
  built: Built;
}
interface RunResult {
  base: Document;
  operations: Operation[];
  beforeDrawn?: SceneBox[];
  beforeWide?: SceneBox[];
  extra?: Record<string, unknown>;
}
interface Gesture {
  name: string;
  modes: ModeId[];
  applies?: (built: Built, rangeCase: RangeCase) => boolean;
  /** An empty batch is the right answer when the drawn view already stands as asked. */
  emptyOk?: (ctx: Ctx) => boolean;
  refusal?: (built: Built, ctx: Ctx) => string | null;
  run: (ctx: Ctx) => RunResult | null;
  check: (ctx: Ctx, before: { drawn: SceneBox[]; wide: SceneBox[] }, after: { drawn: SceneBox[]; wide: SceneBox[] }, baseDoc: Document, afterDoc: Document, result: RunResult) => string[];
}

/** Wide size must stay when the edit went to the range; when it went to the base, a fixed size follows. */
function wideSizeCheck(problems: string[], label: string, ctx: Ctx, before: { drawn: SceneBox[]; wide: SceneBox[] }, after: { drawn: SceneBox[]; wide: SceneBox[] }, baseDoc: Document, wantDrawn: Partial<SceneBox>): void {
  const wasWide = boxOf(before.wide, ctx.built.target);
  const nowWide = boxOf(after.wide, ctx.built.target);
  if (!wasWide || !nowWide) return; // Hidden in the base: there is no wide box to keep.
  if (rangeTarget(baseDoc, before.drawn, ctx.chosen, ctx.built.target)) {
    expectBox(problems, `${label} wide size`, nowWide, { width: wasWide.width, height: wasWide.height });
  } else {
    const drawn = drawnNode(baseDoc, ctx.built.target);
    if (drawn.size_mode[0] === "fixed" && !drawn.size_rel) {
      if (wantDrawn.width !== undefined) expectBox(problems, `${label} wide follows`, nowWide, { width: wantDrawn.width });
      if (wantDrawn.height !== undefined) expectBox(problems, `${label} wide follows`, nowWide, { height: wantDrawn.height });
    }
  }
}

function handleGesture(handle: "se" | "nw" | "w" | "n" | "e", wantW = 137, wantH = 53): Gesture {
  return {
    name: `resize handle ${handle} to ${wantW} x ${wantH}`,
    modes: ["own", "chosen", "other"],
    run: (ctx) => {
      const edits = canvasEdits(ctx.document, pageOf(ctx.document), ctx.drawn, ctx.chosen);
      const shown = edits.page.nodes.find((node) => node.id.value === ctx.built.target)!;
      const box = boxOf(ctx.drawn, ctx.built.target)!;
      const rotation = (shown.geometry.rotation % 360 + 360) % 360;
      const dx = handle === "nw" || handle === "w" ? box.width - wantW : handle === "e" || handle === "se" ? wantW - box.width : 0;
      const dy = handle === "nw" || handle === "n" ? box.height - wantH : handle === "se" ? wantH - box.height : 0;
      const rect = rotation === 0
        ? computeResizedRect(box, handle, dx, dy, false)
        : (() => { const d = turnPoint({ x: dx, y: dy }, { x: 0, y: 0 }, rotation); return resizeTurnedRect(box, rotation, handle, d.x, d.y, false, false); })();
      const held = heldAtLimits(box, rect, rotation, limitsOf(ctx.document, shown), false);
      return { base: ctx.document, operations: edits.send(resizeOperations(edits.page, ctx.drawn, new Map([[ctx.built.target, held]]))) };
    },
    check: (ctx, before, after, baseDoc) => {
      const problems: string[] = [];
      const was = boxOf(before.drawn, ctx.built.target)!;
      const now = boxOf(after.drawn, ctx.built.target);
      const drawn = drawnNode(baseDoc, ctx.built.target);
      const targetW = handle === "nw" || handle === "w" || handle === "e" || handle === "se" ? clamp(wantW, drawn.min[0], drawn.max[0]) : was.width;
      const targetH = handle === "nw" || handle === "n" || handle === "se" ? clamp(wantH, drawn.min[1], drawn.max[1]) : was.height;
      if (isLayoutDrawn(baseDoc, ctx.built.target) || (drawn.geometry.rotation % 360) !== 0) {
        expectBox(problems, `handle ${handle}`, now, { width: targetW, height: targetH });
      } else {
        expectBox(problems, `handle ${handle}`, now, {
          width: targetW,
          height: targetH,
          x: handle === "nw" || handle === "w" ? was.x + was.width - targetW : was.x,
          y: handle === "nw" || handle === "n" ? was.y + was.height - targetH : was.y,
        });
      }
      wideSizeCheck(problems, `handle ${handle}`, ctx, before, after, baseDoc, { width: targetW, height: targetH });
      return problems;
    },
  };
}

function dropTo(ctx: Ctx, document: Document, drawn: SceneBox[], target: string, at: { x: number; y: number }, extra: Record<string, unknown> = {}): RunResult | null {
  const finder = dropFinder(shownPage(document, pageOf(document), drawn), drawn, [target]);
  const startBox = boxOf(drawn, target)!;
  const start = { x: startBox.x + startBox.width / 2, y: startBox.y + startBox.height / 2 };
  const result = dropCommand({
    document, pageId: PAGE, sceneNodes: drawn, ids: [target],
    dx: at.x - start.x, dy: at.y - start.y,
    from: finder.frameAt(start.x, start.y), to: finder.frameAt(at.x, at.y),
    finder, at, chosenRangeId: ctx.chosen, ...extra,
  } as Parameters<typeof dropCommand>[0]);
  return result.ok ? { base: document, operations: result.batch.operations } : null;
}

const freeParent = (built: Built): boolean => nodeOf(built.document, built.target).parent_id !== null;
const sameParentSelection = (built: Built): boolean => {
  const parent = nodeOf(built.document, built.target).parent_id?.value ?? null;
  return built.selection.every((id) => (nodeOf(built.document, id).parent_id?.value ?? null) === parent);
};

/** The values of the ranges are those of the source; the pins stand elsewhere, and the boxes say where. */
const sameButPins = (document: Document, copy: string, source: string): boolean => {
  const values = (id: string) => JSON.stringify((nodeOf(document, id).width_overrides ?? []).map((own) => ({ ...own, set: { ...own.set, placement: own.set.placement && true } })));
  return values(copy) === values(source);
};

/**
 * The wide view after a move of the layer to another parent. Away from its screen (the page, or another screen) there
 * is no wide view of it any more: it is drawn as at the narrow one, its range values along. Inside its screen it keeps
 * its wide size; X and Y are shared by all widths, so where a layout placed it before, the place is not asked.
 */
function wideAfterMove(problems: string[], label: string, ctx: Ctx, before: { wide: SceneBox[] }, after: { drawn: SceneBox[]; wide: SceneBox[] }, baseDoc: Document, afterDoc: Document): void {
  const nowWide = boxOf(after.wide, ctx.built.target);
  const now = boxOf(after.drawn, ctx.built.target);
  if (nodeOf(afterDoc, ctx.built.target).parent_id === null) {
    if (now && nowWide) expectBox(problems, `${label}, wide`, nowWide, { x: now.x, y: now.y, width: now.width, height: now.height });
    const sizes = (document: Document) => JSON.stringify((nodeOf(document, ctx.built.target).width_overrides ?? []).map((own) => own.set.size).filter(Boolean));
    const was = nodeOf(baseDoc, ctx.built.target);
    // A size a range had stays as it was.
    if (!was.width_overrides?.some((own) => own.set.size_rel || own.set.size_mode?.includes("fill")) && sizes(afterDoc) !== sizes(baseDoc)) problems.push(`${label}: the range sizes changed`);
    return;
  }
  const wasWide = boxOf(before.wide, ctx.built.target);
  if (!wasWide || !parentLayoutSame(baseDoc, ctx.built.target)) return;
  const free = parentOf(baseDoc, nodeOf(baseDoc, ctx.built.target))?.layout.kind === "none";
  expectBox(problems, `${label} keeps the wide box`, nowWide, free ? { x: wasWide.x, y: wasWide.y, width: wasWide.width, height: wasWide.height } : { width: wasWide.width, height: wasWide.height });
}

const GESTURES: Gesture[] = [
  handleGesture("se"),
  handleGesture("nw"),
  handleGesture("w"),
  handleGesture("n"),
  handleGesture("e"),
  {
    name: "resize handle se far outside the limits",
    modes: ["own", "chosen", "other"],
    applies: (built) => {
      const parent = drawnParent(built.document, built.target);
      return parent === undefined || parent.layout.kind === "none";
    },
    run: (ctx) => {
      const edits = canvasEdits(ctx.document, pageOf(ctx.document), ctx.drawn, ctx.chosen);
      const shown = edits.page.nodes.find((node) => node.id.value === ctx.built.target)!;
      const box = boxOf(ctx.drawn, ctx.built.target)!;
      const rect = computeResizedRect(box, "se", 20000 - box.width, 20000 - box.height, false);
      const held = heldAtLimits(box, rect, 0, limitsOf(ctx.document, shown), false);
      return { base: ctx.document, operations: edits.send(resizeOperations(edits.page, ctx.drawn, new Map([[ctx.built.target, held]]))) };
    },
    check: (ctx, before, after, baseDoc) => {
      const problems: string[] = [];
      const was = boxOf(before.drawn, ctx.built.target)!;
      const drawn = drawnNode(baseDoc, ctx.built.target);
      expectBox(problems, "far outside stops at the limits", boxOf(after.drawn, ctx.built.target), { width: drawn.max[0], height: drawn.max[1], x: was.x, y: was.y });
      wideSizeCheck(problems, "far outside", ctx, before, after, baseDoc, { width: drawn.max[0], height: drawn.max[1] });
      return problems;
    },
  },
  {
    name: "resize keys by 11, 7",
    modes: ["own", "chosen", "other"],
    run: (ctx) => {
      const result = resizeLayers({ document: ctx.document, page: pageOf(ctx.document), sceneNodes: ctx.drawn, selection: [ctx.built.target], dw: 11, dh: 7, locale: "en", chosenRangeId: ctx.chosen });
      return result.batch ? { base: ctx.document, operations: result.batch.operations } : null;
    },
    check: (ctx, before, after, baseDoc) => {
      const problems: string[] = [];
      const was = boxOf(before.drawn, ctx.built.target)!;
      const drawn = drawnNode(baseDoc, ctx.built.target);
      const wantW = clamp(was.width + 11, drawn.min[0], drawn.max[0]);
      const wantH = clamp(was.height + 7, drawn.min[1], drawn.max[1]);
      expectBox(problems, "resize keys", boxOf(after.drawn, ctx.built.target), { width: wantW, height: wantH });
      wideSizeCheck(problems, "resize keys", ctx, before, after, baseDoc, { width: wantW, height: wantH });
      return problems;
    },
  },
  {
    name: "arrow right by 1",
    modes: ["own", "chosen", "other"],
    refusal: (built, ctx) => {
      const parent = drawnParent(built.document, built.target);
      const cell = drawnNode(built.document, built.target).grid_cell;
      return parent && parent.layout.kind !== "none" && !drawnNode(built.document, built.target).placement && !cell
        ? "nudge.ts: placedByParent / isLaidOut — a layer its parent puts in place is held"
        : null;
      void ctx;
    },
    run: (ctx) => {
      const result = nudgeLayers({ document: ctx.document, page: pageOf(ctx.document), selection: [ctx.built.target], dx: 1, dy: 0, locale: "en", chosenRangeId: ctx.chosen, sceneNodes: ctx.drawn });
      return result.batch ? { base: ctx.document, operations: result.batch.operations } : null;
    },
    check: (ctx, before, after, baseDoc, afterDoc) => {
      const problems: string[] = [];
      const was = boxOf(before.drawn, ctx.built.target)!;
      const drawn = drawnNode(baseDoc, ctx.built.target);
      const parent = drawnParent(baseDoc, ctx.built.target);
      if (parent?.layout.kind === "grid" && drawn.grid_cell) {
        const now = drawnNode(afterDoc, ctx.built.target).grid_cell;
        if (now?.column !== drawn.grid_cell.column + 1) problems.push(`arrow in a grid: cell column ${now?.column}, asked ${drawn.grid_cell.column + 1}`);
        return problems;
      }
      expectBox(problems, "arrow right", boxOf(after.drawn, ctx.built.target), { x: was.x + 1, y: was.y, width: was.width, height: was.height });
      if (drawn.placement && rangeTarget(baseDoc, before.drawn, ctx.chosen, ctx.built.target)) {
        const wasWide = boxOf(before.wide, ctx.built.target);
        expectBox(problems, "arrow wide stays (pins in the range)", boxOf(after.wide, ctx.built.target), wasWide ? { x: wasWide.x, y: wasWide.y, width: wasWide.width, height: wasWide.height } : {});
      }
      return problems;
    },
  },
  {
    name: "drag inside the parent by 11, 7",
    modes: ["own", "chosen", "other"],
    applies: (built) => drawnParent(built.document, built.target)?.layout.kind !== "grid",
    run: (ctx) => {
      const box = boxOf(ctx.drawn, ctx.built.target)!;
      return dropTo(ctx, ctx.document, ctx.drawn, ctx.built.target, { x: box.x + box.width / 2 + 11, y: box.y + box.height / 2 + 7 });
    },
    check: (ctx, before, after, baseDoc) => {
      const problems: string[] = [];
      const was = boxOf(before.drawn, ctx.built.target)!;
      if (isLayoutDrawn(baseDoc, ctx.built.target)) {
        expectBox(problems, "drag in a layout stays", boxOf(after.drawn, ctx.built.target), { x: was.x, y: was.y, width: was.width, height: was.height });
        return problems;
      }
      expectBox(problems, "drag inside", boxOf(after.drawn, ctx.built.target), { x: was.x + 11, y: was.y + 7, width: was.width, height: was.height });
      if (drawnNode(baseDoc, ctx.built.target).placement && rangeTarget(baseDoc, before.drawn, ctx.chosen, ctx.built.target)) {
        const wasWide = boxOf(before.wide, ctx.built.target);
        expectBox(problems, "drag wide stays (pins in the range)", boxOf(after.wide, ctx.built.target), wasWide ? { x: wasWide.x, y: wasWide.y, width: wasWide.width, height: wasWide.height } : {});
      }
      return problems;
    },
  },
  {
    name: "drag into another frame",
    modes: ["own", "chosen", "other"],
    run: (ctx) => {
      const store = F.storeOf(ctx.document);
      add(store, frameNode("dest", null, [600, 0, 200, 160]));
      const base = store.getDocument() as Document;
      const drawn = boxesAt(renderer, base, 390);
      const result = dropTo(ctx, base, drawn, ctx.built.target, { x: 700, y: 80 });
      return result ? { ...result, base, beforeDrawn: drawn, beforeWide: wideBoxes(renderer, base, ctx.built.target) } : null;
    },
    check: (ctx, before, after, _baseDoc, afterDoc) => {
      const problems: string[] = [];
      if (nodeOf(afterDoc, ctx.built.target).parent_id?.value !== "dest") problems.push(`drag into a frame: parent ${nodeOf(afterDoc, ctx.built.target).parent_id?.value}, asked dest`);
      const now = boxOf(after.drawn, ctx.built.target);
      expectBox(problems, "drag into a frame", now, now ? { x: 700 - now.width / 2, y: 80 - now.height / 2, width: boxOf(before.drawn, ctx.built.target)!.width, height: boxOf(before.drawn, ctx.built.target)!.height } : {});
      // Away from its screen there is no wide view of it any more: the layer is drawn as it was at the drop.
      const nowWide = boxOf(after.wide, ctx.built.target);
      if (now && nowWide) expectBox(problems, "drag into a frame, wide", nowWide, { x: now.x, y: now.y, width: now.width, height: now.height });
      return problems;
    },
  },
  {
    name: "drag to the page",
    modes: ["own", "chosen", "other"],
    run: (ctx) => dropTo(ctx, ctx.document, ctx.drawn, ctx.built.target, { x: 700, y: 320 }),
    check: (ctx, before, after, _baseDoc, afterDoc) => {
      const problems: string[] = [];
      if (nodeOf(afterDoc, ctx.built.target).parent_id !== null) problems.push(`drag to the page: parent ${nodeOf(afterDoc, ctx.built.target).parent_id?.value}, asked page`);
      const now = boxOf(after.drawn, ctx.built.target);
      expectBox(problems, "drag to the page", now, now ? { x: 700 - now.width / 2, y: 320 - now.height / 2, width: boxOf(before.drawn, ctx.built.target)!.width, height: boxOf(before.drawn, ctx.built.target)!.height } : {});
      // Away from its screen there is no wide view of it any more: the layer is drawn as it was at the drop.
      const nowWide = boxOf(after.wide, ctx.built.target);
      if (now && nowWide) expectBox(problems, "drag to the page, wide", nowWide, { x: now.x, y: now.y, width: now.width, height: now.height });
      return problems;
    },
  },
  {
    name: "drag with Alt copies",
    modes: ["own", "chosen", "other"],
    applies: (built) => !isLayoutDrawn(built.document, built.target) && drawnParent(built.document, built.target)?.layout.kind !== "grid" && nodeOf(built.document, built.target).kind !== "instance",
    run: (ctx) => {
      const box = boxOf(ctx.drawn, ctx.built.target)!;
      return dropTo(ctx, ctx.document, ctx.drawn, ctx.built.target, { x: box.x + box.width / 2 + 11, y: box.y + box.height / 2 + 7 }, { copyOf: (id: string) => (id === ctx.built.target ? "targetCopy" : undefined) });
    },
    check: (ctx, before, after, baseDoc, afterDoc) => {
      const problems: string[] = [];
      const was = boxOf(before.drawn, ctx.built.target)!;
      expectBox(problems, "Alt copy leaves the source", boxOf(after.drawn, ctx.built.target), { x: was.x, y: was.y, width: was.width, height: was.height });
      expectBox(problems, "Alt copy", boxOf(after.drawn, "targetCopy"), { x: was.x + 11, y: was.y + 7, width: was.width, height: was.height });
      // In a wide layout parent the copy is placed by that layout, not by the drag; only a free wide parent keeps the drag's place.
      const wasWide = boxOf(before.wide, ctx.built.target);
      const nowWide = boxOf(after.wide, "targetCopy");
      if (wasWide && nowWide && parentOf(baseDoc, nodeOf(baseDoc, ctx.built.target))?.layout.kind === "none") expectBox(problems, "Alt copy, wide", nowWide, { x: wasWide.x + 11, y: wasWide.y + 7, width: wasWide.width, height: wasWide.height });
      if (!sameButPins(afterDoc, "targetCopy", ctx.built.target)) problems.push("Alt copy: width overrides differ from the source");
      return problems;
    },
  },
  {
    name: "align left",
    modes: ["own", "chosen"],
    applies: (built) => built.selection.length >= 2 && sameParentSelection(built) && nodeOf(built.document, built.target).kind !== "instance",
    refusal: (built) => {
      for (const id of built.selection) {
        // Asked of the layer and its parent as the canvas shows them.
        const node = drawnNode(built.document, id);
        if (node.placement) return "arrange.ts: positionBlock — an anchored (pinned) layer is refused";
        const parent = drawnParent(built.document, id);
        if (parent && parent.layout.kind !== "none") return "arrange.ts: positionBlock — a layer of an auto layout is refused";
      }
      return null;
    },
    run: (ctx) => {
      const made = buildArrange({ document: ctx.document, pageId: PAGE, selection: ctx.built.selection, sceneNodes: ctx.drawn, action: { kind: "align", mode: "left" } });
      return made.ok ? { base: ctx.document, operations: made.batch.operations } : null;
    },
    check: (ctx, before, after) => {
      const problems: string[] = [];
      const left = Math.min(...ctx.built.selection.map((id) => boxOf(before.drawn, id)!.x));
      expectBox(problems, "align left", boxOf(after.drawn, ctx.built.target), { x: left });
      const leftWide = Math.min(...ctx.built.selection.map((id) => boxOf(before.wide, id)!.x));
      expectBox(problems, "align left, wide", boxOf(after.wide, ctx.built.target), { x: leftWide });
      return problems;
    },
  },
  {
    name: "distribute horizontal",
    modes: ["own", "chosen"],
    applies: (built, rangeCase) => rangeCase.name !== "percent in range" && built.selection.length >= 3 && sameParentSelection(built),
    emptyOk: (ctx) => {
      const [a, b, c] = ctx.built.selection.map((id) => turnedBounds(boxOf(ctx.drawn, id)!)).sort((x, y) => x.x - y.x);
      return close(b!.x - (a!.x + a!.width), c!.x - (b!.x + b!.width));
    },
    refusal: (built) => {
      for (const id of built.selection) {
        // Asked of the layer and its parent as the canvas shows them.
        const node = drawnNode(built.document, id);
        if (node.placement) return "arrange.ts: positionBlock — an anchored (pinned) layer is refused";
        const parent = drawnParent(built.document, id);
        if (parent && parent.layout.kind !== "none") return "arrange.ts: positionBlock — a layer of an auto layout is refused";
      }
      return null;
    },
    run: (ctx) => {
      const made = buildArrange({ document: ctx.document, pageId: PAGE, selection: ctx.built.selection, sceneNodes: ctx.drawn, action: { kind: "distribute", axis: "horizontal" } });
      return made.ok ? { base: ctx.document, operations: made.batch.operations } : null;
    },
    check: (ctx, before, after) => {
      const problems: string[] = [];
      const gapsOf = (boxes: readonly SceneBox[]): [number, number] => {
        const [a, b, c] = ctx.built.selection.map((id) => turnedBounds(boxOf(boxes, id)!)).sort((x, y) => x.x - y.x);
        return [b!.x - (a!.x + a!.width), c!.x - (b!.x + b!.width)];
      };
      const [d1, d2] = gapsOf(after.drawn);
      if (!close(d1, d2)) problems.push(`distribute drawn: gaps ${d1} and ${d2}`);
      // Equal wide gaps follow only when the drawn widths are the wide widths; a range size changes the gaps in the other view.
      if (ctx.built.selection.every((id) => close(boxOf(before.drawn, id)!.width, boxOf(before.wide, id)!.width))) {
        const [w1, w2] = gapsOf(after.wide);
        if (!close(w1, w2)) problems.push(`distribute wide: gaps ${w1} and ${w2}`);
      }
      return problems;
    },
  },
  {
    name: "fill the parent",
    modes: ["own", "chosen"],
    applies: (built) => {
      const node = nodeOf(built.document, built.target);
      const parent = parentOf(built.document, node);
      const drawn = drawnParent(built.document, built.target);
      return parent !== undefined && parent.layout.kind === "none" && drawn !== undefined && drawn.layout.kind === "none" && node.kind !== "instance";
    },
    refusal: (built) => {
      const node = drawnNode(built.document, built.target);
      if (!node.visible) return "fitFill.ts: selectionBlock — a layer the canvas does not show is refused";
      if (node.placement) return "fitFill.ts: isAnchored — a pinned layer is refused";
      return null;
    },
    run: (ctx) => {
      const built = fitOrFill({ document: ctx.document, pageId: PAGE, id: ctx.built.target, how: "fill", axes: { x: true, y: true }, sceneNodes: ctx.drawn, chosenRangeId: ctx.chosen });
      return built.ok ? { base: ctx.document, operations: built.batch.operations } : null;
    },
    check: (ctx, before, after, baseDoc) => {
      const problems: string[] = [];
      const parent = drawnParent(baseDoc, ctx.built.target)!;
      const parentBox = boxOf(before.drawn, parent.id.value)!;
      const drawn = drawnNode(baseDoc, ctx.built.target);
      expectBox(problems, "fill the parent", boxOf(after.drawn, ctx.built.target), {
        x: parentBox.x, y: parentBox.y,
        width: clamp(parentBox.width, drawn.min[0], drawn.max[0]),
        height: clamp(parentBox.height, drawn.min[1], drawn.max[1]),
      });
      return problems;
    },
  },
  {
    name: "group",
    modes: ["own", "chosen"],
    applies: (built) => built.selection.length >= 2 && sameParentSelection(built) && parentOf(built.document, nodeOf(built.document, built.target))?.layout.kind === "none",
    run: (ctx) => {
      const made = groupSelectionCommand({ document: ctx.document, pageId: PAGE, selection: ctx.built.selection, sceneNodes: ctx.drawn, makeId: () => "grpNew" });
      return made.ok ? { base: ctx.document, operations: made.batch.operations, extra: { newId: made.selection[0] } } : null;
    },
    check: (ctx, before, after, baseDoc, afterDoc, result) => {
      const problems: string[] = [];
      for (const id of ctx.built.selection) {
        const was = boxOf(before.drawn, id)!;
        expectBox(problems, `group keeps ${id}`, boxOf(after.drawn, id), { x: was.x, y: was.y, width: was.width, height: was.height });
        // What the range says stays said. A size it did not have may be stored beside it; a percent, which would be one
        // of the group from now on, is the drawn size; pins keep their edges, counted from those of the group.
        for (const { range_ids, set } of nodeOf(baseDoc, id).width_overrides ?? []) {
          const now = nodeOf(afterDoc, id).width_overrides?.find((entry) => entry.range_ids[0]!.value === range_ids[0]!.value)?.set as Record<string, unknown> | undefined;
          for (const [name, value] of Object.entries(set)) {
            const kept = name === "size_rel" ? now?.["size_rel"] === null : name === "size" ? Object.entries(value as object).every(([side, length]) => (now?.["size"] as Record<string, unknown> | undefined)?.[side] === length) : name === "placement" ? edges(now?.[name]) === edges(value) : JSON.stringify(now?.[name]) === JSON.stringify(value);
            if (!kept) problems.push(`group: ${id} lost its width overrides (${name})`);
          }
        }
      }
      const newId = result.extra?.newId as string;
      if (nodeOf(afterDoc, newId).kind !== "group") problems.push(`group: made a ${nodeOf(afterDoc, newId).kind}, asked a group`);
      const boxes = ctx.built.selection.map((id) => boxOf(before.drawn, id)!);
      expectBox(problems, "group box is the union", boxOf(after.drawn, newId), {
        x: Math.min(...boxes.map((box) => box.x)), y: Math.min(...boxes.map((box) => box.y)),
        width: Math.max(...boxes.map((box) => box.x + box.width)) - Math.min(...boxes.map((box) => box.x)),
        height: Math.max(...boxes.map((box) => box.y + box.height)) - Math.min(...boxes.map((box) => box.y)),
      });
      return problems;
    },
  },
  {
    name: "frame around",
    modes: ["own", "chosen"],
    applies: (built) => built.selection.length >= 2 && sameParentSelection(built) && parentOf(built.document, nodeOf(built.document, built.target))?.layout.kind === "none",
    run: (ctx) => {
      const made = groupSelectionCommand({ document: ctx.document, pageId: PAGE, selection: ctx.built.selection, sceneNodes: ctx.drawn, into: "frame", makeId: () => "frameNew" });
      return made.ok ? { base: ctx.document, operations: made.batch.operations, extra: { newId: made.selection[0] } } : null;
    },
    check: (ctx, before, after, _baseDoc, afterDoc, result) => {
      const problems: string[] = [];
      for (const id of ctx.built.selection) {
        const was = boxOf(before.drawn, id)!;
        expectBox(problems, `frame around keeps ${id}`, boxOf(after.drawn, id), { x: was.x, y: was.y, width: was.width, height: was.height });
      }
      const newId = result.extra?.newId as string;
      if (nodeOf(afterDoc, newId).kind !== "frame") problems.push(`frame around: made a ${nodeOf(afterDoc, newId).kind}, asked a frame`);
      const boxes = ctx.built.selection.map((id) => boxOf(before.drawn, id)!);
      expectBox(problems, "frame box is the union", boxOf(after.drawn, newId), {
        x: Math.min(...boxes.map((box) => box.x)), y: Math.min(...boxes.map((box) => box.y)),
        width: Math.max(...boxes.map((box) => box.x + box.width)) - Math.min(...boxes.map((box) => box.x)),
        height: Math.max(...boxes.map((box) => box.y + box.height)) - Math.min(...boxes.map((box) => box.y)),
      });
      return problems;
    },
  },
  {
    name: "auto layout around",
    modes: ["own", "chosen"],
    applies: (built, rangeCase) => rangeCase.name !== "percent in range" && built.selection.length >= 2 && sameParentSelection(built) && parentOf(built.document, nodeOf(built.document, built.target))?.layout.kind === "none",
    run: (ctx) => {
      const made = autoLayoutCommand({ document: ctx.document, pageId: PAGE, selection: ctx.built.selection, sceneNodes: ctx.drawn, makeId: () => "autoNew" });
      return made.ok ? { base: ctx.document, operations: made.batch.operations, extra: { newId: made.selection[0] } } : null;
    },
    check: (ctx, before, after, _baseDoc, afterDoc, result) => {
      const problems: string[] = [];
      // With two layers there is one gap, so the layout fits them as they stand. With three, a layout evens
      // the gaps and the places follow; only the sizes stay.
      for (const id of ctx.built.selection) {
        const was = boxOf(before.drawn, id)!;
        expectBox(problems, `auto layout keeps ${id}`, boxOf(after.drawn, id), ctx.built.selection.length === 2
          ? { x: was.x, y: was.y, width: was.width, height: was.height }
          : { width: was.width, height: was.height });
      }
      const newId = result.extra?.newId as string;
      if (nodeOf(afterDoc, newId).kind !== "frame" || nodeOf(afterDoc, newId).layout.kind === "none") problems.push(`auto layout: made a ${nodeOf(afterDoc, newId).kind} with layout ${nodeOf(afterDoc, newId).layout.kind}`);
      return problems;
    },
  },
  {
    name: "ungroup",
    modes: ["own", "chosen"],
    applies: (built) => built.selection.length >= 2 && sameParentSelection(built) && parentOf(built.document, nodeOf(built.document, built.target))?.layout.kind === "none",
    run: (ctx) => {
      const grouped = groupSelectionCommand({ document: ctx.document, pageId: PAGE, selection: ctx.built.selection, sceneNodes: ctx.drawn, makeId: () => "grpNew" });
      if (!grouped.ok) return null;
      // Grouped as the editor does it, with the step that keeps the sizes: a percent does not become one of the group.
      const main = F.storeOf(ctx.document);
      if (!main.applyBatch(withRangeSizes(ctx.document, F.editorBatch(ctx.document, grouped.batch, ctx.drawn), (view) => boxesAt(renderer, view, 1440), ctx.drawn)).ok) return null;
      const groupedDoc = main.getDocument() as Document;
      const back = ungroupSelectionCommand({ document: groupedDoc, pageId: PAGE, selection: grouped.selection, sceneNodes: boxesAt(renderer, groupedDoc, 390) });
      return back.ok ? { base: groupedDoc, operations: back.batch.operations, beforeDrawn: boxesAt(renderer, groupedDoc, 390), beforeWide: wideBoxes(renderer, groupedDoc, ctx.built.target) } : null;
    },
    check: (ctx, _before, after, _baseDoc, afterDoc) => {
      const problems: string[] = [];
      // Ungroup is judged against the document before the group, not against the grouped one.
      for (const id of ctx.built.selection) {
        const was = boxOf(ctx.drawn, id)!;
        expectBox(problems, `ungroup keeps ${id}`, boxOf(after.drawn, id), { x: was.x, y: was.y, width: was.width, height: was.height });
      }
      if (nodeOf(afterDoc, ctx.built.target).parent_id?.value !== nodeOf(ctx.document, ctx.built.target).parent_id?.value) problems.push("ungroup: target is not back in its parent");
      return problems;
    },
  },
  {
    name: "reparent out by the layer list",
    modes: ["own", "chosen"],
    applies: freeParent,
    run: (ctx) => {
      const made = reparentCommand({ document: ctx.document, pageId: PAGE, ids: [ctx.built.target], parentId: null, index: pageOf(ctx.document).ordered_root_ids.length, sceneNodes: ctx.drawn });
      return made.ok ? { base: ctx.document, operations: made.batch.operations } : null;
    },
    check: (ctx, before, after, baseDoc, afterDoc) => {
      const problems: string[] = [];
      if (nodeOf(afterDoc, ctx.built.target).parent_id !== null) problems.push(`reparent out: parent ${nodeOf(afterDoc, ctx.built.target).parent_id?.value}, asked page`);
      const was = boxOf(before.drawn, ctx.built.target)!;
      expectBox(problems, "reparent out keeps the drawn box", boxOf(after.drawn, ctx.built.target), { x: was.x, y: was.y, width: was.width, height: was.height });
      wideAfterMove(problems, "reparent out", ctx, before, after, baseDoc, afterDoc);
      return problems;
    },
  },
  {
    name: "keyboard reparent out",
    modes: ["own", "chosen"],
    applies: freeParent,
    run: (ctx) => {
      const made = keyboardReparentCommand({ document: ctx.document, pageId: PAGE, ids: [ctx.built.target], direction: "out", sceneNodes: ctx.drawn });
      return made.ok ? { base: ctx.document, operations: made.batch.operations } : null;
    },
    check: (ctx, before, after, baseDoc, afterDoc) => {
      const problems: string[] = [];
      const grand = parentOf(baseDoc, nodeOf(baseDoc, ctx.built.target))?.parent_id?.value ?? null;
      if ((nodeOf(afterDoc, ctx.built.target).parent_id?.value ?? null) !== grand) problems.push(`keyboard out: parent ${nodeOf(afterDoc, ctx.built.target).parent_id?.value}, asked ${grand}`);
      const was = boxOf(before.drawn, ctx.built.target)!;
      expectBox(problems, "keyboard out keeps the drawn box", boxOf(after.drawn, ctx.built.target), { x: was.x, y: was.y, width: was.width, height: was.height });
      wideAfterMove(problems, "keyboard out", ctx, before, after, baseDoc, afterDoc);
      return problems;
    },
  },
  {
    name: "keyboard reparent in",
    modes: ["own", "chosen"],
    applies: (built, rangeCase) => freeParent(built) && nodeOf(built.document, built.target).kind !== "instance" && rangeCase.name !== "in a group",
    run: (ctx) => {
      const made = keyboardReparentCommand({ document: ctx.document, pageId: PAGE, ids: [ctx.built.target], direction: "in", sceneNodes: ctx.drawn });
      return made.ok ? { base: ctx.document, operations: made.batch.operations } : null;
    },
    check: (ctx, before, after, baseDoc, afterDoc) => {
      const problems: string[] = [];
      if (nodeOf(afterDoc, ctx.built.target).parent_id?.value !== "prevFrame") problems.push(`keyboard in: parent ${nodeOf(afterDoc, ctx.built.target).parent_id?.value}, asked prevFrame`);
      const was = boxOf(before.drawn, ctx.built.target)!;
      expectBox(problems, "keyboard in keeps the drawn box", boxOf(after.drawn, ctx.built.target), { x: was.x, y: was.y, width: was.width, height: was.height });
      wideAfterMove(problems, "keyboard in", ctx, before, after, ctx.document, afterDoc);
      return problems;
    },
  },
  {
    name: "duplicate",
    modes: ["own", "chosen"],
    applies: (built) => !isLayoutDrawn(built.document, built.target) && nodeOf(built.document, built.target).kind !== "instance",
    run: (ctx) => {
      const made = duplicateSelectionCommand({ document: ctx.document, pageId: PAGE, selection: [ctx.built.target], memory: null, makeId: () => "targetCopy" });
      return made.ok ? { base: ctx.document, operations: made.batch.operations, extra: { newId: made.newIds[0] } } : null;
    },
    check: (ctx, before, after, baseDoc, afterDoc, result) => {
      const problems: string[] = [];
      const was = boxOf(before.drawn, ctx.built.target)!;
      expectBox(problems, "duplicate leaves the source", boxOf(after.drawn, ctx.built.target), { x: was.x, y: was.y, width: was.width, height: was.height });
      const copyId = result.extra?.newId as string;
      expectBox(problems, "duplicate", boxOf(after.drawn, copyId), { x: was.x + 24, y: was.y, width: was.width, height: was.height });
      const wasWide = boxOf(before.wide, ctx.built.target);
      const nowWide = boxOf(after.wide, copyId);
      if (wasWide && nowWide && parentOf(baseDoc, nodeOf(baseDoc, ctx.built.target))?.layout.kind === "none") expectBox(problems, "duplicate, wide", nowWide, { x: wasWide.x + 24, y: wasWide.y, width: wasWide.width, height: wasWide.height });
      if (!sameButPins(afterDoc, copyId, ctx.built.target)) problems.push("duplicate: copy width overrides differ from the source");
      return problems;
    },
  },
  {
    name: "detach an instance",
    modes: ["own", "chosen"],
    applies: (built) => nodeOf(built.document, built.target).kind === "instance",
    run: (ctx) => {
      const made = detachInstanceCommand({ document: ctx.document, instanceId: ctx.built.target });
      return made.ok ? { base: ctx.document, operations: made.batch.operations } : null;
    },
    check: (ctx, before, after, _baseDoc, afterDoc) => {
      const problems: string[] = [];
      if (nodeOf(afterDoc, ctx.built.target).kind === "instance") problems.push("detach: still an instance");
      const was = boxOf(before.drawn, ctx.built.target)!;
      expectBox(problems, "detach keeps the drawn box", boxOf(after.drawn, ctx.built.target), { x: was.x, y: was.y, width: was.width, height: was.height });
      const wasWide = boxOf(before.wide, ctx.built.target);
      if (wasWide) expectBox(problems, "detach keeps the wide box", boxOf(after.wide, ctx.built.target), { x: wasWide.x, y: wasWide.y, width: wasWide.width, height: wasWide.height });
      return problems;
    },
  },
  {
    name: "turn by 30 degrees",
    modes: ["own", "chosen"],
    run: (ctx) => {
      const box = boxOf(ctx.drawn, ctx.built.target)!;
      const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const targets = new Map([[ctx.built.target, { ...box, rotation: box.rotation ?? 0 }]]);
      return { base: ctx.document, operations: turnOperations(pageOf(ctx.document), ctx.drawn, targets, centre, 30) };
    },
    check: (ctx, before, after) => {
      const problems: string[] = [];
      const was = boxOf(before.drawn, ctx.built.target)!;
      const now = boxOf(after.drawn, ctx.built.target);
      if (!now) {
        problems.push("turn: no box");
        return problems;
      }
      const want = (((was.rotation ?? 0) + 30) % 360 + 360) % 360;
      const got = ((now.rotation ?? 0) % 360 + 360) % 360;
      if (!close(got, want)) problems.push(`turn: rotation ${got}, asked ${want}`);
      expectBox(problems, "turn keeps the size", now, { width: was.width, height: was.height });
      // Centre, written plainly: the drawn centre does not move.
      if (!close(now.x + now.width / 2, was.x + was.width / 2) || !close(now.y + now.height / 2, was.y + was.height / 2)) problems.push(`turn: centre ${now.x + now.width / 2},${now.y + now.height / 2}, asked ${was.x + was.width / 2},${was.y + was.height / 2}`);
      const wasWide = boxOf(before.wide, ctx.built.target);
      const nowWide = boxOf(after.wide, ctx.built.target);
      if (wasWide && nowWide) {
        const wantWide = (((wasWide.rotation ?? 0) + 30) % 360 + 360) % 360;
        const gotWide = ((nowWide.rotation ?? 0) % 360 + 360) % 360;
        if (!close(gotWide, wantWide)) problems.push(`turn wide: rotation ${gotWide}, asked ${wantWide}`);
      }
      return problems;
    },
  },
  {
    name: "rotate by 30 degrees (button)",
    modes: ["own", "chosen"],
    run: (ctx) => {
      const made = buildArrange({ document: ctx.document, pageId: PAGE, selection: [ctx.built.target], sceneNodes: ctx.drawn, action: { kind: "rotate", degrees: 30 } });
      return made.ok ? { base: ctx.document, operations: made.batch.operations } : null;
    },
    check: (ctx, before, after) => {
      const problems: string[] = [];
      const was = boxOf(before.drawn, ctx.built.target)!;
      const now = boxOf(after.drawn, ctx.built.target)!;
      const want = (((was.rotation ?? 0) + 30) % 360 + 360) % 360;
      const got = ((now.rotation ?? 0) % 360 + 360) % 360;
      if (!close(got, want)) problems.push(`rotate: rotation ${got}, asked ${want}`);
      return problems;
    },
  },
];

/** Findings, keyed by `gesture :: case :: mode`. Each entry names the place in the code and the smallest case. */
const FINDINGS = new Set<string>([
]);

let renderer: RustRenderer;

function runRange(gesture: Gesture, built: Built, mode: ModeId): string[] {
  const problems: string[] = [];
  const chosen = mode === "own" ? null : mode === "chosen" ? PHONE : WIDE;
  const drawn0 = boxesAt(renderer, built.document, 390);
  const wide0 = wideBoxes(renderer, built.document, built.target);
  const beforeValid = validateStrict(built.document);
  if (!beforeValid.ok) problems.push(`design before: ${beforeValid.error.message}`);
  const pre: Ctx = { document: built.document, drawn: drawn0, wide: wide0, chosen, mode, built };
  const refusal = gesture.refusal?.(built, pre) ?? null;
  let result: RunResult | null;
  try {
    result = gesture.run(pre);
  } catch (error) {
    return [`${gesture.name} threw: ${error instanceof Error ? error.message : String(error)}`];
  }
  if (!result) {
    if (!refusal) problems.push(`${gesture.name} refused, but it must accept`);
    return problems;
  }
  if (refusal) {
    problems.push(`${gesture.name} accepted, but the editor refuses here: ${refusal}`);
    return problems;
  }
  if (result.operations.length === 0) {
    // A drag inside a layout parent makes no operations: the layout holds the box, which is the answer.
    if (gesture.emptyOk?.(pre) ?? (gesture.name.startsWith("drag inside") && isLayoutDrawn(built.document, built.target))) return problems;
    problems.push(`${gesture.name} made no operations`);
    return problems;
  }
  const beforeDrawn = result.beforeDrawn ?? drawn0;
  const beforeWide = result.beforeWide ?? wide0;
  const baseValid = validateStrict(result.base);
  if (!baseValid.ok) problems.push(`design before (gesture base): ${baseValid.error.message}`);
  const beforeCanon = canonical(result.base);
  const main = F.storeOf(result.base);
  // As `routes/Design.tsx` sends it, with the step that keeps the sizes at every width.
  const edit = F.editorBatch(result.base, { expected_revision: result.base.manifest.revision, operations: result.operations }, beforeDrawn);
  const sent = main.applyBatch(withRangeSizes(result.base, edit, (view) => boxesAt(renderer, view, 1440), null));
  if (!sent.ok) return [`editor send refused: ${sent.error.message}`];
  const afterDoc = main.getDocument() as Document;
  const afterValid = validateStrict(afterDoc);
  if (!afterValid.ok) problems.push(`design after: ${afterValid.error.message}`);
  const plain = new DocumentStore({ document: fromJson(toJson(result.base)) });
  const plainResult = plain.applyBatch({ expected_revision: plain.getRevision(), operations: result.operations });
  const following = createFollowingStore({ document: fromJson(toJson(result.base)) });
  const followingResult = following.applyBatch({ expected_revision: following.getRevision(), operations: result.operations });
  if (!plainResult.ok) problems.push(`plain core refused: ${plainResult.error.message}`);
  if (!followingResult.ok) problems.push(`following core refused: ${followingResult.error.message}`);
  if (plainResult.ok && followingResult.ok) {
    const hasInstance = pageOf(result.base).nodes.some((node) => node.kind === "instance");
    const same = hasInstance
      ? pageOnly(plain.getDocument() as Document) === pageOnly(following.getDocument() as Document)
      : canonical(plain.getDocument() as Document) === canonical(following.getDocument() as Document);
    if (!same) problems.push("the two cores give different documents");
  }
  const undone = main.undo();
  if (!undone.ok || canonical(main.getDocument() as Document) !== beforeCanon) problems.push("one undo does not give back the document before");
  else if (!main.redo().ok || canonical(main.getDocument() as Document) !== canonical(afterDoc)) problems.push("redo does not give back the document after");
  const afterDrawn = boxesAt(renderer, afterDoc, 390);
  const afterWide = wideBoxes(renderer, afterDoc, built.target);
  problems.push(...gesture.check(pre, { drawn: beforeDrawn, wide: beforeWide }, { drawn: afterDrawn, wide: afterWide }, result.base, afterDoc, result));
  // The watch layer is never part of any gesture here.
  const wasWatch = boxOf(beforeDrawn, built.watch)!;
  expectBox(problems, "watch stays drawn", boxOf(afterDrawn, built.watch), { x: wasWatch.x, y: wasWatch.y, width: wasWatch.width, height: wasWatch.height });
  const wasWatchWide = boxOf(beforeWide, built.watch);
  if (wasWatchWide) expectBox(problems, "watch stays wide", boxOf(afterWide, built.watch), { x: wasWatchWide.x, y: wasWatchWide.y, width: wasWatchWide.width, height: wasWatchWide.height });
  return problems;
}

describe.skipIf(!F.hasWasm)("gestures in a width range do what the person asked", () => {
  beforeAll(async () => {
    renderer = await F.openRenderer();
  });
  afterAll(() => renderer?.dispose());

  for (const gesture of GESTURES) {
    describe(gesture.name, () => {
      for (const rangeCase of CASES) {
        for (const mode of gesture.modes) {
          const key = `${gesture.name} :: ${rangeCase.name} :: ${mode}`;
          const fn = FINDINGS.has(key) ? it.fails : it;
          fn(`on ${rangeCase.name} (${mode})`, () => {
            const built = rangeCase.build();
            if (gesture.applies && !gesture.applies(built, rangeCase)) return;
            expect(runRange(gesture, built, mode)).toEqual([]);
          });
        }
      }
    });
  }
});
