// A detach by an agent brings the layers of a component out as new ones. A private layer among them did not exist
// when the change was asked for, so the answer of `apply` is checked against the document after it too.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { MockProvider, createDefaultMockConfig } from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import { buildDefaultTools, createMcpServer } from "./index";

const layer = (id: string, parent: string | null, children: string[], extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: children.length > 0 ? "frame" : "rect", name: id, parent_id: parent ? parseId(parent) : null, children: children.map(parseId), visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
});

describe("a detached instance with a private layer, over MCP", () => {
  it("answers with the ids an agent may see, and not with that of the private layer", async () => {
    const document: Document = {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
        created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
        pages: [{ id: parseId("p"), name: "P", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
      },
      tokens: [],
      components: [{ id: parseId("comp"), name: "Card", root_node_id: parseId("root"), nodes: [layer("root", null, ["open", "secret"]), layer("open", "root", []), layer("secret", "root", [], { semantic_role: "private" })], overrides_whitelist: [] }],
    };
    const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
    const server = createMcpServer({ transport: "stdio" });
    for (const tool of buildDefaultTools(store, new MockProvider(createDefaultMockConfig()), new ProposalEngine())) server.registerTool(tool);
    const made = store.applyBatch({ expected_revision: 1, operations: [{ kind: "CreateInstance", id: parseId("inst"), component_id: parseId("comp"), page_id: parseId("p") }] });
    expect(made.ok).toBe(true);
    const call = async (name: string, args: Record<string, unknown>) => {
      const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
      return JSON.parse((JSON.parse(raw!) as { result: { content: { text: string }[] } }).result.content[0]!.text) as { proposal_id: string; status: string; changed_ids: unknown[]; diff?: { added_ids: unknown[] } };
    };

    const proposal = await call("propose", { operations: [{ kind: "DetachInstance", instance_id: parseId("inst") }] });
    const applied = await call("apply", { proposal_id: proposal.proposal_id, actor_id: "owner-1" });
    expect(applied.status).toBe("applied");
    const nodes = store.getDocument().manifest.pages[0]!.nodes;
    const idOf = (name: string) => nodes.find((node) => node.name === name)!.id.value;
    const added = JSON.stringify(proposal.diff!.added_ids);
    expect(added).toContain(JSON.stringify(idOf("open")));
    expect(added).not.toContain(JSON.stringify(idOf("secret")));
    const said = JSON.stringify(applied.changed_ids);
    expect(said).toContain(JSON.stringify(idOf("open")));
    expect(said).not.toContain(JSON.stringify(idOf("secret")));
  });
});
