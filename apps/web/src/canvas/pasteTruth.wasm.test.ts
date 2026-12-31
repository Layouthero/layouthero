/**
 * @vitest-environment node
 *
 * Every way to paste, duplicate and copy keeps what was copied. Each case runs the commands the editor runs:
 * `serializeClipboard` with the page places of `CanvasViewport`, `planClipboardPaste`, `pastePlace` + `putPasted`
 * (or `planReplace` for paste over the selection), then `F.send`, which is `routes/Design.tsx`'s send with
 * `withFittedGroups`, `withHandDetach`, `withReleasedPercents` and `withOwnSize`. Duplicate runs
 * `duplicateSelectionCommand`; the Alt-drag copy runs `dropCommand` with `copyOf`, as `CanvasViewport` does.
 *
 * A case asks: the store takes the batch (or the editor means a refusal, written down with the line that says it);
 * the pasted layer keeps the size it was drawn with, except where the new parent sizes it (a layout, a kept
 * stretch pin, a percent); inside it nothing moved; everything before stands where it stood, except the other
 * items of a layout that got a new item; one undo gives back the document, one redo the pasted one; the source
 * is unchanged. A case that does something else is marked `it.fails` with one line why, never bent to fit.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  canonicalJson,
  documentForRange,
  fromJson,
  parseId,
  planClipboardPaste,
  PINNED_FONT_ID,
  serializeClipboard,
  toJson,
  validateStrict,
  type Document,
  type Node,
  type Operation,
} from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import * as F from "./lookTruth.fixture.ts";
import { pastePlace, putPasted } from "./pastePlace.ts";
import { planReplace } from "./pasteReplace.ts";
import { duplicateSelectionCommand, copyIds } from "./duplicate.ts";
import { dropCommand } from "./dropCommand.ts";
import { dropFinder } from "./dropTarget.ts";
import { makeWorld, worldRect } from "./hierarchyCommand.ts";
import { createComponentFromNodeCommand } from "./componentCommand.ts";
import { combineOperations, proposeCombine } from "./variantSetEdits.ts";
import type { SceneBox } from "./types.ts";

const TOL = 0.05;
const PAGE = "pg";
const VIEW = { x: -2000, y: -2000, width: 6000, height: 6000 };

function canonical(document: Document): string {
  const wire = JSON.parse(toJson(document)) as { manifest: Record<string, unknown> };
  delete wire.manifest.revision;
  delete wire.manifest.created_at;
  delete wire.manifest.updated_at;
  return canonicalJson(wire);
}

const close = (got: number, want: number): boolean => Math.abs(got - want) <= TOL;
const boxOf = (boxes: readonly SceneBox[], id: string): SceneBox => boxes.find((box) => box.id === id)!;
const pageOf = (document: Document, pageId = PAGE) => F.pageOf(document, pageId);
const nodeOf = (document: Document, id: string, pageId = PAGE) => pageOf(document, pageId).nodes.find((node) => node.id.value === id)!;
const parentOf = (document: Document, id: string) => nodeOf(document, id).parent_id?.value ?? null;

function attempt(store: ReturnType<typeof F.storeOf>, ...operations: Operation[]): void {
  const result = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations });
  if (!result.ok) throw new Error(`${operations.map((op) => op.kind).join("+")}: ${result.error.message}`);
}

function add(store: ReturnType<typeof F.storeOf>, node: Node, pageId = PAGE): void {
  attempt(store, { kind: "CreateNode", node, ...(node.parent_id ? {} : { page_id: parseId(pageId) }) });
}

const rect = (id: string, parent: string | null, at: [number, number, number, number], over: Record<string, unknown> = {}): Node =>
  F.leaf(id, "rect", parent, at, over);
const frame = (id: string, parent: string | null, at: [number, number, number, number], over: Record<string, unknown> = {}): Node =>
  F.leaf(id, "frame", parent, at, { layout: { kind: "none" }, ...over });
const group = (id: string, parent: string | null, at: [number, number, number, number], over: Record<string, unknown> = {}): Node =>
  F.leaf(id, "group", parent, at, over);

const PAD = { top: 10, right: 10, bottom: 10, left: 10 };
const rowLayout = { kind: "row", gap: 10, padding: PAD, align: "start" } as const;
const columnLayout = { kind: "column", gap: 10, padding: PAD, align: "start" } as const;
const wrapLayout = { kind: "wrap", gap: 10, row_gap: 10, padding: PAD, align: "start" } as const;
const gridLayout = { kind: "grid", columns: 3, gap: 10, row_gap: 10, padding: PAD, align: "start" } as const;

const fresh = (): ReturnType<typeof F.storeOf> => F.storeOf(F.emptyDocument());
const docOf = (store: ReturnType<typeof F.storeOf>): Document => store.getDocument() as Document;

/** A home free frame and a watch layer on the page; most sources live in `home`. */
function homeAndWatch(store: ReturnType<typeof F.storeOf>): void {
  add(store, frame("home", null, [0, 0, 400, 300]));
  add(store, rect("watch", null, [800, 40, 40, 24]));
}

function makeComponent(store: ReturnType<typeof F.storeOf>, source: string, name = "Made"): string {
  const made = createComponentFromNodeCommand({ document: docOf(store), pageId: PAGE, sourceNodeId: source, name });
  if (!made.ok) throw new Error(`component: ${made.message}`);
  attempt(store, ...made.batch.operations);
  return made.componentId!;
}

function makeInstance(store: ReturnType<typeof F.storeOf>, id: string, component: string, at: [number, number, number, number]): void {
  const root = docOf(store).components.find((item) => item.id.value === component)!.nodes.find((node) => node.id.value === docOf(store).components.find((item) => item.id.value === component)!.root_node_id.value)!;
  attempt(store, {
    kind: "CreateInstance",
    id: parseId(id),
    component_id: parseId(component),
    page_id: parseId(PAGE),
    geometry: { x: at[0], y: at[1], width: at[2] ?? root.geometry.width, height: at[3] ?? root.geometry.height, rotation: 0 },
  });
}

