// Permission manager — M3-06.
import type { Id } from "@layouthero/core";
import type {
  PermissionScope,
  Role,
  PermissionDecision,
  PermissionGrant,
  AuditEntry,
  OneUseApproval,
  OneUseApprovalOptions,
  ApprovalUse,
  PermissionManager,
  PermissionManagerOptions,
} from "./types";
import { ROLE_SCOPES } from "./types";
import { redactAuditMetadata, redactAuditString } from "./adversarial";

function createId(): string {
  return `id-${crypto.randomUUID?.() ?? fallbackId()}`;
}

function fallbackId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/[+/=]/g, "").slice(0, 22);
}

export class PermissionManagerImpl implements PermissionManager {
  private actorId: string;
  private actorKind: Role;
  private grants = new Map<string, PermissionGrant>();
  private auditLog: AuditEntry[] = [];
  private approvals = new Map<string, OneUseApproval>();

  constructor(options: PermissionManagerOptions) {
    this.actorId = options.actor_id;
    this.actorKind = options.actor_kind;
  }

  can(scope: PermissionScope, resource_id?: Id): PermissionDecision {
    const scopes = ROLE_SCOPES[this.actorKind];
    if (!scopes.includes(scope)) {
      this.audit(`permission:${scope}`, "denied", resource_id, `actor '${this.actorId}' lacks scope '${scope}'`);
      return { ok: false, reason: `actor '${this.actorId}' lacks scope '${scope}'` };
    }
    const grant = this.findGrant(scope, resource_id);
    if (grant && grant.revoked) {
      this.audit(`permission:${scope}`, "denied", resource_id, `grant revoked for scope '${scope}'`);
      return { ok: false, reason: `grant revoked for scope '${scope}'` };
    }
    if (resource_id !== undefined && (!grant || grant.revoked)) {
      this.audit(`permission:${scope}`, "denied", resource_id, `no active grant for scope '${scope}'`);
      return { ok: false, reason: `no active grant for scope '${scope}'` };
    }
    this.audit(`permission:${scope}`, "allowed", resource_id);
    return { ok: true };
  }

  grant(scope: PermissionScope, granted_by: string, resource_id?: Id): PermissionGrant {
    const id = createId();
    const now = new Date().toISOString();
    const g: PermissionGrant = {
      id,
      actor_id: this.actorId,
      scope,
      resource_id,
      granted_by,
      granted_at: now,
      revoked: false,
    };
    this.grants.set(id, g);
    this.audit(`grant:${scope}`, "allowed", resource_id, `granted by ${granted_by}`);
    return g;
  }

  revoke(grant_id: string, reason?: string): boolean {
    const g = this.grants.get(grant_id);
    if (!g) return false;
    g.revoked = true;
    g.revoked_at = new Date().toISOString();
    g.revoke_reason = reason;
    this.audit(`revoke:${g.scope}`, "allowed", g.resource_id, reason);
    return true;
  }

  listGrants(): PermissionGrant[] {
    return Array.from(this.grants.values());
  }

  audit(
    action: string,
    result: "allowed" | "denied",
    resource_id?: Id,
    reason?: string,
    metadata?: Record<string, unknown>
  ): AuditEntry {
    const entry: AuditEntry = {
      id: createId(),
      actor_id: this.actorId,
      actor_kind: this.actorKind,
      action,
      resource_id,
      result,
      reason: reason !== undefined ? redactAuditString(reason) : undefined,
      timestamp: new Date().toISOString(),
      ...(metadata ? { metadata: redactAuditMetadata(metadata) } : {}),
    };
    this.auditLog.push(entry);
    return entry;
  }

  getAuditLog(): AuditEntry[] {
    return [...this.auditLog];
  }

