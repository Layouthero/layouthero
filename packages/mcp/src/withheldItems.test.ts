// The withheld rule over MCP for what 0.3.1 adds: variables on the items of an appearance, and collections.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { MockProvider, createDefaultMockConfig } from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import { buildDefaultTools, buildInspectTool, createMcpServer, type McpServer } from "./index";

const ink = { r: 1, g: 2, b: 3, a: 255 };
const layer = (id: string, name: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "rect", name, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null,
  surface: { fills: [{ id: `${id}-fill`, visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: ink } }] },
  ...extra,
});

function setup() {
  const nodes = [layer("open", "Open box"), layer("secret", "Salary table", { semantic_role: "private" })];
  nodes[1]!.surface!.fills![0]!.paint = { kind: "solid", color: ink, color_token: "brand" };
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p"), name: "P", nodes, ordered_root_ids: nodes.map((node) => node.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [{ id: parseId("brand"), name: "brand", kind: { kind: "color" }, value: ink, alias: null }],
    components: [],
  };
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const server = createMcpServer({ transport: "stdio" });
  for (const tool of buildDefaultTools(store, new MockProvider(createDefaultMockConfig()), new ProposalEngine())) server.registerTool(tool);
  server.registerTool(buildInspectTool(store));
  return { store, server };
}

async function answer(server: McpServer, name: string, args: Record<string, unknown>): Promise<string> {
  const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
  return raw!;
}
const propose = (server: McpServer, operation: unknown) => answer(server, "propose", { operations: [operation], expected_revision: 1 });

describe("a withheld layer with variables on its appearance", () => {
  it("is left out of inspect with its items", async () => {
    const said = await answer(setup().server, "inspect", {});
    expect(said).toContain("open-fill");
    expect(said).not.toContain("secret");
    expect(said).not.toContain("Salary table");
  });

  it("is answered as absent when a link is to lead to it", async () => {
    const { server } = setup();
    const lead = async (link: string) => (await propose(server, { kind: "UpdateNode", id: { value: "open" }, patch: { link: { to: link } } })).replaceAll(link.slice(5), "<id>");
    const missing = await lead("node:nowhere");
    expect(missing).toContain('"error"');
    expect(await lead("node:secret")).toBe(missing);
  });

  it("is answered as absent when a variable is put on one of its items", async () => {
    const { server } = setup();
    const bind = (node_id: string) => propose(server, { kind: "BindItemToken", node_id: { value: node_id }, list: "fills", item: `${node_id}-fill`, property: "color", token_id: { value: "brand" } });
    const hidden = await bind("secret");
    expect(hidden).not.toContain("Salary table");
    expect(hidden).toMatch(/not found|withheld/i);
    expect(await bind("open")).toContain('\\"modified_ids\\"');
  });

  it("is not named when its variable is removed", async () => {
    const said = await propose(setup().server, { kind: "DeleteToken", id: { value: "brand" } });
    expect(said).not.toContain("Salary table");
    expect(said).toMatch(/withheld/i);
  });

  it("is not named when its variable is limited to other places", async () => {
    const said = await propose(setup().server, { kind: "UpdateToken", id: { value: "brand" }, patch: { scopes: ["stroke"] } });
    expect(said).not.toContain("Salary table");
  });
});
