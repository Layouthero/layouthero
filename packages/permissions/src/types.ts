// Permissions and audit — M3-06.
// Per-tool and project scopes, one-use approval, revocation, audit log.
// No secrets are ever logged.
import type { Id } from "@layouthero/core";

export type PermissionScope = "preview" | "write" | "undo_redo" | "audit_read";

export type Role = "owner" | "editor" | "viewer" | "ai_agent" | "mcp_tool" | "plugin";

export const ROLE_SCOPES: Record<Role, PermissionScope[]> = {
  owner: ["preview", "write", "undo_redo", "audit_read"],
  editor: ["preview", "write", "undo_redo", "audit_read"],
  viewer: ["preview", "audit_read"],
  ai_agent: ["preview", "write"],
  mcp_tool: ["preview", "write"],
  plugin: ["preview"],
};

export type PermissionDecision = { ok: true } | { ok: false; reason: string };

export interface PermissionGrant {
  id: string;
  actor_id: string;
  scope: PermissionScope;
  resource_id?: Id;
  granted_by: string;
  granted_at: string;
  revoked: boolean;
  revoked_at?: string;
  revoke_reason?: string;
}

export interface AuditEntry {
  id: string;
  actor_id: string;
  actor_kind: Role;
  action: string;
  resource_id?: Id;
  result: "allowed" | "denied";
  reason?: string;
  timestamp: string;
  metadata?: Record<string, unknown>;
}

export interface OneUseApproval {
  id: string;
  actor_id: string;
  expected_revision: number;
  operations_digest: string;
  single_use: boolean;
  consumed: boolean;
  created_at: string;
  consumed_at?: string;
  expires_at?: string;
  issued_by?: string;
  /** When set, the approval only covers this project and this tool (M3-06.01). */
  project_id?: string;
  tool?: string;
  revoked_at?: string;
}

/** What the caller is about to do; matched against the approval's binding. */
export interface ApprovalUse {
  project_id?: string;
  tool?: string;
}

export interface OneUseApprovalOptions {
  /** Relative expiry from creation; when set, `expires_at` is recorded. */
  ttl_ms?: number;
  issued_by?: string;
  /** Clock override (ISO string) for deterministic expiry checks. */
  now?: string;
  project_id?: string;
  tool?: string;
}

export interface PermissionManagerOptions {
  actor_id: string;
  actor_kind: Role;
  project_id?: Id;
}

export interface PermissionManager {
  can(scope: PermissionScope, resource_id?: Id): PermissionDecision;
  grant(scope: PermissionScope, granted_by: string, resource_id?: Id): PermissionGrant;
  revoke(grant_id: string, reason?: string): boolean;
  listGrants(): PermissionGrant[];
  audit(action: string, result: "allowed" | "denied", resource_id?: Id, reason?: string, metadata?: Record<string, unknown>): AuditEntry;
  getAuditLog(): AuditEntry[];
  createApproval(
    expected_revision: number,
    operations_digest: string,
    options?: OneUseApprovalOptions,
  ): OneUseApproval;
  consumeApproval(
    approval_id: string,
    actor_id: string,
    expected_revision: number,
    operations_digest: string,
    now?: string,
    use?: ApprovalUse,
  ): boolean;
  /** Withdraw an approval that has not been used yet. False when unknown, used or already revoked. */
  revokeApproval(approval_id: string): boolean;
  clear(): void;
}