  createApproval(
    expected_revision: number,
    operations_digest: string,
    options?: OneUseApprovalOptions,
  ): OneUseApproval {
    const id = createId();
    const baseDate = options?.now ? new Date(options.now) : new Date();
    const now = baseDate.toISOString();
    const approval: OneUseApproval = {
      id,
      actor_id: this.actorId,
      expected_revision,
      operations_digest,
      single_use: true,
      consumed: false,
      created_at: now,
      ...(options?.issued_by ? { issued_by: options.issued_by } : {}),
      ...(options?.ttl_ms !== undefined
        ? { expires_at: new Date(baseDate.getTime() + options.ttl_ms).toISOString() }
        : {}),
      ...(options?.project_id !== undefined ? { project_id: options.project_id } : {}),
      ...(options?.tool !== undefined ? { tool: options.tool } : {}),
    };
    this.approvals.set(id, approval);
    // Ids only: the digest is the operations themselves and never enters the log.
    this.audit(`create_approval`, "allowed", approval.project_id ? { value: approval.project_id } : undefined, `approval ${id} created`, approval.tool ? { tool: approval.tool } : undefined);
    return approval;
  }

  consumeApproval(
    approval_id: string,
    actor_id: string,
    expected_revision: number,
    operations_digest: string,
    now?: string,
    use?: ApprovalUse,
  ): boolean {
    const a = this.approvals.get(approval_id);
    if (!a) {
      this.audit(`consume_approval:${approval_id}`, "denied", undefined, "approval not found");
      return false;
    }
    const resource = use?.project_id !== undefined ? { value: use.project_id } : undefined;
    const meta = use?.tool !== undefined ? { tool: use.tool } : undefined;
    const deny = (reason: string): false => {
      this.audit(`consume_approval:${approval_id}`, "denied", resource, reason, meta);
      return false;
    };
    if (a.revoked_at !== undefined) return deny("approval revoked");
    if (a.project_id !== undefined && a.project_id !== use?.project_id) return deny("project mismatch");
    if (a.tool !== undefined && a.tool !== use?.tool) return deny("tool mismatch");
    if (a.consumed) {
      this.audit(`consume_approval:${approval_id}`, "denied", undefined, "approval already consumed");
      return false;
    }
    const nowMs = now ? new Date(now).getTime() : Date.now();
    if (a.expires_at !== undefined && nowMs >= new Date(a.expires_at).getTime()) {
      this.audit(`consume_approval:${approval_id}`, "denied", undefined, "approval expired");
      return false;
    }
    if (a.actor_id !== actor_id) {
      this.audit(`consume_approval:${approval_id}`, "denied", undefined, "actor mismatch");
      return false;
    }
    if (a.expected_revision !== expected_revision) {
      this.audit(`consume_approval:${approval_id}`, "denied", undefined, "revision mismatch");
      return false;
    }
    if (a.operations_digest !== operations_digest) {
      this.audit(`consume_approval:${approval_id}`, "denied", undefined, "digest mismatch");
      return false;
    }
    a.consumed = true;
    a.consumed_at = new Date(nowMs).toISOString();
    this.audit(`consume_approval:${approval_id}`, "allowed", resource, "approval consumed", meta);
    return true;
  }

  revokeApproval(approval_id: string): boolean {
    const a = this.approvals.get(approval_id);
    if (!a || a.consumed || a.revoked_at !== undefined) return false;
    a.revoked_at = new Date().toISOString();
    this.audit(`revoke_approval:${approval_id}`, "allowed", a.project_id ? { value: a.project_id } : undefined);
    return true;
  }

  clear(): void {
    this.grants.clear();
    this.auditLog = [];
    this.approvals.clear();
  }

  private findGrant(scope: PermissionScope, resource_id?: Id): PermissionGrant | undefined {
    for (const g of this.grants.values()) {
      if (g.scope === scope && g.resource_id?.value === resource_id?.value) return g;
      if (g.scope === scope && !resource_id) return g;
    }
    return undefined;
  }
}

export function createPermissionManager(options: PermissionManagerOptions): PermissionManager {
  return new PermissionManagerImpl(options);
}
