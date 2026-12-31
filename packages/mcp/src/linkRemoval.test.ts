// Removing a frame removes the links that open it. An agent's refusal for that never names a withheld layer.
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, type Document, type DocumentStore, type Node, type Operation } from "@layouthero/core";
import { ProposalEngine } from "@layouthero/proposal";
import { proposeOperations } from "./proposeOperations";

const layer = (id: string, more: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  ...more,
});

function propose(hidden: Partial<Node>) {
  const nodes = [layer("zz-secret", { name: "Quokka", ...hidden }), layer("next")];
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "2026-12-28T00:00:00Z", updated_at: "2026-12-28T00:00:00Z", active_branch: null, revision: 1,
      pages: [{
        id: parseId("p"), name: "P", nodes, ordered_root_ids: nodes.map((node) => node.id),
        prototype: { links: [{ id: parseId("l"), source_node_id: parseId("zz-secret"), trigger: "click", target_frame_id: parseId("next") }] },
      }],
    },
    tokens: [],
    components: [],
  };
  const store = { getDocument: () => document, getSnapshot: () => document, getRevision: () => 1 } as unknown as DocumentStore;
  const remove: Operation = { kind: "DeleteNode", id: parseId("next") };
  return () => proposeOperations(store, new ProposalEngine(), {}, [remove], "b");
}

describe("removing a frame that a link opens", () => {
  it("is proposed when the link is free to go", () => {
    expect(propose({})).not.toThrow();
  });

  it("is refused for a locked layer's link, and a withheld layer is not named", () => {
    expect(propose({ locked: true })).toThrow(/Layer Quokka is locked/);
    const refused = propose({ locked: true, semantic_role: "private" });
    expect(refused).toThrow();
    expect(refused).not.toThrow(/zz-secret|Quokka/);
  });
});
