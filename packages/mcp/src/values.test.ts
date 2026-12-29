// V5-F11 0.4.10 part A: the `values` reading over MCP, with private layers withheld.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { buildInspectTool, buildValuesTool, createMcpServer, type McpServer } from "./index";

function rect(id: string, paint: { r: number; g: number; b: number }, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
    min: [0, 0], max: [100, 100], paint: { kind: "solid", ...paint, a: 255 },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...extra,
  };
}

function setup() {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
      pages: [{
        id: parseId("p"), name: "P",
        nodes: [
          rect("open", { r: 200, g: 0, b: 0 }),
          rect("secret", { r: 1, g: 2, b: 3 }, { semantic_role: "private" }),
        ],
        ordered_root_ids: [parseId("open"), parseId("secret")],
      }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  };
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const server = createMcpServer({ transport: "stdio" });
  server.registerTool(buildValuesTool(store));
  return { store, server };
}

async function call(server: McpServer, name: string, args: Record<string, unknown>) {
  const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
  const answer = JSON.parse(raw!) as { result?: { content: { text: string }[]; isError?: boolean } };
  if (!answer.result || answer.result.isError) throw new Error(raw!);
  return JSON.parse(answer.result.content[0]!.text) as Record<string, any>;
}

describe("values over MCP, bounded", () => {
  it("caps places at 20 with a count, and counts excluded layers instead of listing them", async () => {
    const nodes: Node[] = Array.from({ length: 25 }, (_, i) => rect(`n${i}`, { r: 200, g: 0, b: 0 }, { locked: i === 24 }));
    const document: Document = {
      manifest: {
        format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
        created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
        pages: [{ id: parseId("p"), name: "P", nodes, ordered_root_ids: nodes.map((n) => n.id) }],
        active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    };
    const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
    const server = createMcpServer({ transport: "stdio" });
    server.registerTool(buildValuesTool(store));
    server.registerTool(buildInspectTool(store));
    const seen = await call(server, "values", { page_id: "p", ids: nodes.map((n) => n.id.value) });
    const row = seen.rows.find((entry: any) => entry.kind === "color")!;
    expect(row.uses).toHaveLength(20);
    expect(row.use_count).toBe(24);
    expect(row.excluded).toEqual({ locked: 1, hidden: 0, inInstances: 0 });
    const inspected = await call(server, "inspect", { values_of: nodes.map((node) => node.id.value) });
    expect(inspected.selection_values.values[0]).toMatchObject({
      places: 25,
      locked_or_hidden: 1,
      layer_ids: nodes.map((node) => node.id.value),
    });
  });
});

describe("values over MCP", () => {
  it("lists the values of the layers asked for", async () => {
    const { server } = setup();
    const seen = await call(server, "values", { page_id: "p", ids: ["open", "secret"] });
    expect(seen.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "color", value: { r: 200, g: 0, b: 0, a: 255 }, uses: [expect.objectContaining({ layer: "open" })] }),
    ]));
  });

  it("withholds a private layer, naming only how many are left out", async () => {
    const { server } = setup();
    const seen = await call(server, "values", { page_id: "p", ids: ["open", "secret"] });
    expect(JSON.stringify(seen)).not.toContain('"r":1');
    expect(seen.withheld).toBe("1 layer withheld");
    expect(seen.rows.flatMap((row: any) => row.uses).map((use: any) => use.layer)).toEqual(["open"]);
  });
});

describe("inspect with selection values over MCP", () => {
  it("uses the same withholding rules as values", async () => {
    const { server, store } = setup();
    server.registerTool(buildInspectTool(store));
    const seen = await call(server, "inspect", { values_of: ["open", "secret"] });
    expect(seen.selection_values).toMatchObject({
      layers_read: 1,
      truncated: false,
      values: [{ kind: "color", places: 1, layer_ids: ["open"] }],
    });
    expect(JSON.stringify(seen)).not.toContain("secret");
    expect(seen.withheld).toBe("1 layer withheld");
  });
});
