// D02 / UX14: one AI pipeline for Review and the Design dock.
// brief + compact document context -> saved local profile (LocalModelGateway) -> model output
// -> validateOperationBatch (AI06, reject-all) -> isolated proposal diff. Never mutates the document.
import { sha256Hex, type Document, type Operation } from "@layouthero/core";
import {
  ProposalEngine,
  buildProposalDependencyGraph,
  collectExistingIds,
  validateOperationBatch,
  type Proposal,
  type ProposalDependencyGraph,
} from "@layouthero/proposal";
import { ScopedTaskComposer, estimateTokensFromText, type TaskContext } from "@layouthero/task-composer";
import {
  ProviderConnectionLog,
  ProviderErrorCode,
  connectLocalModel,
  connectOpenAiChat,
  createCancelToken,
  createLocalModelGateway,
  type BackoffListener,
  type CancelToken,
  type Provider,
  type ProviderProposeOutput,
  type ProviderUsage,
} from "@layouthero/provider";
import { translateNow } from "../i18n/index.ts";
import { getAiProfilesSnapshot, profileApi, subscribeAiProfiles, toLocalModelProfile, type SavedAiProfile } from "./aiProfiles.ts";
import { buildOpenAiSystemPrompt } from "./aiSystemPrompt.ts";
import { buildAiContext, prepareAiRequest, type AiContextSummary } from "./aiContext.ts";
import { allNodes, keepUnseenTexts, type KeptText } from "./aiTextGuard.ts";
import { getAiBudget, reserveAiTokens, type AiBudgetReservation } from "./aiBudget.ts";
import { reopenAiRun, trackAiRun, usageCounts, type AiRunTracker } from "./aiRuns.ts";
import { getAiRun } from "./aiMemory.ts";
import { sameDesign } from "./sameDesign.ts";
import { briefConflictFailure, requestBriefConflict, type AiBriefConflict, type BriefLoader } from "./aiBrief.ts";
import type { DataClass } from "@layouthero/secrets";
import { authorizeOutbound, onOutboundRevoked, resolveServiceSecret, type OutboundService } from "../secrets/outboundGate.ts";

/** Local models can be slow; the probe and the request share this bound. */
export const AI_REQUEST_TIMEOUT_MS = 60_000;

export {
  buildAiContext,
  buildAiPrompt,
  contextFrameIds,
  nestedPrivateLayerIds,
  prepareAiRequest,
  privateLayerIds,
  privateRootIds,
  type AiContextSummary,
} from "./aiContext.ts";

export type AiFailureKind =
  | "no_profile"
  | "endpoint_blocked"
  | "unreachable"
  | "timeout"
  | "rate_limited"
  | "auth_failed"
  | "budget_exceeded"
  | "cancelled"
  | "invalid_output"
  | "rejected"
  | "empty"
  | "context_blocked"
  | "selection_gone"
  | "context_too_large"
  | "brief_conflict"
  | "shared_budget_exceeded"
  | "outside_area"
  | "consent_revoked"
  | "provider_state_unknown"
  | "outbound_blocked"
  | "vault_locked"
  | "key_missing"
  | "provider_error";

export interface AiFailure {
  kind: AiFailureKind;
  /** Technical detail (English, from the provider/validator); the UI adds a Polish title. */
  message: string;
  issues?: string[];
  /** Values the user-facing text names. */
  params?: Record<string, string | number>;
  /** With `brief_conflict`: the requirement the command goes against. */
  briefConflict?: AiBriefConflict;
}

export type AiRunStage = "connecting" | "generating" | "validating";

/** The gateway identity of a saved profile. */
export function outboundServiceOf(profile: SavedAiProfile): OutboundService {
  return { kind: "ai", id: profile.id, endpoint: profile.endpoint, ...(profile.keyRef ? { keyRef: profile.keyRef } : {}) };
}

/** Data classes of one AI request: the brief, the document context and (when the profile has one) the key. */
export function aiRequestDataClasses(summary: AiContextSummary, hasKey: boolean): DataClass[] {
  return ["user-prompt", ...summary.dataClasses, ...(hasKey ? (["credentials"] as DataClass[]) : [])];
}

