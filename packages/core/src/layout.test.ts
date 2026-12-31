import { describe, it, expect } from "vitest";
import { parseId, type Document, type Node, type Page, type Layout, type StrokeLayer } from "./index";
import { analyzeNodeLayoutDiagnostics, rangeOfRoot, validateLayoutInput } from "./layout";

function makeRect(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? `rect-${idValue}`,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [100, 100],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    text: overrides.text ?? null,
  };
}

function makePage(idValue: string, nodes: Node[], orderedRootIds: string[]): Page {
  return {
    id: parseId(idValue),
    name: `page-${idValue}`,
    nodes,
    ordered_root_ids: orderedRootIds.map((v) => parseId(v)),
  };
}

function makeDocument(pages: Page[]): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "Test",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages,
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

const ROW_LAYOUT: Layout = { kind: "row", gap: 8, align: "start", padding: { top: 0, right: 0, bottom: 0, left: 0 } };

describe("Layout engine bug reproduction — M2-01/C2-01", () => {
  describe("Nested Fill", () => {
    it("detects fill inside fill inside hug parent (chain of 3)", () => {
      const grandparent = makeRect("gp", {
        size_mode: ["hug", "fixed"],
        layout: ROW_LAYOUT,
        children: [parseId("parent")],
      });
      const parent = makeRect("parent", {
        parent_id: parseId("gp"),
        size_mode: ["fill", "fixed"],
        layout: ROW_LAYOUT,
        children: [parseId("child")],
        geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
      });
      const child = makeRect("child", {
        parent_id: parseId("parent"),
        size_mode: ["fill", "fixed"],
        min: [0, 0],
        max: [100, 100],
      });
      const doc = makeDocument([makePage("p1", [grandparent, parent, child], ["gp"])]);
      const diags = analyzeNodeLayoutDiagnostics(doc, "p1", "child");
      // Fill inside Fill inside Hug should be flagged as FILL_IN_HUG_PARENT transitively
      const hasFillInHug = diags.some((d) => d.code === "FILL_IN_HUG_PARENT");
      expect(hasFillInHug).toBe(true);
    });
    it("detects a fill inside a layer that fills a grid column as wide as its content", () => {
      const found = (kind: "hug" | "auto" | "fr", size: Partial<Node> = { size_mode: ["fill", "fixed"] }) => {
        const grid = makeRect("grid", {
          layout: { kind: "grid", columns: 2, gap: 0, row_gap: 0, align: "start", padding: { top: 0, right: 0, bottom: 0, left: 0 }, column_tracks: [{ kind: "fr" }, { kind }] },
          children: [parseId("first"), parseId("card")],
          geometry: { x: 0, y: 0, width: 400, height: 40, rotation: 0 },
        });
        const first = makeRect("first", { parent_id: parseId("grid") });
        const card = { ...makeRect("card", { parent_id: parseId("grid"), layout: ROW_LAYOUT, children: [parseId("child")] }), ...size };
        const child = makeRect("child", { parent_id: parseId("card"), size_mode: ["fill", "fixed"], min: [0, 0], max: [100, 100] });
        const doc = makeDocument([makePage("p1", [grid, first, card, child], ["grid"])]);
        return analyzeNodeLayoutDiagnostics(doc, "p1", "child").some((d) => d.code === "FILL_IN_HUG_PARENT");
      };
      expect([found("hug"), found("auto"), found("fr")]).toEqual([true, true, false]);
      expect(found("hug", { size_mode: ["fixed", "fixed"] })).toBe(false);
      expect(found("hug", { size_mode: ["fixed", "fixed"], size_rel: { width: { percent: 50, of: "parent" } } })).toBe(true);
    });
    it("detects direct fill inside hug parent", () => {
      const parent = makeRect("parent", {
        size_mode: ["hug", "fixed"],
        layout: ROW_LAYOUT,
        children: [parseId("child")],
      });
      const child = makeRect("child", {
        parent_id: parseId("parent"),
        size_mode: ["fill", "fixed"],
        min: [0, 0],
        max: [100, 100],
      });
      const doc = makeDocument([makePage("p1", [parent, child], ["parent"])]);
      const diags = analyzeNodeLayoutDiagnostics(doc, "p1", "child");
      expect(diags.some((d) => d.code === "FILL_IN_HUG_PARENT")).toBe(true);
    });
    it("does NOT flag fill inside fixed parent", () => {
      const parent = makeRect("parent", {
        size_mode: ["fixed", "fixed"],
        layout: ROW_LAYOUT,
        children: [parseId("child")],
        geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
      });
      const child = makeRect("child", {
        parent_id: parseId("parent"),
        size_mode: ["fill", "fixed"],
        min: [0, 0],
        max: [100, 100],
      });
      const doc = makeDocument([makePage("p1", [parent, child], ["parent"])]);
      const diags = analyzeNodeLayoutDiagnostics(doc, "p1", "child");
      expect(diags.some((d) => d.code === "FILL_IN_HUG_PARENT")).toBe(false);
    });
  });

  describe("Padding overflow detection", () => {
    it("detects padding exceeding container size", () => {
      const padded = makeRect("n1", {
        layout: {
          kind: "row",
          gap: 0,
          align: "start",
          padding: { top: 60, right: 60, bottom: 60, left: 60 },
        },
        size_mode: ["fixed", "fixed"],
        geometry: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
        min: [0, 0],
        max: [200, 100],
      });
      const doc = makeDocument([makePage("p1", [padded], ["n1"])]);
      const diags = analyzeNodeLayoutDiagnostics(doc, "p1", "n1");
      expect(diags.some((d) => d.code === "PADDING_EXCEEDS_SIZE")).toBe(true);
    });
    it("counts the inner stroke room when strokes take space", () => {
      const stroke: StrokeLayer = { id: "s", visible: true, thickness: 12, align: "inner", cap: "butt", join: "miter", dash: [], color: { r: 0, g: 0, b: 0, a: 255 } };
      const base: Partial<Node> = {
        layout: { kind: "row", gap: 0, align: "start", padding: { top: 20, right: 20, bottom: 20, left: 20 } },
        size_mode: ["fixed", "fixed"],
        geometry: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        min: [0, 0],
        max: [200, 200],
      };
      const stroked = makeRect("n1", { ...base, layout: { kind: "row", gap: 0, align: "start", padding: { top: 20, right: 20, bottom: 20, left: 20 }, strokes_take_space: true } });
      stroked.surface = { strokes: [stroke] };
      const doc = makeDocument([makePage("p1", [stroked], ["n1"])]);
      expect(analyzeNodeLayoutDiagnostics(doc, "p1", "n1").some((d) => d.code === "PADDING_EXCEEDS_SIZE")).toBe(true);
      const plain = makeRect("n1", base);
      plain.surface = { strokes: [stroke] };
      expect(analyzeNodeLayoutDiagnostics(makeDocument([makePage("p1", [plain], ["n1"])]), "p1", "n1").some((d) => d.code === "PADDING_EXCEEDS_SIZE")).toBe(false);
    });
    it("does not flag padding within container size", () => {
      const node = makeRect("n1", {
        layout: {
          kind: "row",
          gap: 0,
          align: "start",
          padding: { top: 10, right: 10, bottom: 10, left: 10 },
        },
        size_mode: ["fixed", "fixed"],
        geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        min: [0, 0],
        max: [200, 200],
      });
      const doc = makeDocument([makePage("p1", [node], ["n1"])]);
      const diags = analyzeNodeLayoutDiagnostics(doc, "p1", "n1");
      expect(diags.some((d) => d.code === "PADDING_EXCEEDS_SIZE")).toBe(false);
    });
  });

  describe("Child min exceeds container max", () => {
    it("detects child min width exceeding container max width in row", () => {
      const parent = makeRect("parent", {
        layout: ROW_LAYOUT,
        size_mode: ["fixed", "fixed"],
        geometry: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
        min: [0, 0],
        max: [100, 100],
        children: [parseId("child")],
      });
      const child = makeRect("child", {
        parent_id: parseId("parent"),
        size_mode: ["fixed", "fixed"],
        geometry: { x: 0, y: 0, width: 150, height: 30, rotation: 0 },
        min: [150, 0],
        max: [200, 100],
      });
      const doc = makeDocument([makePage("p1", [parent, child], ["parent"])]);
      // CHILD_MIN_EXCEEDS_CONTAINER is reported for the PARENT node
      const diags = analyzeNodeLayoutDiagnostics(doc, "p1", "parent");
      expect(diags.some((d) => d.code === "CHILD_MIN_EXCEEDS_CONTAINER")).toBe(true);
    });
  });

  describe("Overflow detection", () => {
    it("detects horizontal overflow in row layout", () => {
      const parent = makeRect("parent", {
        layout: ROW_LAYOUT,
        size_mode: ["fixed", "fixed"],
        geometry: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
        min: [0, 0],
        max: [200, 100],
        children: [parseId("c1"), parseId("c2")],
      });
      const c1 = makeRect("c1", {
        parent_id: parseId("parent"),
        size_mode: ["fixed", "fixed"],
        geometry: { x: 0, y: 0, width: 80, height: 30, rotation: 0 },
        min: [0, 0],
        max: [100, 100],
      });
      const c2 = makeRect("c2", {
        parent_id: parseId("parent"),
        size_mode: ["fixed", "fixed"],
        geometry: { x: 80, y: 0, width: 40, height: 30, rotation: 0 },
        min: [0, 0],
        max: [100, 100],
      });
      const doc = makeDocument([makePage("p1", [parent, c1, c2], ["parent"])]);
      // Overflow diagnostics are reported for the PARENT node
      const diags = analyzeNodeLayoutDiagnostics(doc, "p1", "parent");
      const hasOverflow = diags.some((d) => d.code === "OVERFLOW_HORIZONTAL" || d.code === "OVERFLOW_BOTH");
      expect(hasOverflow).toBe(true);
    });
  });

  describe("Invalid constraints", () => {
    it("detects min exceeding max", () => {
      const node = makeRect("n1", { min: [100, 100], max: [10, 10] });
      const doc = makeDocument([makePage("p1", [node], ["n1"])]);
      const diags = analyzeNodeLayoutDiagnostics(doc, "p1", "n1");
      expect(diags.some((d) => d.code === "INVALID_CONSTRAINT")).toBe(true);
    });
  });
});

