import { describe, it, expect } from "vitest";
import {
  DocumentStore,
  type Document,
  type Node,
  parseId,
  FORMAT_VERSION,
  createOwnerActor,
  canonicalJson,
} from "@layouthero/core";
import { MockProvider, createDefaultMockConfig } from "@layouthero/provider";
import { ProposalEngine } from "@layouthero/proposal";
import { createPermissionManager } from "@layouthero/permissions";
import { createMcpServer, buildDefaultTools, type McpServer } from "./index";

function rect(id: string): Node {
  return {
    id: parseId(id), kind: "rect", name: id, parent_id: null, children: [], visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [100, 100], paint: { kind: "none" },
    asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
  } as Node;
}

function doc(): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc-1"), project_id: parseId("proj-1"),
      title: "T", created_at: "2026-12-17T00:00:00Z", updated_at: "2026-12-17T00:00:00Z",
      pages: [{ id: parseId("page-1"), name: "p", nodes: [rect("n-1")], ordered_root_ids: [parseId("n-1")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

async function call(server: McpServer, name: string, args: Record<string, unknown>) {
  const raw = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  return JSON.parse((await server.handleRequest(raw))!);
}

const op = { kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 1, g: 2, b: 3, a: 1 } };

function setup(opts: Parameters<typeof buildDefaultTools>[3] = {}, actorKind = "mcp_tool") {
  const store = new DocumentStore({ document: doc(), defaultActor: createOwnerActor("owner-1") });
  const engine = new ProposalEngine();
  const server = createMcpServer({ transport: "stdio", actorKind });
  for (const t of buildDefaultTools(store, new MockProvider(createDefaultMockConfig()), engine, opts)) server.registerTool(t);
  return { store, server };
}

describe("D23: propose validates external operations (AI06)", () => {
  it("rejects whole batch when one op has an oversized string", async () => {
    const { server, store } = setup();
    const bad = { kind: "RenamePage", id: parseId("page-1"), name: "x".repeat(5000) };
    const r = await call(server, "propose", { operations: [op, bad] });
    expect(r.error).toBeDefined();
    expect(r.error.message).toMatch(/OPERATION_BATCH_REJECTED/);
    expect(store.getRevision()).toBe(1);
  });
  it("rejects non-object ops and unknown kinds", async () => {
    const { server } = setup();
    const r = await call(server, "propose", { operations: [op, { kind: "NopeKind" }] });
    expect(r.error?.message).toMatch(/OPERATION_BATCH_REJECTED/);
    const r2 = await call(server, "propose", { operations: "nope" });
    expect(r2.error).toBeDefined();
  });
  it("rejects whole batch when an op targets a foreign document", async () => {
    const { server, store } = setup();
    const foreign = { ...op, document_id: "other-doc" };
    const r = await call(server, "propose", { operations: [op, foreign] });
    expect(r.error?.message).toMatch(/OPERATION_BATCH_REJECTED/);
    expect(store.getRevision()).toBe(1);
  });
  it("still accepts a valid batch", async () => {
    const { server } = setup();
    const r = await call(server, "propose", { operations: [op] });
    expect(r.error).toBeUndefined();
  });
});

describe("D01: approval gate, role, persistence hook", () => {
  it("mcp_tool role cannot undo", async () => {
    const { server } = setup();
    const p = JSON.parse((await call(server, "propose", { operations: [op] })).result.content[0].text);
    const u = await call(server, "undo", { proposal_id: p.proposal_id });
    expect(u.error.code).toBe(-32001);
  });
  it("ignores client-supplied actor_id for the applying actor", async () => {
    const applied: string[] = [];
    const { server } = setup({ onApplied: (info) => { applied.push(info.actor_id); } });
    const p = JSON.parse((await call(server, "propose", { operations: [op] })).result.content[0].text);
    await call(server, "apply", { proposal_id: p.proposal_id, actor_id: "owner-1" });
    expect(applied).toEqual(["mcp-client"]);
  });
  it("calls onApplied after a successful apply with the store", async () => {
    let seen = -1;
    const { server } = setup({ onApplied: (info) => { seen = info.store.getRevision(); } });
    const p = JSON.parse((await call(server, "propose", { operations: [op] })).result.content[0].text);
    await call(server, "apply", { proposal_id: p.proposal_id, actor_id: "x" });
    expect(seen).toBe(2);
  });
  it("persist failure surfaces as error", async () => {
    const { server } = setup({ onApplied: () => { throw new Error("disk full"); } });
    const p = JSON.parse((await call(server, "propose", { operations: [op] })).result.content[0].text);
    const r = await call(server, "apply", { proposal_id: p.proposal_id, actor_id: "x" });
    expect(r.error.message).toMatch(/disk full/);
  });
  it("a refusal before the commit leaves the store and the proposal as they were", async () => {
    let refuse = true;
    const seen: number[] = [];
    const { server, store } = setup({ beforeCommit: (next) => { seen.push(next.manifest.revision, store.getRevision()); if (refuse) throw new Error("not now"); } });
    const before = store.getSnapshot();
    const p = JSON.parse((await call(server, "propose", { operations: [op] })).result.content[0].text);
    expect((await call(server, "apply", { proposal_id: p.proposal_id, actor_id: "x" })).error.message).toMatch(/not now/);
    expect(store.getSnapshot()).toBe(before);
    expect(store.exportHistory().past).toEqual([]);
    refuse = false;
    expect((await call(server, "apply", { proposal_id: p.proposal_id, actor_id: "x" })).error).toBeUndefined();
    expect(store.getRevision()).toBe(2);
    expect(seen).toEqual([2, 1, 2, 1]);
  });
  it("approval gate blocks apply without approval_id and allows with host approval", async () => {
    const host = createPermissionManager({ actor_id: "mcp-client", actor_kind: "owner" });
    const { server, store } = setup({ approval: { permissions: host } });
    const p = JSON.parse((await call(server, "propose", { operations: [op] })).result.content[0].text);
    const denied = await call(server, "apply", { proposal_id: p.proposal_id, actor_id: "x" });
    expect(denied.error.message).toMatch(/APPROVAL_REQUIRED/);
    expect(store.getRevision()).toBe(1);
    const a = host.createApproval(1, p.operations_digest);
    const ok = await call(server, "apply", { proposal_id: p.proposal_id, actor_id: "x", approval_id: a.id });
    expect(ok.error).toBeUndefined();
    expect(store.getRevision()).toBe(2);
  });
  it("canonicalJson import sanity", () => { expect(typeof canonicalJson).toBe("function"); });
});
