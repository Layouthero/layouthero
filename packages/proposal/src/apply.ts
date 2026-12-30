// Proposal engine — M3-05.
// createProposal (isolated diff, no mutation), applyProposal (via DocumentStore,
// stale-conflict guard, dependency-safe), rejectProposal, undoProposal.
import { DocumentStore, hiddenByStyleMessages, hiddenByStyles, hiddenByTokenMessages, hiddenByTokens, withFollowingComponents } from "@layouthero/core";
import type { Batch, Operation, ApplyResult, Document, DocumentSnapshot } from "@layouthero/core";
import { normalizeOperations } from "./normalize";
import type {
  TaskContext,
} from "@layouthero/task-composer";
import { computeProposalDiff } from "./diff";
import { lockedLayer } from "./locked-layer";
import type {
  Proposal,
  ProposalDiff,
  ProposalEngineOptions,
  ProposalPreview,
  ProposalResult,
  StaleConflict,
} from "./types";

export class ProposalEngine {
  private proposals = new Map<string, Proposal>();
  private readonly options: Required<ProposalEngineOptions>;

  constructor(options: ProposalEngineOptions = {}) {
    this.options = {
      max_operations: options.max_operations ?? 500,
      require_approval: options.require_approval ?? true,
      default_actor_id: options.default_actor_id ?? "local-owner",
    };
  }

  /**
   * Build an isolated preview document (deep clone, base untouched) plus its diff.
   * Used for visual before/after diff previews; never stores a proposal.
   */
  previewOperations(base: Document, operations: Operation[]): ProposalResult<ProposalPreview> {
    operations = normalizeOperations(base, operations);
    if (operations.length === 0) {
      return {
        ok: false,
        error: { code: "EMPTY_OPERATIONS", message: "Proposal requires at least one operation." },
      };
    }
    if (operations.length > this.options.max_operations) {
      return {
        ok: false,
        error: {
          code: "OPERATIONS_EXCEED_LIMIT",
          message: `Proposal exceeds max ${this.options.max_operations} operations (got ${operations.length}).`,
        },
      };
    }

    // Single source of truth: run the real DocumentStore command path on a throwaway copy, with
    // the same batch (same actor scopes) that applyProposal sends, so preview == applied document.
    // A source in step with its component follows in the same batch (C009).
    const followed = withFollowingComponents(base, operations);
    operations = followed.batch;
    let proposed: Document;
    try {
      const scratch = new DocumentStore({
        document: base,
        maxHistoryEntries: 0,
        freezeSnapshots: false,
      });
      const applied = scratch.applyBatch(this.buildBatch(base.manifest.revision, operations));
      if (!applied.ok) {
        // A locked layer is told apart: the proposal is right, a person has to unlock the layer.
        const code = applied.error.code === "LOCKED" ? "LOCKED" : "INVALID_OPERATION";
        return { ok: false, error: { code, message: applied.error.message } };
      }
      proposed = scratch.getDocument();
      // Previews are "the base with the edit": only the commit stamp (revision, updated_at) stays
      // at the base values. Everything else equals the document applyProposal would produce.
      proposed.manifest.revision = base.manifest.revision;
      proposed.manifest.updated_at = base.manifest.updated_at;
    } catch (cause) {
      return {
        ok: false,
        error: { code: "INVALID_OPERATION", message: cause instanceof Error ? cause.message : String(cause) },
      };
    }
    const diff: ProposalDiff = computeProposalDiff(base, proposed);
    // One place for every way a change is asked for: MCP, the command line, the assistant and extensions.
    const hidden = [...hiddenByTokenMessages(hiddenByTokens(base, proposed)), ...hiddenByStyleMessages(hiddenByStyles(base, proposed))];
    if (hidden.length > 0) diff.warnings = hidden;
    return { ok: true, value: { document: proposed, diff } };
  }

  /** Create an isolated proposal diff from a base document and operations. No mutation. */
  createProposal(
    base: Document,
    operations: Operation[],
    context: TaskContext,
    proposalId?: string
  ): ProposalResult {
    operations = normalizeOperations(base, operations);
    const preview = this.previewOperations(base, operations);
    if (!preview.ok) return preview;
    // Every proposal is made here, also one that is made again on a newer document.
    const locked = lockedLayer(base, preview.value.document, operations);
    if (locked) return { ok: false, error: { code: "LOCKED", message: locked } };
    const { diff } = preview.value;
    const id = proposalId ?? `prop-${crypto.randomUUID?.() ?? this.fallbackId()}`;
    const now = new Date().toISOString();
    const proposal: Proposal = {
      id,
      document_id: base.manifest.document_id,
      base_revision: base.manifest.revision,
      context,
      diff,
      operations: [...operations],
      status: "draft",
      created_at: now,
      updated_at: now,
    };
    this.proposals.set(id, proposal);
    return { ok: true, value: proposal };
  }

  /** Get a proposal by id. */
  getProposal(id: string): Proposal | undefined {
    return this.proposals.get(id);
  }

  /** List all proposals, newest first. */
  listProposals(): Proposal[] {
    return Array.from(this.proposals.values()).sort(
      (a, b) => b.updated_at.localeCompare(a.updated_at)
    );
  }

  /** Reject a proposal (marks rejected, no document mutation). */
  rejectProposal(id: string): ProposalResult {
    const proposal = this.proposals.get(id);
    if (!proposal) {
      return { ok: false, error: { code: "PROPOSAL_NOT_FOUND", message: `Proposal "${id}" not found.` } };
    }
    if (proposal.status === "applied") {
      return { ok: false, error: { code: "PROPOSAL_ALREADY_APPLIED", message: `Proposal "${id}" already applied.` } };
    }
    proposal.status = "rejected";
    proposal.updated_at = new Date().toISOString();
    return { ok: true, value: proposal };
  }

