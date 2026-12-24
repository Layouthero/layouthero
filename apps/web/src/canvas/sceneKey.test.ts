/**
 * K07: the scene cache key replaced `toJson(document)`. It must separate every pair of documents
 * the old key separated (different content, page or document) or a stale frame would be shown.
 */
import { describe, expect, it } from "vitest";
import { DocumentStore, parseId, toJson, type Document, type Node } from "@layouthero/core";
import { isPixelPreviewSceneValid } from "./pixelPreview.ts";
import { documentToken, sceneKeyOf } from "./sceneKey.ts";

function rect(id: string, x: number): Node {
  return {
    id: parseId(id),
    kind: "rect",
    name: id,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x, y: 0, width: 10, height: 10, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [1000, 1000],
    paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function makeDocument(documentId = "doc-a"): Document {
  const nodes = [rect("n1", 0), rect("n2", 20)];
  return {
    manifest: {
      format_version: 1,
      document_id: parseId(documentId),
      project_id: parseId("proj"),
      title: "t",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages: [
        { id: parseId("page-1"), name: "One", nodes, ordered_root_ids: nodes.map((n) => n.id) },
        { id: parseId("page-2"), name: "Two", nodes: [], ordered_root_ids: [] },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function move(store: DocumentStore, x: number): Document {
  const doc = store.getDocument();
  const node = doc.manifest.pages[0]!.nodes[0]!;
  const result = store.applyBatch({
    expected_revision: doc.manifest.revision,
    operations: [{ kind: "UpdateNode", id: node.id, patch: { geometry: { ...node.geometry, x } } }],
  });
  expect(result.ok, JSON.stringify(result)).toBe(true);
  return store.getDocument();
}

describe("scene key", () => {
  it("is stable for one document object and does not carry node content", () => {
    const doc = makeDocument();
    expect(sceneKeyOf(doc, "page-1")).toBe(sceneKeyOf(doc, "page-1"));
    expect(documentToken(doc)).toBe(documentToken(doc));
    expect(sceneKeyOf(doc, "page-1")).not.toContain("n1");
    expect(sceneKeyOf(doc, "page-1").length).toBeLessThan(80);
  });

  it("changes with the page (page switch)", () => {
    const doc = makeDocument();
    expect(sceneKeyOf(doc, "page-1")).not.toBe(sceneKeyOf(doc, "page-2"));
  });

  it("changes with the document (document switch), even at the same revision", () => {
    expect(sceneKeyOf(makeDocument("doc-a"), "page-1")).not.toBe(sceneKeyOf(makeDocument("doc-b"), "page-1"));
  });

  it("changes with every edit, undo and redo (the store makes each one a new revision)", () => {
    const store = new DocumentStore({ document: makeDocument() });
    const original = store.getDocument();
    const edited = move(store, 50);
    expect(store.undo().ok).toBe(true);
    const undone = store.getDocument();
    expect(store.redo().ok).toBe(true);
    const redone = store.getDocument();

    const revisions = [original, edited, undone, redone].map((d) => d.manifest.revision);
    expect(new Set(revisions).size, `revisions ${revisions}`).toBe(4);
    const keys = [original, edited, undone, redone].map((d) => sceneKeyOf(d, "page-1"));
    expect(new Set(keys).size).toBe(4);
    // Undo shows the original pixels again, redo the edited ones: content is what the key stands for.
    expect(undone.manifest.pages[0]!.nodes[0]!.geometry.x).toBe(0);
    expect(redone.manifest.pages[0]!.nodes[0]!.geometry.x).toBe(50);
  });

  it("separates different content even if two documents carry the same revision number", () => {
    const store = new DocumentStore({ document: makeDocument() });
    const first = move(store, 50);
    const sibling = new DocumentStore({ document: makeDocument() });
    const second = move(sibling, 90);
    expect(second.manifest.revision).toBe(first.manifest.revision);
    expect(toJson(first)).not.toBe(toJson(second));
    expect(sceneKeyOf(first, "page-1")).not.toBe(sceneKeyOf(second, "page-1"));
  });

  it("separates an imported or remote document that carries the local revision number", () => {
    const local = makeDocument();
    const remote: Document = {
      ...local,
      manifest: {
        ...local.manifest,
        pages: [
          { ...local.manifest.pages[0]!, nodes: [rect("n1", 300), rect("n2", 20)] },
          local.manifest.pages[1]!,
        ],
      },
    };
    expect(remote.manifest.revision).toBe(local.manifest.revision);
    expect(sceneKeyOf(remote, "page-1")).not.toBe(sceneKeyOf(local, "page-1"));
    // The old rule would have accepted a scene rendered for `local` here only if the JSON matched.
    expect(toJson(remote)).not.toBe(toJson(local));
  });

  it("makes a scene rendered for one key invalid for any other", () => {
    const doc = makeDocument();
    const state = { wire: sceneKeyOf(doc, "page-1"), pageId: "page-1", pixelPreviewScale: "off" as const };
    expect(isPixelPreviewSceneValid(state, { wire: sceneKeyOf(doc, "page-1"), pageId: "page-1", pixelPreviewScale: "off" })).toBe(true);
    expect(isPixelPreviewSceneValid(state, { wire: sceneKeyOf(doc, "page-2"), pageId: "page-2", pixelPreviewScale: "off" })).toBe(false);
    const other = { ...doc, manifest: { ...doc.manifest } };
    expect(isPixelPreviewSceneValid(state, { wire: sceneKeyOf(other, "page-1"), pageId: "page-1", pixelPreviewScale: "off" })).toBe(false);
  });
});
