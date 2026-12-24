// Redacted job cost counters — C5-02.
// Local-only usage meters: call counts, durations, payload byte sizes and
// optional token counts. No billing: no prices, currencies, amounts, invoices
// or payment identifiers are ever recorded. All free-text fields are redacted
// before they enter a record.

import { redactSecrets } from "./redact";

export type CostToolName = "read" | "propose" | "apply" | "render";

export interface JobCostInput {
  provider_id: string;
  tool: CostToolName;
  ok: boolean;
  error_code?: string;
  message?: string;
  started_at?: string;
  duration_ms: number;
  request_bytes?: number;
  response_bytes?: number;
  tokens_in?: number;
  tokens_out?: number;
}

export interface JobCostRecord {
  job_id: string;
  provider_id: string;
  tool: CostToolName;
  ok: boolean;
  error_code?: string;
  message?: string;
  started_at: string;
  duration_ms: number;
  request_bytes: number;
  response_bytes: number;
  tokens_in?: number;
  tokens_out?: number;
}

export interface CostTotals {
  jobs: number;
  ok: number;
  failed: number;
  duration_ms: number;
  request_bytes: number;
  response_bytes: number;
  tokens_in: number;
  tokens_out: number;
}

export interface JobCostSnapshot {
  schema: "layouthero.job-costs.v1";
  /** Explicit marker: these counters are usage-only, never billing. */
  billing: "none";
  generated_at: string;
  totals: CostTotals;
  by_provider: Record<string, CostTotals>;
  jobs: JobCostRecord[];
}

/** Maximum retained job records; totals keep counting beyond this window. */
export const MAX_JOB_RECORDS = 500;

function emptyTotals(): CostTotals {
  return {
    jobs: 0,
    ok: 0,
    failed: 0,
    duration_ms: 0,
    request_bytes: 0,
    response_bytes: 0,
    tokens_in: 0,
    tokens_out: 0,
  };
}

function addInto(totals: CostTotals, record: JobCostRecord): void {
  totals.jobs += 1;
  if (record.ok) totals.ok += 1;
  else totals.failed += 1;
  totals.duration_ms += record.duration_ms;
  totals.request_bytes += record.request_bytes;
  totals.response_bytes += record.response_bytes;
  totals.tokens_in += record.tokens_in ?? 0;
  totals.tokens_out += record.tokens_out ?? 0;
}

function nonNegativeInt(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

function redactedString(value: string): string {
  return String(redactSecrets(value));
}

/** Estimate the serialized byte size of a payload (Uint8Array counted raw). */
export function estimatePayloadBytes(value: unknown): number {
  if (value instanceof Uint8Array) return value.byteLength;
  try {
    return new TextEncoder().encode(JSON.stringify(value ?? null)).byteLength;
  } catch {
    return 0;
  }
}

export class JobCostMeter {
  private jobs: JobCostRecord[] = [];
  private totals: CostTotals = emptyTotals();
  private byProvider = new Map<string, CostTotals>();
  private sequence = 0;

  /** Record one finished provider job. Free-text fields are redacted. */
  record(input: JobCostInput): JobCostRecord {
    this.sequence += 1;
    const record: JobCostRecord = {
      job_id: `job-${this.sequence}`,
      provider_id: redactedString(input.provider_id),
      tool: input.tool,
      ok: input.ok,
      started_at: input.started_at ?? new Date().toISOString(),
      duration_ms: nonNegativeInt(input.duration_ms),
      request_bytes: nonNegativeInt(input.request_bytes),
      response_bytes: nonNegativeInt(input.response_bytes),
    };
    if (input.error_code !== undefined) record.error_code = redactedString(input.error_code);
    if (input.message !== undefined) record.message = redactedString(input.message);
    if (input.tokens_in !== undefined) record.tokens_in = nonNegativeInt(input.tokens_in);
    if (input.tokens_out !== undefined) record.tokens_out = nonNegativeInt(input.tokens_out);

    this.jobs.push(record);
    if (this.jobs.length > MAX_JOB_RECORDS) this.jobs.shift();
    addInto(this.totals, record);
    let providerTotals = this.byProvider.get(record.provider_id);
    if (!providerTotals) {
      providerTotals = emptyTotals();
      this.byProvider.set(record.provider_id, providerTotals);
    }
    addInto(providerTotals, record);
    return record;
  }

  /** Aggregate counters plus the retained (redacted) job records. */
  snapshot(): JobCostSnapshot {
    const byProvider: Record<string, CostTotals> = {};
    for (const [id, totals] of this.byProvider) {
      byProvider[id] = { ...totals };
    }
    return {
      schema: "layouthero.job-costs.v1",
      billing: "none",
      generated_at: new Date().toISOString(),
      totals: { ...this.totals },
      by_provider: byProvider,
      jobs: this.jobs.map((job) => ({ ...job })),
    };
  }

  /** JSON-safe diagnostics export (same redacted data as snapshot). */
  exportDiagnostics(): JobCostSnapshot {
    return this.snapshot();
  }

  /** Clear all counters and records. */
  reset(): void {
    this.jobs = [];
    this.totals = emptyTotals();
    this.byProvider.clear();
    this.sequence = 0;
  }
}
