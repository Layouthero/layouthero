// M4-01.03: "manual review required" marks. A mark is a `document.quality_reviews[]` entry
// ({ rule, node_id, fingerprint, actor, at }) written through the document store's command path
// (`SetQualityReview` / `ClearQualityReview`), so it is saved with the document, shows in history and
// undoes with Ctrl+Z. It counts only while the finding's current content fingerprint equals the stored
// one: a change to the text colour or the layers under the text invalidates it.
import { createOwnerActor, snapshotView, type Document, type QualityReview } from "@layouthero/core";
import type { QualityIssue } from "@layouthero/quality";
import type { LocalProject } from "../components/LocalProjectContext.ts";

export const MANUAL_REVIEW_ACTOR = "local-owner";

/** The stored mark that currently covers this finding, if any. */
export function manualReviewRecord(document: Document, issue: QualityIssue): QualityReview | undefined {
  const fingerprint = issue.manualReview?.fingerprint;
  const nodeId = issue.nodeId?.value;
  if (fingerprint === undefined || nodeId === undefined) return undefined;
  return (document.quality_reviews ?? []).find(
    (review) => review.rule === issue.ruleId && review.node_id.value === nodeId && review.fingerprint === fingerprint,
  );
}

export type ManualReviewResult = { ok: true; document: Document } | { ok: false; message: string };

function persist(project: LocalProject, next: Document): void {
  const { commands, session } = project;
  const history = commands.exportHistory();
  const points = typeof session.getNamedPoints === "function" ? session.getNamedPoints() : [];
  session.markDirty(next, history, points);
  void session.save();
}

function apply(project: LocalProject, operation: Parameters<LocalProject["commands"]["applyBatch"]>[0]["operations"][number]): ManualReviewResult {
  const { commands } = project;
  const result = commands.applyBatch({
    expected_revision: commands.getRevision(),
    operations: [operation],
    actor: createOwnerActor(MANUAL_REVIEW_ACTOR),
  });
  if (!result.ok) return { ok: false, message: result.error.message };
  const next = snapshotView(commands.getSnapshot());
  persist(project, next);
  return { ok: true, document: next };
}

export function markManualReview(project: LocalProject, issue: QualityIssue): ManualReviewResult {
  const fingerprint = issue.manualReview?.fingerprint;
  if (fingerprint === undefined || !issue.nodeId) return { ok: false, message: "Finding has no layer to review" };
  return apply(project, {
    kind: "SetQualityReview",
    rule: issue.ruleId,
    node_id: issue.nodeId,
    fingerprint,
    actor: MANUAL_REVIEW_ACTOR,
    at: new Date().toISOString(),
  });
}

/** The stored mark that currently covers a VALUE_NOT_LINKED finding, if any. The mark names the finding
 * by `design.review.rule`, which is not the rule id, and by the fingerprint of its places. */
export function designReviewRecord(document: Document, issue: QualityIssue): QualityReview | undefined {
  const review = issue.design?.review;
  if (!review) return undefined;
  return (document.quality_reviews ?? []).find(
    (entry) => entry.rule === review.rule && entry.node_id.value === review.node_id.value && entry.fingerprint === review.fingerprint,
  );
}

export function markDesignReview(project: LocalProject, issue: QualityIssue): ManualReviewResult {
  const review = issue.design?.review;
  if (!review) return { ok: false, message: "Finding has no mark to take" };
  return apply(project, {
    kind: "SetQualityReview",
    rule: review.rule,
    node_id: review.node_id,
    fingerprint: review.fingerprint,
    actor: MANUAL_REVIEW_ACTOR,
    at: new Date().toISOString(),
  });
}

export function revokeDesignReview(project: LocalProject, issue: QualityIssue): ManualReviewResult {
  const review = issue.design?.review;
  if (!review) return { ok: false, message: "Finding has no mark to take" };
  return apply(project, { kind: "ClearQualityReview", rule: review.rule, node_id: review.node_id });
}

export function revokeManualReview(project: LocalProject, issue: QualityIssue): ManualReviewResult {
  if (!issue.nodeId) return { ok: false, message: "Finding has no layer to review" };
  return apply(project, { kind: "ClearQualityReview", rule: issue.ruleId, node_id: issue.nodeId });
}
