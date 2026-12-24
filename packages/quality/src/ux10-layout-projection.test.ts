// UX10 / M4-01: clip and overlap rules must read engine-computed boxes for auto-layout cards.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { auditDocument, type LayoutProjection } from "./index";

const style = { font_family: "Inter", font_size: 16, font_weight: 400, line_height: 1.2, letter_spacing: 0, text_align: "left" };

function node(id: string, o: Partial<Node>): Node {
  return {
    id: parseId(id),
    kind: o.kind ?? "rect",
    name: id,
    parent_id: o.parent_id ?? null,
    children: o.children ?? [],
    visible: true,
    locked: false,
    geometry: o.geometry ?? { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    layout: o.layout ?? { kind: "none" },
    size_mode: o.size_mode ?? ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 10, g: 10, b: 10, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    text: o.text ?? null,
  } as Node;
}

const text = (id: string, parent: string, x: number, y: number): Node =>
  node(id, { kind: "text", parent_id: parseId(parent), geometry: { x, y, width: 200, height: 30, rotation: 0 }, text: { characters: "Hi", style } as never });

/** Card whose authored child geometry is stale (drawn elsewhere before reparenting). */
function card(button: Partial<Node> = {}): Document {
  const nodes = [
    node("card", {
      kind: "frame",
      geometry: { x: 0, y: 0, width: 320, height: 200, rotation: 0 },
      layout: { kind: "column", gap: 12, align: "start", padding: { top: 16, right: 16, bottom: 16, left: 16 } },
      children: [parseId("title"), parseId("body"), parseId("button")],
    }),
    text("title", "card", 99, 249),
    text("body", "card", 99, 249),
    node("button", { kind: "frame", parent_id: parseId("card"), geometry: { x: 99, y: 349, width: 200, height: 44, rotation: 0 }, ...button }),
  ];
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("doc-ux10"),
      project_id: parseId("proj-ux10"),
      title: "UX10",
      created_at: "2026-12-20T00:00:00Z",
      updated_at: "2026-12-20T00:00:00Z",
      pages: [{ id: parseId("page-1"), name: "P", nodes, ordered_root_ids: [parseId("card")] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  } as Document;
}

const box = (id: string, x: number, y: number, width: number, height: number) => ({ id, x, y, width, height });
const at = (width: number, button: { w: number; h?: number }): LayoutProjection => ({
  width,
  boxes: [
    box("card", 0, 0, width, 200),
    box("title", 16, 16, width - 32, 30),
    box("body", 16, 58, width - 32, 30),
    box("button", 16, 100, button.w, 44),
  ],
});

const rules = (d: Document, projections?: LayoutProjection[]) =>
  auditDocument(d, { includeContrast: false, includeStates: false, includeKeyboard: false, layoutProjections: projections }).issues;

describe("UX10 quality rules read computed layout", () => {
  it("does not flag a valid card whose stored child geometry is stale", () => {
    const projections = [320, 390, 768, 1440].map((w) => at(w, { w: w - 32 }));
    const issues = rules(card(), projections);
    expect(issues.filter((i) => i.ruleId === "TEXT_CLIPPED" || i.ruleId === "TEXT_OVERLAP")).toEqual([]);
  });

  it("flags only the clipped node, with its ID and the failing widths", () => {
    // Fixed 400 px button: fits at 768/1440, spills out of the 320/390 card.
    const projections = [320, 390, 768, 1440].map((w) => at(w, { w: 400 }));
    const clipped = rules(card({ size_mode: ["fixed", "fixed"] }), projections).filter((i) => i.ruleId === "TEXT_CLIPPED");
    expect(clipped).toHaveLength(1);
    expect(clipped[0]!.nodeId?.value).toBe("button");
    expect(clipped[0]!.severity).toBe("warning");
    expect(clipped[0]!.message).toContain("320, 390 px");
    expect(clipped[0]!.message).not.toContain("768");
    expect(clipped[0]!.fix?.description.length).toBeGreaterThan(0);
  });

  it("reports text overlap from computed boxes, not authored ones", () => {
    const overlapping: LayoutProjection = {
      width: 320,
      boxes: [box("card", 0, 0, 320, 200), box("title", 16, 16, 288, 30), box("body", 16, 30, 288, 30)],
    };
    const issues = rules(card(), [overlapping]).filter((i) => i.ruleId === "TEXT_OVERLAP");
    expect(issues).toHaveLength(1);
    expect(issues[0]!.nodeIds?.map((id) => id.value)).toEqual(["title", "body"]);
    expect(issues[0]!.message).toContain("320 px");
  });

  it("keeps the authored-geometry behaviour when no projection is given", () => {
    expect(rules(card()).some((i) => i.ruleId === "TEXT_CLIPPED")).toBe(true);
  });
});
