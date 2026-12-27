// A published release never changes, so a variable that only a release uses has to stay.
import { describe, expect, it } from "vitest";
import { DocumentStore, createOwnerActor, parseId, type Document, type Node, type Operation } from "./index";

const id = parseId;
const layer = (name: string, extra: Partial<Node>): Node => ({
  id: id(name), kind: "frame", name, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null,
  component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const empty: Document = {
  manifest: {
    format_version: 1, document_id: id("doc"), project_id: id("proj"), title: "Releases", created_at: "0", updated_at: "0",
    pages: [{ id: id("page"), name: "Main", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
  },
  tokens: [],
  components: [],
};

function apply(store: DocumentStore, ...operations: Operation[]): void {
  for (const operation of operations) {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
    if (!result.ok) throw new Error(`${operation.kind}: ${result.error.message}`);
  }
}

const badge = (overrides_whitelist: string[] = []): Operation => ({
  kind: "CreateComponent",
  component: {
    id: id("badge"), name: "Badge", root_node_id: id("badge-root"), overrides_whitelist,
    nodes: [
      layer("badge-root", { children: [id("label")] }),
      layer("label", { kind: "text", parent_id: id("badge-root"), text: { characters: "New", font_size: 14, font_id: "inter-regular-4.0" } }),
    ],
  },
});
const width: Operation = { kind: "CreateToken", token: { id: id("wide"), name: "Wide", kind: { kind: "number" }, value: 200, alias: null } };
const bind = (token: string | null): Operation => ({ kind: "BindToken", node_id: id("label"), property: "width", token_id: token === null ? null : id(token) });

describe("deleting a variable that a published release uses", () => {
  const released = () => {
    const store = new DocumentStore({ document: empty, defaultActor: createOwnerActor("owner") });
    apply(store, width, badge(), bind("wide"), { kind: "PublishLibraryRelease", version: "1.0.0" }, bind(null));
    return store;
  };

  it("is refused and names the release and the layer", () => {
    const store = released();
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [{ kind: "DeleteToken", id: id("wide") }] });
    expect(result.ok ? null : [result.error.code, result.error.details]).toEqual(
      ["TOKEN_IN_USE", { id: "wide", tokenName: "Wide", layers: ["release 1.0.0: Badge › label"] }],
    );
  });

  it("goes through when no release uses it", () => {
    const store = new DocumentStore({ document: empty, defaultActor: createOwnerActor("owner") });
    apply(store, width, badge(), { kind: "PublishLibraryRelease", version: "1.0.0" }, { kind: "DeleteToken", id: id("wide") });
    expect(store.getDocument().tokens).toEqual([]);
  });
});
