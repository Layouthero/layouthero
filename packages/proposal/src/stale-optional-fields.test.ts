import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, parseId, type Document, type Node, type Operation } from "@layouthero/core";
import { staleOverlaps } from "./exploration";

// A layer leaves these fields out when it does not use them. A proposal that writes one is not
// stale because something else about the layer changed since.
const id = parseId;
const iso = "2026-12-28T10:00:00.000Z";

function base(): Document {
  const card: Node = {
    id: id("card"), kind: "frame", name: "Card", parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  };
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: id("doc"), project_id: id("proj"), title: "t",
      created_at: iso, updated_at: iso, active_branch: null, revision: 1,
      pages: [{ id: id("page"), name: "P", nodes: [card], ordered_root_ids: [card.id] }],
    },
    tokens: [],
    components: [],
  };
}

function edited(patch: Record<string, unknown>): Document {
  const store = new DocumentStore({ document: base() });
  const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "UpdateNode", id: id("card"), patch } as Operation] });
  if (!result.ok) throw new Error(result.error.message);
  return store.getDocument();
}

const proposal = (patch: Record<string, unknown>) => ({ kind: "UpdateNode", id: id("card"), patch }) as unknown as Operation;

describe("a stale proposal and a field a layer leaves out", () => {
  it.each([["opacity", 0.5], ["clip_content", true], ["layout_grids", []], ["surface", null], ["modes", { a: "b" }], ["style", "card"], ["link", { to: "https://example.com" }]])(
    "does not call %s changed after a rename",
    (field, value) => {
      expect(staleOverlaps(base(), edited({ name: "Offer" }), [proposal({ [field]: value })])).toEqual([]);
    },
  );

  it("still calls the field changed when somebody else gave it a value", () => {
    expect(staleOverlaps(base(), edited({ opacity: 0.4 }), [proposal({ opacity: 0.5 })])).toHaveLength(1);
  });
});