function defineNarrow(store: ReturnType<typeof F.storeOf>): void {
  attempt(store, { kind: "DefineBreakpoint", breakpoint: { id: parseId("narrow"), name: "Narrow", min_width: 0, max_width: 600 } });
}

function withWidthOverride(store: ReturnType<typeof F.storeOf>, id: string, set: Record<string, unknown>): void {
  attempt(store, { kind: "SetWidthOverride", id: parseId(id), range_ids: [parseId("narrow")], set } as Operation);
}

/** A source: one layer, built alone, with a watch layer that must never move. */
interface Source {
  name: string;
  build: () => { document: Document; source: string };
}

const plain = (name: string, build: (store: ReturnType<typeof F.storeOf>) => string): Source => ({
  name,
  build: () => {
    const store = fresh();
    const source = build(store);
    return { document: docOf(store), source };
  },
});

const SOURCES: Source[] = [
  plain("free layer", (store) => {
    homeAndWatch(store);
    add(store, rect("source", "home", [40, 40, 40, 24]));
    return "source";
  }),
  plain("turned by 30 degrees", (store) => {
    homeAndWatch(store);
    add(store, rect("source", "home", [40, 40, 40, 24], { geometry: { x: 40, y: 40, width: 40, height: 24, rotation: 30 } }));
    return "source";
  }),
  ...(["start", "end", "center", "stretch"] as const).flatMap((xKind) =>
    (["start", "end", "center", "stretch"] as const).map((yKind) =>
      plain(`pinned ${xKind}/${yKind}`, (store) => {
        homeAndWatch(store);
        const axis = (kind: string, size: number, at: number): { anchor: Record<string, unknown>; pos: number; len: number; fill: boolean } => {
          if (kind === "stretch") return { anchor: { kind, start: 10, end: 10 }, pos: 10, len: size - 20, fill: true };
          if (kind === "end") return { anchor: { kind, offset: 10 }, pos: size - 10 - at, len: at, fill: false };
          if (kind === "center") return { anchor: { kind, offset: 0 }, pos: (size - at) / 2, len: at, fill: false };
          return { anchor: { kind, offset: 10 }, pos: 10, len: at, fill: false };
        };
        const x = axis(xKind, 400, 40);
        const y = axis(yKind, 300, 24);
        add(store, rect("source", "home", [x.pos, y.pos, x.len, y.len], {
          placement: { x: x.anchor, y: y.anchor },
          size_mode: [x.fill ? "fill" : "fixed", y.fill ? "fill" : "fixed"],
        }));
        return "source";
      }),
    ),
  ),
  plain("turned with pins", (store) => {
    homeAndWatch(store);
    add(store, rect("source", "home", [40, 40, 40, 24], {
      geometry: { x: 40, y: 40, width: 40, height: 24, rotation: 30 },
      placement: { x: { kind: "start", offset: 40 }, y: { kind: "start", offset: 40 } },
    }));
    return "source";
  }),
  // Size modes out of a layout parent.
  ...([
    ["fill out of a row", rowLayout, { size_mode: ["fill", "fixed"] }],
    ["hug out of a row", rowLayout, { size_mode: ["hug", "fixed"] }],
    ["fixed out of a row", rowLayout, {}],
    ["fill out of a column", columnLayout, { size_mode: ["fixed", "fill"] }],
    ["hug out of a column", columnLayout, { size_mode: ["fixed", "hug"] }],
    ["fixed out of a column", columnLayout, {}],
    ["fill out of a wrapping row", wrapLayout, { size_mode: ["fill", "fixed"] }],
    ["hug out of a wrapping row", wrapLayout, { size_mode: ["hug", "fixed"] }],
    ["fixed out of a wrapping row", wrapLayout, {}],
    ["fill out of a grid", gridLayout, { size_mode: ["fill", "fixed"] }],
    ["hug out of a grid", gridLayout, { size_mode: ["hug", "fixed"] }],
    ["fixed out of a grid", gridLayout, {}],
  ] as Array<[string, typeof rowLayout, Record<string, unknown>]>).map(([name, layout, over]) =>
    plain(name, (store) => {
      add(store, frame("host", null, [0, 0, 300, 200], { layout }));
      add(store, rect("source", "host", [0, 0, 40, 24], over));
      add(store, rect("watch", null, [800, 40, 40, 24]));
      return "source";
    }),
  ),
  plain("grid with a cell", (store) => {
    add(store, frame("host", null, [0, 0, 300, 140], { layout: gridLayout }));
    add(store, rect("source", "host", [0, 0, 40, 24]));
    attempt(store, { kind: "SetGridCell", id: parseId("source"), grid_cell: { column: 2, row: 1 } });
    add(store, rect("watch", null, [800, 40, 40, 24]));
    return "source";
  }),
  plain("grid with a span", (store) => {
    add(store, frame("host", null, [0, 0, 300, 140], { layout: gridLayout }));
    add(store, rect("source", "host", [0, 0, 40, 24]));
    attempt(store, { kind: "SetGridSpan", id: parseId("source"), grid_span: { columns: 2 } });
    add(store, rect("watch", null, [800, 40, 40, 24]));
    return "source";
  }),
  plain("grid with align_self", (store) => {
    add(store, frame("host", null, [0, 0, 300, 140], { layout: gridLayout }));
    add(store, rect("source", "host", [0, 0, 40, 24]));
    attempt(store, { kind: "SetLayoutItem", id: parseId("source"), set: { align_self: "end" } });
    add(store, rect("watch", null, [800, 40, 40, 24]));
    return "source";
  }),
  plain("grid with margins and keeps_space", (store) => {
    add(store, frame("host", null, [0, 0, 300, 140], { layout: gridLayout }));
    add(store, rect("source", "host", [0, 0, 40, 24], { visible: false, keeps_space: true }));
    attempt(store, { kind: "SetLayoutItem", id: parseId("source"), set: { margin: { top: 5, left: 6 }, keeps_space: true } });
    add(store, rect("watch", null, [800, 40, 40, 24]));
    return "source";
  }),
  plain("size_rel percent of the parent", (store) => {
    homeAndWatch(store);
    add(store, rect("source", "home", [40, 40, 200, 24], { size_rel: { width: { percent: 50, of: "parent" } } }));
    return "source";
  }),
  plain("size_rel percent of the main frame", (store) => {
    homeAndWatch(store);
    add(store, frame("inner", "home", [40, 40, 200, 100]));
    add(store, rect("source", "inner", [10, 10, 200, 24], { size_rel: { width: { percent: 50, of: "main_frame" } } }));
    return "source";
  }),
  plain("smallest size reached", (store) => {
    homeAndWatch(store);
    add(store, rect("source", "home", [40, 40, 40, 24], { min: [40, 24], max: [100, 60] }));
    return "source";
  }),
  plain("largest size reached", (store) => {
    homeAndWatch(store);
    add(store, rect("source", "home", [40, 40, 100, 60], { min: [40, 24], max: [100, 60] }));
    return "source";
  }),
  plain("a frame with a layout and children", (store) => {
    add(store, frame("source", null, [0, 0, 300, 80], { layout: rowLayout }));
    add(store, rect("child1", "source", [10, 10, 40, 24]));
    add(store, rect("child2", "source", [60, 10, 40, 24]));
    add(store, rect("watch", null, [800, 40, 40, 24]));
    return "source";
  }),
  plain("a group", (store) => {
    homeAndWatch(store);
    add(store, group("source", "home", [40, 40, 120, 60]));
    add(store, rect("child1", "source", [10, 10, 40, 24]));
    add(store, rect("child2", "source", [60, 10, 40, 24]));
    return "source";
  }),
  plain("a group with turned children", (store) => {
    homeAndWatch(store);
    add(store, group("source", "home", [40, 40, 120, 60]));
    add(store, rect("child1", "source", [10, 10, 40, 24], { geometry: { x: 10, y: 10, width: 40, height: 24, rotation: 30 } }));
    add(store, rect("child2", "source", [60, 10, 40, 24], { geometry: { x: 60, y: 10, width: 40, height: 24, rotation: -15 } }));
    return "source";
  }),
  plain("an instance", (store) => {
    homeAndWatch(store);
    add(store, frame("compSrc", null, [500, 400, 120, 80]));
    add(store, rect("compChild", "compSrc", [10, 10, 40, 24]));
    const component = makeComponent(store, "compSrc");
    makeInstance(store, "source", component, [40, 40, 120, 80]);
    return "source";
  }),
  plain("an instance with overrides", (store) => {
    homeAndWatch(store);
    add(store, frame("compSrc", null, [500, 400, 120, 80]));
    add(store, rect("compChild", "compSrc", [10, 10, 40, 24]));
    const component = makeComponent(store, "compSrc");
    makeInstance(store, "source", component, [40, 40, 120, 80]);
    const whitelist = docOf(store).components.find((item) => item.id.value === component)!.overrides_whitelist;
    const key = whitelist.find((item) => item === "visible") ?? whitelist.find((item) => item === "opacity") ?? whitelist.find((item) => item === "name") ?? whitelist.find((item) => item.endsWith(".characters"));
    if (!key) throw new Error(`no usable override key in ${whitelist.join(",")}`);
    const value = key === "visible" ? false : key === "opacity" ? 0.5 : key === "name" ? "Renamed" : "Changed";
    attempt(store, { kind: "SetOverride", instance_id: parseId("source"), key, value });
    return "source";
  }),
  plain("an instance with a variant", (store) => {
    homeAndWatch(store);
    add(store, frame("stateA", null, [500, 400, 120, 60]));
    add(store, rect("childA", "stateA", [10, 10, 40, 24]));
    add(store, frame("stateB", null, [700, 400, 120, 60]));
    add(store, rect("childB", "stateB", [10, 10, 40, 24]));
    const a = makeComponent(store, "stateA", "StateA");
    const b = makeComponent(store, "stateB", "StateB");
    const pair = [a, b].map((id) => docOf(store).components.find((item) => item.id.value === id)!);
    attempt(store, ...combineOperations(docOf(store), proposeCombine(pair, (position) => `axis${position}`), false).operations);
    makeInstance(store, "source", a, [40, 40, 120, 60]);
    const set = docOf(store).component_sets!.find((item) => item.members.some((member) => member.component_id.value === a))!;
    const axis = set.axes[0]!;
    if (axis.values.length < 2) throw new Error(`variant axis has ${axis.values.length} values`);
    attempt(store, { kind: "SetInstanceVariant", instance_id: parseId("source"), variant: { [axis.name]: axis.values[1]! } });
    return "source";
  }),
  plain("an instance with a filled slot", (store) => {
    homeAndWatch(store);
    add(store, frame("holder", null, [500, 400, 200, 120]));
    add(store, frame("slotFrame", "holder", [8, 8, 180, 90]));
    const component = makeComponent(store, "holder");
    const slotNode = docOf(store).components.find((item) => item.id.value === component)!.nodes.find((node) => node.name === "slotFrame")!;
    attempt(store, { kind: "UpdateComponent", id: parseId(component), patch: { slots: [{ id: "slot1", name: "Body", node_id: slotNode.id, allowed_kinds: ["text", "rect", "ellipse", "instance", "frame", "group"] }] } });
    makeInstance(store, "source", component, [40, 40, 200, 120]);
    add(store, rect("slotChild", "source", [4, 4, 30, 20], { slot: "slot1" }));
    return "source";
  }),
  plain("a component main layer", (store) => {
    homeAndWatch(store);
    add(store, frame("source", null, [500, 400, 120, 80]));
    add(store, rect("child1", "source", [10, 10, 40, 24]));
    makeComponent(store, "source");
    return "source";
  }),
  plain("a text with ranges", (store) => {
    homeAndWatch(store);
    add(store, F.leaf("source", "text", "home", [40, 40, 120, 24], {
      text: { characters: "Hello world", font_size: 16, font_id: PINNED_FONT_ID, runs: [{ start: 0, end: 5, color: { r: 200, g: 0, b: 0, a: 255 }, underline: true }] },
      paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 },
    }));
    return "source";
  }),
  plain("a vector", (store) => {
    homeAndWatch(store);
    add(store, rect("source", "home", [40, 40, 60, 40], {
      surface: { curves: [{ id: "c1", p0: { x: 0, y: 0 }, c1: { x: 10, y: 0 }, c2: { x: 40, y: 20 }, p1: { x: 40, y: 20 } }], path_open: true },
    }));
    return "source";
  }),
  plain("a mask group", (store) => {
    homeAndWatch(store);
    add(store, group("source", "home", [40, 40, 120, 60]));
    add(store, rect("maskShape", "source", [20, 15, 24, 16]));
    add(store, rect("masked", "source", [10, 10, 60, 30], { surface: { mask: { kind: "vector", mask_id: "maskShape" } } }));
    return "source";
  }),
  plain("a locked layer", (store) => {
    homeAndWatch(store);
    add(store, rect("source", "home", [40, 40, 40, 24], { locked: true }));
    return "source";
  }),
  plain("a hidden layer", (store) => {
    homeAndWatch(store);
    add(store, rect("source", "home", [40, 40, 40, 24], { visible: false }));
    return "source";
  }),
  plain("a private layer", (store) => {
    homeAndWatch(store);
    add(store, rect("source", "home", [40, 40, 40, 24], { semantic_role: "private" }));
    return "source";
  }),
  // Width overrides: copied while the range is drawn and while it is not (two copy variants per case).
  ...([
    ["width override hidden in a range", { visible: false }],
    ["width override other size in a range", { size: { width: 48, height: 30 }, size_mode: ["fixed", "fixed"], size_rel: null }],
    ["width override other place in a range", { placement: { x: { kind: "start", offset: 30 }, y: { kind: "start", offset: 30 } } }],
    ["width override other layout in a range", { layout: rowLayout }],
  ] as Array<[string, Record<string, unknown>]>).map(([name, set]) =>
    plain(name, (store) => {
      defineNarrow(store);
      add(store, frame("home", null, [0, 0, 400, 300]));
      const isFrame = "layout" in set;
      add(store, isFrame ? frame("source", "home", [40, 40, 120, 60]) : rect("source", "home", [40, 40, 40, 24]));
      if (isFrame) add(store, rect("child1", "source", [10, 10, 40, 24]));
      withWidthOverride(store, "source", set);
      add(store, rect("watch", null, [800, 40, 40, 24]));
      return "source";
    }),
  ),
];

