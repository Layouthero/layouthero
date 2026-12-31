// Tags and roles (`export.elements.1`) over MCP (which `layouthero mcp serve` runs): proposed, applied, refused
// and undone like any other change.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { MockProvider, createDefaultMockConfig } from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import { buildDefaultTools, buildInspectTool, createMcpServer, type McpServer } from "./index";

const title: Node = {
  id: parseId("t"), kind: "text", name: "t", parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, text: { characters: "Menu", font_id: "inter-regular-4.0", font_size: 16 },
};

function setup() {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: parseId("p"), name: "P", nodes: [title], ordered_root_ids: [parseId("t")] }], active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  };
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const server = createMcpServer({ transport: "stdio" });
  for (const tool of buildDefaultTools(store, new MockProvider(createDefaultMockConfig()), new ProposalEngine())) server.registerTool(tool);
  server.registerTool(buildInspectTool(store));
  const element = () => store.getDocument().manifest.pages[0]!.nodes[0]!.element;
  return { store, server, element };
}

async function call(server: McpServer, name: string, args: Record<string, unknown>) {
  const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
  return JSON.parse(raw!) as { result?: { content: { text: string }[]; isError?: boolean }; error?: { message: string } };
}

const tag = (value: unknown) => ({ kind: "UpdateNode", id: parseId("t"), patch: { element: value } });

describe("export.elements.1 over MCP", () => {
  it("proposes, applies and undoes a heading level", async () => {
    const { server, store, element } = setup();
    const proposal = JSON.parse((await call(server, "propose", { operations: [tag({ tag: "h1" })] })).result!.content[0]!.text) as { proposal_id: string };
    expect(element()).toBeUndefined();
    await call(server, "apply", { proposal_id: proposal.proposal_id, actor_id: "owner-1" });
    expect(element()).toEqual({ tag: "h1" });
    expect(store.undo().ok).toBe(true);
    expect(element()).toBeUndefined();
  });

  it("adds a layer that arrives with its tag, and refuses one whose tag does not fit", async () => {
    const { server, store } = setup();
    const create = (element: unknown) => ({
      kind: "CreateNode", page_id: parseId("p"), node: { ...title, id: parseId("t2"), name: "t2", element },
    });
    expect(JSON.stringify(await call(server, "propose", { operations: [create({ tag: "nav" })] }))).not.toContain("proposal_id");
    const proposal = JSON.parse((await call(server, "propose", { operations: [create({ tag: "h3" })] })).result!.content[0]!.text) as { proposal_id: string };
    await call(server, "apply", { proposal_id: proposal.proposal_id, actor_id: "owner-1" });
    expect(store.getDocument().manifest.pages[0]!.nodes[1]!.element).toEqual({ tag: "h3" });
  });

  it("tells a reader of the project what a layer is, and nothing for a layer without a record", async () => {
    const { server } = setup();
    const layers = async () =>
      (JSON.parse((await call(server, "inspect", {})).result!.content[0]!.text) as { pages: { nodes: Record<string, unknown>[] }[] }).pages[0]!.nodes;
    expect((await layers())[0]).not.toHaveProperty("element");
    const proposal = JSON.parse((await call(server, "propose", { operations: [tag({ tag: "h2" })] })).result!.content[0]!.text) as { proposal_id: string };
    await call(server, "apply", { proposal_id: proposal.proposal_id, actor_id: "owner-1" });
    expect((await layers())[0]!.element).toEqual({ tag: "h2" });
  });

  it.each([{ tag: "nav" }, { tag: "h9" }, { role: "banner" }, { level: 2 }])("refuses %o on a text", async (value) => {
    const { server, store } = setup();
    const response = await call(server, "propose", { operations: [tag(value)] });
    expect(JSON.stringify(response)).not.toContain("proposal_id");
    expect(store.getRevision()).toBe(1);
  });
});
