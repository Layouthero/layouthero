// V5-F10 (0.3.6): `inspect` over MCP says which sides of an instance are its own, and `DetachInstance {deep}` works.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { buildInspectTool, createMcpServer } from "./index";

const layer = (id: string, more: Partial<Node> = {}): Node => ({
  id: parseId(id), kind: "frame", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...more,
});

describe("inspect and own size", () => {
  it("names the sides an instance holds, and nothing on one that follows", async () => {
    const instance = (id: string, more: Partial<Node> = {}) => layer(id, { kind: "instance", component_ref: parseId("card"), ...more });
    const document: Document = {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
        created_at: "2026-12-27T00:00:00Z", updated_at: "2026-12-27T00:00:00Z",
        pages: [{ id: parseId("p"), name: "P", ordered_root_ids: [parseId("own"), parseId("follows")], nodes: [instance("own", { own_size: [true, false] }), instance("follows")] }],
        active_branch: null, revision: 1,
      },
      tokens: [],
      components: [{ id: parseId("card"), name: "Card", root_node_id: parseId("root"), overrides_whitelist: [], nodes: [layer("root")] }],
    };
    const server = createMcpServer({ transport: "stdio" });
    server.registerTool(buildInspectTool(new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") })));
    const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "inspect", arguments: {} } }));
    const text = (JSON.parse(raw!) as { result: { content: { text: string }[] } }).result.content[0]!.text;
    const nodes = (JSON.parse(text) as { pages: { nodes: { id: string; own_size?: boolean[] }[] }[] }).pages[0]!.nodes;
    expect(nodes.find((node) => node.id === "own")!.own_size).toEqual([true, false]);
    expect(nodes.find((node) => node.id === "follows")).not.toHaveProperty("own_size");
  });
});