/** A destination: where the paste goes. `stage` adds the destination to a store that already holds the source. */
interface Dest {
  name: string;
  /** Only for the special destinations, which need a component or another page. */
  special?: boolean;
  stage: (store: ReturnType<typeof F.storeOf>, sourceDocument: Document, source: string) => { parentId: string | null; pageId: string; mode: "default" | "in-place"; replace?: string };
}

const destFrame = (id: string, at: [number, number, number, number], over: Record<string, unknown> = {}): Dest => ({
  name: `into ${id}`,
  stage(store) {
    add(store, frame(id, null, at, over));
    return { parentId: id, pageId: PAGE, mode: "default" };
  },
});

const DESTS: Dest[] = [
  {
    name: "same place in the same parent",
    stage(_store, sourceDocument, source) {
      return { parentId: parentOf(sourceDocument, source), pageId: PAGE, mode: "default" };
    },
  },
  destFrame("destLarge", [600, 0, 500, 400]),
  destFrame("destSmall", [1200, 0, 120, 90]),
  destFrame("destRow", [600, 500, 300, 80], { layout: rowLayout }),
  destFrame("destColumn", [1000, 500, 80, 300], { layout: columnLayout }),
  destFrame("destWrap", [1200, 500, 200, 120], { layout: wrapLayout }),
  destFrame("destGrid", [600, 700, 300, 140], { layout: gridLayout }),
  {
    name: "into a group",
    stage(store) {
      add(store, group("destGroup", null, [1200, 700, 200, 140]));
      return { parentId: "destGroup", pageId: PAGE, mode: "default" };
    },
  },
  { name: "onto the page", stage: () => ({ parentId: null, pageId: PAGE, mode: "default" }) },
  {
    name: "paste in place",
    stage(_store, sourceDocument, source) {
      return { parentId: parentOf(sourceDocument, source), pageId: PAGE, mode: "in-place" };
    },
  },
  {
    name: "paste over the selection",
    stage(store) {
      add(store, frame("destReplace", null, [1600, 0, 300, 200]));
      add(store, rect("victim", "destReplace", [20, 20, 40, 24]));
      return { parentId: null, pageId: PAGE, mode: "default", replace: "victim" };
    },
  },
];

