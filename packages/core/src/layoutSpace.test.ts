import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  computeRequiredFeatures,
  fromJson,
  parseId,
  setLayoutBatch,
  toJson,
  validateLayoutInput,
  type AlignContent,
  type AxisLayout,
  type Document,
  type Layout,
  type Node,
} from "./index";

const padding = { top: 0, right: 0, bottom: 0, left: 0 };
const flow = (kind: AxisLayout["kind"], distribute: AxisLayout["distribute"]): AxisLayout => ({
  kind,
  gap: 8,
  ...(kind === "wrap" ? { row_gap: 4 } : {}),
  padding,
  align: "start",
  ...(distribute ? { distribute } : {}),
} as AxisLayout);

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

const KINDS = ["row", "column", "wrap"] as const;
const wrap = (align_content?: AlignContent): Layout => ({
  kind: "wrap", gap: 8, row_gap: 4, padding, align: "start", ...(align_content ? { align_content } : {}),
});

describe("layout.space.1: around and evenly", () => {
  it("validates around and evenly on a row, a column and a wrap, and refuses them on a grid", () => {
    for (const kind of KINDS) {
      expect(validateLayoutInput(flow(kind, "around"))).toBeNull();
      expect(validateLayoutInput(flow(kind, "evenly"))).toBeNull();
    }
    const grid = { kind: "grid", columns: 2, gap: 0, row_gap: 0, padding, align: "start", distribute: "around" } as unknown as Layout;
    expect(validateLayoutInput(grid)).toContain("distribute");
  });

  it("declares layout.space.1 only with around or evenly, alongside layout.distribute.1", () => {
    for (const kind of KINDS) {
      for (const value of ["around", "evenly"] as const) {
        const features = computeRequiredFeatures(makeDoc(flow(kind, value)));
        expect(features).toContain("layout.space.1");
        expect(features).toContain("layout.distribute.1");
      }
      expect(computeRequiredFeatures(makeDoc(flow(kind, "between")))).not.toContain("layout.space.1");
      expect(computeRequiredFeatures(makeDoc(flow(kind, undefined)))).not.toContain("layout.space.1");
    }
  });

  it("survives a file and undoes in one step", () => {
    const store = new DocumentStore({ document: makeDoc(flow("row", "start")) });
    expect(store.applyBatch(setLayoutBatch(store.getDocument(), parseId("frame"), flow("row", "around"))).ok).toBe(true);
    const json = toJson(store.getDocument());
    expect(JSON.parse(json).manifest.required_features).toEqual(["layout.distribute.1", "layout.space.1"]);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.layout).toEqual(flow("row", "around"));
    expect(toJson(fromJson(json))).toBe(json);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.layout).toEqual(flow("row", "start"));
  });

  it("the shared cases validate and declare the feature", () => {
    const cases = JSON.parse(readFileSync(new URL("./__fixtures__/layout-space-cases.json", import.meta.url), "utf8")) as Array<Record<string, unknown>>;
    expect(cases.length).toBeGreaterThan(0);
    // Cases with a document of their own are covered by `strokeRoom.test.ts`.
    for (const entry of cases.filter((one) => !("document" in one))) {
      const { name, positions, children, ...layout } = entry as Record<string, unknown> & { children: unknown[] };
      expect(validateLayoutInput(layout as unknown as Layout), String(name)).toBeNull();
      const usesSpace = (layout as { distribute?: string }).distribute === "around"
        || (layout as { distribute?: string }).distribute === "evenly"
        || (layout as { align_content?: string }).align_content !== undefined
        || (typeof (layout as { gap?: unknown }).gap === "number" && (layout as { gap: number }).gap < 0)
        || (typeof (layout as { row_gap?: unknown }).row_gap === "number" && (layout as { row_gap: number }).row_gap < 0);
      expect(computeRequiredFeatures(makeDoc(layout as unknown as Layout)).includes("layout.space.1"), String(name)).toBe(usesSpace);
      expect(positions, String(name)).toBeDefined();
      expect(children, String(name)).toBeDefined();
      expect(positions).toHaveLength(children.length);
      // The optional per-child fields run parallel to `children` and only say
      // modes, limits, visibility and anchors the browser test also builds.
      const modes = entry.child_modes as Array<[string, string]> | undefined;
      if (modes) {
        expect(modes).toHaveLength(children.length);
        for (const pair of modes) for (const mode of pair) expect(["fixed", "hug", "fill"]).toContain(mode);
      }
      for (const key of ["child_min", "child_max"] as const) {
        const pairs = entry[key] as Array<[number, number]> | undefined;
        if (pairs) {
          expect(pairs).toHaveLength(children.length);
          for (const pair of pairs) expect(pair).toHaveLength(2);
        }
      }
      if (entry.child_visible !== undefined) {
        expect(entry.child_visible).toHaveLength(children.length);
        for (const visible of entry.child_visible as unknown[]) expect(typeof visible).toBe("boolean");
      }
      if (entry.child_anchored !== undefined) {
        expect(entry.child_anchored).toHaveLength(children.length);
        for (const anchor of entry.child_anchored as Array<Record<string, unknown> | null>) {
          if (!anchor) continue;
          for (const axis of ["x", "y"] as const) {
            const side = anchor[axis] as { kind?: unknown };
            expect(["start", "end", "center", "stretch"]).toContain(side?.kind);
          }
        }
      }
    }
  });
});

