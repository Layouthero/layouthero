// C3-05 gate tests — real MCP tool loop, versioned typed tools, permissions,
// apply-once/reject/undo, and line-framed stdio transport.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  canonicalJson,
  createOwnerActor,
  parseId,
  type Document,
  type Operation,
} from "@layouthero/core";
import { MockProvider, createDefaultMockConfig } from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import { createPermissionManager } from "@layouthero/permissions";
import { buildDefaultTools, createMcpServer, serveStdio } from "@layouthero/mcp";
import { McpClientImpl } from "@layouthero/mcp-client";

function makeStore(): DocumentStore {
  const page = {
    id: parseId("page-1"),
    name: "page-1",
    nodes: [
      {
        id: parseId("n-1"),
        kind: "rect",
        name: "n-1",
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
      },
    ],
    ordered_root_ids: [parseId("n-1")],
  };
  const doc = {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "C3-05",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [page],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  } as unknown as Document;
  return new DocumentStore({ document: doc, defaultActor: createOwnerActor("owner-1") });
}

async function setup(actorKind: "owner" | "mcp_tool" | "viewer" = "owner") {
  const store = makeStore();
  const provider = new MockProvider(createDefaultMockConfig());
  const engine = new ProposalEngine();
  const permissions =
    actorKind === "owner"
      ? undefined
      : createPermissionManager({ actor_id: "actor-1", actor_kind: actorKind });
  const server = createMcpServer({
    transport: "stdio",
    actorId: actorKind === "owner" ? "owner-1" : "actor-1",
    actorKind,
    ...(permissions ? { permissions } : {}),
  });
  for (const tool of buildDefaultTools(store, provider, engine)) server.registerTool(tool);
  const client = new McpClientImpl({ transport: "stdio" });
  client.bindServer(server);
  await client.connect();
  return { store, engine, server, client };
}

function body(res: unknown): any {
  const content = (res as { content: Array<{ text: string }> }).content;
  return JSON.parse(content[0]!.text);
}

const OP: Operation = {
  kind: "SetStyle",
  id: parseId("n-1"),
  paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 },
};

describe("C3-05 MCP tool loop gate", () => {
  it("lists versioned typed read/write tools with scopes", async () => {
    const { client } = await setup("owner");
    const tools = await client.listTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool as any]));
    for (const name of ["read", "propose", "apply", "reject", "undo", "render"]) {
      expect(byName.has(name), name).toBe(true);
      expect(byName.get(name).version).toBe("1.0.0");
      expect(byName.get(name).inputSchema.type).toBe("object");
      expect(typeof byName.get(name).requiredScope).toBe("string");
    }
    expect(byName.get("read").requiredScope).toBe("preview");
    expect(byName.get("apply").requiredScope).toBe("write");
    expect(byName.get("undo").requiredScope).toBe("undo_redo");
    client.close();
  });

  it("one scoped command: propose -> reject no change; propose -> apply once -> replay denied -> undo restores", async () => {
    const { store, client } = await setup("owner");
    const beforeHash = canonicalJson(store.getDocument());

    // Reject path: no document change.
    const pReject = body(await client.callTool("propose", { operations: [OP], brief: "reject me" }));
    expect(pReject.status).toBe("draft");
    expect(store.getRevision()).toBe(1);
    const rejected = body(await client.callTool("reject", { proposal_id: pReject.proposal_id }));
    expect(rejected.status).toBe("rejected");
    expect(store.getRevision()).toBe(1);
    expect(canonicalJson(store.getDocument())).toBe(beforeHash);
    await expect(client.callTool("apply", { proposal_id: pReject.proposal_id, actor_id: "owner-1" })).rejects.toThrow(
      /PROPOSAL_NOT_DRAFT/,
    );
    expect(store.getRevision()).toBe(1);

    // Apply-once path.
    const pApply = body(await client.callTool("propose", { operations: [OP], brief: "apply once" }));
    expect(pApply.diff.affected_frame_ids.map((id: { value: string }) => id.value)).toEqual(["n-1"]);
    expect(store.getRevision()).toBe(1);
    const applied = body(await client.callTool("apply", { proposal_id: pApply.proposal_id, actor_id: "owner-1" }));
    expect(applied.revision).toBe(2);
    expect(applied.status).toBe("applied");
    expect(store.getRevision()).toBe(2);
    const appliedHash = canonicalJson(store.getDocument());

    // Replay denied, no new revision.
    await expect(client.callTool("apply", { proposal_id: pApply.proposal_id, actor_id: "owner-1" })).rejects.toThrow(
      /PROPOSAL_ALREADY_APPLIED/,
    );
    expect(store.getRevision()).toBe(2);
    expect(canonicalJson(store.getDocument())).toBe(appliedHash);

    // Undo through MCP restores content in a new revision.
    const undone = body(await client.callTool("undo", { proposal_id: pApply.proposal_id }));
    expect(undone.revision).toBe(3);
    expect(store.getRevision()).toBe(3);
    const restored = store.getDocument().manifest.pages[0]!.nodes[0]!;
    expect(restored.paint).toEqual({ kind: "none" });
    client.close();
  });

  it("enforces tool scopes: viewer cannot write, mcp_tool cannot undo", async () => {
    const viewer = await setup("viewer");
    const p = body(await viewer.client.callTool("propose", { operations: [OP], brief: "viewer" }));
    await expect(
      viewer.client.callTool("apply", { proposal_id: p.proposal_id, actor_id: "viewer-1" }),
    ).rejects.toThrow(/Permission denied/);
    expect(viewer.store.getRevision()).toBe(1);
    viewer.client.close();

    const tool = await setup("mcp_tool");
    const p2 = body(await tool.client.callTool("propose", { operations: [OP], brief: "tool" }));
    const applied = body(await tool.client.callTool("apply", { proposal_id: p2.proposal_id, actor_id: "owner-1" }));
    expect(applied.revision).toBe(2);
    await expect(tool.client.callTool("undo", { proposal_id: p2.proposal_id })).rejects.toThrow(
      /Permission denied/,
    );
    expect(tool.store.getRevision()).toBe(2);
    tool.client.close();
  });

  it("serves line-framed stdio JSON-RPC loop and stops at EOF", async () => {
    const { server } = await setup("owner");
    const lines = [
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
      JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "read", arguments: {} } }),
    ];
    async function* input() {
      for (const line of lines) yield line;
    }
    const outputs: string[] = [];
    await serveStdio(server, { lines: input(), writeLine: (line) => outputs.push(line) });
    expect(outputs).toHaveLength(3);
    const parsed = outputs.map((line) => JSON.parse(line));
    expect(parsed[0].result.serverInfo.name).toBe("layouthero");
    expect(parsed[1].result.tools.map((t: any) => t.name)).toContain("undo");
    expect(parsed[2].result.content[0].text).toContain('"revision":1');
    expect(server.isListening()).toBe(false);
  });
});
