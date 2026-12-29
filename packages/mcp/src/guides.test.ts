// V5-F08: guides and grids over MCP (which `layouthero mcp serve` runs): read, proposed, applied and undone.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { MockProvider, createDefaultMockConfig } from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import { buildDefaultTools, buildInspectTool, createMcpServer } from "./index";

const frame: Node = {
  id: parseId("f"), kind: "frame", name: "f", parent_id: null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 400, height: 300, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
};

function setup(more: Node[] = []) {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
      pages: [{ id: parseId("p"), name: "P", nodes: [{ ...structuredClone(frame), ...(more.length > 0 ? { guides: [{ id: parseId("g"), axis: "y" as const, position: 5 }] } : {}) }, ...more], ordered_root_ids: [frame.id, ...more.map((node) => node.id)] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  };
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const server = createMcpServer({ transport: "stdio" });
  for (const tool of buildDefaultTools(store, new MockProvider(createDefaultMockConfig()), new ProposalEngine())) server.registerTool(tool);
  server.registerTool(buildInspectTool(store));
  const call = async (name: string, args: Record<string, unknown>) => {
    const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
    const response = JSON.parse(raw!) as { result?: { content: { text: string }[] } };
    if (!response.result) throw new Error(raw!);
    return JSON.parse(response.result.content[0]!.text) as Record<string, any>;
  };
  return { store, call };
}

describe("guides over MCP", () => {
  it("proposes and applies guides and grids, reads them back with inspect, and undoes them", async () => {
    const { store, call } = setup();
    const before = (await call("inspect", {})).pages[0];
    expect(before).not.toHaveProperty("guides");
    expect(before.nodes[0]).not.toHaveProperty("guides");
    expect(before.nodes[0]).not.toHaveProperty("layout_grids");

    const proposal = await call("propose", { operations: [
      { kind: "AddGuide", page_id: parseId("p"), guide: { id: parseId("g"), axis: "x", position: -8 } },
      { kind: "AddGuide", page_id: parseId("p"), node_id: parseId("f"), guide: { id: parseId("g"), axis: "y", position: 24, locked: true } },
      { kind: "UpdateNode", id: parseId("f"), patch: { layout_grids: [{ id: parseId("s"), kind: "square", size: 16, visible: true }] } },
    ] });
    await call("apply", { proposal_id: proposal.proposal_id, actor_id: "owner-1" });

    const [page] = (await call("inspect", {})).pages;
    expect(page.guides).toEqual([{ id: "g", axis: "x", position: -8 }]);
    expect(page.nodes[0].guides).toEqual([{ id: "g", axis: "y", position: 24, locked: true }]);
    expect(page.nodes[0].layout_grids).toEqual([{ id: "s", kind: "square", size: 16, visible: true }]);

    expect(store.undo().ok).toBe(true);
    expect((await call("inspect", {})).pages[0]).not.toHaveProperty("guides");
  });

  it("says nothing of the guides and grids of a private frame, and answers a change of one as for a missing layer", async () => {
    const secret: Node = {
      ...structuredClone(frame), id: parseId("hidden-frame"), name: "Pricing", semantic_role: "private",
      guides: [{ id: parseId("sg"), axis: "x", position: 4217.5 }],
      layout_grids: [{ id: parseId("sq"), kind: "square", size: 4093, visible: true }],
    };
    const { store, call } = setup([secret]);
    const answer = await call("inspect", {});
    const text = JSON.stringify(answer);
    for (const word of ["4217.5", "4093", "Pricing", "hidden-frame"]) expect(text).not.toContain(word);
    // The guides of the public frame are still told.
    expect(answer.pages[0].nodes.map((node: { id: string; guides?: unknown }) => [node.id, node.guides])).toEqual([["f", [{ id: "g", axis: "y", position: 5 }]]]);

    const refused = async (node_id: string) => call("propose", { operations: [{ kind: "RemoveGuide", page_id: parseId("p"), node_id: parseId(node_id), id: parseId("sg") }] })
      .then((result) => JSON.stringify(result), (error: Error) => error.message);
    const [onPrivate, onMissing] = [await refused("hidden-frame"), await refused("no-such-frame")];
    expect(onPrivate).not.toContain("4217.5");
    expect(onPrivate.replaceAll("hidden-frame", "X")).toBe(onMissing.replaceAll("no-such-frame", "X"));
    expect(store.getDocument().manifest.pages[0]!.nodes.find((node) => node.id.value === "hidden-frame")!.guides).toHaveLength(1);
  });
});