const SPECIAL_DESTS: Dest[] = [
  {
    name: "inside a component main layer",
    special: true,
    stage(store) {
      add(store, frame("compMain", null, [600, 0, 200, 120]));
      add(store, rect("compMainChild", "compMain", [10, 10, 40, 24]));
      makeComponent(store, "compMain");
      return { parentId: "compMain", pageId: PAGE, mode: "default" };
    },
  },
  {
    name: "inside a slot",
    special: true,
    stage(store) {
      add(store, frame("slotHolder", null, [600, 0, 200, 120]));
      add(store, frame("slotFrame", "slotHolder", [8, 8, 180, 90]));
      const component = makeComponent(store, "slotHolder");
      const slotNode = docOf(store).components.find((item) => item.id.value === component)!.nodes.find((node) => node.name === "slotFrame")!;
      attempt(store, { kind: "UpdateComponent", id: parseId(component), patch: { slots: [{ id: "slot1", name: "Body", node_id: slotNode.id, allowed_kinds: ["text", "rect", "ellipse", "instance", "frame", "group"] }] } });
      makeInstance(store, "destSlotInst", component, [600, 500, 200, 120]);
      return { parentId: "destSlotInst", pageId: PAGE, mode: "default" };
    },
  },
  {
    name: "another page of the same project",
    special: true,
    stage(store) {
      attempt(store, { kind: "CreatePage", id: parseId("pg2"), name: "Page 2" });
      return { parentId: null, pageId: "pg2", mode: "default" };
    },
  },
];

