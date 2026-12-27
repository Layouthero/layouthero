// V5-F05 (0.3.2): an agent makes saved styles and switches modes through the same proposals, and `inspect` names
// what there is to use.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { MockProvider, createDefaultMockConfig } from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import { buildDefaultTools, buildInspectTool, createMcpServer, type McpServer } from "./index";

const card: Node = {
  id: parseId("r"), kind: "rect", name: "Card", parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null,
};

function setup() {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p"), name: "P", nodes: [structuredClone(card)], ordered_root_ids: [card.id] }],
      active_branch: null, revision: 1,
    },
    token_collections: [{ id: parseId("brand"), name: "Brand", modes: [{ id: "north", name: "North" }, { id: "south", name: "South" }] }],
    tokens: [], components: [],
  };
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const server = createMcpServer({ transport: "stdio" });
  for (const tool of [...buildDefaultTools(store, new MockProvider(createDefaultMockConfig()), new ProposalEngine()), buildInspectTool(store)]) server.registerTool(tool);
  return { store, server };
}

async function call(server: McpServer, name: string, args: Record<string, unknown>) {
  const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
  const answer = JSON.parse(raw!) as { result?: { content: { text: string }[]; isError?: boolean } };
  if (!answer.result || answer.result.isError) throw new Error(raw!);
  return JSON.parse(answer.result.content[0]!.text) as Record<string, any>;
}

describe("saved styles and modes over MCP", () => {
  it("are made, used and listed", async () => {
    const { server, store } = setup();
    const proposed = await call(server, "propose", {
      operations: [
        { kind: "CreateStyle", style: { id: parseId("panel"), name: "Panel", kind: "appearance", fills: [] } },
        { kind: "UpdateStyle", id: parseId("panel"), patch: { description: "cards" } },
        { kind: "UpdateNode", id: parseId("r"), patch: { style: "panel", modes: { brand: "south" } } },
        { kind: "SetPageModes", id: parseId("p"), modes: { brand: "south" } },
      ],
    });
    await call(server, "apply", { proposal_id: proposed.proposal_id, actor_id: "owner-1" });
    expect(store.getDocument().styles).toMatchObject([{ name: "Panel", description: "cards" }]);

    const seen = await call(server, "inspect", {});
    expect(seen.token_collections).toEqual([{ id: "brand", name: "Brand", modes: [{ id: "north", name: "North" }, { id: "south", name: "South" }], default_mode: "north" }]);
    expect(seen.styles).toEqual([{ id: "panel", name: "Panel", kind: "appearance" }]);
    expect(seen.pages[0]).toMatchObject({ modes: { brand: "south" } });
    expect(seen.pages[0].nodes[0]).toMatchObject({ style: "panel", modes: { brand: "south" } });

    const gone = await call(server, "propose", { operations: [{ kind: "DeleteStyle", id: parseId("panel"), detach: true }] });
    await call(server, "apply", { proposal_id: gone.proposal_id, actor_id: "owner-1" });
    expect(store.getDocument().styles ?? []).toEqual([]);
  });
});
