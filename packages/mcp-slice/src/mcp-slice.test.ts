import { describe, it, expect } from "vitest";
import {
  DocumentStore,
  parseId,
  FORMAT_VERSION,
  createOwnerActor,
  createViewerActor,
  type Document,
  type Operation,
} from "@layouthero/core";
import { MockProvider, createDefaultMockConfig } from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import { createMcpServer, buildDefaultTools } from "@layouthero/mcp";
import { McpClientImpl } from "@layouthero/mcp-client";

function makeStore(revision = 1): DocumentStore {
  const page = {
    id: parseId("page-1"),
    name: "page-1",
    nodes: [{
      id: parseId("n-1"), kind: "rect", name: "n-1", parent_id: null, children: [],
      visible: true, locked: false,
      geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [100, 100],
      paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    }],
    ordered_root_ids: [parseId("n-1")],
  };
  const doc: Document = {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"),
      title: "T", created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
      pages: [page], active_branch: null, revision,
    },
    tokens: [], components: [],
  } as unknown as Document;
  return new DocumentStore({ document: doc, defaultActor: createOwnerActor("owner-1") });
}

async function mcpClientWithTools(store: DocumentStore) {
  const provider = new MockProvider(createDefaultMockConfig());
  const engine = new ProposalEngine();
  const server = createMcpServer({ transport: "stdio" });
  for (const t of buildDefaultTools(store, provider, engine)) server.registerTool(t);
  const client = new McpClientImpl({ transport: "stdio" });
  client.bindServer(server);
  await client.connect();
  return { client, engine, server };
}

describe("M3-09 AI+MCP vertical slice", () => {
  it("external agent proposes without mutating, user applies and undoes", async () => {
    const store = makeStore(1);
    const { client, engine } = await mcpClientWithTools(store);

    // Agent proposes a style change (no document mutation)
    const proposeRes = (await client.callTool("propose", {
      operations: [{ kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 1, g: 2, b: 3, a: 1 } }] as Operation[],
      brief: "Set rect style",
    })) as { content: Array<{ text: string }> };
    const body = JSON.parse(proposeRes.content[0].text);
    expect(body.status).toBe("draft");
    expect(body.base_revision).toBe(1);
    // document NOT mutated by propose
    expect(store.getRevision()).toBe(1);
    const node = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "n-1");
    expect(node!.paint).toEqual({ kind: "none" });

    const proposalId = body.proposal_id;

    // User (owner) applies the proposal
    const applyRes = (await client.callTool("apply", { proposal_id: proposalId, actor_id: "owner-1" })) as { content: Array<{ text: string }> };
    const applyBody = JSON.parse(applyRes.content[0].text);
    expect(applyBody.revision).toBe(2);
    expect(store.getRevision()).toBe(2);
    const node2 = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "n-1");
    expect(node2!.paint).toEqual({ kind: "solid", r: 1, g: 2, b: 3, a: 1 });
    expect(engine.getProposal(proposalId)?.status).toBe("applied");

    // User undoes the applied proposal
    const undone = engine.undoProposal(store, proposalId);
    expect(undone.ok).toBe(true);
    if (undone.ok) expect(undone.value.revision).toBe(3);
    expect(store.getRevision()).toBe(3);
    expect(engine.getProposal(proposalId)?.status).toBe("superseded");
    // document back to none paint after undo
    const node3 = store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "n-1");
    expect(node3!.paint).toEqual({ kind: "none" });

    client.close();
  });

  it("denied operations fail safely (viewer cannot apply)", async () => {
    const store = new DocumentStore({
      document: makeStore(1).getDocument(),
      defaultActor: createViewerActor("viewer-1"),
    });
    const op: Operation[] = [{ kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 1, g: 2, b: 3, a: 1 } }];
    const res = store.applyBatch({ expected_revision: 1, operations: op, actor: createViewerActor("viewer-1") });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("FORBIDDEN");
    expect(store.getRevision()).toBe(1);
  });

  it("read tool works via MCP", async () => {
    const store = makeStore(1);
    const { client } = await mcpClientWithTools(store);
    const res = await client.callTool("read", {});
    expect(JSON.stringify(res)).toContain("1");
    client.close();
  });
});
