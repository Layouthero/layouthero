// Context token budget — AI03.
// Reserves space for the model response, keeps mandatory requirements, and
// summarizes optional fragments only from allowed fields. When even the
// mandatory minimum does not fit, the call is stopped (no send).

import { canonicalJson } from "@layouthero/core";
import type { ContextItemBase } from "./context-preview";

/** What the budget needs of one fragment; a ContextPreview item fits, and so does a whole layer. */
export type ContextBudgetItem = Pick<ContextItemBase, "id" | "kind" | "label" | "mandatory" | "tokens">;

export interface ContextBudgetRequirement {
  id: string;
  text: string;
  /** Requirements are mandatory unless explicitly marked optional. */
  mandatory?: boolean;
  /** Optional explicit token count; otherwise estimated from the text. */
  tokens?: number;
}

export interface ContextBudgetOptions {
  /** Total context window in tokens. */
  max_tokens: number;
  /** Tokens reserved for the model response. */
  reserve_output_tokens: number;
  /** Mandatory requirement fragments kept regardless of the optional budget. */
  requirements?: ContextBudgetRequirement[];
  /** Fields allowed in a summary of an optional fragment. Default: id, kind, label, field. */
  summary_allowed_fields?: string[];
  /** Item kinds that may be shortened to `summary_allowed_fields`. Default: every kind. */
  summarizable_kinds?: readonly string[];
  /** Optional token estimator; default is ceil(chars / 4). */
  estimate_tokens?: (text: string) => number;
}

export type FragmentState = "included" | "summarized" | "omitted";

export interface ContextBudgetFragment {
  id: string;
  source: "item" | "requirement";
  kind: string;
  mandatory: boolean;
  original_tokens: number;
  included_tokens: number;
  state: FragmentState;
  reason?: string;
}

export interface ContextBudgetBalance {
  max_tokens: number;
  reserve_output_tokens: number;
  available_input_tokens: number;
  mandatory_tokens: number;
  included_optional_tokens: number;
  summarized_tokens_saved: number;
  used_input_tokens: number;
  remaining_input_tokens: number;
  total_used_including_reserve: number;
  fragments_total: number;
  included: number;
  summarized: number;
  omitted: number;
}

export interface ContextBudgetOmission {
  id: string;
  kind: string;
  mandatory: boolean;
  tokens: number;
  reason: string;
}

export interface ContextBudgetSummaryEntry {
  id: string;
  summary: string;
  original_tokens: number;
  summary_tokens: number;
  tokens_saved: number;
  allowed_fields: string[];
}

export type ContextBudgetSuccess = {
  ok: true;
  balance: ContextBudgetBalance;
  fragments: ContextBudgetFragment[];
  included_item_ids: string[];
  summarized: ContextBudgetSummaryEntry[];
  omitted: ContextBudgetOmission[];
};

export type ContextBudgetFailure = {
  ok: false;
  error: {
    code: "CONTEXT_MINIMUM_EXCEEDS_BUDGET";
    message: string;
    mandatory_tokens: number;
    available_input_tokens: number;
  };
  balance: ContextBudgetBalance;
};

export type ContextBudgetResult = ContextBudgetSuccess | ContextBudgetFailure;

const DEFAULT_SUMMARY_ALLOWED_FIELDS = ["id", "kind", "label", "field"];

function defaultEstimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

interface FragmentWork {
  id: string;
  source: "item" | "requirement";
  kind: string;
  label: string;
  mandatory: boolean;
  original_tokens: number;
  summary_object: Record<string, unknown>;
}

function summarizeFromAllowedFields(
  sourceObject: Record<string, unknown>,
  allowedFields: string[],
): { json: string; object: Record<string, unknown> } {
  const object: Record<string, unknown> = {};
  for (const field of allowedFields) {
    if (field in sourceObject && sourceObject[field] !== undefined) {
      object[field] = structuredClone(sourceObject[field]);
    }
  }
  return { json: canonicalJson(object), object };
}

function itemToObject(item: ContextBudgetItem): Record<string, unknown> {
  return item as unknown as Record<string, unknown>;
}

function emptyBalance(maxTokens: number, reserveOutputTokens: number): ContextBudgetBalance {
  const available = maxTokens - reserveOutputTokens;
  return {
    max_tokens: maxTokens,
    reserve_output_tokens: reserveOutputTokens,
    available_input_tokens: available,
    mandatory_tokens: 0,
    included_optional_tokens: 0,
    summarized_tokens_saved: 0,
    used_input_tokens: 0,
    remaining_input_tokens: available,
    total_used_including_reserve: reserveOutputTokens,
    fragments_total: 0,
    included: 0,
    summarized: 0,
    omitted: 0,
  };
}

/**
 * Fit a context preview plus requirement fragments into a token budget.
 * The response reserve is always subtracted from max_tokens first.
 */
