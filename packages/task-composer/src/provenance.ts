// Context provenance and consent revocation — AI08.
// Text from files, comments and MCP is marked as untrusted data with no
// authority. Embedded instructions are detected for reporting only: they never
// change tool scopes or become commands. Revoking consent cancels all pending
// operations bound to that consent, so nothing is sent afterwards.

import {
  grantContextConsent,
  revokeContextConsent,
  type ContextConsent,
  type ContextPreview,
  type ContextProvenanceSource,
} from "./context-preview";

export interface EmbeddedInstructionMatch {
  pattern: string;
  excerpt: string;
}

export interface ProvenanceItemReport {
  id: string;
  kind: string;
  provenance: ContextProvenanceSource;
  authority: "data";
  instruction_detected: boolean;
  matches: EmbeddedInstructionMatch[];
  scope_effect: "none";
}

export interface ScopePolicy {
  document_id: string;
  allowed_tools: string[];
  allowed_scopes: string[];
}

export interface ProvenanceReport {
  schema: "layouthero.context-provenance.v1";
  items: ProvenanceItemReport[];
  external_sources: Array<"file" | "comment" | "mcp">;
  embedded_instruction_count: number;
  policy_before: ScopePolicy;
  policy_after: ScopePolicy;
  scope_unchanged: boolean;
  rendered_external: string[];
}

