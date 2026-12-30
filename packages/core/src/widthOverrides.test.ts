import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  activeRange,
  breakpointGaps,
  computeRequiredFeatures,
  fromJson,
  nodeForRange,
  parseId,
  parsePropertyPath,
  semanticSnapshotJson,
  toJson,
  validate,
  widthOverrideBatch,
  type BreakpointRange,
  type Component,
  type Document,
  type Node,
  type Operation,
} from "./index";

const id = parseId;

function node(name: string, parent: string | null, children: string[] = [], over: Partial<Node> = {}): Node {
  return {
    id: id(name), kind: children.length > 0 || parent === null ? "frame" : "rect", name,
    parent_id: parent ? id(parent) : null, children: children.map(id), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [4000, 4000], paint: { kind: "none" }, asset_ref: null,
    component_ref: null, overrides: {}, semantic_role: null, ...over,
  } as Node;
}

function document(): Document {
  return fromJson(
    toJson({
      manifest: {
        format_version: 1, document_id: id("doc"), project_id: id("prj"), title: "T",
        created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z", active_branch: null, revision: 1,
        pages: [{ id: id("pg"), name: "P", ordered_root_ids: [id("root")], nodes: [node("root", null, ["box"]), node("box", "root")] }],
      },
      tokens: [], components: [],
    } as unknown as Document),
  );
}

const range = (name: string, min: number, max: number | null): BreakpointRange => ({
  id: id(name), name, min_width: min, max_width: max,
});

function run(store: DocumentStore, operation: Operation) {
  return store.applyBatch(widthOverrideBatch(store.getDocument(), operation));
}

function withRanges(): DocumentStore {
  const store = new DocumentStore({ document: document() });
  expect(run(store, { kind: "DefineBreakpoint", breakpoint: range("desktop", 768, null) }).ok).toBe(true);
  expect(run(store, { kind: "DefineBreakpoint", breakpoint: range("phone", 0, 768) }).ok).toBe(true);
  return store;
}

const set = (ranges: string[], values: object): Operation => ({
  kind: "SetWidthOverride", id: id("box"), range_ids: ranges.map(id), set: values,
});

const box = (store: DocumentStore): Node => store.getDocument().manifest.pages[0]!.nodes[1]!;

