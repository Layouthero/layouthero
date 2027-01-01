import { describe, expect, it } from "vitest";
import { DocumentStore, parseDocumentJson, parseId } from "./index";

function storeWith(pages: Array<[string, string, string | null]>) {
  const parsed = parseDocumentJson(JSON.stringify({
    manifest: {
      format_version: 1, document_id: "doc-1", project_id: "proj-1", title: "T",
      created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z", active_branch: null, revision: 1,
      pages: pages.map(([id, name, path]) => ({
        id, name, nodes: [], ordered_root_ids: [],
        ...(path !== null ? { web: { path } } : {}),
      })),
    },
    tokens: [], components: [],
  }));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return new DocumentStore({ document: parsed.value });
}

const paths = (store: DocumentStore) => store.current.manifest.pages.map((page) => [page.id.value, page.web?.path ?? null]);

describe("the first page is index", () => {
  it("gives the new first page index and the old first page its default name on reorder", () => {
    const store = storeWith([["page-1", "Home", "index"], ["page-2", "About", "about"], ["page-3", "Contact", "contact"]]);
    const result = store.applyBatch({ expected_revision: store.current.manifest.revision, operations: [{ kind: "ReorderPage", id: parseId("page-2"), index: 0 }] });
    expect(result.ok, result.ok ? "" : result.error.message).toBe(true);
    expect(paths(store)).toEqual([["page-2", "index"], ["page-1", "home"], ["page-3", "contact"]]);
    expect(store.undo().ok).toBe(true);
    expect(paths(store)).toEqual([["page-1", "index"], ["page-2", "about"], ["page-3", "contact"]]);
  });

  it("makes the old first page's default name free", () => {
    const store = storeWith([["page-1", "Home", "index"], ["page-2", "About", "about"], ["page-3", "Home", "home"]]);
    expect(store.applyBatch({ expected_revision: store.current.manifest.revision, operations: [{ kind: "ReorderPage", id: parseId("page-2"), index: 0 }] }).ok).toBe(true);
    expect(paths(store)).toEqual([["page-2", "index"], ["page-1", "home-2"], ["page-3", "home"]]);
  });

  it("leaves paths alone when the first page does not change, or when none are stored", () => {
    const reordered = storeWith([["page-1", "Home", "index"], ["page-2", "About", "about"], ["page-3", "Contact", "contact"]]);
    expect(reordered.applyBatch({ expected_revision: reordered.current.manifest.revision, operations: [{ kind: "ReorderPage", id: parseId("page-3"), index: 1 }] }).ok).toBe(true);
    expect(paths(reordered)).toEqual([["page-1", "index"], ["page-3", "contact"], ["page-2", "about"]]);
    const bare = storeWith([["page-1", "Home", null], ["page-2", "About", null]]);
    expect(bare.applyBatch({ expected_revision: bare.current.manifest.revision, operations: [{ kind: "ReorderPage", id: parseId("page-2"), index: 0 }] }).ok).toBe(true);
    expect(paths(bare)).toEqual([["page-2", null], ["page-1", null]]);
  });

  it("changes nothing when the reorder is refused", () => {
    const store = storeWith([["page-1", "Home", "index"], ["page-2", "About", "about"]]);
    expect(store.applyBatch({ expected_revision: store.current.manifest.revision, operations: [{ kind: "ReorderPage", id: parseId("page-2"), index: 9 }] }).ok).toBe(false);
    expect(paths(store)).toEqual([["page-1", "index"], ["page-2", "about"]]);
  });

  it("gives the new first page index when the first page is deleted", () => {
    const store = storeWith([["page-1", "Home", "index"], ["page-2", "About", "about"], ["page-3", "Contact", "contact"]]);
    expect(store.applyBatch({ expected_revision: store.current.manifest.revision, operations: [{ kind: "DeletePage", id: parseId("page-1") }] }).ok).toBe(true);
    expect(paths(store)).toEqual([["page-2", "index"], ["page-3", "contact"]]);
    const other = storeWith([["page-1", "Home", "index"], ["page-2", "About", "about"]]);
    expect(other.applyBatch({ expected_revision: other.current.manifest.revision, operations: [{ kind: "DeletePage", id: parseId("page-2") }] }).ok).toBe(true);
    expect(paths(other)).toEqual([["page-1", "index"]]);
  });

  it("does not move index when a page is created or duplicated after the first", () => {
    const store = storeWith([["page-1", "Home", "index"], ["page-2", "About", "about"]]);
    expect(store.applyBatch({ expected_revision: store.current.manifest.revision, operations: [{ kind: "CreatePage", id: parseId("page-3"), name: "Contact" }] }).ok).toBe(true);
    expect(paths(store)).toEqual([["page-1", "index"], ["page-2", "about"], ["page-3", null]]);
    expect(store.applyBatch({ expected_revision: store.current.manifest.revision, operations: [{ kind: "DuplicatePage", id: parseId("page-1"), new_id: parseId("page-4"), name: "Home copy" }] }).ok).toBe(true);
    expect(paths(store)).toEqual([["page-1", "index"], ["page-4", null], ["page-2", "about"], ["page-3", null]]);
  });
});
