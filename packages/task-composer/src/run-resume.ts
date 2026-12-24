// Run journal and resume — AI05.
// Persists run id, last confirmed stage and issued budget plus every event.
// A response received before validation can be resumed for validation without
// sending the request again or charging local usage twice. When provider state
// is unknown, resume requires an explicit provider state check before retry.

import {
  computeTaskCost,
  type PriceTable,
  type TaskCostReport,
  type TaskUsageCounts,
  type TaskUsageResponse,
} from "@layouthero/provider";

export type RunStage = "created" | "requested" | "response_received" | "validated" | "proposal_created";

export type RunEventType =
  | "run_created"
  | "budget_issued"
  | "request_sent"
  | "response_received"
  | "interrupted"
  | "resumed"
  | "validation_started"
  | "validated"
  | "validation_failed"
  | "proposal_created"
  | "provider_state_unknown"
  | "provider_state_checked"
  | "retry_started"
  | "resend_accepted"
  | "response_dropped";

export interface RunJournalEvent {
  seq: number;
  type: RunEventType;
  timestamp: string;
  stage: RunStage;
  data?: Record<string, unknown>;
}

export interface IssuedBudget {
  max_tokens: number;
  reserve_output_tokens: number;
  max_cost: number | null;
  currency: string | null;
}

export interface SavedRunResponse {
  response_id: string;
  content: unknown;
  usage: TaskUsageResponse;
}

export type ProviderRunState = "completed" | "not_received" | "unknown";

export type JournalProviderState = "known_completed" | "known_not_received" | "unknown";

export interface RunRecord {
  schema: "layouthero.run-journal.v1";
  run_id: string;
  provider_id: string;
  model: string;
  stage: RunStage;
  last_confirmed_stage: RunStage;
  issued_budget: IssuedBudget;
  price_table: PriceTable;
  usage: TaskUsageResponse[];
  response?: SavedRunResponse;
  provider_state: JournalProviderState;
  events: RunJournalEvent[];
  created_at: string;
  updated_at: string;
}

export interface StartRunInput {
  run_id?: string;
  provider_id: string;
  model: string;
  issued_budget: IssuedBudget;
  price_table: PriceTable;
}

export interface ResponseReceivedInput {
  response_id: string;
  ok: boolean;
  content?: unknown;
  error_code?: string;
  usage?: TaskUsageCounts;
}

export type ResumeValidationOutcome =
  | { ok: true; proposal_id?: string }
  | { ok: false; error: { code: string; message: string } };

export interface ResumeOptions {
  validate?: (response: SavedRunResponse, record: RunRecord) => Promise<ResumeValidationOutcome> | ResumeValidationOutcome;
  checkProviderState?: (runId: string) => Promise<ProviderRunState> | ProviderRunState;
  /** A person accepts that a request with an unknown fate may be charged twice. */
  accept_unknown?: boolean;
  retry?: (record: RunRecord) => Promise<void> | void;
}

export type ResumeResult =
  | {
      ok: true;
      stage: RunStage;
      last_confirmed_stage: RunStage;
      reused_response: boolean;
      charged_again: boolean;
      retry_started: boolean;
      validation?: ResumeValidationOutcome;
      cost_report: TaskCostReport;
      events: RunJournalEvent[];
    }
  | {
      ok: false;
      error: { code: string; message: string };
      reused_response: boolean;
      charged_again: boolean;
      retry_started: boolean;
      cost_report: TaskCostReport | null;
      events: RunJournalEvent[];
    };

function nowIso(): string {
  return new Date().toISOString();
}

function cloneRecord(record: RunRecord): RunRecord {
  return structuredClone(record);
}

let runSequence = 0;

export class RunJournal {
  private runs = new Map<string, RunRecord>();

  /** Create a new journal and load a serialized run record into it. */
  static fromJSON(json: string): RunJournal {
    const parsed = JSON.parse(json) as RunRecord;
    if (!parsed || parsed.schema !== "layouthero.run-journal.v1" || typeof parsed.run_id !== "string") {
      throw new Error("Invalid run journal record.");
    }
    const journal = new RunJournal();
    journal.runs.set(parsed.run_id, structuredClone(parsed));
    return journal;
  }

  private pushEvent(
    record: RunRecord,
    type: RunEventType,
    data?: Record<string, unknown>,
  ): RunJournalEvent {
    const event: RunJournalEvent = {
      seq: record.events.length + 1,
      type,
      timestamp: nowIso(),
      stage: record.stage,
      ...(data ? { data } : {}),
    };
    record.events.push(event);
    record.updated_at = event.timestamp;
    return event;
  }

