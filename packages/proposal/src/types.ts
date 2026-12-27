// Proposal diff and approved operations — M3-05.
// Isolated render diff, dependency-safe apply/reject, stale conflict and undo.
// Never mutates the document directly; applies through @layouthero/core DocumentStore.
import type {
  Document,
  Id,
  Operation,
  Revision,
} from "@layouthero/core";
import type { TaskContext } from "@layouthero/task-composer";

export type ProposalStatus =
  | "draft"
  | "review"
  | "approved"
  | "rejected"
  | "revoked"
  | "superseded"
  | "applied";

export interface ProposalDiff {
  added_ids: Id[];
  removed_ids: Id[];
  modified_ids: Id[];
  affected_instance_ids?: Id[];
  dependency_counts?: Record<string, number>;
  /** Pages containing any changed node, affected instance or changed document state. */
  affected_page_ids: Id[];
  /** Root frame ids whose subtree changes (directly or through a shared component). */
  affected_frame_ids: Id[];
  /** What the operations write and a variable keeps from being seen, in words; absent when there is nothing. */
  warnings?: string[];
}

export interface ProposalPreview {
  document: Document;
  diff: ProposalDiff;
}

export interface StaleConflict {
  code: "STALE_CONFLICT";
  expected_revision: Revision;
  current_revision: Revision;
  message: string;
}

export interface Proposal {
  id: string;
  document_id: Id;
  base_revision: Revision;
  context: TaskContext;
  diff: ProposalDiff;
  operations: Operation[];
  status: ProposalStatus;
  created_at: string;
  updated_at: string;
}

export interface ProposalEngineOptions {
  max_operations?: number;
  require_approval?: boolean;
  default_actor_id?: string;
}

export type ProposalResult<T = Proposal> =
  | { ok: true; value: T }
  | { ok: false; error: StaleConflict | { code: string; message: string } };

export interface ApplyDecision {
  proposal_id: string;
  expected_revision: Revision;
  operations: Operation[];
  single_use_approval_id?: string;
}

export interface UndoDecision {
  proposal_id: string;
  undo_ref: Revision;
}
