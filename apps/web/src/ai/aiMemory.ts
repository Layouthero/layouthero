// AI05 / AI09 / AI20: what this browser remembers about AI work, per project and outside the project file:
// the journal of recent runs (to resume after a reload and to show the cost of a task) and the decisions a
// person approved. No key and no full prompt: a run keeps the person's command, ids of public layers, counts
// and a digest. The model's answer is kept only until someone decided on it. A person sees and deletes all of
// it in the assistant and in Settings.
import * as React from "react";
import type { IndexedDecision, RunRecord } from "@layouthero/task-composer";
import { forgetComparison } from "./aiComparisonRecords.ts";
import { safeStorageGet, safeStorageRemove, safeStorageSet } from "../preferences.ts";

export const AI_MEMORY_KEY = "layouthero:ai-memory-v1";
const MAX_RUNS = 50;

export interface StoredAiRun {
  journal: RunRecord;
  projectId: string;
  documentId: string;
  /** The person's own command. */
  command: string;
  /** Public layers only; empty: every public layer. */
  selectionIds: string[];
  revision: number;
  /** Estimate of the input that was sent. */
  inputEstimate: number;
  payloadSha256: string;
  /** Host and port the request went to. */
  destination: string;
  /** Decisions that were in the request. */
  decisionIds: string[];
  /** Layer id to a digest of its words, for every text that was sent whole. Missing in older records. */
  wholeTexts?: Record<string, string>;
  /** Null while the run can still be resumed or decided on. */
  outcome: null | "failed" | "decided";
  failure?: string;
  /** The tokens are already in the AI token counter. */
  booked: boolean;
}

export interface AiMemoryState {
  runs: StoredAiRun[];
  decisions: IndexedDecision[];
}

const EMPTY: AiMemoryState = { runs: [], decisions: [] };
const listeners = new Set<() => void>();
let cache: { raw: string | null; state: AiMemoryState } | null = null;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";

// Stored data is untrusted: an entry that does not have the expected shape is left out, not repaired.
function isRun(value: unknown): value is StoredAiRun {
  if (!isObject(value) || !isObject(value.journal)) return false;
  const { journal } = value;
  return (
    journal.schema === "layouthero.run-journal.v1" &&
    [journal.run_id, journal.stage, journal.provider_id, journal.model, value.projectId, value.documentId, value.command, value.destination].every(isText) &&
    [journal.usage, journal.events, value.selectionIds, value.decisionIds].every(Array.isArray) &&
    isObject(journal.price_table) &&
    (value.wholeTexts === undefined || isObject(value.wholeTexts)) &&
    typeof value.inputEstimate === "number"
  );
}

function isDecision(value: unknown): value is IndexedDecision {
  return isObject(value) && [value.id, value.decision, value.approved_by].every(isText) && isObject(value.scope) && isText(value.scope.document_id) && isText(value.scope.project_id) && Array.isArray(value.scope.targets);
}

export function readAiMemory(): AiMemoryState {
  const raw = safeStorageGet(AI_MEMORY_KEY);
  if (cache && cache.raw === raw) return cache.state;
  let state = EMPTY;
  try {
    const stored: unknown = JSON.parse(raw ?? "null");
    if (isObject(stored)) {
      state = {
        runs: (Array.isArray(stored.runs) ? stored.runs : []).filter(isRun),
        decisions: (Array.isArray(stored.decisions) ? stored.decisions : []).filter(isDecision),
      };
    }
  } catch {
    // Unreadable: treated as empty, replaced by the next write.
  }
  cache = { raw, state };
  return state;
}

// A page that is being left aborts its requests. That is an interruption, not a result: the journal must
// keep the last stage it really confirmed.
let leaving = false;
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("pagehide", () => void (leaving = true));
  window.addEventListener("pageshow", () => void (leaving = false));
}

/** True once this page is being left: what it still sees of its requests is an interruption. */
export const isPageLeaving = (): boolean => leaving;

/** False when the browser refused to store it. */
export function writeAiMemory(next: AiMemoryState): boolean {
  if (leaving) return false;
  const stored =
    next.runs.length + next.decisions.length === 0 ? safeStorageRemove(AI_MEMORY_KEY) : safeStorageSet(AI_MEMORY_KEY, JSON.stringify({ version: 1, ...next }));
  cache = null;
  for (const listener of [...listeners]) listener();
  return stored;
}

/** The oldest finished runs go first; one that still waits for the person stays. */
export function addAiRun(run: StoredAiRun): boolean {
  const { runs, decisions } = readAiMemory();
  const all = [...runs, run];
  while (all.length > MAX_RUNS) all.splice(Math.max(0, all.findIndex((entry) => entry.outcome !== null)), 1);
  return writeAiMemory({ runs: all, decisions });
}

/** Changes a run that is still stored. A run that was deleted meanwhile is never brought back. */
export function updateAiRun(taskId: string, change: (run: StoredAiRun) => StoredAiRun): boolean {
  const { runs, decisions } = readAiMemory();
  if (!runs.some((run) => run.journal.run_id === taskId)) return false;
  return writeAiMemory({ runs: runs.map((run) => (run.journal.run_id === taskId ? change(run) : run)), decisions });
}

export function getAiRun(taskId: string): StoredAiRun | undefined {
  return readAiMemory().runs.find((run) => run.journal.run_id === taskId);
}

export function deleteAiRun(taskId: string): void {
  const { runs, decisions } = readAiMemory();
  writeAiMemory({ runs: runs.filter((run) => run.journal.run_id !== taskId), decisions });
}

/** Everything about one project, its last comparison of models included; the other projects keep theirs. False when the browser refused to store it. */
export function forgetAiProject(projectId: string): boolean {
  const { runs, decisions } = readAiMemory();
  const compared = forgetComparison(projectId);
  return writeAiMemory({ runs: runs.filter((run) => run.projectId !== projectId), decisions: decisions.filter((decision) => decision.scope.project_id !== projectId) }) && compared;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function useAiMemory(): AiMemoryState {
  return React.useSyncExternalStore(subscribe, readAiMemory, () => EMPTY);
}
