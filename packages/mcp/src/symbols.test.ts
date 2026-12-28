// V5-E03: inspect says a private-use letter in words, never as an invisible character.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, parseId, type Document, type Node } from "@layouthero/core";
import { buildInspectTool, createMcpServer } from "./index";

const textNode = (id: string, characters: string): Node => ({
  id: parseId(id), kind: "text", name: id, parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 }, layout: { kind: "none" },
  size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
  paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null,
  text: { characters, font_size: 24, font_id: "inter-regular-4.0" },
});

function setup(nodes: Node[]) {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("p"), name: "P", nodes, ordered_root_ids: nodes.map((node) => node.id) }],
      active_branch: null, revision: 1,
    },
    tokens: [],
    components: [],
  };
  const store = new DocumentStore({ document });
  const server = createMcpServer({ transport: "stdio" });
  server.registerTool(buildInspectTool(store));
  return server;
}

async function answer(server: ReturnType<typeof createMcpServer>): Promise<Record<string, unknown>> {
  const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "inspect", arguments: {} } }));
  return JSON.parse(JSON.parse(raw!).result.content[0].text) as Record<string, unknown>;
}

describe("inspect and private-use letters", () => {
  it("says the code point in words and does not emit the letter itself", async () => {
    const said = await answer(setup([textNode("home", `Home ${String.fromCodePoint(0xe123)}`), textNode("plain", "Hello")]));
    expect(JSON.stringify(said)).toContain("U+E123");
    expect(JSON.stringify(said)).not.toContain(String.fromCodePoint(0xe123));
    const nodes = (said.pages as { nodes: Record<string, unknown>[] }[])[0]!.nodes;
    expect(nodes[0]).toMatchObject({ id: "home", symbols: ["U+E123"] });
    expect(nodes[1]).toMatchObject({ id: "plain" });
  });

  it("leaves a text without private letters alone", async () => {
    const said = await answer(setup([textNode("plain", "Hello")]));
    expect(said).toMatchObject({ pages: [{ nodes: [{ id: "plain" }] }] });
    expect((said.pages as { nodes: Record<string, unknown>[] }[])[0]!.nodes[0]).not.toHaveProperty("symbols");
  });
});