  /** Revoke a draft/review proposal before apply (no document mutation). */
  revokeProposal(id: string): ProposalResult {
    const proposal = this.proposals.get(id);
    if (!proposal) {
      return { ok: false, error: { code: "PROPOSAL_NOT_FOUND", message: `Proposal "${id}" not found.` } };
    }
    if (proposal.status !== "draft" && proposal.status !== "review") {
      return { ok: false, error: { code: "PROPOSAL_NOT_DRAFT", message: `Proposal "${id}" is ${proposal.status}.` } };
    }
    proposal.status = "revoked";
    proposal.updated_at = new Date().toISOString();
    return { ok: true, value: proposal };
  }

  /**
   * Apply a proposal through the DocumentStore.
   * Stale-conflict guard: proposal.base_revision must equal store current revision.
   * Dependency-safe: reports dependency_counts in the diff; apply proceeds but caller can inspect.
   * `beforeCommit` may still refuse by throwing: store and proposal then stay as they were.
   */
  applyProposal(
    store: DocumentStore,
    proposalId: string,
    actorId?: string,
    singleUseApprovalId?: string,
    beforeCommit?: (next: DocumentSnapshot) => void
  ): ProposalResult<ApplyResult> {
    const proposal = this.proposals.get(proposalId);
    if (!proposal) {
      return { ok: false, error: { code: "PROPOSAL_NOT_FOUND", message: `Proposal "${proposalId}" not found.` } };
    }
    if (proposal.status === "applied") {
      return {
        ok: false,
        error: { code: "PROPOSAL_ALREADY_APPLIED", message: `Proposal "${proposalId}" already applied.` },
      };
    }
    if (proposal.status !== "draft" && proposal.status !== "review") {
      return {
        ok: false,
        error: { code: "PROPOSAL_NOT_DRAFT", message: `Proposal "${proposalId}" is ${proposal.status}.` },
      };
    }

    const currentRevision = store.getRevision();
    if (proposal.base_revision !== currentRevision) {
      const stale: StaleConflict = {
        code: "STALE_CONFLICT",
        expected_revision: proposal.base_revision,
        current_revision: currentRevision,
        message: `Proposal "${proposalId}" was built on revision ${proposal.base_revision}, but document is at ${currentRevision}.`,
      };
      return { ok: false, error: stale };
    }

    // A source in step with its component follows in the same batch (C009).
    const followed = withFollowingComponents(store.getDocument(), proposal.operations);
    const batch: Batch = {
      ...this.buildBatch(currentRevision, followed.batch, actorId),
      ...(singleUseApprovalId ? { approval: { id: singleUseApprovalId, actor_id: actorId ?? this.options.default_actor_id, expected_revision: currentRevision, operations_digest: "", single_use: true } } : {}),
    };

    const result = store.applyBatch(batch, undefined, undefined, beforeCommit);
    if (!result.ok) {
      return { ok: false, error: { code: result.error.code, message: result.error.message } };
    }

    proposal.status = "applied";
    proposal.updated_at = new Date().toISOString();
    return { ok: true, value: result.value };
  }

  /** Undo the last applied proposal's batch via the store. */
  undoProposal(store: DocumentStore, proposalId: string): ProposalResult<ApplyResult> {
    const proposal = this.proposals.get(proposalId);
    if (!proposal) {
      return { ok: false, error: { code: "PROPOSAL_NOT_FOUND", message: `Proposal "${proposalId}" not found.` } };
    }
    if (proposal.status !== "applied") {
      return { ok: false, error: { code: "PROPOSAL_NOT_APPLIED", message: `Proposal "${proposalId}" is ${proposal.status}.` } };
    }

    const currentRevision = store.getRevision();
    if (proposal.base_revision !== currentRevision - 1) {
      const stale: StaleConflict = {
        code: "STALE_CONFLICT",
        expected_revision: currentRevision - 1,
        current_revision: currentRevision,
        message: `Cannot undo proposal "${proposalId}": document has moved past its applied revision.`,
      };
      return { ok: false, error: stale };
    }

    const result = store.undo({ expected_revision: currentRevision, undo_ref: proposal.base_revision });
    if (!result.ok) {
      return { ok: false, error: { code: result.error.code, message: result.error.message } };
    }

    proposal.status = "superseded";
    proposal.updated_at = new Date().toISOString();
    return { ok: true, value: result.value };
  }

  /** Mark a draft proposal as review-ready (caller inspects diff before apply). */
  setReview(proposalId: string): ProposalResult {
    const proposal = this.proposals.get(proposalId);
    if (!proposal) {
      return { ok: false, error: { code: "PROPOSAL_NOT_FOUND", message: `Proposal "${proposalId}" not found.` } };
    }
    if (proposal.status !== "draft") {
      return { ok: false, error: { code: "PROPOSAL_NOT_DRAFT", message: `Proposal "${proposalId}" is ${proposal.status}.` } };
    }
    proposal.status = "review";
    proposal.updated_at = new Date().toISOString();
    return { ok: true, value: proposal };
  }

  clear(): void {
    this.proposals.clear();
  }

  get size(): number {
    return this.proposals.size;
  }

  private buildBatch(expectedRevision: number, operations: readonly Operation[], actorId?: string): Batch {
    return {
      expected_revision: expectedRevision,
      operations: [...operations],
      actor: { id: actorId ?? this.options.default_actor_id, kind: "owner", scopes: ["preview", "write", "undo_redo"] },
    };
  }

  private fallbackId(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    let binary = "";
    for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]!);
    return btoa(binary).replace(/[+/=]/g, "").slice(0, 22);
  }
}
