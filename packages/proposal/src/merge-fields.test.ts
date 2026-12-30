// Field-level merge of exploration branches: conflicts are per (node, field), not per node.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, snapshotView, type Document, type Node, type Operation } from "@layouthero/core";
import { ExplorationBoard } from "./exploration";

function node(id: string): Node {
  return {
    id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  } as Node;
}

function base(): Document {
  const iso = "2026-12-21T10:00:00.000Z";
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
      created_at: iso, updated_at: iso, active_branch: null, revision: 1,
      pages: [{ id: parseId("page"), name: "P", nodes: [node("a")], ordered_root_ids: [parseId("a")] }],
      breakpoints: [
        { id: parseId("sm"), name: "Mobile", min_width: 0, max_width: 600 },
        { id: parseId("lg"), name: "Desktop", min_width: 600, max_width: null },
      ],
    },
    tokens: [],
    components: [],
  };
}

const paint = (r: number): Operation => ({ kind: "SetStyle", id: parseId("a"), paint: { kind: "solid", r, g: 0, b: 0, a: 255 } });
const rename = (name: string, visible?: boolean): Operation => ({
  kind: "UpdateNode", id: parseId("a"), patch: { name, ...(visible === undefined ? {} : { visible }) },
});
const create = (id: string): Operation => ({ kind: "CreateNode", node: node(id), page_id: parseId("page") });

async function board(one: Operation[], two: Operation[]) {
  const b = new ExplorationBoard(base());
  for (const [id, operations] of [["one", one], ["two", two]] as const) {
    const made = await b.createBranch({ id, name: id, rationale: "r", tradeoffs: "t", operations: [...operations] });
    if (!made.ok) throw new Error(made.error.message);
  }
  return b;
}

