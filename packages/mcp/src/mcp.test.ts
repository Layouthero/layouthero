import { describe, it, expect } from "vitest";
import {
  DocumentStore,
  type Document,
  type Node,
  type Page,
  parseId,
  FORMAT_VERSION,
  createOwnerActor,
} from "@layouthero/core";
import { MockProvider, createDefaultMockConfig } from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import { createMcpServer, buildDefaultTools, type McpServer } from "./index";

function makeRect(idValue: string): Node {
  return {
    id: parseId(idValue),
    kind: "rect",
    name: `rect-${idValue}`,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [100, 100],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function makePage(idValue: string, nodes: Node[], orderedRootIds: string[]): Page {
  return {
    id: parseId(idValue),
    name: `page-${idValue}`,
    nodes,
    ordered_root_ids: orderedRootIds.map((v) => parseId(v)),
  };
}

function makeDocument(): Document {
  const page = makePage("page-1", [makeRect("n-1")], ["n-1"]);
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "Test",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages: [page],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function makeStore(): DocumentStore {
  return new DocumentStore({ document: makeDocument(), defaultActor: createOwnerActor("owner-1") });
}

async function call(server: McpServer, method: string, params?: Record<string, unknown>): Promise<any> {
  const raw = JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) });
  const resp = await server.handleRequest(raw);
  const parsed = resp ? JSON.parse(resp) : null;
  return parsed;
}

describe("MCP server", () => {
  it("initialize returns capabilities", async () => {
    const server = createMcpServer({ transport: "stdio" });
    const parsed = await call(server, "initialize");
    expect(parsed.result.protocolVersion).toBe("2024-11-05");
    expect(parsed.result.serverInfo.name).toBe("layouthero");
  });

  it("tools/list returns read/propose/apply/render", async () => {
    const store = makeStore();
    const provider = new MockProvider(createDefaultMockConfig());
    const engine = new ProposalEngine();
    const server = createMcpServer({ transport: "stdio" });
    for (const t of buildDefaultTools(store, provider, engine)) server.registerTool(t);
    const parsed = await call(server, "tools/list");
    const names = parsed.result.tools.map((t: any) => t.name);
    expect(names).toContain("read");
    expect(names).toContain("propose");
    expect(names).toContain("apply");
    expect(names).toContain("render");
  });

  it("tools/call read returns revision", async () => {
    const store = makeStore();
    const provider = new MockProvider(createDefaultMockConfig());
    const engine = new ProposalEngine();
    const server = createMcpServer({ transport: "stdio" });
    for (const t of buildDefaultTools(store, provider, engine)) server.registerTool(t);
    const parsed = await call(server, "tools/call", { name: "read", arguments: {} });
    expect(parsed.result.content[0].text).toContain("1");
  });

  it("tools/call propose creates proposal", async () => {
    const store = makeStore();
    const provider = new MockProvider(createDefaultMockConfig());
    const engine = new ProposalEngine();
    const server = createMcpServer({ transport: "stdio" });
    for (const t of buildDefaultTools(store, provider, engine)) server.registerTool(t);
    const op = { kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 1, g: 2, b: 3, a: 1 } };
    const parsed = await call(server, "tools/call", {
      name: "propose",
      arguments: { operations: [op], brief: "Set style" },
    });
    const body = JSON.parse(parsed.result.content[0].text);
    expect(body.proposal_id).toBeDefined();
    expect(body.base_revision).toBe(1);
    expect(body.status).toBe("draft");
  });

  it("tools/call apply applies proposal and bumps revision", async () => {
    const store = makeStore();
    const provider = new MockProvider(createDefaultMockConfig());
    const engine = new ProposalEngine();
    const server = createMcpServer({ transport: "stdio" });
    for (const t of buildDefaultTools(store, provider, engine)) server.registerTool(t);
    const op = { kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 1, g: 2, b: 3, a: 1 } };
    const p = await call(server, "tools/call", {
      name: "propose",
      arguments: { operations: [op], brief: "Set style" },
    });
    const proposalId = JSON.parse(p.result.content[0].text).proposal_id;
    const applied = await call(server, "tools/call", {
      name: "apply",
      arguments: { proposal_id: proposalId, actor_id: "owner-1" },
    });
    const body = JSON.parse(applied.result.content[0].text);
    expect(body.revision).toBe(2);
    expect(store.getRevision()).toBe(2);
  });

  it("unknown tool returns error", async () => {
    const server = createMcpServer({ transport: "stdio" });
    const parsed = await call(server, "tools/call", { name: "nope", arguments: {} });
    expect(parsed.error.code).toBe(-32601);
  });

  it("unknown method returns error", async () => {
    const server = createMcpServer({ transport: "stdio" });
    const parsed = await call(server, "not/a/method");
    expect(parsed.error.code).toBe(-32601);
  });

  it("start/stop and isListening", async () => {
    const server = createMcpServer({ transport: "stdio" });
    await server.start();
    expect(server.isListening()).toBe(true);
    await server.stop();
    expect(server.isListening()).toBe(false);
  });
});