/** Cases that do something else: key `${source}|${dest}` or `${source}|duplicate` / `${source}|alt-drag`, with one line why. */
const KNOWN_FAILURES: Record<string, string> = {};

/** The size the pasted root should draw with, from the source node, the place and the new parent. */
function expectedSize(sourceNode: Node, sourceBox: SceneBox, parentNode: Node | undefined, parentBox: SceneBox | undefined, place: ReturnType<typeof pastePlace> | null, drawnVariant: boolean, parentChildren: readonly Node[] = [], mainFrameBox: SceneBox | undefined = undefined): { width: number; height: number } | null {
  const w = sourceBox.width;
  const h = sourceBox.height;
  if (drawnVariant) return { width: w, height: h };
  if (place?.flows && parentNode && parentBox) {
    const layout = parentNode.layout;
    if (layout.kind === "row" || layout.kind === "column" || layout.kind === "wrap" || layout.kind === "grid") {
      const pad = layout.padding;
      const [across, down] = sourceNode.size_mode;
      const innerW = parentBox.width - pad.left - pad.right;
      const innerH = parentBox.height - pad.top - pad.bottom;
      const after = parentChildren.length + 1;
      let width = w;
      let height = h;
      // A percent of the parent takes its share of the cell (the track in a grid); of the main frame, of the inner size.
      if (sourceNode.size_rel?.width) width = (sourceNode.size_rel.width.percent / 100) * (layout.kind === "grid" && sourceNode.size_rel.width.of === "parent" ? (innerW - (layout.columns - 1) * layout.gap) / layout.columns : innerW);
      if (sourceNode.size_rel?.height) height = (sourceNode.size_rel.height.percent / 100) * innerH;
      if (layout.kind === "grid") {
        if (across === "fill" && !sourceNode.size_rel?.width) width = (innerW - (layout.columns - 1) * layout.gap) / layout.columns;
      } else if (layout.kind === "column") {
        if (across === "fill") width = innerW;
        if (down === "fill") {
          const fills = parentChildren.filter((child) => child.size_mode[1] === "fill").length + 1;
          height = (innerH - layout.gap * (after - 1)) / fills;
        }
      } else {
        // Row and wrap: the main axis is x, the cross axis fills the room.
        if (across === "fill") {
          const fills = parentChildren.filter((child) => child.size_mode[0] === "fill").length + 1;
          width = (innerW - layout.gap * (after - 1)) / fills;
        }
        // A row of a wrap gets its height from the layers, so a fill height keeps what was drawn.
        if (down === "fill" && layout.kind === "row") height = innerH;
      }
      // A pin to both sides spans the room, in a grid as in a free frame.
      if (sourceNode.placement?.x.kind === "stretch") width = innerW;
      if (sourceNode.placement?.y.kind === "stretch") height = innerH;
      return { width, height };
    }
  }
  if (place && !place.flows && place.keepsPins && parentNode && parentBox && sourceNode.placement) {
    const axis = (anchor: Node["placement"]["x"], size: number, parentSize: number, drawn: number): number | null =>
      anchor.kind === "stretch" ? parentSize - anchor.start - anchor.end : drawn;
    const width = axis(sourceNode.placement.x, w, parentBox.width, w);
    const height = axis(sourceNode.placement.y, h, parentBox.height, h);
    if (width !== null && height !== null) return { width, height };
  }
  if (parentNode && parentBox && sourceNode.size_rel) {
    const rel = sourceNode.size_rel;
    let width = w;
    let height = h;
    if (rel.width) width = (rel.width.percent / 100) * (rel.width.of === "main_frame" ? (mainFrameBox?.width ?? parentBox.width) : parentBox.width);
    if (rel.height) height = (rel.height.percent / 100) * (rel.height.of === "main_frame" ? (mainFrameBox?.height ?? parentBox.height) : parentBox.height);
    return { width, height };
  }
  return { width: w, height: h };
}

function subtreeIds(document: Document, root: string, pageId = PAGE): string[] {
  const found: string[] = [];
  const visit = (id: string): void => {
    found.push(id);
    for (const child of nodeOf(document, id, pageId).children) visit(child.value);
  };
  visit(root);
  return found;
}

interface PasteRun {
  problems: string[];
  afterDoc: Document | null;
  rootId: string | null;
  idMap: Record<string, string> | null;
}

