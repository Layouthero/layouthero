import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  computeRequiredFeatures,
  fromJson,
  parseId,
  setLayoutBatch,
  siblingDrawOrder,
  toJson,
  validateLayoutInput,
  type Document,
  type Layout,
  type Node,
} from "./index";

const padding = { top: 0, right: 0, bottom: 0, left: 0 };

function makeDoc(layout: Layout): Document {
  const node = {
    id: parseId("frame"), kind: "frame", name: "Frame", parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 300, height: 200, rotation: 0 }, layout, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  } as Node;
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-24T00:00:00Z", updated_at: "2026-12-24T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes: [node], ordered_root_ids: [parseId("frame")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const flow = (kind: "row" | "column" | "wrap", extra: Record<string, unknown> = {}): Layout =>
  ({ kind, gap: 8, ...(kind === "wrap" ? { row_gap: 4 } : {}), padding, align: "start", ...extra }) as Layout;
const grid = (extra: Record<string, unknown> = {}): Layout =>
  ({ kind: "grid", columns: 2, gap: 8, row_gap: 4, padding, align: "start", ...extra }) as Layout;

describe("layout.order.1: reverse and stacking", () => {
  it("validates reverse on row, column and wrap, and refuses it on a grid with a readable message", () => {
    for (const kind of ["row", "column", "wrap"] as const) {
      expect(validateLayoutInput(flow(kind, { reverse: true })), kind).toBeNull();
      expect(validateLayoutInput(flow(kind, { reverse: false })), kind).toBeNull();
    }
    expect(validateLayoutInput(grid({ reverse: true }))).toContain("grid");
    expect(validateLayoutInput(flow("row", { reverse: "yes" }))).toContain("reverse");
  });

  it("validates stacking on every auto layout and refuses the default as a value", () => {
    for (const layout of [flow("row"), flow("column"), flow("wrap"), grid()]) {
      expect(validateLayoutInput({ ...layout, stacking: "first_on_top" } as Layout)).toBeNull();
    }
    expect(validateLayoutInput({ ...flow("row"), stacking: "last_on_top" } as unknown as Layout)).toContain("stacking");
  });

  it("declares the feature only when reverse or stacking is used", () => {
    expect(computeRequiredFeatures(makeDoc(flow("row", { reverse: true })))).toContain("layout.order.1");
    expect(computeRequiredFeatures(makeDoc(grid({ stacking: "first_on_top" })))).toContain("layout.order.1");
    expect(computeRequiredFeatures(makeDoc(flow("row")))).not.toContain("layout.order.1");
    expect(computeRequiredFeatures(makeDoc(flow("row", { reverse: false })))).not.toContain("layout.order.1");
  });

  it("never stores reverse:false and drops reverse when switching to a grid, in one undo step", () => {
    const store = new DocumentStore({ document: makeDoc(flow("row", { reverse: true })) });
    expect(toJson(store.getDocument())).toContain('"reverse":true');
    expect(store.applyBatch(setLayoutBatch(store.getDocument(), parseId("frame"), flow("row", { reverse: false }))).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.layout).toEqual(flow("row"));
    expect(store.applyBatch(setLayoutBatch(store.getDocument(), parseId("frame"), flow("column", { reverse: true }))).ok).toBe(true);
    expect(store.applyBatch(setLayoutBatch(store.getDocument(), parseId("frame"), grid())).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.layout).toEqual(grid());
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.layout).toEqual(flow("column", { reverse: true }));
  });

  it("round-trips through a file and refuses nothing when unused", () => {
    const doc = makeDoc(flow("wrap", { reverse: true, stacking: "first_on_top" }));
    const json = toJson(doc);
    expect(JSON.parse(json).manifest.required_features).toContain("layout.order.1");
    expect(toJson(fromJson(json))).toBe(json);
    expect(JSON.parse(toJson(makeDoc(flow("row")))).manifest.required_features ?? []).not.toContain("layout.order.1");
  });
});

