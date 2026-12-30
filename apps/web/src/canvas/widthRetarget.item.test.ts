// Width ranges: the item fields of a chosen range go into `SetWidthOverride`, not the base.
import { describe, expect, it } from "vitest";
import { parseId, setLayoutItemBatch, type Document, type Node } from "@layouthero/core";
import { retargetBatch } from "./widthRetarget.ts";

function node(id: string, parent: string | null, children: string[]): Node {
  return {
    id: parseId(id), kind: parent ? "rect" : "frame", name: id, parent_id: parent ? parseId(parent) : null,
    children: children.map(parseId), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    layout: parent ? { kind: "none" } : { kind: "row", gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  } as unknown as Node;
}

const doc: Document = {
  manifest: {
    format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
    created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z", active_branch: null, revision: 1,
    breakpoints: [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 768 }],
    pages: [{ id: parseId("pg"), name: "S", nodes: [node("parent", null, ["a"]), node("a", "parent", [])], ordered_root_ids: [parseId("parent")] }],
  },
  tokens: [], components: [],
} as unknown as Document;

describe("retargetBatch for layout item fields", () => {
  it("writes a SetLayoutItem into the range only", () => {
    const retargeted = retargetBatch(doc, setLayoutItemBatch(doc, parseId("a"), { align_self: "center", margin: { left: 6 }, keeps_space: true }), "phone");
    expect(retargeted.operations).toEqual([
      { kind: "SetWidthOverride", id: { value: "a" }, range_ids: [{ value: "phone" }], set: { align_self: "center", margin: { left: 6 }, keeps_space: true } },
    ]);
  });

  it("writes a percent size into the range only", () => {
    const retargeted = retargetBatch(doc, setLayoutItemBatch(doc, parseId("a"), { size_rel: { width: { percent: 50, of: "parent" } } }), "phone");
    expect(retargeted.operations).toEqual([
      { kind: "SetWidthOverride", id: { value: "a" }, range_ids: [{ value: "phone" }], set: { size_rel: { width: { percent: 50, of: "parent" } } } },
    ]);
  });

  it("writes the order on top into the range only", () => {
    const batch = { expected_revision: 1, operations: [{ kind: "UpdateNode" as const, id: parseId("a"), patch: { stack_order: 3 } }] };
    const retargeted = retargetBatch(doc, batch, "phone");
    expect(retargeted.operations).toEqual([
      { kind: "SetWidthOverride", id: { value: "a" }, range_ids: [{ value: "phone" }], set: { stack_order: 3 } },
    ]);
  });

  it("leaves the batch alone without a range", () => {
    const batch = setLayoutItemBatch(doc, parseId("a"), { align_self: "end" });
    expect(retargetBatch(doc, batch, null)).toBe(batch);
  });
});
