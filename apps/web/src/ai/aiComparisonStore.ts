// AI18: the last comparison of two models in a project, so that a reload does not lose it. It lives in this
// browser only, outside the project file: nothing here is exported, synced or sent. Kept are the person's
// command, the names of the two models, the proposed changes and the person's decisions; no address, no key,
// no prompt and no picture. It goes with the project, with its AI memory, or when the person deletes it.
import type { Document } from "@layouthero/core";
import { ExplorationBoard } from "@layouthero/proposal";
import { redactSecretString, type FrozenComparisonPlan, type TaskUsageCounts, type TaskUsageResponse } from "@layouthero/provider";
import { readComparisonRecords, writeComparisonRecords } from "./aiComparisonRecords.ts";
import { comparedDocumentDigest, type ComparisonAttempt, type ComparisonStop, type ComparisonVerdict, type ComparisonView } from "./aiComparison.ts";
import { isPageLeaving } from "./aiMemory.ts";
import { validateModelOperations, type AiFailure } from "./aiPipeline.ts";

export type ComparisonEnd = ComparisonStop | "interrupted";

interface StoredAttempt extends Omit<ComparisonAttempt, "result" | "failure"> {
  failure: Pick<AiFailure, "kind" | "message" | "issues" | "params"> | null;
}

interface StoredComparison {
  version: 1;
  /** The document the models saw. */
  revision: number;
  documentDigest: string;
  command: string;
  frameId: string;
  attempts: number;
  models: Array<{ id: string; name: string }>;
  plans: FrozenComparisonPlan[];
  results: StoredAttempt[];
  verdicts: Record<string, ComparisonVerdict>;
  stopped: ComparisonEnd | null;
}

export interface KeptComparison {
  view: ComparisonView;
  attempts: ComparisonAttempt[];
  verdicts: Record<string, ComparisonVerdict>;
  stopped: ComparisonEnd | null;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

// Comparisons this page stored or opened. One that is gone from the storage was deleted, here or in another
// tab, and is never brought back.
const known = new Set<string>();
const idOf = (plans: readonly FrozenComparisonPlan[]) => plans[0]?.task_id ?? "";

const redactFailure = ({ kind, message, issues, params }: AiFailure): StoredAttempt["failure"] => ({
  kind,
  message: redactSecretString(message),
  ...(issues ? { issues: issues.map((issue) => redactSecretString(issue)) } : {}),
  ...(params ? { params } : {}),
});

/**
 * False when the browser refused to store it (or it is larger than its small storage). Stored before this
 * returns: a decision made just before a reload is not lost.
 */
export function keepComparison(projectId: string, kept: KeptComparison): boolean {
  const { view, attempts, verdicts, stopped } = kept;
  // Requests that a closing page aborts are an interruption, not a result.
  if (isPageLeaving()) return true;
  const records = readComparisonRecords();
  if (known.has(idOf(view.plans)) && !(projectId in records)) return true;
  const stored: StoredComparison = {
    version: 1,
    revision: view.revision,
    documentDigest: view.documentDigest,
    command: redactSecretString(view.command),
    frameId: view.frameId,
    attempts: view.attempts,
    models: view.models.map(({ id, name }) => ({ id, name })),
    plans: [...view.plans],
    results: attempts.map(({ result: _result, failure, ...attempt }) => ({ ...attempt, summary: redactSecretString(attempt.summary), failure: failure && redactFailure(failure) })),
    verdicts,
    stopped,
  };
  known.add(idOf(view.plans));
  return writeComparisonRecords({ ...records, [projectId]: stored });
}

function isUsage(value: unknown): value is TaskUsageCounts | null {
  return value === null || (isObject(value) && Object.values(value).every((count) => count === undefined || isCount(count)));
}

function isAttempt(value: unknown): value is StoredAttempt {
  return (
    isObject(value) &&
    [value.id, value.profileId, value.taskId, value.summary].every(isText) &&
    isCount(value.number) &&
    isCount(value.durationMs) &&
    isUsage(value.usage) &&
    Array.isArray(value.requests) &&
    (value.requests as TaskUsageResponse[]).every((request) => isObject(request) && isText(request.id)) &&
    (value.operations === null || Array.isArray(value.operations)) &&
    (value.failure === null || (isObject(value.failure) && isText(value.failure.kind) && isText(value.failure.message)))
  );
}

const isVerdict = (value: unknown): value is ComparisonVerdict => isObject(value) && typeof value.accepted === "boolean" && (value.minutes === null || isCount(value.minutes));
const isPlan = (value: unknown): value is FrozenComparisonPlan => isObject(value) && isText(value.frozen_digest) && Array.isArray(value.models) && value.models.length === 1 && isObject(value.price_table);

// Stored data is untrusted: a record that does not have the expected shape is not shown, not repaired.
function isStored(value: unknown): value is StoredComparison {
  return (
    isObject(value) &&
    value.version === 1 &&
    isCount(value.revision) &&
    [value.documentDigest, value.command, value.frameId].every(isText) &&
    isCount(value.attempts) &&
    Array.isArray(value.models) &&
    value.models.every((model) => isObject(model) && isText(model.id) && isText(model.name)) &&
    Array.isArray(value.plans) &&
    value.plans.length === value.models.length &&
    value.plans.every(isPlan) &&
    Array.isArray(value.results) &&
    value.results.every(isAttempt) &&
    isObject(value.verdicts) &&
    Object.values(value.verdicts).every(isVerdict) &&
    (value.stopped === null || ["cancelled", "request_changed", "interrupted"].includes(value.stopped as string))
  );
}

/**
 * The comparison kept for this project. When the document is still the one the models saw, the answers are
 * worked out again from their stored changes, through the same checks as a new answer; otherwise the times,
 * costs and decisions are there without pictures.
 */
export async function reopenComparison(projectId: string, document: Document): Promise<KeptComparison | null> {
  const stored = readComparisonRecords()[projectId];
  if (!isStored(stored)) return null;
  known.add(idOf(stored.plans));
  const same = document.manifest.revision === stored.revision && (await comparedDocumentDigest(document)) === stored.documentDigest;
  const board = same ? new ExplorationBoard(document) : null;
  const attempts: ComparisonAttempt[] = [];
  for (const attempt of stored.results) {
    let result: Document | null = null;
    if (board && attempt.operations && !attempt.failure) {
      const checked = validateModelOperations(document, attempt.operations);
      const branch = checked.ok ? await board.createBranch({ id: attempt.id, name: attempt.id, rationale: attempt.summary || stored.command, tradeoffs: attempt.profileId, operations: checked.operations }) : null;
      if (branch?.ok) result = branch.value.document;
    }
    attempts.push({ ...attempt, result });
  }
  const planned = stored.attempts * stored.models.length;
  return {
    view: { command: stored.command, frameId: stored.frameId, attempts: stored.attempts, models: stored.models, plans: stored.plans, revision: stored.revision, documentDigest: stored.documentDigest, document: same ? document : null, board },
    attempts,
    verdicts: stored.verdicts,
    stopped: stored.stopped ?? (attempts.length < planned ? "interrupted" : null),
  };
}
