// AI09: the decisions a person approved for the AI, per project. The rules (only approved ones, a
// replacement supersedes, a deleted one is gone from the index) are those of DecisionMemory; the store keeps
// only what is in force now.
import type { Document } from "@layouthero/core";
import { DecisionMemory, type IndexedDecision } from "@layouthero/task-composer";
import { redactSecretString } from "@layouthero/provider";
import { readAiMemory, writeAiMemory } from "./aiMemory.ts";

export const MAX_DECISIONS = 50;
export const MAX_DECISION_CHARS = 500;

/** A decision as it goes with a request. */
export interface SentDecision {
  id: string;
  text: string;
  /** Layers it is limited to; empty: the whole project. */
  nodeIds: string[];
}

export function decisionMemoryOf(projectId: string): DecisionMemory {
  const memory = new DecisionMemory();
  for (const { id, decision, rationale, source, approved_by, approved_at, project_revision, scope } of readAiMemory().decisions) {
    if (scope.project_id === projectId) memory.recordApproved({ id, decision, rationale, source, approved_by, approved_at, project_revision, scope });
  }
  return memory;
}

function save(projectId: string, memory: DecisionMemory): boolean {
  const { runs, decisions } = readAiMemory();
  return writeAiMemory({ runs, decisions: [...decisions.filter((decision) => decision.scope.project_id !== projectId), ...memory.listAccepted()] });
}

export type ApproveDecisionResult = { ok: true; decision: IndexedDecision } | { ok: false; reason: "empty" | "too_long" | "secret" | "too_many" | "exists" | "storage" };

export interface ApproveDecisionInput {
  document: Document;
  text: string;
  rationale?: string;
  /** Public layers it is limited to; empty: the whole project. */
  nodeIds?: readonly string[];
  /** Taken over from the brief, with the brief's own id. */
  briefDecisionId?: string;
  requirementIds?: string[];
  replaces?: string;
}

export function approveDecision({ document, text, rationale = "", nodeIds = [], briefDecisionId, requirementIds, replaces }: ApproveDecisionInput): ApproveDecisionResult {
  const { project_id, document_id, revision } = document.manifest;
  if (!text.trim()) return { ok: false, reason: "empty" };
  if (text.length > MAX_DECISION_CHARS || rationale.length > MAX_DECISION_CHARS) return { ok: false, reason: "too_long" };
  if ([text, rationale].some((value) => redactSecretString(value) !== value)) return { ok: false, reason: "secret" };
  const memory = decisionMemoryOf(project_id.value);
  if (memory.listAccepted().length >= MAX_DECISIONS && !replaces) return { ok: false, reason: "too_many" };
  const recorded = memory.recordApproved({
    id: briefDecisionId ?? `dec-${globalThis.crypto.randomUUID().slice(0, 8)}`,
    decision: text,
    rationale,
    source: briefDecisionId ? "brief" : "person",
    approved_by: "owner-1",
    project_revision: revision,
    scope: {
      document_id: document_id.value,
      project_id: project_id.value,
      targets: nodeIds.length > 0 ? nodeIds.map((id) => `node:${id}`) : ["project"],
      ...(nodeIds.length > 0 ? { node_ids: [...nodeIds] } : {}),
      ...(requirementIds?.length ? { requirement_ids: requirementIds } : {}),
    },
    ...(replaces ? { replaces } : {}),
  });
  if (!recorded.ok) return { ok: false, reason: "exists" };
  return save(project_id.value, memory) ? { ok: true, decision: recorded.decision } : { ok: false, reason: "storage" };
}

export function deleteDecision(projectId: string, id: string): void {
  const memory = decisionMemoryOf(projectId);
  if (memory.deleteDecision(id).ok) save(projectId, memory);
}

/** The decisions of this document that concern the layers in the request. Read again for every request. */
export function decisionsFor(document: Document, layerIds: ReadonlySet<string>): SentDecision[] {
  const { project_id, document_id } = document.manifest;
  return decisionMemoryOf(project_id.value)
    .suggest({ document_id: document_id.value })
    .cited_decisions.map(({ id, decision, scope }) => ({ id, text: decision, nodeIds: (scope.node_ids ?? []).filter((nodeId) => layerIds.has(nodeId)), limited: scope.node_ids !== undefined }))
    .filter(({ limited, nodeIds }) => !limited || nodeIds.length > 0)
    .map(({ limited: _limited, ...decision }) => decision);
}