  startRun(input: StartRunInput): RunRecord {
    runSequence += 1;
    const runId =
      input.run_id ??
      `run-${crypto.randomUUID?.() ?? `fallback-${runSequence}`}`;
    if (this.runs.has(runId)) {
      throw new Error(`Run "${runId}" already exists in the journal.`);
    }
    const now = nowIso();
    const record: RunRecord = {
      schema: "layouthero.run-journal.v1",
      run_id: runId,
      provider_id: input.provider_id,
      model: input.model,
      stage: "created",
      last_confirmed_stage: "created",
      issued_budget: { ...input.issued_budget },
      price_table: structuredClone(input.price_table),
      usage: [],
      provider_state: "known_not_received",
      events: [],
      created_at: now,
      updated_at: now,
    };
    this.runs.set(runId, record);
    this.pushEvent(record, "run_created", {
      provider_id: record.provider_id,
      model: record.model,
    });
    this.pushEvent(record, "budget_issued", {
      max_tokens: record.issued_budget.max_tokens,
      reserve_output_tokens: record.issued_budget.reserve_output_tokens,
      max_cost: record.issued_budget.max_cost,
      currency: record.issued_budget.currency,
    });
    return cloneRecord(record);
  }

  getRun(runId: string): RunRecord | undefined {
    const record = this.runs.get(runId);
    return record ? cloneRecord(record) : undefined;
  }

  markRequested(runId: string, requestId?: string): RunRecord {
    const record = this.requireRun(runId);
    record.stage = "requested";
    record.last_confirmed_stage = "requested";
    record.provider_state = "unknown";
    this.pushEvent(record, "request_sent", requestId ? { request_id: requestId } : undefined);
    return cloneRecord(record);
  }

  markResponseReceived(runId: string, input: ResponseReceivedInput): RunRecord {
    const record = this.requireRun(runId);
    const attempt = record.usage.length + 1;
    const usage: TaskUsageResponse = {
      id: input.response_id,
      attempt,
      ok: input.ok,
      ...(input.error_code !== undefined ? { error_code: input.error_code } : {}),
      model: record.model,
      provider_id: record.provider_id,
      ...(input.usage !== undefined ? { usage: { ...input.usage } } : {}),
    };
    record.usage.push(usage);
    if (input.ok) {
      record.response = {
        response_id: input.response_id,
        content: structuredClone(input.content ?? null),
        usage,
      };
      record.stage = "response_received";
      // last_confirmed_stage stays "requested" until validation succeeds.
      record.provider_state = "known_completed";
    } else {
      // Failed attempt: provider state is unknown until checked.
      record.provider_state = "unknown";
    }
    this.pushEvent(record, "response_received", {
      response_id: input.response_id,
      attempt,
      ok: input.ok,
      ...(input.error_code !== undefined ? { error_code: input.error_code } : {}),
      input_tokens: input.usage?.input_tokens ?? 0,
      output_tokens: input.usage?.output_tokens ?? 0,
    });
    return cloneRecord(record);
  }

  /** Validate the saved response: no request and no new usage. Used by the normal flow and by `resume`. */
  async validateResponse(runId: string, validate: NonNullable<ResumeOptions["validate"]>): Promise<ResumeValidationOutcome> {
    const record = this.requireRun(runId);
    const response = record.response;
    if (!response) return { ok: false, error: { code: "RESPONSE_NOT_SAVED", message: `Run "${runId}" has no saved response.` } };
    this.pushEvent(record, "validation_started", { response_id: response.response_id });
    const outcome = await validate(response, cloneRecord(record));
    if (!outcome.ok) {
      this.pushEvent(record, "validation_failed", { code: outcome.error.code });
      return outcome;
    }
    record.stage = "validated";
    record.last_confirmed_stage = "validated";
    this.pushEvent(record, "validated", {
      response_id: response.response_id,
      ...(outcome.proposal_id !== undefined ? { proposal_id: outcome.proposal_id } : {}),
    });
    if (outcome.proposal_id !== undefined) {
      record.stage = "proposal_created";
      record.last_confirmed_stage = "proposal_created";
      this.pushEvent(record, "proposal_created", { proposal_id: outcome.proposal_id });
    }
    return outcome;
  }

  /** Forget the response once a person decided or the run failed; usage and events stay for the cost report. */
  dropResponse(runId: string, reason: string): RunRecord {
    const record = this.requireRun(runId);
    delete record.response;
    this.pushEvent(record, "response_dropped", { reason });
    return cloneRecord(record);
  }

  /** Record an interruption (for example a crash after response, before validation). */
  interrupt(runId: string, reason: string): RunRecord {
    const record = this.requireRun(runId);
    this.pushEvent(record, "interrupted", { reason, stage: record.stage });
    return cloneRecord(record);
  }

  getEvents(runId: string): RunJournalEvent[] {
    const record = this.runs.get(runId);
    return record ? structuredClone(record.events) : [];
  }

  /** Cost report for all received responses (including failed attempts). */
  costReport(runId: string): TaskCostReport | undefined {
    const record = this.runs.get(runId);
    if (!record) return undefined;
    return computeTaskCost(record.usage, record.price_table);
  }

  /** Serialize the run record (id, last confirmed stage, issued budget, usage, events). */
  exportRun(runId: string): string {
    const record = this.requireRun(runId);
    return JSON.stringify(cloneRecord(record));
  }