export interface AiProposalSuccess {
  ok: true;
  /** New for every run, so a retry is distinguishable from the run it repeats. */
  runId: string;
  /** The task this run belongs to: attempts at the same request share it, its journal and its bill. */
  taskId: string;
  /** The document the request was made from; the proposal's "before". */
  base: Document;
  proposal: Proposal;
  graph: ProposalDependencyGraph;
  summary: string;
  /** Layers whose new words were left out: the model was not shown their text whole. */
  keptTexts: KeptText[];
  context: AiContextSummary;
  provider: { id: string; name: string; endpoint: string; model: string };
  elapsedMs: number;
  tokensEstimated?: number;
  /** Token counts the server reported for this request; absent when it reported none. */
  usage?: ProviderUsage;
  /** Estimate (not a measurement) of the tokens of the prompt that was sent. */
  inputTokensEstimate: number;
}

export type AiProposalResult = AiProposalSuccess | { ok: false; runId: string; taskId: string; failure: AiFailure };

/** Creates the provider for a saved profile. Default: validated loopback + capability probe. */
export type AiProviderFactory = (
  profile: SavedAiProfile,
  options: {
    timeoutMs: number;
    log: ProviderConnectionLog;
    /** From the unlocked vault; used for this connection only. */
    apiKey?: string;
    /** Cancels the connection probe, including a 429/503 wait. */
    signal?: CancelToken;
    onBackoff?: BackoffListener;
  },
) => Promise<Provider>;

export const connectSavedProfile: AiProviderFactory = async (profile, options) => {
  if (profileApi(profile) === "openai-chat") {
    // Stock Ollama / llama.cpp / LM Studio: same loopback allowlist, same pipeline after the call.
    const connection = await connectOpenAiChat(toLocalModelProfile(profile, options.timeoutMs), {
      systemPrompt: buildOpenAiSystemPrompt(),
      log: options.log,
      timeoutMs: options.timeoutMs,
      ...(options.apiKey ? { apiKey: options.apiKey } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.onBackoff ? { onBackoff: options.onBackoff } : {}),
    });
    return connection.provider;
  }
  const connection = await connectLocalModel(toLocalModelProfile(profile, options.timeoutMs), {
    log: options.log,
    timeoutMs: options.timeoutMs,
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.onBackoff ? { onBackoff: options.onBackoff } : {}),
  });
  return connection.provider;
};

let factoryOverride: AiProviderFactory | null = null;

/** Tests inject a fake provider here; production code never sets it. */
export function setAiProviderFactoryForTests(factory: AiProviderFactory | null): void {
  factoryOverride = factory;
}

function commandOf(entry: unknown): unknown {
  if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) {
    const record = entry as Record<string, unknown>;
    if (record.kind === undefined && typeof record.command === "object" && record.command !== null) return record.command;
  }
  return entry;
}

