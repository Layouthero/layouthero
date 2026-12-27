// V5-F05 (0.3.1): a change over MCP of a value that a variable sets is applied, and the answer says that it
// does not show, in the proposal and again when it is applied.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { MockProvider, createDefaultMockConfig } from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import { buildDefaultTools, createMcpServer, type McpServer } from "./index";

const layer = (id: string, kind: Node["kind"], extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, ...extra,
});

const nodes = [
  layer("f", "frame"),
  layer("r", "rect"),
  layer("t", "text", { text: { characters: "Painted", font_id: "inter-regular-4.0", font_size: 16 } }),
];

function setup() {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p"), name: "P", nodes: structuredClone(nodes), ordered_root_ids: nodes.map((node) => node.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  };
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const server = createMcpServer({ transport: "stdio" });
  for (const tool of buildDefaultTools(store, new MockProvider(createDefaultMockConfig()), new ProposalEngine())) server.registerTool(tool);
  const node = (id: string) => store.getDocument().manifest.pages[0]!.nodes.find((each) => each.id.value === id)!;
  return { store, server, node };
}

async function call(server: McpServer, name: string, args: Record<string, unknown>) {
  const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
  return JSON.parse(raw!) as { result?: { content: { text: string }[]; isError?: boolean }; error?: { message: string } };
}

const body = (response: Awaited<ReturnType<typeof call>>) => {
  if (!response.result) throw new Error(JSON.stringify(response));
  return JSON.parse(response.result.content[0]!.text) as Record<string, unknown>;
};

describe("a value that a variable sets", () => {
  it("is stored, and both answers say that it does not show and how to detach", async () => {
    const { server, store, node } = setup();
    const bound = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        { kind: "CreateToken", token: { id: parseId("wide"), name: "card.wide", kind: { kind: "number" }, value: 120, alias: null } },
        { kind: "BindToken", node_id: parseId("r"), property: "width", token_id: parseId("wide") },
      ],
    });
    expect(bound.ok).toBe(true);
    const operations = [{ kind: "UpdateNode", id: parseId("r"), patch: { geometry: { x: 0, y: 0, width: 320, height: 40, rotation: 0 } } }];
    const proposed = body(await call(server, "propose", { operations }));
    expect(proposed.warnings).toEqual([expect.stringContaining('width was stored but does not show, because the token "card.wide" sets it')]);
    const applied = body(await call(server, "apply", { proposal_id: proposed.proposal_id, actor_id: "owner-1" }));
    expect(applied.warnings).toEqual(proposed.warnings);
    expect(node("r").geometry.width).toBe(320);
    expect((body(await call(server, "propose", { operations: [{ kind: "UpdateNode", id: parseId("r"), patch: { visible: false } }] })) as { warnings?: unknown }).warnings).toBeUndefined();
  });
});
