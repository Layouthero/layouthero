// `layout.grid-tracks.1` goes where its layer goes: copies, another project, a library release and the
// pinned copy of it, and the archive of a project.
import { describe, expect, it } from "vitest";
import {
  computeRequiredFeatures,
  DocumentStore,
  parseId,
  planClipboardPaste,
  serializeClipboard,
  serializeClipboardPayload,
  parseClipboardPayload,
  packArchive,
  unpackArchiveBytes,
  type Document,
  type LayoutGrid,
  type Node,
  type Operation,
} from "./index";

const padding = { top: 0, right: 0, bottom: 0, left: 0 };
const tracked: LayoutGrid = {
  kind: "grid", columns: 2, gap: 8, row_gap: 8, padding, align: "start",
  column_tracks: [{ kind: "px", value: 90 }, { kind: "auto" }], row_tracks: [{ kind: "hug" }, { kind: "fr", value: 2 }],
};

function node(id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: children.length || !parent ? "frame" : "rect", name: id,
    parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as Node;
}

function makeDoc(id: string, nodes: Node[]): Document {
  return {
    manifest: {
      format_version: 1, document_id: parseId(id), project_id: parseId(`project-${id}`), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes, ordered_root_ids: nodes.filter((n) => !n.parent_id).map((n) => n.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

function apply(store: DocumentStore, ...operations: Operation[]) {
  const result = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations } as never);
  expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
}

const source = () => makeDoc("d", [node("grid", null, ["a"], { layout: tracked }), node("a", "grid", [])]);
const grids = (document: Document) =>
  document.manifest.pages[0]!.nodes.filter((n) => n.layout.kind === "grid").map((n) => n.layout);

describe("track sizes go with their layer", () => {
  it("is copied, pasted and pasted into another project", () => {
    const parsed = parseClipboardPayload(serializeClipboardPayload(serializeClipboard(source(), "pg", ["grid"])));
    if (!parsed.ok) throw new Error(parsed.message);
    for (const target of [source(), makeDoc("other", [node("page-frame", null, [])])]) {
      const store = new DocumentStore({ document: target });
      const plan = planClipboardPaste({ document: store.getDocument(), pageId: "pg", payload: parsed.payload });
      if (!plan.ok) throw new Error(plan.message);
      expect(store.applyBatch({ expected_revision: store.getRevision(), operations: plan.operations })).toMatchObject({ ok: true });
      expect(grids(store.getDocument()).at(-1)).toStrictEqual(tracked);
      expect(computeRequiredFeatures(store.getDocument())).toContain("layout.grid-tracks.1");
    }
  });

  it("is in a library release and in the archive of the project", async () => {
    const store = new DocumentStore({ document: makeDoc("d", [node("page-frame", null, [])]) });
    apply(store, {
      kind: "CreateComponent",
      component: { id: parseId("comp"), name: "Card", root_node_id: parseId("root"), overrides_whitelist: [], nodes: [node("root", null, ["cell"], { layout: tracked }), node("cell", "root", [])] },
    } as unknown as Operation);
    apply(store, { kind: "PublishLibraryRelease", version: "1.0.0" } as Operation);
    apply(store, { kind: "PinLibraryRelease", version: "1.0.0" } as Operation);
    const release = store.getDocument().library!.releases[0]!.components[0]!.nodes.find((n) => n.id.value === "root")!;
    expect(release.layout).toStrictEqual(tracked);

    const packed = await packArchive({ document: store.getDocument(), assets: {} } as never);
    expect(packed.ok, packed.errors?.join()).toBe(true);
    const opened = await unpackArchiveBytes(packed.bytes!);
    expect(opened.ok, opened.errors?.join()).toBe(true);
    expect(opened.archive!.manifest.required_features).toContain("layout.grid-tracks.1");
  });
});