/** Validate raw model operations with AI06. One invalid command rejects the whole batch. */
export function validateModelOperations(
  document: Document,
  rawOperations: unknown,
): { ok: true; operations: Operation[] } | { ok: false; failure: AiFailure } {
  if (!Array.isArray(rawOperations)) {
    return { ok: false, failure: { kind: "invalid_output", message: "Model output has no `operations` list." } };
  }
  if (rawOperations.length === 0) {
    return { ok: false, failure: { kind: "empty", message: "Model proposed no operations." } };
  }
  const validation = validateOperationBatch(
    {
      schema_version: "1",
      document_id: document.manifest.document_id.value,
      commands: rawOperations.map((entry, index) => ({ id: `cmd-${index}`, command: commandOf(entry) })),
    },
    { expected_document_id: document.manifest.document_id.value },
  );
  if (!validation.ok) {
    return {
      ok: false,
      failure: {
        kind: "rejected",
        message: validation.error.message,
        issues: validation.error.issues.map((issue) => `${issue.index !== null ? `#${issue.index + 1} ` : ""}${issue.code}`),
      },
    };
  }
  return { ok: true, operations: validation.operations };
}

function failureFromProviderCode(code: string, message: string): AiFailure {
  switch (code) {
    case ProviderErrorCode.ENDPOINT_UNREACHABLE:
      return { kind: "unreachable", message };
    case ProviderErrorCode.REQUEST_TIMEOUT:
      return { kind: "timeout", message };
    case ProviderErrorCode.REQUEST_CANCELLED:
      return { kind: "cancelled", message };
    case ProviderErrorCode.AUTHENTICATION_REQUIRED:
    case ProviderErrorCode.AUTHENTICATION_FAILED:
      return { kind: "auth_failed", message };
    case ProviderErrorCode.RATE_LIMITED:
      return { kind: "rate_limited", message };
    case ProviderErrorCode.LOCAL_ENDPOINT_NOT_ALLOWED:
    case ProviderErrorCode.LOCAL_ENDPOINT_NOT_LOOPBACK:
      return { kind: "endpoint_blocked", message };
    case ProviderErrorCode.SCHEMA_VALIDATION_ERROR:
      return { kind: "invalid_output", message };
    default:
      return { kind: "provider_error", message };
  }
}

/** A server's answer is data: only two non-negative whole numbers count as usage. */
function validUsage(usage: ProviderProposeOutput["usage"]): boolean {
  const whole = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
  return (
    [usage?.input_tokens, usage?.output_tokens].every(whole) &&
    [usage?.cached_input_tokens, usage?.tool_calls].every((value) => value === undefined || whole(value)) &&
    (usage?.cached_input_tokens ?? 0) <= usage!.input_tokens
  );
}

/** What the journal keeps of the texts that were sent whole: enough to see later that one has changed. */
async function textDigests(document: Document, ids: readonly string[]): Promise<Record<string, string>> {
  const nodes = allNodes(document);
  return Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await sha256Hex(nodes.get(id)?.text?.characters ?? "")] as const)));
}

async function unchangedTexts(document: Document, sent: Record<string, string>): Promise<string[]> {
  const now = await textDigests(document, Object.keys(sent));
  return Object.keys(sent).filter((id) => now[id] === sent[id]);
}

function changesNothing(document: Document, engine: ProposalEngine, operations: Operation[], { diff }: Proposal): boolean {
  if (diff.added_ids.length + diff.removed_ids.length + diff.modified_ids.length > 0) return false;
  // The list of ids has no page names, styles or fonts.
  const preview = engine.previewOperations(document, operations);
  return preview.ok && sameDesign(document, preview.value.document);
}

/** AI06 validation, dependency graph and isolated draft. The same for a fresh answer and for a saved one. */
function proposalFromAnswer(document: Document, engine: ProposalEngine, answer: Pick<ProviderProposeOutput, "summary" | "operations">, context: TaskContext, shown: ReadonlySet<string>) {
  const validated = validateModelOperations(document, answer.operations);
  if (!validated.ok) return validated;
  const rejected = (message: string) => ({ ok: false as const, failure: { kind: "rejected" as const, message } });
  const { operations, kept } = keepUnseenTexts(document, validated.operations, shown);
  if (operations.length === 0) {
    const params = { name: kept.map((entry) => entry.name.trim() || translateNow("ai.subject.unnamed")).join(", "), why: kept.every((entry) => entry.reason === "long") ? "long" : "unseen" };
    return { ok: false as const, failure: { kind: "empty" as const, message: "Only new words for texts that were not sent whole.", params } };
  }
  const graph = buildProposalDependencyGraph(operations, collectExistingIds(document));
  if (!graph.ok) return rejected(graph.error.message);
  const created = engine.createProposal(document, operations, context);
  if (!created.ok) return rejected(created.error.message);
  // Values that are there already: an answer to apply that would change nothing.
  if (changesNothing(document, engine, operations, created.value)) {
    engine.rejectProposal(created.value.id);
    return { ok: false as const, failure: { kind: "empty" as const, message: "The operations write what the document has already." } };
  }
  return { ok: true as const, proposal: created.value, graph: graph.graph, keptTexts: kept, summary: typeof answer.summary === "string" ? answer.summary.slice(0, 500) : "" };
}