function runPaste(renderer: RustRenderer, source: Source, dest: Dest, drawn: boolean, foreign: boolean): PasteRun {
  const problems: string[] = [];
  const { document: sourceDocument, source: sourceId } = source.build();
  const sourceNode = nodeOf(sourceDocument, sourceId);
  const staged = foreign
    ? (() => {
        const raw = JSON.parse(toJson(F.emptyDocument())) as { manifest: Record<string, unknown> };
        raw.manifest.document_id = "doc-foreign";
        raw.manifest.project_id = "prj-foreign";
        const target = F.storeOf(fromJson(JSON.stringify(raw)));
        return target;
      })()
    : F.storeOf(sourceDocument);
  const stagedInfo = dest.stage(staged, sourceDocument, sourceId);
  const stagedDoc = docOf(staged);
  if (!validateStrict(stagedDoc).ok) problems.push(`staged design does not validate: ${validateStrict(stagedDoc).error.message}`);
  const targetPageId = stagedInfo.pageId;
  const beforeBoxes = pageOf(stagedDoc, targetPageId).nodes.length === 0 ? [] : F.boxesOf(renderer, stagedDoc, targetPageId);
  const sourceBoxes = foreign ? F.boxesOf(renderer, sourceDocument, PAGE) : targetPageId === PAGE ? beforeBoxes : F.boxesOf(renderer, stagedDoc, PAGE);
  const sourceBox = boxOf(sourceBoxes, sourceId);
  const parentNode = stagedInfo.replace
    ? nodeOf(stagedDoc, parentOf(stagedDoc, stagedInfo.replace), targetPageId)
    : stagedInfo.parentId ? nodeOf(stagedDoc, stagedInfo.parentId, targetPageId) : undefined;
  const parentBox = parentNode ? boxOf(beforeBoxes, parentNode.id.value) : undefined;
  // Page places, as CanvasViewport.pagePlaces: the engine boxes of the source root and its parent.
  const copyDocument = drawn ? documentForRange(sourceDocument, "narrow") : sourceDocument;
  const copyScene = F.boxesOf(renderer, copyDocument, PAGE);
  const world = makeWorld(pageOf(copyDocument), copyScene);
  const placeOf = (id: string) => ({ rotation: 0, ...worldRect(world, id) });
  const pagePlaces = new Map([[sourceId, { box: placeOf(sourceId), parent: parentOf(copyDocument, sourceId) ? placeOf(parentOf(copyDocument, sourceId)!) : null }]]);
  let counter = 0;
  const idFactory = () => parseId(`paste-${++counter}`);
  const payload = serializeClipboard(copyDocument, PAGE, [sourceId], { pagePlaces });
  const layers = payload.subtrees.map(({ root, page_place }) => ({ geometry: root.geometry, drawn: page_place }));
  let operations: Operation[];
  let rootIds: string[];
  let idMap: Record<string, string> | null = null;
  let placeForCheck: ReturnType<typeof pastePlace> | null = null;
  if (stagedInfo.replace) {
    const plan = planClipboardPaste({ document: stagedDoc, pageId: PAGE, payload, parentId: null, mode: "default", idFactory, labels: { copy: "copy", text: "Text", image: "Image" } });
    if (!plan.ok) return { problems: [`plan refused: ${plan.code} ${plan.message}`], afterDoc: null, rootId: null, idMap: null };
    idMap = plan.id_map;
    const replaced = planReplace({ page: pageOf(stagedDoc), targets: [stagedInfo.replace], operations: plan.operations, rootIds: plan.root_ids.map((id) => id.value), layers, newId: () => parseId(`replace-${++counter}`) });
    operations = replaced.operations;
    rootIds = replaced.rootIds;
  } else {
    const place = pastePlace({
      page: pageOf(stagedDoc, targetPageId),
      sceneNodes: beforeBoxes,
      view: VIEW,
      selection: [],
      layers,
      sources: foreign ? [] : [sourceId],
      mode: stagedInfo.mode === "in-place" ? "same" : "kept",
      parentId: stagedInfo.parentId,
    });
    const plan = planClipboardPaste({ document: stagedDoc, pageId: targetPageId, payload, parentId: place.parentId, mode: stagedInfo.mode, idFactory, labels: { copy: "copy", text: "Text", image: "Image" } });
    if (!plan.ok) return { problems: [`plan refused: ${plan.code} ${plan.message}`], afterDoc: null, rootId: null, idMap: null };
    idMap = plan.id_map;
    operations = putPasted(plan.operations, pageOf(stagedDoc, targetPageId), plan.root_ids.map((id) => id.value), place);
    rootIds = plan.root_ids.map((id) => id.value);
    placeForCheck = place;
  }
  const beforeCanon = canonical(stagedDoc);
  const store = F.storeOf(stagedDoc);
  const sent = F.send(store, { operations }, beforeBoxes);
  if (!sent.ok) return { problems: [`editor send refused: ${sent.error.message}`], afterDoc: null, rootId: null, idMap };
  const afterDoc = docOf(store);
  if (!validateStrict(afterDoc).ok) problems.push(`design after does not validate: ${validateStrict(afterDoc).error.message}`);
  const rootId = rootIds[0]!;
  const afterBoxes = F.boxesOf(renderer, afterDoc, targetPageId);
  const pastedBox = afterBoxes.find((box) => box.id === rootId);
  if (!pastedBox) {
    problems.push(`pasted root ${rootId} has no box`);
  } else {
    // Expected size, from the source as drawn (the drawn variant copies the range's look).
    const mainFrameBox = (() => {
      if (!parentNode) return undefined;
      let top: Node = parentNode;
      while (top.parent_id) top = nodeOf(stagedDoc, top.parent_id.value, targetPageId);
      return beforeBoxes.find((box) => box.id === top.id.value);
    })();
    const want = expectedSize(sourceNode, drawn ? boxOf(copyScene, sourceId) : sourceBox, parentNode, parentBox, placeForCheck, drawn, parentNode?.children.flatMap((child) => [nodeOf(stagedDoc, child.value, targetPageId)]) ?? [], mainFrameBox);
    if (want && (!close(pastedBox.width, want.width) || !close(pastedBox.height, want.height)))
      problems.push(`pasted size ${pastedBox.width}x${pastedBox.height}, asked ${want.width}x${want.height} (source ${sourceBox.width}x${sourceBox.height})`);
    if (!stagedInfo.replace) {
      const pasted = nodeOf(afterDoc, rootId, targetPageId);
      if (pasted.parent_id?.value !== (stagedInfo.parentId ?? undefined) && pasted.parent_id !== null && stagedInfo.parentId !== null)
        problems.push(`pasted parent ${pasted.parent_id?.value}, asked ${stagedInfo.parentId}`);
      if (stagedInfo.parentId === null && pasted.parent_id !== null) problems.push(`pasted parent ${pasted.parent_id.value}, asked page`);
      if (pasted.kind !== sourceNode.kind) problems.push(`pasted kind ${pasted.kind}, asked ${sourceNode.kind}`);
      const drawnNode = drawn ? nodeOf(copyDocument, sourceId) : sourceNode;
      if (pasted.visible !== drawnNode.visible) problems.push(`pasted visible ${pasted.visible}, asked ${drawnNode.visible}`);
      if (pasted.locked !== sourceNode.locked && !stagedInfo.replace) problems.push(`pasted locked ${pasted.locked}, asked ${sourceNode.locked}`);
    }
    // Inside it nothing moved: every descendant keeps its offset from the root and its size.
    if (idMap) {
      for (const id of subtreeIds(sourceDocument, sourceId).slice(1)) {
        const copyId = idMap[id];
        const was = boxOf(sourceBoxes, id);
        const now = afterBoxes.find((box) => box.id === copyId);
        if (!copyId || !now) {
          problems.push(`descendant ${id} has no copy box`);
          continue;
        }
        if (!close(now.x - pastedBox.x, was.x - sourceBox.x) || !close(now.y - pastedBox.y, was.y - sourceBox.y) || !close(now.width, was.width) || !close(now.height, was.height))
          problems.push(`descendant ${id} moved: ${was.x - sourceBox.x},${was.y - sourceBox.y} ${was.width}x${was.height} -> ${now.x - pastedBox.x},${now.y - pastedBox.y} ${now.width}x${now.height}`);
      }
    }
  }
  // Everything before stands where it stood, except the other items of a layout that got a new item.
  const allowed = new Set<string>();
  if (parentNode) {
    for (const child of parentNode.children) allowed.add(child.value);
    // A group is fitted to its children by the editor's send, and a hug frame follows its content.
    if (parentNode.kind === "group" || parentNode.size_mode.includes("hug")) allowed.add(parentNode.id.value);
  }
  if (stagedInfo.replace) for (const id of subtreeIds(stagedDoc, stagedInfo.replace)) allowed.add(id);
  for (const was of beforeBoxes) {
    if (allowed.has(was.id)) continue;
    const now = afterBoxes.find((box) => box.id === was.id);
    if (!now) continue;
    if (!close(now.x, was.x) || !close(now.y, was.y) || !close(now.width, was.width) || !close(now.height, was.height))
      problems.push(`other layer ${was.id} moved: ${was.x},${was.y} ${was.width}x${was.height} -> ${now.x},${now.y} ${now.width}x${now.height}`);
  }
  // The source is unchanged, except when it is itself an item of the layout that got a new item.
  if (!foreign && targetPageId === PAGE && !(parentNode && parentNode.id.value === parentOf(stagedDoc, sourceId) && parentNode.layout.kind !== "none")) {
    const afterSource = afterBoxes.find((box) => box.id === sourceId);
    if (!afterSource || !close(afterSource.x, sourceBox.x) || !close(afterSource.y, sourceBox.y) || !close(afterSource.width, sourceBox.width) || !close(afterSource.height, sourceBox.height))
      problems.push("the source moved");
  }
  // One undo gives back the document, one redo the pasted one.
  if (!store.undo().ok || canonical(docOf(store)) !== beforeCanon) problems.push("one undo does not give back the document before");
  else if (!store.redo().ok || canonical(docOf(store)) !== canonical(afterDoc)) problems.push("redo does not give back the document after");
  return { problems, afterDoc, rootId, idMap };
}

