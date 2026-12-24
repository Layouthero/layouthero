import { describe, it, expect } from "vitest";
import {
  createPermissionManager,
  type PermissionManager,
  ROLE_SCOPES,
  type Role,
} from "./index";

function makeManager(role: Role, actorId = "actor-1"): PermissionManager {
  return createPermissionManager({ actor_id: actorId, actor_kind: role, project_id: { value: "proj-1" } });
}

describe("Permissions — role scopes", () => {
  it("owner has all scopes", () => {
    expect(ROLE_SCOPES.owner).toContain("preview");
    expect(ROLE_SCOPES.owner).toContain("write");
    expect(ROLE_SCOPES.owner).toContain("undo_redo");
    expect(ROLE_SCOPES.owner).toContain("audit_read");
  });

  it("viewer lacks write and undo_redo", () => {
    expect(ROLE_SCOPES.viewer).not.toContain("write");
    expect(ROLE_SCOPES.viewer).not.toContain("undo_redo");
    expect(ROLE_SCOPES.viewer).toContain("preview");
  });

  it("ai_agent has preview and write only", () => {
    expect(ROLE_SCOPES.ai_agent).toContain("preview");
    expect(ROLE_SCOPES.ai_agent).toContain("write");
    expect(ROLE_SCOPES.ai_agent).not.toContain("audit_read");
  });
});

describe("Permissions — can/grant/revoke", () => {
  it("denies scope actor lacks", () => {
    const m = makeManager("viewer");
    const res = m.can("write");
    expect(res.ok).toBe(false);
  });

  it("allows granted scope", () => {
    const m = makeManager("editor");
    m.grant("audit_read", "owner-1");
    const res = m.can("audit_read");
    expect(res.ok).toBe(true);
  });

  it("revoke blocks scope", () => {
    const m = makeManager("editor");
    const g = m.grant("audit_read", "owner-1");
    expect(m.can("audit_read").ok).toBe(true);
    m.revoke(g.id);
    expect(m.can("audit_read").ok).toBe(false);
  });

  it("resource-scoped grant", () => {
    const m = makeManager("editor");
    m.grant("write", "owner-1", { value: "frame-1" });
    expect(m.can("write", { value: "frame-1" }).ok).toBe(true);
    expect(m.can("write", { value: "frame-2" }).ok).toBe(false);
  });
});

describe("Permissions — audit log", () => {
  it("records allowed and denied events", () => {
    const m = makeManager("editor");
    m.can("preview");
    m.can("undo_redo");
    const log = m.getAuditLog();
    expect(log.length).toBe(2);
    expect(log[0].result).toBe("allowed");
    expect(log[1].result).toBe("allowed");
    expect(log[0].actor_id).toBe("actor-1");
  });

  it("audit entry includes actor kind", () => {
    const m = makeManager("mcp_tool");
    m.audit("test_action", "allowed");
    expect(m.getAuditLog()[0].actor_kind).toBe("mcp_tool");
  });
});

describe("Permissions — one-use approval", () => {
  it("create and consume approval", () => {
    const m = makeManager("owner");
    const a = m.createApproval(5, "digest-1");
    expect(a.consumed).toBe(false);
    expect(m.consumeApproval(a.id, "actor-1", 5, "digest-1")).toBe(true);
    expect(m.consumeApproval(a.id, "actor-1", 5, "digest-1")).toBe(false);
  });

  it("rejects wrong actor/revision/digest", () => {
    const m = makeManager("owner");
    const a = m.createApproval(5, "digest-1");
    expect(m.consumeApproval(a.id, "other", 5, "digest-1")).toBe(false);
    expect(m.consumeApproval(a.id, "actor-1", 6, "digest-1")).toBe(false);
    expect(m.consumeApproval(a.id, "actor-1", 5, "digest-2")).toBe(false);
  });
});

describe("Permissions — clear", () => {
  it("clears grants and audit", () => {
    const m = makeManager("editor");
    m.grant("write", "owner-1");
    m.audit("x", "allowed");
    expect(m.listGrants().length).toBe(1);
    expect(m.getAuditLog().length).toBe(2); // grant audits itself + explicit audit
    m.clear();
    expect(m.listGrants().length).toBe(0);
    expect(m.getAuditLog().length).toBe(0);
  });
});