export interface RunAiProposalInput {
  profile: SavedAiProfile | null;
  brief: string;
  document: Document;
  /** Selected node ids (dock) or the chosen frame (Review). */
  selectionIds: readonly string[];
  engine: ProposalEngine;
  signal?: AbortSignal;
  actorId?: string;
  timeoutMs?: number;
  log?: ProviderConnectionLog;
  onStage?: (stage: AiRunStage) => void;
  /** An earlier task to try again: the attempt joins its journal and its bill. */
  taskId?: string;
  /** The person accepts that an interrupted request may be charged twice (AI05). */
  acceptUnknown?: boolean;
  /** Upper limit of the answer for this request (AI12). */
  answerTokens?: number;
  /** Limit of the whole request when two models must get the same one (AI18). */
  contextTokens?: number;
  /** AI10: the project's brief. A command against a "must" requirement stops before anything is sent. */
  loadBrief?: BriefLoader;
  /** The person has seen the conflict with the brief and chose what to send. */
  acceptBriefConflict?: boolean;
  /** Told while the request waits on a 429/503 backoff, and with null when the wait ends. */
  onBackoff?: BackoffListener;
}

/**
 * Settle as cancelled as soon as the user cancels, even if the adapter has not noticed yet.
 * Whatever `work` delivers later is dropped.
 */
function unlessCancelled<T>(work: Promise<T>, token: CancelToken): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const cancelled = () => reject(Object.assign(new Error("Cancelled."), { code: ProviderErrorCode.REQUEST_CANCELLED }));
    if (token.cancelled) cancelled();
    const stop = token.onCancel(cancelled);
    work.then(resolve, reject).finally(() => stop());
  });
}

/**
 * Run one AI task for a saved local profile and return a draft proposal (isolated diff).
 * Every failure is a typed AiFailure; the document is never touched.
 */
export async function runAiProposal(input: RunAiProposalInput): Promise<AiProposalResult> {
  const runId = `ai-run-${globalThis.crypto.randomUUID().slice(0, 8)}`;
  // Another model is another task: its answer and its price have nothing to do with the earlier ones.
  const earlier = input.taskId ? getAiRun(input.taskId) : undefined;
  const same = earlier && earlier.outcome !== "decided" && earlier.journal.provider_id === input.profile?.id && earlier.journal.model === input.profile.model;
  const taskId = same ? input.taskId! : `ai-task-${globalThis.crypto.randomUUID()}`;
  const result = await runAiTask(input, taskId);
  return { ...result, runId, taskId } as AiProposalResult;
}

/**
 * AI05: opens the saved answer of an earlier run and makes the proposal from it, against the document as it
 * is now. Nothing is sent and nothing is charged. Null when there is no saved answer.
 */
export async function resumeAiRun(input: { taskId: string; document: Document; engine: ProposalEngine }): Promise<AiProposalResult | null> {
  const reopened = reopenAiRun(input.taskId);
  if (!reopened) return null;
  const { tracker, run, content } = reopened;
  const { document } = input;
  const runId = `ai-run-${globalThis.crypto.randomUUID().slice(0, 8)}`;
  try {
    const { summary: context, wholeTexts } = await buildAiContext(document, run.selectionIds);
    // A text that changed since the request was not shown. A run stored without the list: what would be sent now.
    const shown = new Set(run.wholeTexts ? await unchangedTexts(document, run.wholeTexts) : wholeTexts);
    let made: ReturnType<typeof proposalFromAnswer> | null = null;
    await tracker.validate(() => {
      made = proposalFromAnswer(document, input.engine, (content ?? {}) as ProviderProposeOutput, {
        brief: run.command,
        selectedFrameIds: context.frameIds,
        selectedTokenIds: [],
        assetIds: [],
        revision: String(document.manifest.revision),
      }, shown);
      return made.ok ? { ok: true, proposal_id: made.proposal.id } : { ok: false, error: { code: made.failure.kind, message: made.failure.message } };
    });
    const result = made as ReturnType<typeof proposalFromAnswer> | null;
    if (!result?.ok) {
      const failure: AiFailure = result?.failure ?? { kind: "invalid_output", message: "The saved answer could not be read." };
      tracker.failed(failure.kind);
      return { ok: false, runId, taskId: input.taskId, failure };
    }
    const { proposal, graph, summary, keptTexts } = result;
    return {
      ok: true,
      runId,
      taskId: input.taskId,
      base: document,
      proposal,
      graph,
      summary,
      keptTexts,
      context,
      provider: { id: run.journal.provider_id, name: run.journal.provider_id, endpoint: run.destination, model: run.journal.model },
      elapsedMs: 0,
      inputTokensEstimate: run.inputEstimate,
    };
  } finally {
    tracker.release();
  }
}

