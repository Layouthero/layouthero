import { describe, expect, it } from "vitest";
import {
  LAYOUT_DISTRIBUTE_FEATURE,
  axesFields,
  computeRequiredFeatures,
  DocumentStore,
  fromJson,
  layoutAxes,
  parseDocumentJson,
  parseId,
  resolveNodeLayout,
  setLayoutBatch,
  toJson,
  validateLayoutInput,
  withLayoutAxes,
  type Alignment,
  type AxisLayout,
  type CrossAlignment,
  type Distribution,
  type Document,
  type Layout,
  type Node,
} from "./index";

const padding = { top: 0, right: 0, bottom: 0, left: 0 };
const flow = (kind: AxisLayout["kind"], align: Alignment, distribute?: Distribution): AxisLayout => ({
  kind,
  gap: 8,
  ...(kind === "wrap" ? { row_gap: 4 } : {}),
  padding,
  align,
  ...(distribute ? { distribute } : {}),
} as AxisLayout);
const KINDS = ["row", "column", "wrap"] as const;
const MAIN: Distribution[] = ["start", "center", "end", "between"];
const CROSS: CrossAlignment[] = ["start", "center", "end"];

function makeDoc(layout: Layout, over: Partial<Node> = {}): Document {
  const node = {
    id: parseId("frame"), kind: "frame", name: "Frame", parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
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
const layoutOf = (doc: Document) => doc.manifest.pages[0]!.nodes[0]!.layout;

describe("layout.distribute.1", () => {
  it("writes the field only when one align cannot say both axes, and reads back what was chosen", () => {
    for (const main of MAIN) {
      for (const cross of CROSS) {
        const fields = axesFields(main, cross);
        expect(layoutAxes(fields)).toEqual({ main, cross });
        const plain = main === cross || (main === "between" && cross === "start");
        expect("distribute" in fields).toBe(!plain);
      }
    }
    // The form of older files: equal spaces along, the start across.
    expect(layoutAxes({ align: "justify" })).toEqual({ main: "between", cross: "start" });
  });

  it("changes one axis and leaves the other where it was", () => {
    const old = flow("row", "justify");
    const centred = withLayoutAxes(old, { cross: "center" });
    expect(centred).toEqual(flow("row", "center", "between"));
    expect(withLayoutAxes(centred, { cross: "start" })).toEqual(old);
    expect(withLayoutAxes(flow("column", "center"), { main: "start" })).toEqual(flow("column", "center", "start"));
  });

  it("survives a file, declares the feature and undoes; other documents keep their bytes", () => {
    for (const kind of KINDS) {
      const store = new DocumentStore({ document: makeDoc(flow(kind, "center")) });
      const before = toJson(store.getDocument());
      expect(before).not.toContain("distribute");
      expect(before).not.toContain("required_features");

      expect(store.applyBatch(setLayoutBatch(store.getDocument(), parseId("frame"), flow(kind, "center", "between"))).ok).toBe(true);
      const json = toJson(store.getDocument());
      expect(JSON.parse(json).manifest.required_features).toEqual([LAYOUT_DISTRIBUTE_FEATURE]);
      expect(layoutOf(fromJson(json))).toEqual(flow(kind, "center", "between"));
      expect(toJson(fromJson(json))).toBe(json);

      expect(store.undo().ok).toBe(true);
      expect(layoutOf(store.getDocument())).toEqual(flow(kind, "center"));
      expect(toJson(store.getDocument())).not.toContain("distribute");
    }
  });

  it("is needed by a width range and an override that use it", () => {
    const set = { layout: flow("row", "end", "between") };
    const ranged = makeDoc(flow("row", "start"), { width_overrides: [{ range_ids: [parseId("r")], set }] });
    expect(computeRequiredFeatures(ranged)).toContain(LAYOUT_DISTRIBUTE_FEATURE);
    const wired = { row: { gap: 8, padding, align: "end", distribute: "start" } };
    for (const value of [set.layout, wired]) {
      expect(computeRequiredFeatures(makeDoc({ kind: "none" }, { overrides: { "card.layout": value } }))).toContain(LAYOUT_DISTRIBUTE_FEATURE);
    }
    expect(computeRequiredFeatures(makeDoc(flow("row", "start"), { overrides: { layout: flow("row", "end") } }))).not.toContain(LAYOUT_DISTRIBUTE_FEATURE);
  });

  it("refuses unknown values, a grid with the field and a build that does not know the feature", () => {
    // `around` and `evenly` are valid values of their own release (`layout.space.1`); `justify` is not.
    expect(validateLayoutInput(flow("row", "start", "around"))).toBeNull();
    expect(validateLayoutInput(flow("row", "start", "evenly"))).toBeNull();
    expect(validateLayoutInput(flow("row", "start", "justify" as Distribution))).toContain("distribute");
    const grid = { kind: "grid", columns: 2, gap: 0, row_gap: 0, padding, align: "start" } as const;
    expect(validateLayoutInput(grid)).toBeNull();
    expect(validateLayoutInput({ ...grid, distribute: "end" } as Layout)).toContain("distribute");
    const json = toJson(makeDoc(flow("row", "center", "between")));
    expect(() => fromJson(json.replace('"between"', '"justify"'))).toThrow("distribute");
    expect(parseDocumentJson(json).ok).toBe(true);
    expect(parseDocumentJson(json.replaceAll(LAYOUT_DISTRIBUTE_FEATURE, "layout.distribute.9")).ok).toBe(false);
  });

  it("stays when tokens give the gap and the padding", () => {
    for (const kind of KINDS) {
      const doc = makeDoc(flow(kind, "center", "end"));
      expect(resolveNodeLayout(doc, doc.manifest.pages[0]!.nodes[0]!, "light")).toEqual(flow(kind, "center", "end"));
    }
  });
});