let renderer: RustRenderer;

const isRangeSource = (source: Source): boolean => source.name.startsWith("width override");

describe.skipIf(!F.hasWasm)("paste, in place and paste over keep what was copied", () => {
  beforeAll(async () => {
    renderer = await F.openRenderer();
  });
  afterAll(() => renderer?.dispose());

  for (const source of SOURCES) {
    for (const dest of DESTS) {
      if (isRangeSource(source) && !["same place in the same parent", "into destLarge", "onto the page"].includes(dest.name)) continue;
      for (const drawn of isRangeSource(source) ? [false, true] : [false]) {
        const key = `${source.name}|${dest.name}${drawn ? "|drawn" : ""}`;
        const failing = KNOWN_FAILURES[key];
        const run = () => expect(runPaste(renderer, source, dest, drawn, false).problems).toEqual([]);
        if (failing) it.fails(failing, `${source.name} -> ${dest.name}${drawn ? " (range drawn)" : ""}`, run);
        else it(`${source.name} -> ${dest.name}${drawn ? " (range drawn)" : ""}`, run);
      }
    }
  }
});

describe.skipIf(!F.hasWasm)("paste into a component, a slot, another page and another project", () => {
  beforeAll(async () => {
    renderer = await F.openRenderer();
  });
  afterAll(() => renderer?.dispose());

  const specialSources = SOURCES.filter((source) =>
    ["free layer", "turned by 30 degrees", "fill out of a row", "a frame with a layout and children", "an instance", "a text with ranges", "a locked layer"].includes(source.name),
  );
  for (const source of specialSources) {
    for (const dest of SPECIAL_DESTS) {
      const key = `${source.name}|${dest.name}`;
      const failing = KNOWN_FAILURES[key];
      const run = () => expect(runPaste(renderer, source, dest, false, false).problems).toEqual([]);
      if (failing) it.fails(failing, `${source.name} -> ${dest.name}`, run);
      else it(`${source.name} -> ${dest.name}`, run);
    }
    const key = `${source.name}|foreign`;
    const failing = KNOWN_FAILURES[key];
    const foreign = SPECIAL_DESTS[0]!;
    const runForeign = () => {
      // Foreign target: an empty project with the first special destination staged, or the page when the source is a layer.
      const dest: Dest = {
        name: "foreign",
        stage(store) {
          add(store, frame("destLarge", null, [600, 0, 500, 400]));
          return { parentId: "destLarge", pageId: PAGE, mode: "default" };
        },
      };
      void foreign;
      expect(runPaste(renderer, source, dest, false, true).problems).toEqual([]);
    };
    if (failing) it.fails(failing, `${source.name} -> another project`, runForeign);
    else it(`${source.name} -> another project`, runForeign);
  }
});

function parentBoxWidth(boxes: readonly SceneBox[], parent: Node, height = false): number {
  const box = boxOf(boxes, parent.id.value);
  return height ? box.height : box.width;
}

