/**
 * @vitest-environment node
 *
 * A layer that goes to another parent takes the values of its width ranges along (`rangeMove.ts`): the edit is
 * accepted and the layer is drawn as it was, whatever the range or the base said about it in the old parent.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseId, type Document, type Node, type Operation } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import * as F from "./lookTruth.fixture.ts";
import { dropCommand } from "./dropCommand.ts";
import { dropFinder } from "./dropTarget.ts";
import { shownPage } from "./drawnRange.ts";
import { keyboardReparentCommand, reparentCommand } from "./hierarchyCommand.ts";
import { planMoveToPage } from "./pageActions.ts";
import { planReplace } from "./pasteReplace.ts";
import { putPasted, type PastePlace } from "./pastePlace.ts";
import type { SceneBox } from "./types.ts";

const PHONE = "phone";
const PAGE = "pg";
const PAD = { top: 10, right: 10, bottom: 10, left: 10 };
const row = { kind: "row", gap: 10, padding: PAD, align: "start" } as const;
const grid = { kind: "grid", columns: 3, gap: 10, row_gap: 10, padding: PAD, align: "start" } as const;
const own = (id: string, set: Record<string, unknown>): Operation => ({ kind: "SetWidthOverride", id: parseId(id), range_ids: [parseId(PHONE)], set }) as Operation;
const item = (id: string, set: Record<string, unknown>): Operation => ({ kind: "SetLayoutItem", id: parseId(id), set }) as Operation;

interface Setup {
  layout?: unknown;
  target?: Record<string, unknown>;
  then?: Operation[];
}

/** A phone screen with "prev", "target" and "sib", and another screen "dest". */
function made(setup: Setup = {}) {
  const store = F.storeOf(F.emptyDocument());
  const send = (operation: Operation) => {
    const result = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations: [operation] });
    if (!result.ok) throw new Error(result.error.message);
  };
  const create = (node: Node) => send({ kind: "CreateNode", node, page_id: parseId(PAGE) });
  send({ kind: "DefineBreakpoint", breakpoint: { id: parseId(PHONE), name: "Phone", min_width: 0, max_width: 600 } });
  create(F.leaf("screen", "frame", null, [0, 0, 390, 400], { layout: setup.layout ?? { kind: "none" } }));
  create(F.leaf("prev", "frame", "screen", [10, 70, 120, 50]));
  create(F.leaf("target", "rect", "screen", [10, 10, 40, 24], setup.target ?? {}));
  create(F.leaf("sib", "rect", "screen", [70, 10, 40, 24]));
  create(F.leaf("dest", "frame", null, [600, 0, 200, 160]));
  for (const operation of setup.then ?? []) send(operation);
  return store;
}

const BOTH = { size_mode: ["fill", "fixed"], placement: { x: { kind: "stretch", start: 10, end: 340 }, y: { kind: "start", offset: 10 } } };
const CASES: [string, Setup][] = [
  ["a grid cell of the range", { layout: grid, then: [own("target", { grid_cell: { column: 2, row: 2 } })] }],
  ["two columns in the range", { layout: grid, then: [own("target", { grid_span: { columns: 2 } })] }],
  ["a percent in the range", { then: [own("target", { size_rel: { width: { percent: 50, of: "parent" } } })] }],
  ["a margin in the range", { layout: row, then: [own("target", { margin: { top: 4, left: 4 } })] }],
  ["an alignment in the range", { layout: row, then: [own("target", { align_self: "end" })] }],
  ["a fill in the range", { layout: row, then: [own("target", { size_mode: ["fill", "fixed"] })] }],
  ["pins of the range", { then: [own("target", { placement: { x: { kind: "end", offset: 10 }, y: { kind: "start", offset: 10 } } })] }],
  ["pins to both sides in the base, others in the range", { target: BOTH, then: [own("target", { size_mode: ["fixed", "fixed"], placement: { x: { kind: "end", offset: 10 }, y: { kind: "start", offset: 10 } } })] }],
  ["pins to both sides in the base, and closer ones in the range", { target: BOTH, then: [own("target", { placement: { x: { kind: "stretch", start: 40, end: 300 }, y: { kind: "start", offset: 10 } } })] }],
  ["pins to both sides only in the range", { then: [own("target", { size_mode: ["fill", "fixed"], placement: { x: { kind: "stretch", start: 40, end: 300 }, y: { kind: "start", offset: 10 } } })] }],
  ["a row only in the range", { then: [own("screen", { layout: row })] }],
  ["a size under a percent, never drawn", { then: [own("target", { size: { width: 71 } }), item("target", { size_rel: { width: { percent: 20, of: "parent" } } })] }],
];