describe("Out-of-flow children (layout.out-of-flow.1)", () => {
  // makeRect copies a fixed field list, so the placement is added after it.
  const badge = (over: Partial<Node> = {}): Node => ({
    ...makeRect("badge", {
      parent_id: parseId("parent"),
      geometry: { x: 0, y: 0, width: 80, height: 80, rotation: 0 },
      ...over,
    }),
    placement: { x: { kind: "end", offset: -10 }, y: { kind: "start", offset: 0 } },
  });

  it("an anchored child is not counted as content of a row (no overflow, no min-width sum)", () => {
    const parent = makeRect("parent", {
      layout: ROW_LAYOUT,
      children: [parseId("a"), parseId("badge")],
      geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
      max: [100, 100],
    });
    const a = makeRect("a", { parent_id: parseId("parent"), geometry: { x: 0, y: 0, width: 40, height: 20, rotation: 0 } });
    const withBadge = makeDocument([makePage("p1", [parent, a, badge()], ["parent"])]);
    const without = makeDocument([makePage("p1", [{ ...parent, children: [parseId("a")] }, a], ["parent"])]);
    expect(analyzeNodeLayoutDiagnostics(withBadge, "p1", "parent")).toEqual(analyzeNodeLayoutDiagnostics(without, "p1", "parent"));
    expect(analyzeNodeLayoutDiagnostics(withBadge, "p1", "parent")).toEqual([]);
  });

  it.each([ROW_LAYOUT, { kind: "none" as const }])("a hidden child takes no place, so it is not overflow ($kind)", (layout) => {
    const parent = makeRect("parent", { layout, children: [parseId("wide")], geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 } });
    const wide = makeRect("wide", { parent_id: parseId("parent"), geometry: { x: 0, y: 0, width: 300, height: 20, rotation: 0 } });
    const codes = (visible: boolean) => analyzeNodeLayoutDiagnostics(makeDocument([makePage("p1", [parent, { ...wide, visible }], ["parent"])]), "p1", "parent").map((d) => d.code);
    expect(codes(true)).toContain("OVERFLOW_HORIZONTAL");
    expect(codes(false)).toEqual([]);
  });

  it("overhang of an anchored child in a `none` frame is not overflow; an in-flow one still is", () => {
    const parent = makeRect("parent", {
      children: [parseId("badge")],
      geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    });
    const doc = makeDocument([makePage("p1", [parent, badge()], ["parent"])]);
    expect(analyzeNodeLayoutDiagnostics(doc, "p1", "parent")).toEqual([]);
    const inFlow = badge();
    delete inFlow.placement;
    inFlow.geometry = { x: 90, y: 0, width: 80, height: 20, rotation: 0 };
    const overflowing = makeDocument([makePage("p1", [parent, inFlow], ["parent"])]);
    expect(analyzeNodeLayoutDiagnostics(overflowing, "p1", "parent").map((d) => d.code)).toContain("OVERFLOW_HORIZONTAL");
  });

  it("a stretching (fill) anchored child inside a hug parent is not a FILL_IN_HUG_PARENT warning", () => {
    const parent = makeRect("parent", {
      size_mode: ["hug", "hug"],
      layout: ROW_LAYOUT,
      children: [parseId("badge")],
    });
    const stretch = badge({ size_mode: ["fill", "fixed"] });
    stretch.placement = { x: { kind: "stretch", start: 0, end: 0 }, y: { kind: "start", offset: 0 } };
    const doc = makeDocument([makePage("p1", [parent, stretch], ["parent"])]);
    expect(analyzeNodeLayoutDiagnostics(doc, "p1", "badge").map((d) => d.code)).not.toContain("FILL_IN_HUG_PARENT");
  });
});