describe("layout.space.1: negative gaps", () => {
  const withGap = (kind: AxisLayout["kind"], gap: number, row_gap = 4): AxisLayout => {
    if (kind === "wrap") return { kind, gap, row_gap, padding, align: "start" };
    return { kind, gap, padding, align: "start" };
  };

  it("allows gaps down to -1000 on a row, a column and a wrap, and refuses them on a grid", () => {
    for (const kind of KINDS) {
      expect(validateLayoutInput(withGap(kind, -1000)), kind).toBeNull();
      expect(validateLayoutInput(withGap(kind, -8)), kind).toBeNull();
      expect(validateLayoutInput(withGap(kind, -1001)), kind).toContain("-1000");
    }
    expect(validateLayoutInput(withGap("wrap", -8, -1000))).toBeNull();
    expect(validateLayoutInput(withGap("wrap", -8, -1001))).toContain("row_gap");
    const grid: Layout = { kind: "grid", columns: 2, gap: -4, row_gap: 0, padding, align: "start" };
    expect(validateLayoutInput(grid)).toContain("layout.gap");
    expect(validateLayoutInput(grid)).toContain("grid");
    expect(validateLayoutInput({ ...grid, gap: 0, row_gap: -4 })).toContain("layout.row_gap");
  });

  it("travels inside a component definition through JSON", () => {
    const doc = makeDoc(flow("row", "start"));
    const layout = { kind: "wrap", gap: -8, row_gap: -4, padding, align: "start", distribute: "evenly", align_content: "between" } as Layout;
    doc.components = [{
      id: parseId("comp"), name: "Comp", root_node_id: parseId("comp-root"),
      nodes: [{ ...doc.manifest.pages[0]!.nodes[0], id: parseId("comp-root"), layout }],
      overrides_whitelist: [],
    } as Document["components"][number]];
    const parsed = fromJson(toJson(doc));
    expect(parsed.components[0]!.nodes[0]!.layout).toEqual(layout);
    expect(computeRequiredFeatures(parsed)).toContain("layout.space.1");
  });

  it("declares the feature only with a negative gap", () => {
    expect(computeRequiredFeatures(makeDoc(withGap("row", -8)))).toContain("layout.space.1");
    expect(computeRequiredFeatures(makeDoc(withGap("wrap", 8, -1)))).toContain("layout.space.1");
    expect(computeRequiredFeatures(makeDoc(withGap("row", 8)))).not.toContain("layout.space.1");
  });

  it("switching to a grid sets a negative gap and row_gap to 0 in one undo step", () => {
    const store = new DocumentStore({ document: makeDoc(withGap("wrap", -8, -4)) });
    const grid = { kind: "grid", columns: 2, gap: -8, row_gap: -4, padding, align: "start" } as Layout;
    expect(store.applyBatch(setLayoutBatch(store.getDocument(), parseId("frame"), grid)).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.layout).toEqual({ ...grid, gap: 0, row_gap: 0 });
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.layout).toEqual(withGap("wrap", -8, -4));
  });
});

describe("layout.space.1: align_content of a wrap", () => {
  it("validates the six values on a wrap and refuses the field elsewhere", () => {
    for (const value of ["start", "center", "end", "between", "around", "evenly"] as const) {
      expect(validateLayoutInput(wrap(value)), value).toBeNull();
    }
    expect(validateLayoutInput(wrap("stretch" as AlignContent))).toContain("align_content");
    const row = { kind: "row", gap: 8, padding, align: "start", align_content: "center" } as unknown as Layout;
    expect(validateLayoutInput(row)).toContain("align_content");
    const grid = { kind: "grid", columns: 2, gap: 0, row_gap: 0, padding, align: "start", align_content: "center" } as unknown as Layout;
    expect(validateLayoutInput(grid)).toContain("align_content");
  });

  it("declares the feature only when the field is used, and never stores start", () => {
    expect(computeRequiredFeatures(makeDoc(wrap("center")))).toContain("layout.space.1");
    expect(computeRequiredFeatures(makeDoc(wrap()))).not.toContain("layout.space.1");
    const store = new DocumentStore({ document: makeDoc(wrap()) });
    expect(store.applyBatch(setLayoutBatch(store.getDocument(), parseId("frame"), wrap("center"))).ok).toBe(true);
    expect(JSON.parse(toJson(store.getDocument())).manifest.required_features).toEqual(["layout.space.1"]);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.layout).toEqual(wrap("center"));
    // `start` is the meaning of a missing key: writing it drops the key again.
    expect(store.applyBatch(setLayoutBatch(store.getDocument(), parseId("frame"), wrap("start"))).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.layout).toEqual(wrap());
    expect(toJson(store.getDocument())).not.toContain("align_content");
  });
});
