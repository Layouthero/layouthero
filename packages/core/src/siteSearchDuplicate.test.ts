import { describe, expect, it } from "vitest";
import { DocumentStore, parseDocumentJson, parseId } from "./index";

function load(web: unknown, nodes: unknown[] = []) {
  const parsed = parseDocumentJson(JSON.stringify({
    manifest: {
      format_version: 1, document_id: "doc-1", project_id: "proj-1", title: "T",
      created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z", active_branch: null, revision: 1,
      pages: [{ id: "page-1", name: "Home", nodes, ordered_root_ids: (nodes as { id: string }[]).map((node) => node.id), ...(web ? { web } : {}) }],
    },
    tokens: [], components: [],
  }));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

const frame = { id: "hero", kind: "frame", name: "hero", parent_id: null, children: [], visible: true, locked: false, geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: "none", size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: "none", asset_ref: null, component_ref: null, overrides: {}, semantic_role: null };

const duplicate = (store: DocumentStore) => store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "DuplicatePage", id: parseId("page-1"), new_id: parseId("page-2"), name: "Home copy" }] });

describe("duplicating a page with web fields", () => {
  it("keeps title, description and hiding, drops the path, and points the frame picture at the copy", () => {
    const store = new DocumentStore({ document: load({ path: "index", title: "Home", description: "d", image: { node_id: "hero" }, hidden: true }, [frame]) });
    expect(duplicate(store).ok).toBe(true);
    const copy = store.current.manifest.pages[1]!;
    expect(copy.web).toEqual({ title: "Home", description: "d", image: { node_id: { value: "page-2-1" } }, hidden: true });
    expect(copy.web?.path).toBeUndefined();
    expect(store.current.manifest.pages[0]!.web).toEqual({ path: "index", title: "Home", description: "d", image: { node_id: { value: "hero" } }, hidden: true });
  });

  it("keeps a picture file as it is", () => {
    const store = new DocumentStore({ document: load({ path: "index", image: { asset_ref: "aa" } }) });
    expect(duplicate(store).ok).toBe(true);
    expect(store.current.manifest.pages[1]!.web).toEqual({ image: { asset_ref: "aa" } });
  });
});
