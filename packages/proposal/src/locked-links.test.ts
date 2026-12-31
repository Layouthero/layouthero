// A locked layer keeps its links: what an agent proposes may not take one by removing the layer it leads to.
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, type Document, type Node, type Operation } from "@layouthero/core";
import { ProposalEngine } from "./apply";

const node = (id: string, parent: string | null, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true,
  locked: false, geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null,
  component_ref: null, overrides: {}, semantic_role: null, ...extra,
});
const link = (id: string, source: string, target: string) => ({ id: parseId(id), source_node_id: parseId(source), trigger: "click" as const, target_frame_id: parseId(target) });

const document: Document = {
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "t",
    created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{
      id: parseId("page-1"), name: "P", ordered_root_ids: ["home", "group", "next", "other"].map((id) => parseId(id)),
      nodes: [
        node("home", null, { children: [parseId("open"), parseId("shut")] }),
        node("open", "home", { kind: "rect" }),
        node("shut", "home", { kind: "rect", locked: true }),
        node("group", null, { locked: true, children: [parseId("inside")] }),
        node("inside", "group", { kind: "rect" }),
        node("next", null),
        node("other", null),
      ],
      prototype: { links: [link("on-shut", "shut", "next"), link("on-inside", "inside", "other"), link("on-open", "open", "next")] },
    }],
  },
  tokens: [],
  components: [],
};

const context = { brief: "b", selectedFrameIds: [], selectedTokenIds: [], assetIds: [], revision: "1", previewSizeEstimate: 1 };
const remove = (id: string): Operation => ({ kind: "DeleteNode", id: parseId(id) });
const propose = (operations: Operation[]) => new ProposalEngine().createProposal(document, operations, context);

describe("the links of a locked layer", () => {
  // The refusal names the layer that is locked: the layer of the link, or the group around it.
  it.each([["next", "shut"], ["other", "group"]])("are not lost by removing the frame they open (%s)", (frame, layer) => {
    const result = propose([remove(frame)]);
    expect(result.ok ? "proposed" : result.error).toMatchObject({ code: "LOCKED", message: `Layer ${layer} is locked; a person unlocks it in the editor` });
  });

  it("leave a layer whose links are its own to lose", () => {
    expect(propose([remove("open")]).ok).toBe(true);
  });
});
