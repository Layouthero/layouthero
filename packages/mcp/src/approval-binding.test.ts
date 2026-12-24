// M3-06.01: allow once in project A. A repeat, another project and a revoked approval are refused,
// and the log records each decision without any project content.
import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, canonicalJson, createOwnerActor, parseId, type Document } from "@layouthero/core";
import { createPermissionManager, type PermissionManager } from "@layouthero/permissions";
import { ProposalEngine } from "@layouthero/proposal";
import { buildDefaultTools, createMcpServer } from "./index";

const SECRET = "Confidential headline";

const doc = (project: string): Document => ({
  manifest: {
    format_version: FORMAT_VERSION, document_id: parseId(`doc-${project}`), project_id: parseId(project), title: "t",
    created_at: "0", updated_at: "0", active_branch: null, revision: 1,
    pages: [{
      id: parseId("page-1"), name: "P", ordered_root_ids: [parseId("frame-1")],
      nodes: [{
        id: parseId("frame-1"), kind: "frame", name: "F", parent_id: null, children: [], visible: true, locked: false,
        geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
        min: [0, 0], max: [10000, 10000], paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
      }],
    }],
  },
  tokens: [],
  components: [],
});

async function host(project: string, permissions: PermissionManager) {
  const store = new DocumentStore({ document: doc(project), defaultActor: createOwnerActor("owner-1") });
  const engine = new ProposalEngine();
  const server = createMcpServer({ transport: "stdio", actorId: "agent", actorKind: "mcp_tool" });
  for (const tool of buildDefaultTools(store, null, engine, { approval: { permissions } })) server.registerTool(tool);
  await server.start();
  const call = async (name: string, args: Record<string, unknown>) => {
    const raw = await server.handleRequest(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
    return raw!;
  };
  const propose = async () => {
    await call("propose", { operations: [{ kind: "UpdateNode", id: parseId("frame-1"), patch: { name: SECRET } }] });
    return engine.listProposals().find((proposal) => proposal.status === "draft")!;
  };
  return { store, call, propose };
}

describe("approval bound to tool, project and operation", () => {
  it("works once in its project and is refused elsewhere, again and after revocation", async () => {
    const permissions = createPermissionManager({ actor_id: "agent", actor_kind: "owner" });
    const a = await host("project-a", permissions);
    const b = await host("project-b", permissions);
    const inA = await a.propose();
    const inB = await b.propose();
    const allow = (operations: unknown) =>
      permissions.createApproval(1, canonicalJson(operations), { project_id: "project-a", tool: "apply" });
    const approval = allow(inA.operations);

    // Same operations, revision and actor, but the other project.
    expect(await b.call("apply", { proposal_id: inB.id, actor_id: "agent", approval_id: approval.id })).toContain("project mismatch");
    expect(b.store.getRevision()).toBe(1);

    expect(await a.call("apply", { proposal_id: inA.id, actor_id: "agent", approval_id: approval.id })).not.toContain("error");
    expect(a.store.getRevision()).toBe(2);
    expect(permissions.consumeApproval(approval.id, "agent", 1, canonicalJson(inA.operations), undefined, { project_id: "project-a", tool: "apply" })).toBe(false);

    const again = await host("project-a", permissions);
    const proposal = await again.propose();
    const withdrawn = allow(proposal.operations);
    expect(permissions.revokeApproval(withdrawn.id)).toBe(true);
    expect(await again.call("apply", { proposal_id: proposal.id, actor_id: "agent", approval_id: withdrawn.id })).toContain("approval revoked");
    expect(again.store.getRevision()).toBe(1);

    const other = allow(proposal.operations);
    expect(permissions.consumeApproval(other.id, "agent", 1, canonicalJson(proposal.operations), undefined, { project_id: "project-a", tool: "undo" })).toBe(false);

    const log = permissions.getAuditLog();
    expect(log.map((entry) => entry.reason)).toEqual(expect.arrayContaining(["project mismatch", "approval consumed", "approval already consumed", "approval revoked", "tool mismatch"]));
    expect(JSON.stringify(log)).not.toContain(SECRET);
    expect(JSON.stringify(log)).not.toContain("UpdateNode");
  });
});