async function preview(b: ExplorationBoard, one?: string[], two?: string[]) {
  const result = await b.previewMerge([
    { branch_id: "one", ...(one ? { change_ids: one } : {}) },
    { branch_id: "two", ...(two ? { change_ids: two } : {}) },
  ]);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

describe("field-level merge", () => {
  it("lists one change per (target, field), splitting a multi-field patch", async () => {
    const b = await board([rename("x", false), paint(1)], [paint(2)]);
    expect(b.listBranchChanges("one").map((change) => change.key)).toEqual(["a#name", "a#visible", "a#paint"]);
  });

  it("merges different fields of the same node without a conflict", async () => {
    const merged = await preview(await board([rename("x")], [paint(2)]));
    expect(merged.conflicts).toEqual([]);
    const a = merged.merged_document!.manifest.pages[0]!.nodes[0]!;
    expect(a.name).toBe("x");
    expect(a.paint).toEqual({ kind: "solid", r: 2, g: 0, b: 0, a: 255 });
  });

  it("reports the same field as a conflict and clears it once one side is deselected", async () => {
    const b = await board([paint(1), rename("x")], [paint(2)]);
    const clash = await preview(b);
    expect(clash.clean).toBe(false);
    expect(clash.merged_document).toBeNull();
    expect(clash.conflicts.map((c) => [c.key, c.field, c.branches])).toEqual([["a#paint", "paint", ["one", "two"]]]);
    const resolved = await preview(b, ["a#name"], ["a#paint"]);
    expect(resolved.clean).toBe(true);
    expect(resolved.operations).toEqual([rename("x"), paint(2)]);
  });

  it("applies an identical CreateNode of two branches once", async () => {
    const merged = await preview(await board([create("n")], [create("n")]));
    expect(merged.clean).toBe(true);
    expect(merged.operations).toHaveLength(1);
  });

  it("a delete clashes with another branch's edit of the node", async () => {
    const merged = await preview(await board([{ kind: "DeleteNode", id: parseId("a") }], [paint(2)]));
    expect(merged.clean).toBe(false);
    expect(merged.conflicts.map((c) => c.keys)).toEqual([{ one: "a#*delete", two: "a#paint" }]);
  });

  it("mergeSelected is one revision that undoMerge reverts, and refuses a moved document", async () => {
    const b = await board([rename("x")], [paint(2)]);
    b.approveBranch("one");
    b.approveBranch("two");
    const store = new DocumentStore({ document: base(), defaultActor: createOwnerActor("owner-1") });
    const merged = await b.mergeSelected(store, [{ branch_id: "one" }, { branch_id: "two" }], 1, "owner-1");
    if (!merged.ok) throw new Error(merged.error.message);
    expect(store.getRevision()).toBe(2);
    expect(b.undoMerge(store, merged.value.proposal.id).ok).toBe(true);
    const after = snapshotView(store.getSnapshot()).manifest.pages[0]!.nodes[0]!;
    expect([after.name, after.paint]).toEqual(["a", { kind: "none" }]);

    const stale = await b.mergeSelected(store, [{ branch_id: "one" }], 1, "owner-1");
    expect(stale.ok ? null : stale.error.code).toBe("STALE_CONFLICT");
  });
});

const span = (columns: number): Operation => ({ kind: "SetGridSpan", id: parseId("a"), grid_span: { columns } });
const over = (ranges: string[], set: Record<string, unknown>): Operation => ({
  kind: "SetWidthOverride", id: parseId("a"), range_ids: ranges.map((r) => parseId(r)), set,
});
const clear = (ranges: string[]): Operation => ({ kind: "ClearWidthOverride", id: parseId("a"), range_ids: ranges.map((r) => parseId(r)) });

describe("field-level merge of grid span and width overrides", () => {
  it("compares grid span as its own field", async () => {
    const merged = await preview(await board([span(2)], [paint(2)]));
    expect(merged.conflicts).toEqual([]);
    expect(merged.merged_document!.manifest.pages[0]!.nodes[0]!.grid_span).toEqual({ columns: 2 });
    const clash = await preview(await board([span(2)], [span(3)]));
    expect(clash.conflicts.map((c) => c.key)).toEqual(["a#grid_span"]);
  });

  it("splits width overrides per range and property and merges the independent ones", async () => {
    const b = await board([over(["sm", "lg"], { visible: false })], [over(["sm"], { grid_span: { columns: 2 } })]);
    expect(b.listBranchChanges("one").map((c) => c.key)).toEqual(["a#width:sm:visible", "a#width:lg:visible"]);
    const merged = await preview(b);
    expect(merged.conflicts).toEqual([]);
    const overrides = merged.merged_document!.manifest.pages[0]!.nodes[0]!.width_overrides!;
    const setOf = (range: string) => overrides.find((o) => o.range_ids.some((r) => r.value === range))!.set;
    expect(setOf("sm")).toEqual({ visible: false, grid_span: { columns: 2 } });
    expect(setOf("lg")).toEqual({ visible: false });
  });

  it("reports the same value of the same range as a conflict, resolvable by choosing one side", async () => {
    const b = await board([over(["sm"], { visible: false })], [over(["sm"], { visible: true })]);
    const clash = await preview(b);
    expect(clash.conflicts.map((c) => c.key)).toEqual(["a#width:sm:visible"]);
    const other = await b.previewMerge([{ branch_id: "two" }]);
    expect(other.ok && other.value.clean).toBe(true);
  });

  it("clear-all clashes with another branch's edit of a value it removes, not with other ranges", async () => {
    const set = over(["sm"], { visible: false });
    const b = await board([set, clear(["sm"])], [over(["sm"], { visible: true })]);
    expect((await preview(b)).conflicts.map((c) => c.key)).toEqual(["a#width:sm:visible"]);
    const other = await preview(await board([clear(["lg"])], [over(["sm"], { visible: true })]));
    expect(other.conflicts).toEqual([]);
  });
});

const item = (set: Record<string, unknown>): Operation => ({ kind: "SetLayoutItem", id: parseId("child"), set }) as Operation;

/** A board over a row with one item, whose settings the branches change. */
async function itemBoard(one: Operation[], two: Operation[]) {
  const row = base();
  const page = row.manifest.pages[0]!;
  page.nodes = [
    { ...node("a"), layout: { kind: "row", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" }, children: [parseId("child")] },
    { ...node("child"), parent_id: parseId("a") },
  ] as Node[];
  const b = new ExplorationBoard(row);
  for (const [id, operations] of [["one", one], ["two", two]] as const) {
    const made = await b.createBranch({ id, name: id, rationale: "r", tradeoffs: "t", operations: [...operations] });
    if (!made.ok) throw new Error(made.error.message);
  }
  return b;
}

describe("field-level merge of layout item settings", () => {
  const values: [string, unknown, unknown][] = [
    ["align_self", "center", "end"],
    ["margin", { left: 4 }, { left: 8 }],
    ["size_rel", { width: { percent: 50, of: "parent" } }, { width: { percent: 25, of: "parent" } }],
  ];

  it.each(values)("reports two values of %s as a conflict", async (field, one, two) => {
    const clash = await preview(await itemBoard([item({ [field]: one })], [item({ [field]: two, align_self: field === "align_self" ? two : "center" })]));
    expect(clash.conflicts.map((c) => c.field)).toEqual([field]);
  });

  it("merges different settings of one item", async () => {
    const merged = await preview(await itemBoard([item({ margin: { left: 4 }, keeps_space: true })], [item({ align_self: "end" })]));
    expect(merged.conflicts).toEqual([]);
    expect(merged.merged_document!.manifest.pages[0]!.nodes[1]).toMatchObject({ margin: { left: 4 }, keeps_space: true, align_self: "end" });
  });
});

const rowLayout = (more: Record<string, unknown> = {}) =>
  ({ kind: "row", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start", ...more }) as never;
const layoutOp = (more: Record<string, unknown>): Operation => ({ kind: "SetLayout", id: parseId("a"), layout: rowLayout(more) });
const layoutOf = (document: Document) => document.manifest.pages[0]!.nodes[0]!.layout;

describe("field-level merge of strokes that take space", () => {
  it("merges it with another change of the same layout, whichever branch comes first", async () => {
    for (const [one, two] of [[{ gap: 8 }, { strokes_take_space: true }], [{ strokes_take_space: true }, { gap: 8 }]]) {
      const b = await itemBoard([layoutOp(one!)], [layoutOp(two!)]);
      const merged = await preview(b);
      expect(merged.conflicts).toEqual([]);
      expect(layoutOf(merged.merged_document!)).toMatchObject({ gap: 8, strokes_take_space: true });
    }
  });

  it("lists one change for the layout and one for the strokes", async () => {
    const b = await itemBoard([layoutOp({ gap: 8, strokes_take_space: true })], [layoutOp({ strokes_take_space: true })]);
    expect(b.listBranchChanges("one").map((change) => change.field)).toEqual(["layout", "strokes_take_space"]);
    expect(b.listBranchChanges("two").map((change) => change.field)).toEqual(["strokes_take_space"]);
    const merged = await preview(b, ["a#layout"], ["a#strokes_take_space"]);
    expect(layoutOf(merged.merged_document!)).toMatchObject({ gap: 8, strokes_take_space: true });
    const alone = await b.previewMerge([{ branch_id: "one", change_ids: ["a#layout"] }]);
    expect(alone.ok && layoutOf(alone.value.merged_document!)).not.toHaveProperty("strokes_take_space");
  });

  it("still reports two values of the rest of the layout as a conflict", async () => {
    const clash = await preview(await itemBoard([layoutOp({ gap: 8 })], [layoutOp({ gap: 4, strokes_take_space: true })]));
    expect(clash.conflicts.map((c) => c.field)).toEqual(["layout"]);
  });
});