describe("layout.width-overrides.1", () => {
  it("leaves a document without ranges byte for byte as before", () => {
    const plain = toJson(document());
    expect(plain).not.toContain("breakpoints");
    expect(plain).not.toContain("required_features");
    const store = withRanges();
    expect(run(store, { kind: "DeleteBreakpoint", id: id("phone") }).ok).toBe(true);
    expect(run(store, { kind: "DeleteBreakpoint", id: id("desktop") }).ok).toBe(true);
    const manifest = store.getDocument().manifest;
    expect("breakpoints" in manifest).toBe(false);
    expect(computeRequiredFeatures(store.getDocument())).toEqual(["document.format.1"]);
  });

  it("uses half-open ranges and reports gaps", () => {
    const ranges = [range("a", 0, 768), range("b", 900, null)];
    expect(activeRange(ranges, 767)?.name).toBe("a");
    expect(activeRange(ranges, 768)).toBeNull();
    expect(activeRange(ranges, 900)?.name).toBe("b");
    expect(breakpointGaps(ranges)).toEqual([{ from: 768, to: 900 }]);
  });

  it("rejects overlapping ranges and names both", () => {
    const store = withRanges();
    const result = run(store, { kind: "DefineBreakpoint", breakpoint: range("tablet", 700, 900) });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.message).toMatch(/BREAKPOINT_RANGE_OVERLAP.*phone.*tablet|BREAKPOINT_RANGE_OVERLAP.*tablet.*phone/);
  });

  it("round-trips ranges and overrides, keeps explicit null, and declares the features", () => {
    const store = withRanges();
    expect(run(store, set(["phone"], { placement: { x: { kind: "end", offset: 4 }, y: { kind: "start", offset: 4 } } })).ok).toBe(true);
    expect(run(store, set(["desktop"], { placement: null, visible: false })).ok).toBe(true);
    const json = toJson(store.getDocument());
    expect(json).toContain('"placement":null');
    expect(JSON.parse(json).manifest.required_features).toEqual(["layout.out-of-flow.1", "layout.width-overrides.1"]);
    const again = fromJson(json);
    expect(toJson(again)).toBe(json);
    expect(validate(again).ok).toBe(true);
  });

  it("shares one entry between ranges with equal values, splits it, and resets to inherit", () => {
    const store = withRanges();
    expect(run(store, set(["phone", "desktop"], { visible: false })).ok).toBe(true);
    expect(box(store).width_overrides).toHaveLength(1);
    expect(run(store, set(["phone"], { size: { width: 12 } })).ok).toBe(true);
    expect(box(store).width_overrides).toHaveLength(2);
    expect(nodeForRange(box(store), "phone").geometry.width).toBe(12);
    expect(nodeForRange(box(store), "desktop").geometry.width).toBe(40);
    expect(run(store, { kind: "ClearWidthOverride", id: id("box"), range_ids: [id("phone")], properties: ["size"] }).ok).toBe(true);
    expect(box(store).width_overrides).toHaveLength(1);
    expect(run(store, { kind: "ClearWidthOverride", id: id("box"), range_ids: [id("phone"), id("desktop")] }).ok).toBe(true);
    expect("width_overrides" in box(store)).toBe(false);
  });

  it("deletes a range with its overrides in one revision that one undo restores", () => {
    const store = withRanges();
    expect(run(store, set(["phone"], { visible: false })).ok).toBe(true);
    const before = semanticSnapshotJson(store.getDocument()).replace(/"revision":\d+/, "");
    const revision = store.getDocument().manifest.revision;
    expect(run(store, { kind: "DeleteBreakpoint", id: id("phone") }).ok).toBe(true);
    expect(store.getDocument().manifest.revision).toBe(revision + 1);
    expect("width_overrides" in box(store)).toBe(false);
    expect(store.undo().ok).toBe(true);
    expect(semanticSnapshotJson(store.getDocument()).replace(/"revision":\d+/, "")).toBe(before);
  });

  it("validates override values like the base values", () => {
    const store = withRanges();
    for (const values of [
      {},
      { paint: null },
      { size: { width: -1 } },
      { min: [10, 0], max: [5, 5] },
      { size_mode: ["fill", "fixed"], placement: { x: { kind: "start", offset: 0 }, y: { kind: "start", offset: 0 } } },
      { grid_span: { columns: 13 } },
    ]) {
      expect(run(store, set(["phone"], values)).ok, JSON.stringify(values)).toBe(false);
    }
    expect(run(store, set(["missing"], { visible: false })).ok).toBe(false);
    const root: Operation = {
      kind: "SetWidthOverride", id: id("root"), range_ids: [id("phone")],
      set: { placement: { x: { kind: "start", offset: 0 }, y: { kind: "start", offset: 0 } } },
    };
    expect(run(store, root).ok).toBe(false);
  });

  it("an override wins over a gap or padding token binding", () => {
    const bound = node("f", null, [], {
      layout: { kind: "row", gap: 1, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
      token_bindings: { gap: id("t"), fill: id("c") },
      width_overrides: [{ range_ids: [id("phone")], set: { layout: { kind: "none" } } }],
    } as Partial<Node>);
    expect(nodeForRange(bound, "phone").token_bindings).toEqual({ fill: id("c") });
    expect(nodeForRange(bound, "desktop")).toBe(bound);
  });

  it("cannot be overridden on a component instance", () => {
    const component = { id: id("c"), root_node_id: id("root"), nodes: [node("root", null)], overrides_whitelist: [] } as unknown as Component;
    const parsed = parsePropertyPath(component, "width_overrides");
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("cannot be overridden on an instance");
  });
});

describe("size_rel in width overrides", () => {
  it("accepts a relative size, declares the feature, and applies it for a range", () => {
    const store = withRanges();
    expect(run(store, set(["phone"], { size_rel: { width: { percent: 50, of: "parent" } } })).ok).toBe(true);
    expect(computeRequiredFeatures(store.getDocument())).toContain("layout.item.1");
    expect(nodeForRange(box(store), "phone").size_rel).toEqual({ width: { percent: 50, of: "parent" } });
    expect(nodeForRange(box(store), null).size_rel).toBeUndefined();
  });
  it("clears with null and refuses a percent over 1000", () => {
    const store = withRanges();
    expect(run(store, set(["phone"], { size_rel: { width: { percent: 50, of: "parent" } } })).ok).toBe(true);
    expect(run(store, set(["phone"], { size_rel: null })).ok).toBe(true);
    expect(nodeForRange(box(store), "phone").size_rel).toBeUndefined();
    expect(run(store, set(["phone"], { size_rel: { width: { percent: 1001, of: "parent" } } } as never)).ok).toBe(false);
  });
});
