// Removing a layer removes the prototype links that start or end there, so none is left without an end.
// The cases are read by the native core too (benchmarks/native/commands/tests/link_removal.rs).
import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/link-removal-cases.json";
import { DocumentStore, FORMAT_VERSION, parseDocumentJson, parseId, type Document, type Node, type Operation } from "./index";

describe("DeleteNode and prototype links", () => {
  for (const item of cases.cases) {
    it(item.name, () => {
      const parsed = parseDocumentJson(JSON.stringify(cases.document));
      if (!parsed.ok) throw parsed.error;
      const store = new DocumentStore({ document: parsed.value });
      const before = JSON.stringify(store.getDocument().manifest.pages);
      const result = store.applyBatch({ expected_revision: store.getRevision(), operations: item.operations as unknown as Operation[] });
      if ("error" in item) {
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error.message).toContain(item.error);
        expect(JSON.stringify(store.getDocument().manifest.pages)).toBe(before);
        return;
      }
      expect(result).toMatchObject({ ok: true });
      const prototype = store.getDocument().manifest.pages[0]!.prototype;
      expect(prototype?.start_frame_id?.value ?? null).toBe(item.start);
      expect((prototype?.links ?? []).map((link) => link.id.value)).toEqual(item.links);
      expect(prototype === undefined).toBe(item.start === null && item.links!.length === 0);
      // One undo step brings the layers and their links back.
      expect(store.undo().ok).toBe(true);
      expect(JSON.stringify(store.getDocument().manifest.pages)).toBe(before);
    });
  }
});

const frame = (value: string): Node => ({
  id: parseId(value), kind: "frame", name: value, parent_id: null, children: [], visible: true,
  locked: false, geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" },
  asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
});
const origin = frame("origin");
const target = frame("target");
const route = { id: parseId("route"), source_node_id: origin.id, trigger: "click" as const, target_frame_id: target.id };
const sourcePage = parseId("source");
const otherPage = parseId("other");

function removalFixture() {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("project"),
      title: "Test", created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z",
      active_branch: null, revision: 1,
      pages: [
        { id: sourcePage, name: "Source", nodes: [origin, target], ordered_root_ids: [origin.id, target.id], prototype: { links: [route] } },
        { id: otherPage, name: "Other", nodes: [], ordered_root_ids: [] },
      ],
    },
    components: [], tokens: [],
  };
  return new DocumentStore({ document });
}

describe("prototype link removal is confined to the correct page and ID", () => {
  it("still rejects deletion on the wrong page after a link was removed with its target", () => {
    const store = removalFixture();
    const before = store.getDocument();
    const result = store.applyBatch({ expected_revision: 1, operations: [
      { kind: "DeleteNode", id: target.id },
      { kind: "DeletePrototypeLink", page_id: otherPage, id: route.id },
    ] });
    expect(result).toMatchObject({ ok: false, error: { code: "NODE_NOT_FOUND" } });
    expect(store.getDocument()).toEqual(before);
  });

  it("does not reserve an otherwise unused layer ID when a link is removed", () => {
    const store = removalFixture();
    const result = store.applyBatch({ expected_revision: 1, operations: [
      { kind: "DeleteNode", id: target.id },
      { kind: "CreateNode", page_id: sourcePage, node: frame("unlinked:route") },
    ] });
    expect(result).toMatchObject({ ok: true });
  });
});
