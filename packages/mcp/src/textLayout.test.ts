// Paragraph fields of a text (`text.paragraph.2`) over MCP (which `layouthero mcp serve` runs): proposed,
// applied, refused and undone like any other change.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node, type TextBody } from "@layouthero/core";
import { MockProvider, createDefaultMockConfig } from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import { buildDefaultTools, createMcpServer, type McpServer } from "./index";

const label: Node = {
  id: parseId("t"), kind: "text", name: "t", parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, text: { characters: "Read the terms", font_id: "inter-regular-4.0", font_size: 16 },
};

function setup() {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p"), name: "P", nodes: [label], ordered_root_ids: [parseId("t")] }], active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  };
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const server = createMcpServer({ transport: "stdio" });
  for (const tool of buildDefaultTools(store, new MockProvider(createDefaultMockConfig()), new ProposalEngine())) server.registerTool(tool);
  const text = () => store.getDocument().manifest.pages[0]!.nodes[0]!.text as TextBody;
  return { store, server, text };
}

async function call(server: McpServer, name: string, args: Record<string, unknown>) {
  const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
  return JSON.parse(raw!) as { result?: { content: { text: string }[]; isError?: boolean }; error?: { message: string } };
}

const body = (response: Awaited<ReturnType<typeof call>>) => JSON.parse(response.result!.content[0]!.text) as Record<string, unknown>;

describe("text.paragraph.2 over MCP", () => {
  const update = (text: Record<string, unknown>) => [
    { kind: "UpdateNode", id: parseId("t"), patch: { text: { characters: "Read the terms", font_id: "inter-regular-4.0", font_size: 16, ...text } } },
  ];

  it("proposes, applies and undoes the fields", async () => {
    const { server, store, text } = setup();
    const fields = { paragraph_spacing: 12, paragraph_indent: 16, justify: true, vertical_align: "middle", trim: "cap" };
    const proposal = body(await call(server, "propose", { operations: update(fields) }));
    expect(text().justify).toBeUndefined();
    await call(server, "apply", { proposal_id: proposal.proposal_id, actor_id: "owner-1" });
    expect(text()).toMatchObject(fields);
    expect(store.undo().ok).toBe(true);
    expect(text().justify).toBeUndefined();
  });

  it("refuses a value nobody may write and leaves the document as it was", async () => {
    const { server, store } = setup();
    const response = await call(server, "propose", { operations: update({ vertical_align: "top" }) });
    expect(JSON.stringify(response)).toContain("text.vertical_align must be middle or bottom");
    expect(JSON.stringify(response)).not.toContain("proposal_id");
    expect(store.getRevision()).toBe(1);
  });
});
