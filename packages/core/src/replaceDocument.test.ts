// The whole content of a project replaced by another document, as "Open the disk version" does.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, parseId, validateStrict, type Document, type Node } from "./index";

const rect = (id: string): Node => ({
  id: parseId(id),
  kind: "rect",
  name: id,
  parent_id: null,
  children: [],
  visible: true,
  locked: false,
  geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
  layout: { kind: "none" },
  size_mode: ["fixed", "fixed"],
  min: [0, 0],
  max: [100, 100],
  paint: { kind: "none" },
  asset_ref: null,
  component_ref: null,
  overrides: {},
  semantic_role: null,
});

function documentWith(store: DocumentStore, id: string): Document {
  const added = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "CreateNode", node: rect(id) }] });
  if (!added.ok) throw new Error(added.error.message);
  return store.getDocument();
}

const blank = (project: string): Document => ({
  manifest: {
    format_version: FORMAT_VERSION,
    document_id: parseId(`${project}-document`),
    project_id: parseId(project),
    title: project,
    created_at: "2026-12-17T00:00:00Z",
    updated_at: "2026-12-17T00:00:00Z",
    pages: [{ id: parseId("page-1"), name: "Page 1", nodes: [], ordered_root_ids: [] }],
    active_branch: null,
    revision: 1,
  },
  tokens: [],
  components: [],
});

const names = (document: { manifest: { pages: ReadonlyArray<{ nodes: ReadonlyArray<{ name: string }> }> } }) =>
  document.manifest.pages.flatMap((page) => page.nodes.map((node) => node.name));

describe("replaceDocument", () => {
  it("takes the other content as one step, keeps the identity of the project and can be undone", () => {
    const store = new DocumentStore({ document: blank("mine") });
    documentWith(store, "mine-layer");
    const theirs = documentWith(new DocumentStore({ document: blank("theirs") }), "their-layer");
    const before = store.getRevision();

    const result = store.replaceDocument({ expected_revision: before, document: theirs });

    expect(result.ok).toBe(true);
    const now = store.getDocument();
    expect(names(now)).toEqual(["their-layer"]);
    expect(now.manifest.project_id.value).toBe("mine");
    expect(now.manifest.document_id.value).toBe("mine-document");
    expect(now.manifest.title).toBe("theirs");
    expect(now.manifest.revision).toBe(before + 1);
    expect(validateStrict(now).ok).toBe(true);
    expect(store.undo().ok).toBe(true);
    expect(names(store.getDocument())).toEqual(["mine-layer"]);
  });

  it("refuses a stale revision and an invalid document, and changes nothing", () => {
    const store = new DocumentStore({ document: blank("mine") });
    documentWith(store, "mine-layer");
    const theirs = documentWith(new DocumentStore({ document: blank("theirs") }), "their-layer");
    expect(store.replaceDocument({ expected_revision: 1, document: theirs })).toMatchObject({ ok: false, error: { code: "REVISION_CONFLICT" } });
    theirs.manifest.pages[0]!.ordered_root_ids = [parseId("nobody")];
    expect(store.replaceDocument({ expected_revision: store.getRevision(), document: theirs })).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(names(store.getDocument())).toEqual(["mine-layer"]);
  });
});