function runCopy(renderer: RustRenderer, source: Source, kind: "duplicate" | "alt-drag"): string[] {
  const problems: string[] = [];
  const { document, source: sourceId } = source.build();
  const before = F.boxesOf(renderer, document);
  const sourceBox = boxOf(before, sourceId);
  const sourceNode = nodeOf(document, sourceId);
  // A locked or hidden layer is refused by the editor's own block, in words: duplicate.ts selectionBlock and
  // dropCommand's splitChangeable. The refusal is the answer; a copy would be the fault.
  const blocked = sourceNode.locked || !sourceNode.visible;
  let operations: Operation[] | null = null;
  let newRoot: string | null = null;
  if (kind === "duplicate") {
    const built = duplicateSelectionCommand({ document, pageId: PAGE, selection: [sourceId], memory: null, offset: { x: 24, y: 0 } });
    if (!built.ok) return blocked ? [] : [`duplicate refused: ${built.message}`];
    if (blocked) return ["duplicate copied a locked or hidden layer, but the editor refuses it"];
    operations = built.batch.operations;
    newRoot = built.newIds[0]!;
  } else {
    const page = pageOf(document);
    const finder = dropFinder(page, before, [sourceId]);
    const start = { x: sourceBox.x + sourceBox.width / 2, y: sourceBox.y + sourceBox.height / 2 };
    const end = { x: start.x + 11, y: start.y + 7 };
    const result = dropCommand({
      document, pageId: PAGE, sceneNodes: before, ids: [sourceId], dx: 11, dy: 7,
      from: finder.frameAt(start.x, start.y), to: finder.frameAt(end.x, end.y), finder, at: end,
      copyOf: copyIds(page, [sourceId]),
    });
    if (!result.ok) return blocked ? [] : [`alt-drag refused: ${result.message}`];
    if (blocked) return ["alt-drag copied a locked or hidden layer, but the editor refuses it"];
    if (result.batch.operations.length === 0) return ["alt-drag made no operations"];
    operations = result.batch.operations;
    newRoot = result.selection[0]!;
  }
  const beforeCanon = canonical(document);
  const store = F.storeOf(document);
  const sent = F.send(store, { operations }, before);
  if (!sent.ok) return [`editor send refused: ${sent.error.message}`];
  const afterDoc = docOf(store);
  const after = F.boxesOf(renderer, afterDoc);
  const copyBox = after.find((box) => box.id === newRoot);
  if (!copyBox) return [`copy ${newRoot} has no box`];
  const parent = sourceNode.parent_id ? nodeOf(document, sourceNode.parent_id.value) : undefined;
  const laidOut = parent !== undefined && parent.layout.kind !== "none";
  // In a layout, a fill copy shares the room with the original; the copy keeps the size the layout gives it.
  const fillShared = laidOut && (sourceNode.size_mode[0] === "fill" || sourceNode.size_mode[1] === "fill");
  if (!laidOut && (!close(copyBox.x, sourceBox.x + (kind === "duplicate" ? 24 : 11)) || !close(copyBox.y, sourceBox.y + (kind === "duplicate" ? 0 : 7))))
    problems.push(`copy at ${copyBox.x},${copyBox.y}, asked ${sourceBox.x + (kind === "duplicate" ? 24 : 11)},${sourceBox.y + (kind === "duplicate" ? 0 : 7)}`);
  if (!fillShared && (!close(copyBox.width, sourceBox.width) || !close(copyBox.height, sourceBox.height)))
    problems.push(`copy size ${copyBox.width}x${copyBox.height}, asked ${sourceBox.width}x${sourceBox.height}`);
  if (fillShared && parent) {
    const layout = parent.layout;
    if (layout.kind === "row" || layout.kind === "column" || layout.kind === "wrap") {
      const pad = layout.padding;
      const axis = layout.kind === "column" ? 1 : 0;
      if (sourceNode.size_mode[axis] === "fill") {
        const inner = axis === 0 ? parentBoxWidth(before, parent) - pad.left - pad.right : parentBoxWidth(before, parent, true) - pad.top - pad.bottom;
        const fills = parent.children.filter((child) => nodeOf(document, child.value).size_mode[axis] === "fill").length + 1;
        const want = (inner - layout.gap * parent.children.length) / fills;
        const got = axis === 0 ? copyBox.width : copyBox.height;
        if (!close(got, want)) problems.push(`fill copy size ${got}, asked ${want}`);
      }
    }
  }
  for (const id of subtreeIds(document, sourceId).slice(1)) {
    const was = boxOf(before, id);
    const copies = after.filter((box) => box.id !== id && close(box.width, was.width) && close(box.height, was.height) && close(box.x - copyBox.x, was.x - sourceBox.x) && close(box.y - copyBox.y, was.y - sourceBox.y));
    if (copies.length === 0) problems.push(`descendant ${id} did not keep its place in the copy`);
  }
  const allowed = new Set<string>(laidOut && parent ? parent.children.map((child) => child.value) : []);
  for (const was of before) {
    if (allowed.has(was.id)) continue;
    const now = after.find((box) => box.id === was.id);
    if (!now) continue;
    if (!close(now.x, was.x) || !close(now.y, was.y) || !close(now.width, was.width) || !close(now.height, was.height))
      problems.push(`other layer ${was.id} moved`);
  }
  if (!store.undo().ok || canonical(docOf(store)) !== beforeCanon) problems.push("one undo does not give back the document before");
  else if (!store.redo().ok || canonical(docOf(store)) !== canonical(afterDoc)) problems.push("redo does not give back the document after");
  return problems;
}

describe.skipIf(!F.hasWasm)("duplicate keeps what was copied", () => {
  beforeAll(async () => {
    renderer = await F.openRenderer();
  });
  afterAll(() => renderer?.dispose());

  for (const source of SOURCES) {
    if (isRangeSource(source)) continue;
    const key = `${source.name}|duplicate`;
    const failing = KNOWN_FAILURES[key];
    const run = () => expect(runCopy(renderer, source, "duplicate")).toEqual([]);
    if (failing) it.fails(failing, source.name, run);
    else it(source.name, run);
  }
});

describe.skipIf(!F.hasWasm)("the Alt-drag copy keeps what was copied", () => {
  beforeAll(async () => {
    renderer = await F.openRenderer();
  });
  afterAll(() => renderer?.dispose());

  const altSources = SOURCES.filter((source) =>
    ["free layer", "turned by 30 degrees", "pinned start/start", "pinned stretch/start", "a frame with a layout and children", "a group", "an instance", "a text with ranges", "a locked layer", "a hidden layer", "a private layer", "fill out of a row"].includes(source.name),
  );
  for (const source of altSources) {
    const key = `${source.name}|alt-drag`;
    const failing = KNOWN_FAILURES[key];
    const run = () => expect(runCopy(renderer, source, "alt-drag")).toEqual([]);
    if (failing) it.fails(failing, source.name, run);
    else it(source.name, run);
  }
});
