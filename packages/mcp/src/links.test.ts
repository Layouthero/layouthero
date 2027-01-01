import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { MockProvider, createDefaultMockConfig } from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import { buildDefaultTools, buildInspectTool, createMcpServer, type McpServer } from "./index";

const make = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "text", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, text: { characters: "Menu", font_id: "inter-regular-4.0", font_size: 16 },
  ...extra,
});

function setup() {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
      pages: [{ id: parseId("p"), name: "P", nodes: [make("t"), make("secret", { semantic_role: "private" })], ordered_root_ids: [parseId("t"), parseId("secret")] }], active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  };
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const server = createMcpServer({ transport: "stdio" });
  for (const tool of buildDefaultTools(store, new MockProvider(createDefaultMockConfig()), new ProposalEngine())) server.registerTool(tool);
  server.registerTool(buildInspectTool(store));
  return { store, server };
}

async function call(server: McpServer, name: string, args: Record<string, unknown>) {
  const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
  return JSON.parse(raw!) as { result?: { content: { text: string }[]; isError?: boolean }; error?: { message: string } };
}

describe("site links over MCP", () => {
  it("shows a layer link and run links in inspect, and sets them by proposal", async () => {
    const { server, store } = setup();
    const proposal = JSON.parse((await call(server, "propose", { operations: [{ kind: "UpdateNode", id: parseId("t"), patch: { link: { to: "page:p" } } }] })).result!.content[0]!.text) as { proposal_id: string };
    await call(server, "apply", { proposal_id: proposal.proposal_id, actor_id: "owner-1" });
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.link).toEqual({ to: "page:p" });
    const layers = (JSON.parse((await call(server, "inspect", {})).result!.content[0]!.text) as { pages: { nodes: Record<string, unknown>[] }[] }).pages[0]!.nodes;
    expect(layers[0]!.link).toEqual({ to: "page:p" });
  });

  it("shows a link to a private layer as a private layer, and does not let an agent make one", async () => {
    const { server, store } = setup();
    expect(store.applyBatch({ expected_revision: 1, operations: [{ kind: "UpdateNode", id: parseId("t"), patch: { link: { to: "node:secret" } } }] }).ok).toBe(true);
    const layers = (JSON.parse((await call(server, "inspect", {})).result!.content[0]!.text) as { pages: { nodes: Record<string, unknown>[] }[] }).pages[0]!.nodes;
    expect(layers[0]!.link).toEqual({ to: "private layer" });
    expect(JSON.stringify(layers)).not.toContain("node:secret");
    const refusal = async (to: string) => JSON.stringify(await call(server, "propose", { operations: [{ kind: "UpdateNode", id: parseId("t"), patch: { link: { to } } }] }));
    // The same answer as for a layer that is not there.
    expect(await refusal("node:secret")).toBe((await refusal("node:nobody")).replaceAll("nobody", "secret"));
    expect(await refusal("node:secret")).toContain("secret");
  });
});

describe("inspect privacy for links", () => {
  it("withholds link and runs of a private layer and shows only linked runs", async () => {
    const document: Document = {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
        created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
        pages: [{
          id: parseId("p"), name: "P",
          nodes: [
            make("t", {
              text: {
                characters: "Menu", font_id: "inter-regular-4.0", font_size: 16,
                runs: [
                  { start: 0, end: 2, link: "node:secret" },
                  { start: 2, end: 4, font_weight: 700 },
                ],
              },
            }),
            make("secret", {
              semantic_role: "private", link: { to: "page:p" },
              text: {
                characters: "Menu", font_id: "inter-regular-4.0", font_size: 16,
                runs: [{ start: 0, end: 2, link: "node:t" }],
              },
            }),
          ],
          ordered_root_ids: [parseId("t"), parseId("secret")],
        }],
        active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    };
    const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
    const server = createMcpServer({ transport: "stdio" });
    server.registerTool(buildInspectTool(store));
    const layers = (JSON.parse((await call(server, "inspect", {})).result!.content[0]!.text) as { pages: { nodes: Record<string, unknown>[] }[] }).pages[0]!.nodes;
    expect(layers[0]!.runs).toEqual([{ start: 0, end: 2, link: "private layer" }]);
    expect(layers.map((layer) => layer.id)).toEqual(["t"]);
    expect(JSON.stringify(layers)).not.toContain("secret");
  });
});