describe("layout.order.1: shared cases", () => {
  it("validate and declare the feature only when reverse is used", () => {
    const cases = JSON.parse(
      readFileSync(new URL("./__fixtures__/layout-order-cases.json", import.meta.url), "utf8"),
    ) as Array<Record<string, unknown>>;
    expect(cases.length).toBeGreaterThan(0);
    for (const entry of cases) {
      const { name, positions, children, ...layout } = entry;
      expect(validateLayoutInput(layout as unknown as Layout), String(name)).toBeNull();
      expect(
        computeRequiredFeatures(makeDoc(layout as unknown as Layout)).includes("layout.order.1"),
        String(name),
      ).toBe(layout.reverse === true);
      expect(positions, String(name)).toBeDefined();
      expect(children, String(name)).toBeDefined();
    }
  });
});

describe("layout.order.1: drawing order", () => {
  const kids = (orders: (number | undefined)[]) => orders.map((stack_order) => ({ stack_order }));

  it("draws by stack_order, then layer order", () => {
    expect(siblingDrawOrder(kids([undefined, undefined, undefined]), undefined, true)).toEqual([0, 1, 2]);
    expect(siblingDrawOrder(kids([2, undefined, -1]), undefined, true)).toEqual([2, 1, 0]);
    expect(siblingDrawOrder(kids([undefined, 5, undefined]), undefined, true)).toEqual([0, 2, 1]);
  });

  it("first_on_top turns the layer order round, not the stack_order", () => {
    expect(siblingDrawOrder(kids([undefined, undefined, undefined]), "first_on_top", true)).toEqual([2, 1, 0]);
    expect(siblingDrawOrder(kids([2, undefined, -1]), "first_on_top", true)).toEqual([2, 1, 0]);
    expect(siblingDrawOrder(kids([undefined, undefined, 1]), "first_on_top", true)).toEqual([1, 0, 2]);
  });

  it("does nothing outside an auto layout", () => {
    expect(siblingDrawOrder(kids([2, undefined, -1]), "first_on_top", false)).toEqual([0, 1, 2]);
  });
});

describe("layout.order.1: stack_order", () => {
  it("travels inside a component definition through JSON", () => {
    const doc = makeDoc(flow("row"));
    const layout = { kind: "row", gap: 8, padding, align: "start", reverse: true, stacking: "first_on_top" } as Layout;
    doc.components = [{
      id: parseId("comp"), name: "Comp", root_node_id: parseId("comp-root"),
      nodes: [{ ...doc.manifest.pages[0]!.nodes[0], id: parseId("comp-root"), layout, stack_order: -7 }],
      overrides_whitelist: [],
    } as Document["components"][number]];
    const parsed = fromJson(toJson(doc));
    expect(parsed.components[0]!.nodes[0]!.layout).toEqual(layout);
    expect(parsed.components[0]!.nodes[0]!.stack_order).toBe(-7);
    expect(computeRequiredFeatures(parsed)).toContain("layout.order.1");
  });

  it("is set and cleared through UpdateNode, 0 never stored, out of range refused", () => {
    const store = new DocumentStore({ document: makeDoc(flow("row")) });
    const set = (stack_order: number | null) =>
      store.applyBatch({
        expected_revision: store.getRevision(),
        operations: [{ kind: "UpdateNode", id: parseId("frame"), patch: { stack_order } }],
      });
    expect(set(5).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.stack_order).toBe(5);
    expect(set(-99).ok).toBe(true);
    expect(set(0).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]).not.toHaveProperty("stack_order");
    expect(set(100).ok).toBe(false);
    expect(set(2.5).ok).toBe(false);
    expect(set(null).ok).toBe(true);
  });

  it("declares the feature only when a stored stack_order is used", () => {
    const doc = makeDoc(flow("row"));
    expect(computeRequiredFeatures(doc)).not.toContain("layout.order.1");
    doc.manifest.pages[0]!.nodes[0]!.stack_order = -3;
    expect(computeRequiredFeatures(doc)).toContain("layout.order.1");
    const json = toJson(doc);
    expect(toJson(fromJson(json))).toBe(json);
  });
});