export function fitContextToBudget(
  preview: { items: readonly ContextBudgetItem[] },
  options: ContextBudgetOptions,
): ContextBudgetResult {
  const estimate = options.estimate_tokens ?? defaultEstimateTokens;
  const allowedFields = options.summary_allowed_fields ?? DEFAULT_SUMMARY_ALLOWED_FIELDS;
  const maxTokens = options.max_tokens;
  const reserve = options.reserve_output_tokens;
  const available = maxTokens - reserve;

  const works: FragmentWork[] = [];
  for (const requirement of options.requirements ?? []) {
    const mandatory = requirement.mandatory !== false;
    const tokens =
      requirement.tokens !== undefined
        ? Math.max(0, Math.floor(requirement.tokens))
        : estimate(requirement.text);
    works.push({
      id: `requirement:${requirement.id}`,
      source: "requirement",
      kind: "requirement",
      label: requirement.id,
      mandatory,
      original_tokens: tokens,
      summary_object: {
        id: requirement.id,
        kind: "requirement",
        label: requirement.id,
        text: requirement.text,
      },
    });
  }
  for (const item of preview.items) {
    works.push({
      id: item.id,
      source: "item",
      kind: item.kind,
      label: item.label,
      mandatory: item.mandatory === true,
      original_tokens: item.tokens,
      summary_object: itemToObject(item),
    });
  }

  const mandatoryWorks = works.filter((work) => work.mandatory);
  const mandatoryTokens = mandatoryWorks.reduce((sum, work) => sum + work.original_tokens, 0);

  if (available < 0 || mandatoryTokens > available) {
    const balance = emptyBalance(maxTokens, reserve);
    balance.mandatory_tokens = mandatoryTokens;
    balance.used_input_tokens = 0;
    balance.remaining_input_tokens = Math.max(0, available);
    balance.fragments_total = works.length;
    balance.omitted = works.length;
    return {
      ok: false,
      error: {
        code: "CONTEXT_MINIMUM_EXCEEDS_BUDGET",
        message:
          available < 0
            ? `Reserved output tokens (${reserve}) exceed the context limit (${maxTokens}).`
            : `Mandatory requirements need ${mandatoryTokens} tokens but only ${available} input tokens are available.`,
        mandatory_tokens: mandatoryTokens,
        available_input_tokens: available,
      },
      balance,
    };
  }

  let used = mandatoryTokens;
  let includedOptionalTokens = 0;
  let summarizedSaved = 0;
  const fragments: ContextBudgetFragment[] = [];
  const includedItemIds: string[] = [];
  const summarized: ContextBudgetSummaryEntry[] = [];
  const omitted: ContextBudgetOmission[] = [];

  for (const work of works) {
    if (work.mandatory) {
      fragments.push({
        id: work.id,
        source: work.source,
        kind: work.kind,
        mandatory: true,
        original_tokens: work.original_tokens,
        included_tokens: work.original_tokens,
        state: "included",
      });
      if (work.source === "item") includedItemIds.push(work.id);
      continue;
    }

    if (used + work.original_tokens <= available) {
      used += work.original_tokens;
      includedOptionalTokens += work.original_tokens;
      fragments.push({
        id: work.id,
        source: work.source,
        kind: work.kind,
        mandatory: false,
        original_tokens: work.original_tokens,
        included_tokens: work.original_tokens,
        state: "included",
      });
      if (work.source === "item") includedItemIds.push(work.id);
      continue;
    }

    // Try summarizing only the allowed fields.
    const { json: summaryJson } = summarizeFromAllowedFields(work.summary_object, allowedFields);
    const summaryTokens = estimate(summaryJson);
    const summarizable = options.summarizable_kinds?.includes(work.kind) ?? true;
    if (summarizable && summaryTokens < work.original_tokens && used + summaryTokens <= available) {
      used += summaryTokens;
      includedOptionalTokens += summaryTokens;
      const saved = work.original_tokens - summaryTokens;
      summarizedSaved += saved;
      fragments.push({
        id: work.id,
        source: work.source,
        kind: work.kind,
        mandatory: false,
        original_tokens: work.original_tokens,
        included_tokens: summaryTokens,
        state: "summarized",
        reason: "summarized_to_allowed_fields",
      });
      summarized.push({
        id: work.id,
        summary: summaryJson,
        original_tokens: work.original_tokens,
        summary_tokens: summaryTokens,
        tokens_saved: saved,
        allowed_fields: [...allowedFields],
      });
      if (work.source === "item") includedItemIds.push(work.id);
      continue;
    }

    omitted.push({
      id: work.id,
      kind: work.kind,
      mandatory: false,
      tokens: work.original_tokens,
      reason: "over_budget",
    });
    fragments.push({
      id: work.id,
      source: work.source,
      kind: work.kind,
      mandatory: false,
      original_tokens: work.original_tokens,
      included_tokens: 0,
      state: "omitted",
      reason: "over_budget",
    });
  }

  const balance: ContextBudgetBalance = {
    max_tokens: maxTokens,
    reserve_output_tokens: reserve,
    available_input_tokens: available,
    mandatory_tokens: mandatoryTokens,
    included_optional_tokens: includedOptionalTokens,
    summarized_tokens_saved: summarizedSaved,
    used_input_tokens: used,
    remaining_input_tokens: available - used,
    total_used_including_reserve: used + reserve,
    fragments_total: works.length,
    included: fragments.filter((f) => f.state === "included").length,
    summarized: fragments.filter((f) => f.state === "summarized").length,
    omitted: fragments.filter((f) => f.state === "omitted").length,
  };

  return {
    ok: true,
    balance,
    fragments,
    included_item_ids: includedItemIds,
    summarized,
    omitted,
  };
}

export type BudgetedSendResult<T> =
  | { sent: true; value: T }
  | {
      sent: false;
      error: {
        code: string;
        message: string;
        mandatory_tokens?: number;
        available_input_tokens?: number;
      };
    };

/** Execute the send callback only when the budget minimum fits. */
export async function sendWithinBudget<T>(
  result: ContextBudgetResult,
  send: () => Promise<T>,
): Promise<BudgetedSendResult<T>> {
  if (!result.ok) {
    return {
      sent: false,
      error: {
        code: result.error.code,
        message: result.error.message,
        mandatory_tokens: result.error.mandatory_tokens,
        available_input_tokens: result.error.available_input_tokens,
      },
    };
  }
  return { sent: true, value: await send() };
}
