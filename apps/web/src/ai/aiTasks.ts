// AI12: several commands at once, each for its own frame, under one token budget. The budget cannot be
// overshot by starting too much: a task reserves the most it can use (every byte of the request counted as a
// token, plus the limit of the answer that is sent along) and is settled against what the server reported.
import type { Document } from "@layouthero/core";
import { ProposalEngine, SharedBudgetLedger, runAgentTasks, type AgentTasksReport } from "@layouthero/proposal";
import { createPriceTable, type BackoffWait } from "@layouthero/provider";
import type { BriefLoader } from "./aiBrief.ts";
import { prepareAiRequest } from "./aiContext.ts";
import { AI_REQUEST_TIMEOUT_MS, runAiProposal, type AiFailure } from "./aiPipeline.ts";
import type { SavedAiProfile } from "./aiProfiles.ts";
import { closeAiRuns, spentByTask, usageCounts } from "./aiRuns.ts";
import { EXPLORE_MAX_CONCURRENCY } from "./exploreDirections.ts";
import { keptTextsNote } from "./AiKeptTexts.tsx";

export const MIN_TASKS = 2;
export const MAX_TASKS = 4;
/** What a server adds around the two messages (roles, separators). */
const MESSAGE_OVERHEAD_TOKENS = 64;

export interface AiTaskInput {
  id: string;
  command: string;
  frameId: string;
  /** The person chose this command after a conflict with the brief. */
  acceptBriefConflict?: boolean;
}

export type AiTaskStatus = "queued" | "waiting_for_budget" | "running";

/** What the model is told about its area; operations outside it are refused whatever it does. */
export function buildTaskBrief({ command, frameId }: Pick<AiTaskInput, "command" | "frameId">): string {
  return `${command.trim()}\n\nChange only layers in the frame ${frameId}. Do not change tokens, components or pages.`;
}

/** The most tokens a task can use: no tokenizer makes more tokens than there are bytes. Null: it cannot be sent. */
export async function taskReservation(profile: SavedAiProfile, document: Document, task: AiTaskInput, answerTokens: number): Promise<{ input: number; output: number } | null> {
  const request = await prepareAiRequest({ profile, brief: buildTaskBrief(task), document, selectionIds: [task.frameId], answerTokens });
  if (request.tooLarge) return null;
  return { input: new TextEncoder().encode((request.system ?? "") + request.prompt).length + MESSAGE_OVERHEAD_TOKENS, output: answerTokens };
}

/** One token is one unit, whatever its kind: the budget is about tokens, prices are shown per task (AI04). */
function tokenLedger(profile: SavedAiProfile, limit: number): SharedBudgetLedger {
  const rates = { input_per_million: 1e6, cached_input_per_million: 1e6, output_per_million: 1e6, tool_call: 0 };
  return new SharedBudgetLedger({ limit, price_table: createPriceTable({ id: "tokens", effective_date: "1970-01-01", currency: "TOKENS", models: [{ provider_id: profile.id, model: profile.model, rates }] }) });
}

export interface AiTaskResult {
  input: AiTaskInput;
  taskId: string | null;
  summary: string;
  /** Null: the task has a usable result. */
  failure: AiFailure | null;
}

export interface AiTasksResult {
  report: AgentTasksReport;
  tasks: AiTaskResult[];
  baseRevision: number;
}

