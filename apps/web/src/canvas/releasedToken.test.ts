// A token that only a published release uses cannot be deleted from the library, and the reason names the release.
import { expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, parseId, type Document, type Node, type Operation } from "@layouthero/core";
import { deleteTokenCommand } from "./tokenCommand.ts";

const root: Node = {
  id: parseId("badge-root"), kind: "frame", name: "badge-root", parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "solid", r: 1, g: 1, b: 1, a: 1 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null,
};
const empty: Document = {
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
    created_at: "0", updated_at: "0", pages: [{ id: parseId("page-1"), name: "Main", nodes: [], ordered_root_ids: [] }],
    active_branch: null, revision: 1,
  },
  tokens: [],
  components: [],
};

it("says which release keeps the token, also when asked to detach", () => {
  const id = parseId;
  const store = new DocumentStore({ document: empty });
  const operations: Operation[] = [
    { kind: "CreateToken", token: { id: id("wide"), name: "Wide", kind: { kind: "number" }, value: 200, alias: null } },
    { kind: "CreateComponent", component: { id: id("badge"), name: "Badge", root_node_id: id("badge-root"), nodes: [root], overrides_whitelist: [] } },
    { kind: "BindToken", node_id: id("badge-root"), property: "width", token_id: id("wide") },
    { kind: "PublishLibraryRelease", version: "1.0.0" },
    { kind: "BindToken", node_id: id("badge-root"), property: "width", token_id: null },
  ];
  for (const operation of operations) {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations: [operation] });
    if (!result.ok) throw new Error(result.error.message);
  }
  for (const detach of [false, true]) {
    const command = deleteTokenCommand({ document: store.getDocument(), id: "wide", detach });
    expect(command.ok ? "" : command.message).toContain("1.0.0: Badge › badge-root");
  }
});