  /**
   * Resume a run. With a saved response awaiting validation, only validation
   * runs: no provider request, no new usage entry, no extra charge. Without a
   * response, unknown provider state requires checkProviderState before retry.
   */
  async resume(runId: string, options: ResumeOptions = {}): Promise<ResumeResult> {
    const record = this.runs.get(runId);
    if (!record) {
      return {
        ok: false,
        error: { code: "RUN_NOT_FOUND", message: `Run "${runId}" not found.` },
        reused_response: false,
        charged_again: false,
        retry_started: false,
        cost_report: null,
        events: [],
      };
    }
    this.pushEvent(record, "resumed", {
      stage: record.stage,
      last_confirmed_stage: record.last_confirmed_stage,
    });

    // A proposal nobody decided on yet is opened again from its saved response.
    if ((record.stage === "response_received" || record.stage === "proposal_created") && record.response) {
      const outcome: ResumeValidationOutcome = options.validate
        ? await this.validateResponse(runId, options.validate)
        : { ok: false, error: { code: "VALIDATION_REQUIRED", message: "A saved response can only resume through validation." } };
      const common = {
        reused_response: true,
        charged_again: false,
        retry_started: false,
        cost_report: computeTaskCost(record.usage, record.price_table),
        events: structuredClone(record.events),
      };
      if (!outcome.ok) return { ok: false, error: outcome.error, ...common };
      return { ok: true, stage: record.stage, last_confirmed_stage: record.last_confirmed_stage, validation: outcome, ...common };
    }

    if (record.stage === "validated" || record.stage === "proposal_created") {
      return {
        ok: false,
        error: {
          code: "RUN_NOT_RESUMABLE",
          message: `Run "${runId}" is already ${record.stage}.`,
        },
        reused_response: false,
        charged_again: false,
        retry_started: false,
        cost_report: computeTaskCost(record.usage, record.price_table),
        events: structuredClone(record.events),
      };
    }

    // No saved response: a retry is allowed only after checking provider state.
    const mustCheck = record.provider_state !== "known_not_received" || record.stage === "requested";
    if (mustCheck && options.accept_unknown) {
      // The earlier request stays in the bill as an attempt whose usage nobody knows.
      if (record.events.filter((event) => event.type === "request_sent").length > record.usage.length) {
        record.usage.push({
          id: `${runId}-interrupted-${record.usage.length + 1}`,
          attempt: record.usage.length + 1,
          ok: false,
          error_code: "PROVIDER_STATE_UNKNOWN",
          model: record.model,
          provider_id: record.provider_id,
        });
      }
      this.pushEvent(record, "resend_accepted", { provider_state: record.provider_state });
    } else if (mustCheck) {
      if (!options.checkProviderState) {
        this.pushEvent(record, "provider_state_unknown", {
          reason: "provider_state_check_required_before_retry",
        });
        return {
          ok: false,
          error: {
            code: "PROVIDER_STATE_UNKNOWN",
            message:
              "Provider state is unknown; check the provider state before retrying.",
          },
          reused_response: false,
          charged_again: false,
          retry_started: false,
          cost_report: computeTaskCost(record.usage, record.price_table),
          events: structuredClone(record.events),
        };
      }
      const checked = await options.checkProviderState(runId);
      if (checked === "unknown") {
        this.pushEvent(record, "provider_state_unknown", {
          reason: "provider_reported_unknown_state",
        });
        return {
          ok: false,
          error: {
            code: "PROVIDER_STATE_UNKNOWN",
            message:
              "Provider state is still unknown; resolve it before retrying.",
          },
          reused_response: false,
          charged_again: false,
          retry_started: false,
          cost_report: computeTaskCost(record.usage, record.price_table),
          events: structuredClone(record.events),
        };
      }
      this.pushEvent(record, "provider_state_checked", { state: checked });
      if (checked === "completed") {
        record.provider_state = "known_completed";
        return {
          ok: false,
          error: {
            code: "PROVIDER_STATE_COMPLETED",
            message:
              "Provider reports the response was completed; reconcile the response instead of retrying.",
          },
          reused_response: false,
          charged_again: false,
          retry_started: false,
          cost_report: computeTaskCost(record.usage, record.price_table),
          events: structuredClone(record.events),
        };
      }
      record.provider_state = "known_not_received";
    }

    let retryStarted = false;
    if (options.retry) {
      this.pushEvent(record, "retry_started", {});
      record.stage = "requested";
      record.last_confirmed_stage = "requested";
      delete record.response;
      retryStarted = true;
      await options.retry(cloneRecord(record));
    }
    return {
      ok: true,
      stage: record.stage,
      last_confirmed_stage: record.last_confirmed_stage,
      reused_response: false,
      charged_again: false,
      retry_started: retryStarted,
      cost_report: computeTaskCost(record.usage, record.price_table),
      events: structuredClone(record.events),
    };
  }

  private requireRun(runId: string): RunRecord {
    const record = this.runs.get(runId);
    if (!record) {
      throw new Error(`Run "${runId}" not found in the journal.`);
    }
    return record;
  }
}

export function createRunJournal(): RunJournal {
  return new RunJournal();
}