export async function runAiTasks(input: {
  profile: SavedAiProfile;
  document: Document;
  tasks: readonly AiTaskInput[];
  budgetTokens: number;
  answerTokens: number;
  loadBrief?: BriefLoader;
  timeoutMs?: number;
  signal?: AbortSignal;
  onStatus?: (id: string, status: AiTaskStatus) => void;
  onBackoff?: (id: string, wait: BackoffWait | null) => void;
}): Promise<{ ok: true; value: AiTasksResult } | { ok: false; failure: AiFailure }> {
  const { profile, document, tasks, answerTokens } = input;
  const reservations = await Promise.all(tasks.map((task) => taskReservation(profile, document, task, answerTokens)));
  const tooLarge = reservations.indexOf(null);
  if (tooLarge >= 0) {
    const { tooLarge: params } = await prepareAiRequest({ profile, brief: buildTaskBrief(tasks[tooLarge]!), document, selectionIds: [tasks[tooLarge]!.frameId], answerTokens });
    return { ok: false, failure: { kind: "context_too_large", message: "CONTEXT_MINIMUM_EXCEEDS_BUDGET", params: { ...params! } } };
  }
  const engine = new ProposalEngine();
  const results = new Map<string, AiTaskResult>(tasks.map((task) => [task.id, { input: task, taskId: null, summary: "", failure: null }]));
  const outcome = await runAgentTasks(document, {
    ledger: tokenLedger(profile, input.budgetTokens),
    timeout_ms: input.timeoutMs ?? AI_REQUEST_TIMEOUT_MS,
    max_concurrency: EXPLORE_MAX_CONCURRENCY,
    ...(input.signal ? { signal: input.signal } : {}),
    ...(input.onStatus ? { on_status: input.onStatus } : {}),
    tasks: tasks.map((task, index) => ({
      id: task.id,
      // Tokens can be bound to a layer of the frame, not changed: that tool is not in the list.
      area: { id: task.frameId, frame_ids: [task.frameId], token_ids: document.tokens.map((token) => token.id.value) },
      allowed_tools: ["read", "propose", "write_nodes"],
      provider_id: profile.id,
      model: profile.model,
      reserved_usage: { input_tokens: reservations[index]!.input, output_tokens: reservations[index]!.output },
      generate: async ({ snapshot, signal, spent }) => {
        spent(null);
        const result = await runAiProposal({
          profile,
          brief: buildTaskBrief(task),
          document: snapshot,
          selectionIds: [task.frameId],
          engine,
          signal,
          answerTokens,
          ...(input.timeoutMs ? { timeoutMs: input.timeoutMs } : {}),
          ...(input.loadBrief ? { loadBrief: input.loadBrief } : {}),
          ...(task.acceptBriefConflict ? { acceptBriefConflict: true } : {}),
          onBackoff: (wait) => input.onBackoff?.(task.id, wait),
        });
        spent(result.ok && result.usage ? usageCounts(result.usage) : spentByTask(result.taskId));
        const known = results.get(task.id)!;
        known.taskId = result.taskId;
        if (!result.ok) {
          known.failure = result.failure;
          throw new Error(result.failure.message);
        }
        known.summary = [result.summary, keptTextsNote(result.keptTexts)].filter(Boolean).join(" ");
        // The branch is what is decided on; this copy of the proposal is not used further.
        engine.rejectProposal(result.proposal.id);
        return { operations: result.proposal.operations, rationale: result.summary || task.command, tradeoffs: task.frameId };
      },
    })),
  });
  if (!outcome.ok) return { ok: false, failure: { kind: "provider_error", message: outcome.error.message } };
  for (const agent of outcome.value.agents) {
    const known = results.get(agent.agent_id)!;
    if (agent.status === "completed" || known.failure) continue;
    const kind = agent.status === "cancelled" ? "cancelled" : agent.error?.code === "TIMEOUT" ? "timeout" : agent.status === "budget_rejected" ? "shared_budget_exceeded" : agent.error?.code === "AREA_VIOLATION" || agent.error?.code === "TOOL_NOT_ALLOWED" ? "outside_area" : "rejected";
    known.failure = { kind, message: agent.error?.message ?? "" };
    // Nothing is left to decide about an answer that cannot be used.
    if (known.taskId) closeAiRuns([known.taskId]);
  }
  return { ok: true, value: { report: outcome.value, tasks: [...results.values()], baseRevision: document.manifest.revision } };
}
