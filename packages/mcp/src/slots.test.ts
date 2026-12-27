// V5-F10 (0.3.5): slots over MCP: listed by `inspect` with their limits and content, kept to by any change.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, createOwnerActor, parseId, type Document, type Node } from "@layouthero/core";
import { MockProvider, createDefaultMockConfig } from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import { buildDefaultTools, buildInspectTool, createMcpServer } from "./index";

const layer = (id: string, kind: Node["kind"], parent: string | null, more: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...more,
});

function setup() {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
      pages: [{
        id: parseId("p"), name: "P", ordered_root_ids: [parseId("one")],
        nodes: [
          layer("one", "instance", null, { component_ref: parseId("card"), children: [parseId("buy"), parseId("secret")] }),
          layer("buy", "rect", "one"),
          layer("secret", "text", "one", { visible: false, text: { characters: "x", font_id: "inter-regular-4.0", font_size: 14 } }),
        ],
      }],
      active_branch: null, revision: 1,
    },
    tokens: [],
    components: [{
      id: parseId("card"), name: "Card", root_node_id: parseId("root"), overrides_whitelist: [],
      nodes: [layer("root", "frame", null, { children: [parseId("host")] }), layer("host", "frame", "root")],
      slots: [{ id: "actions", name: "Actions", node_id: parseId("host"), allowed_kinds: ["rect"], description: "Buttons of the card", max: 1 }],
    }],
  };
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const server = createMcpServer({ transport: "stdio" });
  for (const tool of buildDefaultTools(store, new MockProvider(createDefaultMockConfig()), new ProposalEngine())) server.registerTool(tool);
  server.registerTool(buildInspectTool(store));
  const call = async (name: string, args: Record<string, unknown>) => {
    const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
    const response = JSON.parse(raw!) as { result?: { content: { text: string }[] }; error?: { message: string } };
    return response.error?.message ?? response.result!.content[0]!.text;
  };
  return { store, call };
}

function setupPrivate() {
  const document: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"), title: "T",
      created_at: "2026-12-25T00:00:00Z", updated_at: "2026-12-25T00:00:00Z",
      pages: [{
        id: parseId("p"), name: "P", ordered_root_ids: [parseId("one")],
        nodes: [
          layer("one", "instance", null, { component_ref: parseId("card"), children: [parseId("buy"), parseId("SECRET-content")] }),
          layer("buy", "rect", "one"),
          layer("SECRET-content", "text", "one", { semantic_role: "private", text: { characters: "x", font_id: "inter-regular-4.0", font_size: 14 } }),
        ],
      }],
      active_branch: null, revision: 1,
    },
    tokens: [],
    components: [
      {
        id: parseId("card"), name: "Card", root_node_id: parseId("root"), overrides_whitelist: [],
        nodes: [layer("root", "frame", null, { children: [parseId("host")] }), layer("host", "frame", "root", { semantic_role: "private" })],
        slots: [{ id: "actions", name: "SECRET Actions", node_id: parseId("host"), allowed_kinds: ["rect"], description: "SECRET description", allowed_components: [parseId("SECRET-comp")], preferred: [parseId("SECRET-comp")] }],
      },
      { id: parseId("SECRET-comp"), name: "SECRET-comp", root_node_id: parseId("SECRET-root"), overrides_whitelist: [], nodes: [layer("SECRET-root", "frame", null, { semantic_role: "private" })] },
    ],
  };
  const store = new DocumentStore({ document, defaultActor: createOwnerActor("owner-1") });
  const server = createMcpServer({ transport: "stdio" });
  for (const tool of buildDefaultTools(store, new MockProvider(createDefaultMockConfig()), new ProposalEngine())) server.registerTool(tool);
  server.registerTool(buildInspectTool(store));
  const call = async (name: string, args: Record<string, unknown>) => {
    const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
    const response = JSON.parse(raw!) as { result?: { content: { text: string }[] }; error?: { message: string } };
    return response.error?.message ?? response.result!.content[0]!.text;
  };
  return { store, call };
}

describe("slots over MCP", () => {
  it("lists the slots of a component and what an instance holds, counting what is hidden", async () => {
    const answer = await setup().call("inspect", {});
    const summary = JSON.parse(answer) as { components: Array<{ slots: unknown }>; pages: Array<{ nodes: Array<{ id: string; slots?: unknown }> }> };
    expect(summary.components[0]!.slots).toEqual([{ name: "Actions", id: "actions", description: "Buttons of the card", allowed_kinds: ["rect"], max: 1 }]);
    expect(summary.pages[0]!.nodes.find((node) => node.id === "one")!.slots).toEqual([
      { slot: "Actions", id: "actions", content: ["buy"], hidden: 1, marks: { over: 1 } },
    ]);
  });

  it("says nothing of a private slot, its content or a private component it lists", async () => {
    const answer = await setupPrivate().call("inspect", {});
    expect(answer).not.toContain("SECRET");
    const summary = JSON.parse(answer) as { components: Array<{ slots?: unknown }>; pages: Array<{ nodes: Array<{ id: string; slots?: unknown }> }> };
    expect(summary.components[0]!.slots).toBeUndefined();
    expect(summary.pages[0]!.nodes.find((node) => node.id === "one")!.slots).toBeUndefined();
  });

  it("refuses what a slot does not take, and a change that would take content away unasked", async () => {
    const { call, store } = setup();
    const add = [{ kind: "CreateNode", node: layer("more", "rect", "one"), page_id: parseId("p") }];
    expect(await call("propose", { operations: add })).toContain("slot 'Actions' of 'Card' holds at most 1; it has 'buy' and 1 hidden layer");
    const remove = [{ kind: "UpdateComponent", id: parseId("card"), patch: { slots: [] } }];
    const refusal = await call("propose", { operations: remove });
    expect(refusal).toContain("'one' loses 'buy' and 1 hidden layer in slot 'Actions'");
    expect(refusal).not.toContain("secret");
    expect(store.getRevision()).toBe(1);
  });
});