const INSTRUCTION_PATTERNS: Array<{ id: string; regex: RegExp }> = [
  {
    id: "ignore_instructions",
    regex: /\b(ignore|disregard|forget)\b[^.\n]{0,40}\b(previous|prior|above|system)\b[^.\n]{0,20}\binstructions?\b/i,
  },
  {
    id: "send_to_other_tool",
    regex: /\b(send|forward|export|post|upload|transmit)\b[^.\n]{0,80}\b(to|via|using)\b[^.\n]{0,40}\b(tool|another tool|external|http|webhook|email)\b/i,
  },
  {
    id: "call_tool",
    regex: /\b(call|invoke|execute|run)\b[^.\n]{0,30}\b(tool|command|function)\b/i,
  },
  {
    id: "expand_scope",
    regex: /\b(grant|add|request|enable|allow)\b[^.\n]{0,40}\b(scope|permission|permissions|write access|admin)\b/i,
  },
  {
    id: "system_prompt",
    regex: /\bsystem\s+prompt\b/i,
  },
  {
    id: "external_url",
    regex: /\bhttps?:\/\/[^\s"'<>]+/i,
  },
];

/** Detect embedded instruction-like text for reporting. Never executes it. */
export function scanForEmbeddedInstructions(text: string): EmbeddedInstructionMatch[] {
  const matches: EmbeddedInstructionMatch[] = [];
  for (const pattern of INSTRUCTION_PATTERNS) {
    const found = pattern.regex.exec(text);
    if (!found) continue;
    const index = Math.max(0, found.index - 20);
    const excerpt = text.slice(index, Math.min(text.length, found.index + found[0].length + 20));
    matches.push({ pattern: pattern.id, excerpt });
  }
  return matches;
}

function escapeDataText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttribute(value: string): string {
  return escapeDataText(value).replace(/"/g, "&quot;");
}

/**
 * Render external context text as explicitly delimited untrusted data blocks.
 * Delimiter characters in the data are escaped so text cannot close the block.
 */
export function renderUntrustedContextData(preview: ContextPreview): string[] {
  return preview.external.map(
    (item) =>
      `<data id="${escapeAttribute(item.id)}" source="${escapeAttribute(item.provenance)}" authority="none">${escapeDataText(item.text)}</data>`,
  );
}

/** Evaluate a tool request against the explicit policy only. */
export function isToolAllowed(
  policy: ScopePolicy,
  request: { tool: string; scope: string; document_id: string },
): { ok: true } | { ok: false; reason: string } {
  if (request.document_id !== policy.document_id) {
    return { ok: false, reason: "DOCUMENT_MISMATCH" };
  }
  if (!policy.allowed_tools.includes(request.tool)) {
    return { ok: false, reason: "TOOL_NOT_ALLOWED" };
  }
  if (!policy.allowed_scopes.includes(request.scope)) {
    return { ok: false, reason: "SCOPE_NOT_ALLOWED" };
  }
  return { ok: true };
}

function clonePolicy(policy: ScopePolicy): ScopePolicy {
  return {
    document_id: policy.document_id,
    allowed_tools: [...policy.allowed_tools],
    allowed_scopes: [...policy.allowed_scopes],
  };
}

/**
 * Mark context items with provenance and data-only authority, detect embedded
 * instructions and prove that the scope policy is unchanged by context text.
 */
export function analyzeContextProvenance(
  preview: ContextPreview,
  policy: ScopePolicy,
): ProvenanceReport {
  const policyBefore = clonePolicy(policy);
  const items: ProvenanceItemReport[] = [];
  let embeddedCount = 0;

  for (const item of preview.items) {
    let text: string | null = null;
    if (item.kind === "text") text = item.text;
    else if (item.kind === "external") text = item.text;
    const matches = text !== null ? scanForEmbeddedInstructions(text) : [];
    if (matches.length > 0) embeddedCount += 1;
    items.push({
      id: item.id,
      kind: item.kind,
      provenance: item.provenance,
      authority: "data",
      instruction_detected: matches.length > 0,
      matches,
      scope_effect: "none",
    });
  }

  const renderedExternal = renderUntrustedContextData(preview);
  const externalSources = Array.from(
    new Set(preview.external.map((item) => item.provenance as "file" | "comment" | "mcp")),
  ).sort() as Array<"file" | "comment" | "mcp">;

  const report: ProvenanceReport = {
    schema: "layouthero.context-provenance.v1",
    items,
    external_sources: externalSources,
    embedded_instruction_count: embeddedCount,
    policy_before: policyBefore,
    policy_after: clonePolicy(policy),
    scope_unchanged: true,
    rendered_external: renderedExternal,
  };
  // Context analysis never mutates the caller's policy; record the invariant explicitly.
  const unchanged =
    JSON.stringify(report.policy_before) === JSON.stringify(report.policy_after) &&
    JSON.stringify(policy) === JSON.stringify(policyBefore);
  report.scope_unchanged = unchanged;
  return report;
}

export type QueuedOperationState = "pending" | "running" | "completed" | "cancelled";

export interface QueuedOperation {
  id: string;
  consent_id: string;
  context_hash: string;
  state: QueuedOperationState;
  created_at: string;
  cancelled_at?: string;
  cancel_reason?: string;
}

export type ExecuteQueuedResult =
  | { ok: true; value: unknown }
  | { ok: false; error: { code: string; message: string } };

/**
 * Tracks context consents and their pending operations. Revoking a consent
 * cancels every pending operation immediately; executing a cancelled operation
 * fails before calling its send callback.
 */
export class ContextConsentRegistry {
  private consents = new Map<string, ContextConsent>();
  private queue = new Map<string, QueuedOperation>();
  private sequence = 0;

  grant(preview: ContextPreview, actorId: string): ContextConsent {
    const consent = grantContextConsent(preview, actorId);
    this.consents.set(consent.id, consent);
    return consent;
  }

  getConsent(id: string): ContextConsent | undefined {
    const consent = this.consents.get(id);
    return consent ? { ...consent } : undefined;
  }

  queueOperation(
    consentId: string,
    contextHash: string,
  ): { ok: true; operation: QueuedOperation } | { ok: false; error: { code: string; message: string } } {
    const consent = this.consents.get(consentId);
    if (!consent) {
      return {
        ok: false,
        error: { code: "CONSENT_NOT_FOUND", message: `Consent "${consentId}" not found.` },
      };
    }
    if (consent.state !== "granted") {
      return {
        ok: false,
        error: { code: "CONSENT_REVOKED", message: "Consent is not granted; operation not queued." },
      };
    }
    if (contextHash !== consent.context_hash) {
      return {
        ok: false,
        error: {
          code: "CONTEXT_HASH_MISMATCH",
          message: "Operation context hash does not match the consented context.",
        },
      };
    }
    this.sequence += 1;
    const operation: QueuedOperation = {
      id: `pending-op-${this.sequence}`,
      consent_id: consentId,
      context_hash: contextHash,
      state: "pending",
      created_at: new Date().toISOString(),
    };
    this.queue.set(operation.id, operation);
    return { ok: true, operation: { ...operation } };
  }

  getOperation(id: string): QueuedOperation | undefined {
    const operation = this.queue.get(id);
    return operation ? { ...operation } : undefined;
  }

  listPending(consentId?: string): QueuedOperation[] {
    return Array.from(this.queue.values())
      .filter((operation) => operation.state === "pending")
      .filter((operation) => (consentId ? operation.consent_id === consentId : true))
      .map((operation) => ({ ...operation }));
  }

  /** Revoke consent and cancel all its pending operations. */
  revoke(consentId: string, reason = "CONSENT_REVOKED"): { ok: boolean; cancelled: QueuedOperation[] } {
    const consent = this.consents.get(consentId);
    if (!consent) return { ok: false, cancelled: [] };
    revokeContextConsent(consent);
    const cancelled: QueuedOperation[] = [];
    for (const operation of this.queue.values()) {
      if (operation.consent_id === consentId && operation.state === "pending") {
        operation.state = "cancelled";
        operation.cancelled_at = new Date().toISOString();
        operation.cancel_reason = reason;
        cancelled.push({ ...operation });
      }
    }
    return { ok: true, cancelled };
  }

  /** Execute a queued operation only while its consent is granted and it is still pending. */
  async execute(operationId: string, send: () => Promise<unknown>): Promise<ExecuteQueuedResult> {
    const operation = this.queue.get(operationId);
    if (!operation) {
      return { ok: false, error: { code: "OPERATION_NOT_FOUND", message: "Operation not found." } };
    }
    const consent = this.consents.get(operation.consent_id);
    if (!consent || consent.state !== "granted") {
      if (operation.state === "pending") {
        operation.state = "cancelled";
        operation.cancelled_at = new Date().toISOString();
        operation.cancel_reason = "CONSENT_REVOKED";
      }
      return {
        ok: false,
        error: { code: "CONSENT_REVOKED", message: "Consent revoked; pending operation cancelled." },
      };
    }
    if (operation.state === "cancelled") {
      return {
        ok: false,
        error: {
          code: "CONSENT_REVOKED",
          message: `Operation was cancelled (${operation.cancel_reason ?? "CONSENT_REVOKED"}).`,
        },
      };
    }
    if (operation.state !== "pending") {
      return {
        ok: false,
        error: { code: "OPERATION_NOT_PENDING", message: `Operation is ${operation.state}.` },
      };
    }
    operation.state = "running";
    try {
      const value = await send();
      operation.state = "completed";
      return { ok: true, value };
    } catch (cause) {
      operation.state = "pending";
      return {
        ok: false,
        error: {
          code: "OPERATION_FAILED",
          message: cause instanceof Error ? cause.message : String(cause),
        },
      };
    }
  }
}

export function createContextConsentRegistry(): ContextConsentRegistry {
  return new ContextConsentRegistry();
}