describe.skipIf(!F.hasWasm)("what a width range says goes to the new parent", () => {
  let renderer: RustRenderer;
  beforeAll(async () => {
    renderer = await F.openRenderer();
  });
  afterAll(() => renderer.dispose());

  const boxes = (document: Document): SceneBox[] => F.boxesOf(renderer, document);
  const box = (document: Document, id: string) => boxes(document).find((each) => each.id === id)!;
  const size = (document: Document, id: string) => ({ width: Math.round(box(document, id).width), height: Math.round(box(document, id).height) });
  const run = (store: ReturnType<typeof made>, operations: readonly Operation[]) => {
    const result = F.send(store, { operations: [...operations] }, boxes(store.getDocument() as Document));
    expect(result.ok ? "" : result.error.message).toBe("");
  };
  const drop = (document: Document, at: { x: number; y: number }, copy = false) => {
    const scene = boxes(document);
    const finder = dropFinder(shownPage(document, F.pageOf(document), scene), scene, ["target"]);
    const start = scene.find((each) => each.id === "target")!;
    const from = { x: start.x + start.width / 2, y: start.y + start.height / 2 };
    const result = dropCommand({ document, pageId: PAGE, sceneNodes: scene, ids: ["target"], dx: at.x - from.x, dy: at.y - from.y, from: finder.frameAt(from.x, from.y), to: finder.frameAt(at.x, at.y), finder, at, ...(copy ? { copyOf: (id: string) => (id === "target" ? "copy" : undefined) } : {}) });
    expect(result.ok ? "" : result.message).toBe("");
    return result.ok ? result.batch.operations : [];
  };

  for (const [name, setup] of CASES) {
    for (const [where, at] of [["the page", { x: 800, y: 300 }], ["another screen", { x: 700, y: 80 }], ["a frame of its screen", null]] as const) {
      for (const copy of [false, true]) {
        it(`${name}: ${copy ? "an Alt copy" : "a drag"} to ${where}`, () => {
          const store = made(setup);
          const was = size(store.getDocument() as Document, "target");
          const prev = box(store.getDocument() as Document, "prev");
          run(store, drop(store.getDocument() as Document, at ?? { x: prev.x + prev.width / 2, y: prev.y + prev.height / 2 }, copy));
          const after = store.getDocument() as Document;
          expect(size(after, copy ? "copy" : "target")).toEqual(was);
          if (copy) expect(size(after, "target")).toEqual(was);
        });
      }
    }
    it(`${name}: the layer list to the page`, () => {
      const store = made(setup);
      const document = store.getDocument() as Document;
      const was = size(document, "target");
      const built = reparentCommand({ document, pageId: PAGE, ids: ["target"], parentId: null, index: 2, sceneNodes: boxes(document) });
      expect(built.ok ? "" : built.message).toBe("");
      if (built.ok) run(store, built.batch.operations);
      expect(size(store.getDocument() as Document, "target")).toEqual(was);
    });
    it(`${name}: the keys into the frame before it`, () => {
      const store = made(setup);
      const document = store.getDocument() as Document;
      const was = box(document, "target");
      const built = keyboardReparentCommand({ document, pageId: PAGE, ids: ["target"], direction: "in", sceneNodes: boxes(document) });
      expect(built.ok ? "" : built.message).toBe("");
      if (built.ok) run(store, built.batch.operations);
      const now = box(store.getDocument() as Document, "target");
      expect([now.width, now.height, now.x, now.y].map(Math.round)).toEqual([was.width, was.height, was.x, was.y].map(Math.round));
    });
    it(`${name}: a move to another page`, () => {
      const store = made(setup);
      run(store, [{ kind: "CreatePage", id: parseId("pg2"), name: "Two" } as Operation]);
      const document = store.getDocument() as Document;
      const was = size(document, "target");
      const plan = planMoveToPage({ document, pageId: PAGE, ids: ["target"], targetPageId: "pg2", sceneNodes: boxes(document) });
      expect(plan.ok ? "" : plan.message).toBe("");
      if (plan.ok) run(store, plan.batch.operations);
      const there = F.boxesOf(renderer, store.getDocument() as Document, "pg2").find((each) => each.id === "target")!;
      expect({ width: Math.round(there.width), height: Math.round(there.height) }).toEqual(was);
    });
    // A percent stays a percent of the new parent when pasted, in a range as in the base.
    it.skipIf(name.includes("percent"))(`${name}: a paste in place of a layer of a free frame`, () => {
      const store = made(setup);
      run(store, [{ kind: "CreateNode", node: F.leaf("old", "rect", "dest", [10, 10, 40, 24]), page_id: parseId(PAGE) } as Operation]);
      const document = store.getDocument() as Document;
      const was = size(document, "target");
      const source = F.pageOf(document).nodes.find((node) => node.id.value === "target")!;
      const shown = box(document, "target");
      const copy: Node = { ...source, id: parseId("copy"), parent_id: parseId("dest") };
      const plan = planReplace({ page: F.pageOf(document), targets: ["old"], operations: [{ kind: "CreateNode", node: copy, page_id: parseId(PAGE) }], rootIds: ["copy"], layers: [{ geometry: { ...source.geometry, width: shown.width, height: shown.height } }], newId: () => parseId("fresh") });
      run(store, plan.operations);
      expect(size(store.getDocument() as Document, plan.rootIds[0]!)).toEqual(was);
    });
    it(`${name}: a paste on the page`, () => {
      const store = made(setup);
      const document = store.getDocument() as Document;
      const source = F.pageOf(document).nodes.find((node) => node.id.value === "target")!;
      const copy: Node = { ...source, id: parseId("copy"), parent_id: null };
      const place: PastePlace = { parentId: null, geometry: [{ ...source.geometry, x: 800, y: 300 }], keepsPins: false, flows: false, before: null, bounds: { x: 800, y: 300, width: 40, height: 24 } };
      run(store, putPasted([{ kind: "CreateNode", node: copy, page_id: parseId(PAGE) }], F.pageOf(document), ["copy"], place));
    });
  }

  it("the layer list takes layers of two frames to a third", () => {
    const store = made({ then: [own("target", { placement: { x: { kind: "end", offset: 10 }, y: { kind: "start", offset: 10 } } })] });
    run(store, [
      { kind: "CreateNode", node: F.leaf("other", "rect", "prev", [5, 5, 30, 20]), page_id: parseId(PAGE) } as Operation,
      own("other", { size_rel: { width: { percent: 50, of: "parent" } } }),
    ]);
    const document = store.getDocument() as Document;
    const was = [size(document, "target"), size(document, "other")];
    const built = reparentCommand({ document, pageId: PAGE, ids: ["target", "other"], parentId: "dest", index: 0, sceneNodes: boxes(document) });
    expect(built.ok ? "" : built.message).toBe("");
    if (built.ok) run(store, built.batch.operations);
    const after = store.getDocument() as Document;
    expect([size(after, "target"), size(after, "other")]).toEqual(was);
  });

  it.each([
    ["a row only in the range", { then: [own("screen", { layout: row })] }],
    ["a row only in the base", { layout: row, then: [own("screen", { layout: { kind: "none" } })] }],
    ["a grid only in the range", { then: [own("screen", { layout: grid })] }],
  ] as [string, Setup][])("a drag inside its parent: %s", (_name, setup) => {
    const store = made(setup);
    const document = store.getDocument() as Document;
    const was = box(document, "target");
    run(store, drop(document, { x: was.x + was.width / 2 + 11, y: was.y + was.height / 2 + 7 }));
  });

  it.each([
    ["pins in the base and in the range", { target: BOTH, then: [own("prev", { layout: row }), own("target", { size_mode: ["fixed", "fixed"], placement: { x: { kind: "end", offset: 10 }, y: { kind: "start", offset: 10 } } })] }],
    ["pins in the range", { then: [own("prev", { layout: row }), own("target", { placement: { x: { kind: "end", offset: 10 }, y: { kind: "start", offset: 10 } } })] }],
    ["pins in the base", { target: BOTH, then: [own("prev", { layout: row })] }],
  ] as [string, Setup][])("a row that only the shown range has takes the layer in: %s", (_name, setup) => {
    const store = made(setup);
    run(store, drop(store.getDocument() as Document, { x: 70, y: 95 }));
    const after = box(store.getDocument() as Document, "target");
    expect([after.x, after.y].map(Math.round)).toEqual([20, 80]);
  });
});