type AiTaskResult = Omit<AiProposalSuccess, "runId" | "taskId"> | { ok: false; failure: AiFailure };

async function runAiTask(input: RunAiProposalInput, taskId: string): Promise<AiTaskResult> {
  const { profile, document, engine } = input;
  if (!profile) {
    return { ok: false, failure: { kind: "no_profile", message: "No local AI profile is configured." } };
  }
  if (!input.brief.trim()) {
    return { ok: false, failure: { kind: "invalid_output", message: "Empty brief." } };
  }
  if (input.signal?.aborted) {
    return { ok: false, failure: { kind: "cancelled", message: "Cancelled before start." } };
  }
  const timeoutMs = input.timeoutMs ?? AI_REQUEST_TIMEOUT_MS;
  const log = input.log ?? new ProviderConnectionLog();
  const token = createCancelToken();
  const onAbort = () => token.cancel();
  input.signal?.addEventListener("abort", onAbort);
  // AI08: taking the permission back stops what is running. The person's own removal of the profile counts.
  let revoked = false;
  const revoke = () => {
    revoked = true;
    token.cancel();
  };
  const isSaved = () => getAiProfilesSnapshot().profiles.some((entry) => entry.id === profile.id && entry.endpoint === profile.endpoint);
  const stopWatching = [onOutboundRevoked(revoke), ...(isSaved() ? [subscribeAiProfiles(() => void (isSaved() || revoke()))] : [])];
  const started = performance.now();
  let failure: AiFailure | null = null;
  const fail = (value: AiFailure): never => {
    failure = value;
    throw new Error(value.message);
  };

  let reservation: AiBudgetReservation | null = null;
  let tracker: AiRunTracker | null = null;
  try {
    const conflict = input.acceptBriefConflict ? null : await unlessCancelled(requestBriefConflict(input.loadBrief, input.brief, document), token);
    if (conflict) return { ok: false, failure: briefConflictFailure(conflict) };
    const context = await unlessCancelled(prepareAiRequest({ profile, brief: input.brief, document, selectionIds: input.selectionIds, ...(input.answerTokens ? { answerTokens: input.answerTokens } : {}), ...(input.contextTokens ? { contextTokens: input.contextTokens } : {}) }), token);
    if (context.summary.frameIds.length === 0 && input.selectionIds.some((id) => context.summary.excludedPrivate.includes(id))) {
      return { ok: false, failure: { kind: "context_blocked", message: "Only private or hidden layers are selected; nothing was sent." } };
    }
    // A retry of a question about layers that are gone must not ask about everything else instead.
    if (context.summary.frameIds.length === 0 && input.selectionIds.length > 0) {
      return { ok: false, failure: { kind: "selection_gone", message: "None of the selected layers is in the document any more; nothing was sent." } };
    }
    // AI03: when the part that must be there does not fit, the call stops here.
    if (context.tooLarge) {
      const { needed, available } = context.tooLarge;
      return {
        ok: false,
        failure: { kind: "context_too_large", message: `CONTEXT_MINIMUM_EXCEEDS_BUDGET: ${needed} > ${available}`, params: { needed, available } },
      };
    }
    const inputTokensEstimate = context.inputTokens;
    // M3-04.02: the limit is checked before the key is read and before any request.
    reservation = reserveAiTokens(inputTokensEstimate);
    if (!reservation) {
      const { limit, reported, estimated } = getAiBudget();
      const total = limit ?? 0;
      return {
        ok: false,
        failure: {
          kind: "budget_exceeded",
          message: `TOKEN_LIMIT: needs ${inputTokensEstimate}, limit ${total}, counted ${reported + estimated}`,
          params: { needed: inputTokensEstimate, limit: total, left: Math.max(0, total - reported - estimated) },
        },
      };
    }
    // SE06/SE11: destination + data class are checked before the key is read and before any request.
    const service = outboundServiceOf(profile);
    const decision = authorizeOutbound(service, aiRequestDataClasses(context.summary, Boolean(profile.keyRef)));
    if (!decision.ok) {
      // A wrong destination keeps its established kind (address policy); the rest is a data-flow policy block.
      const addressProblem = decision.code === "destination_not_allowed" || decision.code === "invalid_destination" || decision.code === "service_scope";
      return { ok: false, failure: { kind: addressProblem ? "endpoint_blocked" : "outbound_blocked", message: `${decision.code}: ${decision.reason}` } };
    }
    // D16: a profile that references a key needs the unlocked vault. Locked or absent: ask, never fall back.
    const keyResult = await unlessCancelled(resolveServiceSecret(service), token);
    if (!keyResult.ok) {
      if (keyResult.kind === "secret_denied") {
        return { ok: false, failure: { kind: "outbound_blocked", message: `secret_scope: ${keyResult.reason}` } };
      }
      return {
        ok: false,
        failure: {
          kind: keyResult.kind,
          message: keyResult.kind === "vault_locked" ? "Secret vault is locked." : "API key not found in the secret vault.",
        },
      };
    }
    const apiKey = keyResult.key;
    const composer = new ScopedTaskComposer({ maxRetries: 0 });
    let job;
    try {
      job = composer.createJob({
        brief: input.brief,
        selectedFrameIds: context.summary.frameIds,
        selectedTokenIds: [],
        assetIds: [],
        revision: String(document.manifest.revision),
        model: profile.model,
        // Local model on this device: no price table, so no cost cap is claimed.
        budget: { model: profile.model },
      });
    } catch (cause) {
      return {
        ok: false,
        failure: { kind: "context_blocked", message: cause instanceof Error ? cause.message : String(cause) },
      };
    }

    // AI05: from here on every stage is stored before the next one starts.
    const { frameIds, budget } = context.summary;
    const journal = await trackAiRun(
      {
        taskId,
        profile,
        projectId: document.manifest.project_id.value,
        documentId: document.manifest.document_id.value,
        command: input.brief,
        selectionIds: input.selectionIds.length > 0 ? frameIds : [],
        revision: document.manifest.revision,
        inputEstimate: inputTokensEstimate,
        payloadSha256: await sha256Hex((context.system ?? "") + context.prompt),
        destination: new URL(profile.endpoint).host,
        decisionIds: context.summary.decisions.map((entry) => entry.id),
        wholeTexts: await textDigests(document, context.wholeTexts),
        maxTokens: budget.limit,
        answerReserve: budget.answerReserve,
      },
      input.acceptUnknown === true,
    );
    if (!journal) {
      return { ok: false, failure: { kind: "provider_state_unknown", message: "PROVIDER_STATE_UNKNOWN: the earlier request may have reached the provider." } };
    }
    tracker = journal;

    let proposal: Proposal | undefined;
    let graph: ProposalDependencyGraph | undefined;
    let summary = "";
    let keptTexts: KeptText[] = [];
    let output: ProviderProposeOutput | undefined;
    const outcome = await composer.runJob(job.id, async ({ context: taskContext }) => {
      let provider: Provider;
      input.onStage?.("connecting");
      try {
        provider = await unlessCancelled((factoryOverride ?? connectSavedProfile)(profile, {
          timeoutMs,
          log,
          signal: token,
          ...(apiKey ? { apiKey } : {}),
          ...(input.onBackoff ? { onBackoff: input.onBackoff } : {}),
        }), token);
      } catch (cause) {
        const code = (cause as { code?: string })?.code ?? "";
        return fail(failureFromProviderCode(code, cause instanceof Error ? cause.message : String(cause)));
      }
      if (token.cancelled) fail({ kind: "cancelled", message: "Cancelled." });
      const gateway = createLocalModelGateway({
        local: { provider, endpoint: profile.endpoint, log },
      });
      input.onStage?.("generating");
      journal.requested();
      const result = await unlessCancelled(gateway.propose(
        {
          prompt: context.prompt,
          ...(context.maxOutputTokens ? { max_output_tokens: context.maxOutputTokens } : {}),
          context: {
            actor_id: input.actorId ?? "owner-1",
            document_id: document.manifest.document_id.value,
            project_id: document.manifest.project_id.value,
            revision: document.manifest.revision,
          },
          operations_preview: true,
        },
        token,
      ), token).catch(() => ({
        ok: false as const,
        error: { code: ProviderErrorCode.REQUEST_CANCELLED, message: "Cancelled." },
      }));
      input.onStage?.("validating");
      if (!result.ok) {
        const failed = token.cancelled
          ? { kind: "cancelled" as const, message: "Cancelled." }
          : failureFromProviderCode(result.error.code, result.error.message);
        // The model may have worked on the prompt; a refused request (401, 429, ...) costs nothing.
        if (failed.kind === "cancelled" || failed.kind === "timeout" || failed.kind === "invalid_output") {
          reservation!.settle({ estimated: inputTokensEstimate });
          journal.booked();
        }
        // Only a refusal is known to use nothing; otherwise the usage is what the server said, or unknown.
        const refused = failed.kind === "auth_failed" || failed.kind === "rate_limited";
        const paid = "details" in result.error ? (result.error.details?.usage as ProviderUsage | undefined) : undefined;
        journal.answered({
          ok: false,
          error_code: failed.kind,
          ...(refused ? { usage: { input_tokens: 0, output_tokens: 0 } } : validUsage(paid) ? { usage: usageCounts(paid!) } : {}),
        });
        fail(failed);
      } else {
        output = result.output;
        reservation!.settle(
          validUsage(output.usage)
            ? { reported: output.usage!.input_tokens + output.usage!.output_tokens }
            : { estimated: inputTokensEstimate + estimateTokensFromText(JSON.stringify([output.summary, output.operations])) },
        );
      }
      const answer = { summary: output!.summary, operations: output!.operations };
      journal.answered({ ok: true, content: answer, ...(validUsage(output!.usage) ? { usage: usageCounts(output!.usage!) } : {}) });
      journal.booked();
      if (token.cancelled) fail({ kind: "cancelled", message: "Cancelled." });
      await journal.validate(() => {
        const made = proposalFromAnswer(document, engine, answer, taskContext, new Set(context.wholeTexts));
        if (!made.ok) {
          failure = made.failure;
          return { ok: false, error: { code: made.failure.kind, message: made.failure.message } };
        }
        ({ proposal, graph, summary, keptTexts } = made);
        return { ok: true, proposal_id: made.proposal.id };
      });
      if (failure) throw new Error((failure as AiFailure).message);
      const created = proposal!;
      return {
        proposalId: created.id,
        affectedFrameIds: created.diff.affected_frame_ids.map((id) => id.value),
        changedTokenIds: [],
        summary,
      };
    });

    if (revoked) failure = { kind: "consent_revoked", message: "The profile was removed or sending was turned off." };
    if (failure || !outcome.ok || !proposal || !graph) {
      const message = outcome.ok ? "No proposal." : outcome.error.message;
      const reported: AiFailure = failure ?? { kind: input.signal?.aborted || token.cancelled ? "cancelled" : "provider_error", message };
      journal.failed(reported.kind);
      return { ok: false, failure: reported };
    }
    const history = composer.getHistory()[0];
    return {
      ok: true,
      base: document,
      proposal,
      graph,
      summary,
      keptTexts,
      context: context.summary,
      provider: { id: profile.id, name: profile.name, endpoint: profile.endpoint, model: profile.model },
      elapsedMs: Math.round(performance.now() - started),
      tokensEstimated: history?.actualTokens ?? history?.estimatedTokens,
      ...(validUsage(output?.usage) ? { usage: output!.usage! } : {}),
      inputTokensEstimate,
    };
  } catch (cause) {
    if (failure) return { ok: false, failure };
    // Stopped before the request was ready.
    if (token.cancelled) return { ok: false, failure: revoked ? { kind: "consent_revoked", message: "The profile was removed or sending was turned off." } : { kind: "cancelled", message: "Cancelled." } };
    return {
      ok: false,
      failure: { kind: "provider_error", message: cause instanceof Error ? cause.message : String(cause) },
    };
  } finally {
    reservation?.release();
    tracker?.release();
    for (const stop of stopWatching) stop();
    input.signal?.removeEventListener("abort", onAbort);
  }
}