describe("a frame with \"Clip content\" off", () => {
  it("is not reported for content that goes past its edges, which is what the setting is for", () => {
    const codes = (over: Partial<Node>) => {
      // The helper above passes on only the fields it knows.
      const frame = { ...makeRect("f", { children: [parseId("big")], ...over }), kind: "frame" as const, max: [10_000, 10_000] as [number, number], ...over };
      const big = makeRect("big", { parent_id: parseId("f"), geometry: { x: 0, y: 0, width: 500, height: 400, rotation: 0 } });
      frame.geometry = { x: 0, y: 0, width: 100, height: 80, rotation: 0 };
      return analyzeNodeLayoutDiagnostics(makeDocument([makePage("pg", [frame, big], ["f"])]), "pg", "f").map((d) => d.code);
    };
    for (const layout of [{ kind: "none" }, { kind: "row", gap: 0, row_gap: 0, columns: 1, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start", justify: "start", wrap: false }] as const) {
      expect(codes({ layout } as Partial<Node>)).toContain("OVERFLOW_BOTH");
      expect(codes({ layout, clip_content: false } as Partial<Node>)).toEqual([]);
    }
  });
});

describe("a layout without padding", () => {
  it("is refused with a sentence that names it", () => {
    for (const padding of [undefined, null, 4]) {
      const layout = { kind: "column", gap: 8, align: "start", padding } as unknown as Layout;
      expect(validateLayoutInput(layout)).toBe("layout.padding must be {top, right, bottom, left}.");
    }
  });
});

describe("the range a top frame is drawn with", () => {
  const ranges = [
    { id: parseId("phone"), name: "Phone", min_width: 0, max_width: 600 },
    { id: parseId("wide"), name: "Wide", min_width: 600, max_width: null },
  ];
  const frame = (width: number, over: Partial<Node> = {}) => makeRect("root", { kind: "frame", geometry: { x: 0, y: 0, width, height: 100, rotation: 0 }, max: [5000, 5000], ...over });

  it("goes by the stored width of a fixed frame within its limits, whatever was drawn", () => {
    expect(rangeOfRoot(frame(390), 1440, ranges)?.id.value).toBe("phone");
    expect(rangeOfRoot(frame(1440, { max: [500, 5000] }), 500, ranges)?.id.value).toBe("phone");
    expect(rangeOfRoot(frame(390, { min: [800, 0] }), 800, ranges)?.id.value).toBe("wide");
  });

  it("goes by the drawn width of a frame that fills or hugs", () => {
    expect(rangeOfRoot(frame(390, { size_mode: ["fill", "fixed"] }), 1440, ranges)?.id.value).toBe("wide");
    expect(rangeOfRoot(frame(390, { size_mode: ["hug", "fixed"] }), undefined, ranges)?.id.value).toBe("phone");
  });
});
