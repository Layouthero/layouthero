// layout.width-text.1: the design check reads the size a text has at the width it judges.
import { describe, expect, it } from "vitest";
import { parseId, type Document, type Node } from "@layouthero/core";
import { checkTextOverlapAndClip, makeEvidence, type LayoutProjection } from "./index";

function node(id: string, kind: "frame" | "text", parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 390, height: 20, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...over,
  } as unknown as Node;
}

function check(range: number | null) {
  const label = node("label", "text", "card", [], {
    text: { characters: "Hello", font_size: 32, font_id: "inter-regular-4.0" },
    ...(range === null ? {} : { width_overrides: [{ range_ids: [parseId("phone")], set: { text: { font_size: range } } }] }),
  });
  const document = {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T", created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      active_branch: null, revision: 1, breakpoints: [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 768 }],
      pages: [{ id: parseId("pg"), name: "S", ordered_root_ids: [parseId("card")], nodes: [node("card", "frame", null, ["label"]), label] }],
    },
    tokens: [], components: [],
  } as unknown as Document;
  // The box is 20 px high and the text needs 28: 8 px are not drawn.
  const view: LayoutProjection = { width: 390, boxes: [{ id: "card", x: 0, y: 0, width: 390, height: 20 }, { id: "label", x: 0, y: 0, width: 390, height: 20, text: { width: 80, height: 28 } }] } as LayoutProjection;
  return checkTextOverlapAndClip(document, makeEvidence({ revision: 1, document }), undefined, [view]).filter((issue) => issue.ruleId === "TEXT_TOO_LONG");
}

describe("a text cut by its box and the size of a width range", () => {
  it("allows the empty room of the size drawn there, not of the base size", () => {
    // 8 px are less than 0.6 of 32 and more than 0.6 of 8.
    expect(check(null)).toEqual([]);
    expect(check(8)).toHaveLength(1);
  });
});
