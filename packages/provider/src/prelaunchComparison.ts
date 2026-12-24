// GO13 — pre-launch comparison protocol and harness built on AI18 (modelComparison).
//
// The harness freezes product versions, identical briefs, a blind-scoring set and the
// K01–K06 contract thresholds before any run, then evaluates recorded results against
// them. It never produces results by itself: attempts, blind scores and K01 counts are
// caller-supplied. A public thesis stays blocked while data is synthetic, feature
// access is unequal and undisclosed, results are missing and undescribed, or the
// sample is below the declared minimum. Permanent open gates (bootstrap CI and
// maintainer sign-off) are never closed by this module.

import {
  canonicalize,
  compareModels,
  freezeComparisonPlan,
  sha256Hex,
  type FrozenComparisonPlan,
  type ModelAttemptRecord,
  type ModelComparisonMetrics,
} from "./modelComparison";
import type { PriceTable } from "./pricing";

export type ProductRole = "candidate" | "comparator";
export type FeatureAccess = "full" | "limited" | "none";

export interface ComparedProduct {
  product_id: string;
  name: string;
  vendor: string;
  /** Pinned release/build identifier; floating tags are rejected. */
  version: string;
  role: ProductRole;
}

export interface ComparisonBrief {
  brief_id: string;
  prompt: string;
  context_fingerprint: string;
  input_tokens: number;
  output_limit_tokens?: number;
  temperature?: number;
  tools?: string[];
}

export interface FeatureAccessEntry {
  feature_id: string;
  access: Record<string, FeatureAccess>;
  /** Required whenever access differs between products. */
  disclosure?: string;
}

export interface FreezePrelaunchInput {
  protocol_id: string;
  frozen_at: string;
  products: ComparedProduct[];
  briefs: ComparisonBrief[];
  limits: { max_duration_ms: number; max_cost_per_attempt?: number };
  attempts_per_product: number;
  price_table: PriceTable;
  feature_access: FeatureAccessEntry[];
  blind: { seed: string; evaluator_ids: string[]; dimensions: string[] };
  /** Declared before the run: briefs needed before any thesis can be reviewed. */
  min_briefs_for_thesis: number;
}

export type MetricId = "K01" | "K02" | "K03" | "K04" | "K05" | "K06";

/** Contract thresholds copied from docs/competitive/BENCHMARKS.md §4 (targets, not results). */
export const CONTRACT_THRESHOLDS = {
  K01: { in_scope_pairs: 1, all_frozen_pairs: 0.9, text: "100% in-scope pairs; >=90% of all frozen pairs" },
  K02: { min_acceptance: 0.9, text: ">=90% accepted trials, denominator reported" },
  K03: { min_reduction: 0.2, min_comparators: 2, text: "paired median >=20% less wall time vs >=2 matched competitors" },
  K04: { min_gain: 0.5, min_dimension: 3, min_comparators: 2, text: "blind mean gain >=0.5/5 vs >=2 competitors; no dimension <3/5" },
  K05: { min_reduction: 0.25, text: ">=25% fewer median repair minutes vs closest comparator" },
  K06: { text: "cost per accepted <= comparator median where costs comparable; unknown is not zero" },
} as const;

export interface FrozenPrelaunchProtocol {
  schema: "layouthero.prelaunch-comparison-protocol.v1";
  protocol_id: string;
  frozen_at: string;
  products: ComparedProduct[];
  briefs: ComparisonBrief[];
  attempts_per_product: number;
  limits: { max_duration_ms: number; max_cost_per_attempt: number | null };
  feature_access: FeatureAccessEntry[];
  unequal_access: { feature_id: string; access: Record<string, FeatureAccess>; disclosure: string }[];
  blind: { seed: string; evaluator_ids: string[]; dimensions: string[] };
  /** Sealed until scores are locked; evaluators only ever see the labels. */
  blind_key: Record<string, string>;
  thresholds: typeof CONTRACT_THRESHOLDS;
  min_briefs_for_thesis: number;
  /** One AI18 frozen plan per brief (identical models, limits and price table). */
  plans: FrozenComparisonPlan[];
  frozen_digest: string;
}

export type FreezePrelaunchOutcome =
  | { ok: true; protocol: FrozenPrelaunchProtocol }
  | { ok: false; error: { code: string; message: string } };

const FLOATING_VERSION = /^(latest|stable|current|main|master|head|nightly|dev|\*|)$/i;

function fail(code: string, message: string): FreezePrelaunchOutcome {
  return { ok: false, error: { code, message } };
}

function protocolDigest(protocol: Omit<FrozenPrelaunchProtocol, "frozen_digest">): Promise<string> {
  return sha256Hex(JSON.stringify(canonicalize(protocol)));
}

export async function freezePrelaunchProtocol(input: FreezePrelaunchInput): Promise<FreezePrelaunchOutcome> {
  if (!input.protocol_id.trim()) return fail("INVALID_PROTOCOL", "protocol_id is required.");
  if (input.products.length < 2) {
    return fail("TOO_FEW_PRODUCTS", "At least two comparable products are required.");
  }
  const ids = new Set<string>();
  for (const product of input.products) {
    if (!product.product_id.trim() || !product.name.trim() || !product.vendor.trim()) {
      return fail("INVALID_PROTOCOL", "Every product needs product_id, name and vendor.");
    }
    if (ids.has(product.product_id)) return fail("DUPLICATE_PRODUCT", `Duplicate product_id "${product.product_id}".`);
    ids.add(product.product_id);
    if (FLOATING_VERSION.test(product.version.trim())) {
      return fail("VERSION_NOT_PINNED", `Product "${product.product_id}" needs a pinned version, got "${product.version}".`);
    }
  }
  const candidates = input.products.filter((product) => product.role === "candidate");
  if (candidates.length !== 1) return fail("INVALID_ROLES", "Exactly one candidate product is required.");
  if (input.products.length - candidates.length < 1) return fail("INVALID_ROLES", "At least one comparator is required.");
  if (input.briefs.length === 0) return fail("NO_BRIEFS", "At least one identical brief is required.");
  const briefIds = new Set(input.briefs.map((brief) => brief.brief_id));
  if (briefIds.size !== input.briefs.length) return fail("DUPLICATE_BRIEF", "Duplicate brief_id.");
  if (!input.blind.seed.trim() || input.blind.evaluator_ids.length === 0 || input.blind.dimensions.length === 0) {
    return fail("INVALID_BLIND_SET", "Blind set needs seed, evaluators and scoring dimensions.");
  }
  if (!Number.isInteger(input.min_briefs_for_thesis) || input.min_briefs_for_thesis < 1) {
    return fail("INVALID_PROTOCOL", "min_briefs_for_thesis must be a positive integer.");
  }

  const unequal: FrozenPrelaunchProtocol["unequal_access"] = [];
  for (const entry of input.feature_access) {
    for (const id of ids) {
      if (!entry.access[id]) {
        return fail("ACCESS_INCOMPLETE", `Feature "${entry.feature_id}" lacks an access level for "${id}".`);
      }
    }
    const levels = new Set(input.products.map((product) => entry.access[product.product_id]));
    if (levels.size > 1) {
      if (!entry.disclosure?.trim()) {
        return fail(
          "UNEQUAL_ACCESS_UNDISCLOSED",
          `Feature "${entry.feature_id}" differs between products; describe the inequality before the run.`,
        );
      }
      unequal.push({ feature_id: entry.feature_id, access: { ...entry.access }, disclosure: entry.disclosure.trim() });
    }
  }

  const plans: FrozenComparisonPlan[] = [];
  for (const brief of input.briefs) {
    const frozen = await freezeComparisonPlan({
      plan_id: `${input.protocol_id}/${brief.brief_id}`,
      task_id: brief.brief_id,
      frozen_at: input.frozen_at,
      input: {
        prompt: brief.prompt,
        context_fingerprint: brief.context_fingerprint,
        input_tokens: brief.input_tokens,
        ...(brief.output_limit_tokens !== undefined ? { output_limit_tokens: brief.output_limit_tokens } : {}),
        ...(brief.temperature !== undefined ? { temperature: brief.temperature } : {}),
        ...(brief.tools ? { tools: brief.tools } : {}),
      },
      limits: {
        max_duration_ms: input.limits.max_duration_ms,
        max_attempts_per_model: input.attempts_per_product,
        ...(input.limits.max_cost_per_attempt !== undefined
          ? { max_cost_per_attempt: input.limits.max_cost_per_attempt }
          : {}),
      },
      models: input.products.map((product) => ({
        model_id: product.product_id,
        provider_id: product.vendor,
        model: product.name,
        version: product.version,
      })),
      attempts_per_model: input.attempts_per_product,
      price_table: input.price_table,
    });
    if (!frozen.ok) return fail(frozen.error.code, frozen.error.message);
    plans.push(frozen.plan);
  }

  const ranked = await Promise.all(
    input.products.map(async (product) => ({
      id: product.product_id,
      key: await sha256Hex(`${input.blind.seed}:${product.product_id}`),
    })),
  );
  ranked.sort((a, b) => a.key.localeCompare(b.key));
  const blindKey: Record<string, string> = {};
  ranked.forEach((entry, index) => {
    blindKey[entry.id] = String.fromCharCode(65 + index);
  });

  const body: Omit<FrozenPrelaunchProtocol, "frozen_digest"> = {
    schema: "layouthero.prelaunch-comparison-protocol.v1",
    protocol_id: input.protocol_id,
    frozen_at: input.frozen_at,
    products: input.products.map((product) => ({ ...product })),
    briefs: input.briefs.map((brief) => ({ ...brief, ...(brief.tools ? { tools: [...brief.tools] } : {}) })),
    attempts_per_product: input.attempts_per_product,
    limits: {
      max_duration_ms: input.limits.max_duration_ms,
      max_cost_per_attempt: input.limits.max_cost_per_attempt ?? null,
    },
    feature_access: input.feature_access.map((entry) => ({ ...entry, access: { ...entry.access } })),
    unequal_access: unequal,
    blind: {
      seed: input.blind.seed,
      evaluator_ids: [...input.blind.evaluator_ids],
      dimensions: [...input.blind.dimensions],
    },
    blind_key: blindKey,
    thresholds: structuredClone(CONTRACT_THRESHOLDS),
    min_briefs_for_thesis: input.min_briefs_for_thesis,
    plans,
  };
  return { ok: true, protocol: { ...body, frozen_digest: await protocolDigest(body) } };
}

/** What evaluators receive: labels and brief text only, never product identity. */
export function blindedView(protocol: FrozenPrelaunchProtocol): {
  labels: string[];
  briefs: { brief_id: string; prompt: string }[];
  dimensions: string[];
} {
  return {
    labels: Object.values(protocol.blind_key).sort(),
    briefs: protocol.briefs.map((brief) => ({ brief_id: brief.brief_id, prompt: brief.prompt })),
    dimensions: [...protocol.blind.dimensions],
  };
}

export interface BlindScore {
  evaluator_id: string;
  brief_id: string;
  /** Blind label ("A", "B"…), never a product id or name. */
  label: string;
  dimension: string;
  /** 0..5 */
  score: number;
}

export interface RatioCount {
  satisfied: number;
  total: number;
}

export interface EvaluatePrelaunchInput {
  protocol: FrozenPrelaunchProtocol;
  /** brief_id → AI18 attempt records (model_id = product_id). */
  attempts: Record<string, ModelAttemptRecord[]>;
  blind_scores: BlindScore[];
  /** K01 counts per product, if measured. */
  k01?: Record<string, { in_scope: RatioCount; all_frozen: RatioCount }>;
  /** "synthetic_fixture" results can never support a public thesis. */
  results_origin: "synthetic_fixture" | "measured";
  /** Whether the unequal-access descriptions are published together with the thesis. */
  disclosures_published: boolean;
  /** Reason per "brief_id/product_id" that has missing results. */
  missing_result_notes?: Record<string, string>;
}

export type Verdict =
  | "met_point_estimate"
  | "not_met"
  | "not_measured"
  | "insufficient_comparators"
  | "inconclusive_sample";

export interface MetricVerdict {
  metric: MetricId;
  verdict: Verdict;
  detail: string;
}

export interface ProductRow {
  product_id: string;
  name: string;
  version: string;
  role: ProductRole;
  blind_label: string;
  /** K04 evaluation: mean blind score over briefs, evaluators and dimensions. */
  blind_score_mean: number | null;
  min_dimension_mean: number | null;
  /** K02 execution. */
  planned_attempts: number;
  accepted_attempts: number;
  acceptance_rate: number;
  rejected: number;
  limit_exceeded: number;
  unfinished_or_unrun: number;
  /** K03 time (accepted only, ms), median over briefs of per-brief medians. */
  median_accepted_duration_ms: number | null;
  /** K05 repair minutes (accepted only), median over accepted attempts. */
  median_correction_minutes: number | null;
  /** K06 cost per accepted attempt in price-table currency. */
  cost_per_accepted: number | null;
  currency: string;
}

export interface PrelaunchReport {
  schema: "layouthero.prelaunch-comparison.v1";
  protocol_id: string;
  frozen_digest: string;
  results_origin: EvaluatePrelaunchInput["results_origin"];
  products: ProductRow[];
  metrics: MetricVerdict[];
  unequal_access: FrozenPrelaunchProtocol["unequal_access"];
  missing_results: { brief_id: string; product_id: string; missing_attempts: number; note: string | null }[];
  thesis: {
    claim_allowed: false;
    status: "blocked" | "review_required";
    blockers: string[];
    open_gates: string[];
  };
  per_brief: Record<string, ModelComparisonMetrics[]>;
}

export type EvaluatePrelaunchOutcome =
  | { ok: true; report: PrelaunchReport }
  | { ok: false; error: { code: string; message: string } };

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function mean(values: number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

const round = (value: number) => Math.round(value * 1e6) / 1e6;

export async function evaluatePrelaunchComparison(
  input: EvaluatePrelaunchInput,
): Promise<EvaluatePrelaunchOutcome> {
  const { protocol } = input;
  const { frozen_digest: received, ...body } = protocol;
  if ((await protocolDigest(body)) !== received) {
    return {
      ok: false,
      error: { code: "PROTOCOL_DIGEST_MISMATCH", message: "Protocol changed after freeze (thresholds, products, briefs or blind set)." },
    };
  }
  const productById = new Map(protocol.products.map((product) => [product.product_id, product]));
  const labelToProduct = new Map(Object.entries(protocol.blind_key).map(([id, label]) => [label, id]));

  for (const score of input.blind_scores) {
    if (productById.has(score.label) || [...productById.values()].some((p) => p.name === score.label)) {
      return { ok: false, error: { code: "BLIND_BREACH", message: `Score from "${score.evaluator_id}" used product identity instead of a blind label.` } };
    }
    if (!labelToProduct.has(score.label)) {
      return { ok: false, error: { code: "UNKNOWN_LABEL", message: `Unknown blind label "${score.label}".` } };
    }
    if (!protocol.blind.evaluator_ids.includes(score.evaluator_id)) {
      return { ok: false, error: { code: "UNKNOWN_EVALUATOR", message: `Evaluator "${score.evaluator_id}" is not in the frozen blind set.` } };
    }
    if (!protocol.blind.dimensions.includes(score.dimension)) {
      return { ok: false, error: { code: "UNKNOWN_DIMENSION", message: `Dimension "${score.dimension}" is not in the frozen blind set.` } };
    }
    if (!protocol.briefs.some((brief) => brief.brief_id === score.brief_id)) {
      return { ok: false, error: { code: "UNKNOWN_BRIEF", message: `Brief "${score.brief_id}" is not in the protocol.` } };
    }
    if (!Number.isFinite(score.score) || score.score < 0 || score.score > 5) {
      return { ok: false, error: { code: "INVALID_SCORE", message: "Blind scores must be within 0..5." } };
    }
  }

  const perBrief: Record<string, ModelComparisonMetrics[]> = {};
  for (const plan of protocol.plans) {
    const outcome = await compareModels(plan, input.attempts[plan.task_id] ?? []);
    if (!outcome.ok) return { ok: false, error: { code: outcome.error.code, message: `${plan.task_id}: ${outcome.error.message}` } };
    perBrief[plan.task_id] = outcome.report.models;
  }
  for (const briefId of Object.keys(input.attempts)) {
    if (!perBrief[briefId]) {
      return { ok: false, error: { code: "UNKNOWN_BRIEF", message: `Attempts reference brief "${briefId}" outside the protocol.` } };
    }
  }

  const currency = protocol.plans[0]!.price_table.currency;
  const rows: ProductRow[] = protocol.products.map((product) => {
    const metrics = Object.values(perBrief).map(
      (models) => models.find((model) => model.model_id === product.product_id)!,
    );
    const durationMedians = metrics
      .map((metric) => metric.median_accepted_duration_ms)
      .filter((value): value is number => value !== null);
    const corrections = metrics.flatMap((metric) => metric.accepted.correction_minutes_values);
    const totalCosts = metrics.map((metric) => metric.cost.total_cost);
    const accepted = metrics.reduce((sum, metric) => sum + metric.accepted_count, 0);
    const planned = metrics.reduce((sum, metric) => sum + metric.denominator, 0);
    const totalCost = totalCosts.some((value) => value === null)
      ? null
      : totalCosts.reduce<number>((sum, value) => sum + (value ?? 0), 0);

    const label = protocol.blind_key[product.product_id]!;
    const scoresForProduct = input.blind_scores.filter((score) => score.label === label);
    const dimensionMeans = protocol.blind.dimensions
      .map((dimension) => mean(scoresForProduct.filter((score) => score.dimension === dimension).map((s) => s.score)))
      .filter((value): value is number => value !== null);
    return {
      product_id: product.product_id,
      name: product.name,
      version: product.version,
      role: product.role,
      blind_label: label,
      blind_score_mean: scoresForProduct.length ? round(mean(scoresForProduct.map((s) => s.score))!) : null,
      min_dimension_mean: dimensionMeans.length ? round(Math.min(...dimensionMeans)) : null,
      planned_attempts: planned,
      accepted_attempts: accepted,
      acceptance_rate: planned === 0 ? 0 : round(accepted / planned),
      rejected: metrics.reduce((sum, metric) => sum + metric.status_counts.rejected, 0),
      limit_exceeded: metrics.reduce((sum, metric) => sum + metric.status_counts.limit_exceeded, 0),
      unfinished_or_unrun: metrics.reduce((sum, metric) => sum + metric.status_counts.unfinished, 0),
      median_accepted_duration_ms: durationMedians.length ? round(median(durationMedians)!) : null,
      median_correction_minutes: corrections.length ? round(median(corrections)!) : null,
      cost_per_accepted: totalCost === null || accepted === 0 ? null : round(totalCost / accepted),
      currency,
    };
  });

  const candidate = rows.find((row) => row.role === "candidate")!;
  const comparators = rows.filter((row) => row.role === "comparator");
  const briefsRecorded = Object.keys(input.attempts).filter((id) => (input.attempts[id] ?? []).length > 0).length;
  const sampleOk = briefsRecorded >= protocol.min_briefs_for_thesis;
  const T = protocol.thresholds;
  const metrics: MetricVerdict[] = [];

  // K01
  const k01 = input.k01?.[candidate.product_id];
  if (!k01 || k01.in_scope.total === 0 || k01.all_frozen.total === 0) {
    metrics.push({ metric: "K01", verdict: "not_measured", detail: "No requirement-pair counts supplied for the candidate." });
  } else {
    const inScope = k01.in_scope.satisfied / k01.in_scope.total;
    const all = k01.all_frozen.satisfied / k01.all_frozen.total;
    const met = inScope >= T.K01.in_scope_pairs && all >= T.K01.all_frozen_pairs;
    metrics.push({ metric: "K01", verdict: met ? "met_point_estimate" : "not_met", detail: `in-scope ${round(inScope)}, all frozen ${round(all)}; ${T.K01.text}` });
  }

  // K02
  metrics.push({
    metric: "K02",
    verdict: candidate.acceptance_rate >= T.K02.min_acceptance ? "met_point_estimate" : "not_met",
    detail: `${candidate.accepted_attempts}/${candidate.planned_attempts} accepted (${candidate.acceptance_rate}); rejected, limit and unfinished/unrun stay in the denominator`,
  });

  const needsComparators = (metric: "K03" | "K04", min: number): MetricVerdict | null => {
    if (comparators.length < min) {
      return { metric, verdict: "insufficient_comparators", detail: `${comparators.length} comparator(s) pinned, contract needs >=${min}` };
    }
    if (!sampleOk) {
      return { metric, verdict: "inconclusive_sample", detail: `${briefsRecorded} brief(s) with results < declared minimum ${protocol.min_briefs_for_thesis}` };
    }
    return null;
  };

  // K03 (paired median by brief; not claimed when acceptance drops)
  const k03Gate = needsComparators("K03", T.K03.min_comparators);
  if (k03Gate) metrics.push(k03Gate);
  else {
    const details: string[] = [];
    let allMet = true;
    let measurable = true;
    for (const comparator of comparators) {
      const ratios: number[] = [];
      for (const models of Object.values(perBrief)) {
        const a = models.find((m) => m.model_id === candidate.product_id)!.median_accepted_duration_ms;
        const b = models.find((m) => m.model_id === comparator.product_id)!.median_accepted_duration_ms;
        if (a !== null && b !== null && b > 0) ratios.push(a / b);
      }
      const ratio = median(ratios);
      if (ratio === null) {
        measurable = false;
        details.push(`${comparator.product_id}: no paired accepted briefs`);
        continue;
      }
      const reduction = round(1 - ratio);
      const acceptanceDrop = candidate.acceptance_rate < comparator.acceptance_rate;
      if (reduction < T.K03.min_reduction || acceptanceDrop) allMet = false;
      details.push(`${comparator.product_id}: reduction ${reduction}${acceptanceDrop ? " (acceptance lower: speed not claimable)" : ""}`);
    }
    metrics.push({ metric: "K03", verdict: !measurable ? "not_measured" : allMet ? "met_point_estimate" : "not_met", detail: details.join("; ") });
  }

  // K04
  const k04Gate = needsComparators("K04", T.K04.min_comparators);
  if (k04Gate) metrics.push(k04Gate);
  else if (candidate.blind_score_mean === null || comparators.some((c) => c.blind_score_mean === null)) {
    metrics.push({ metric: "K04", verdict: "not_measured", detail: "Blind scores missing for at least one product." });
  } else {
    const gains = comparators.map((c) => round(candidate.blind_score_mean! - c.blind_score_mean!));
    const floorOk = (candidate.min_dimension_mean ?? 0) >= T.K04.min_dimension;
    const met = gains.every((gain) => gain >= T.K04.min_gain) && floorOk;
    metrics.push({ metric: "K04", verdict: met ? "met_point_estimate" : "not_met", detail: `gains ${gains.join(", ")}; min dimension ${candidate.min_dimension_mean}; CI not computed` });
  }

  // K05 (closest comparator = lowest comparator median)
  const compMedians = comparators.map((c) => c.median_correction_minutes).filter((v): v is number => v !== null);
  if (candidate.median_correction_minutes === null || compMedians.length === 0) {
    metrics.push({ metric: "K05", verdict: "not_measured", detail: "Repair minutes missing for candidate or comparators." });
  } else if (!sampleOk) {
    metrics.push({ metric: "K05", verdict: "inconclusive_sample", detail: `${briefsRecorded} brief(s) < declared minimum ${protocol.min_briefs_for_thesis}` });
  } else {
    const closest = Math.min(...compMedians);
    const reduction = closest === 0 ? (candidate.median_correction_minutes === 0 ? 0 : -1) : round(1 - candidate.median_correction_minutes / closest);
    metrics.push({ metric: "K05", verdict: reduction >= T.K05.min_reduction ? "met_point_estimate" : "not_met", detail: `candidate median ${candidate.median_correction_minutes} min vs closest ${closest} min (reduction ${reduction})` });
  }

  // K06
  const compCosts = comparators.map((c) => c.cost_per_accepted);
  if (candidate.cost_per_accepted === null || compCosts.some((c) => c === null)) {
    metrics.push({ metric: "K06", verdict: "not_measured", detail: "Unknown or unavailable cost is not treated as zero." });
  } else {
    const med = median(compCosts as number[])!;
    metrics.push({ metric: "K06", verdict: candidate.cost_per_accepted <= med ? "met_point_estimate" : "not_met", detail: `candidate ${candidate.cost_per_accepted} vs comparator median ${med} ${currency}` });
  }

  const missing: PrelaunchReport["missing_results"] = [];
  for (const [briefId, models] of Object.entries(perBrief)) {
    for (const model of models) {
      if (model.missing_attempts > 0) {
        missing.push({
          brief_id: briefId,
          product_id: model.model_id,
          missing_attempts: model.missing_attempts,
          note: input.missing_result_notes?.[`${briefId}/${model.model_id}`]?.trim() || null,
        });
      }
    }
  }

  const blockers: string[] = [];
  if (input.results_origin === "synthetic_fixture") blockers.push("SYNTHETIC_DATA: results are test fixtures, not measurements");
  if (protocol.unequal_access.length > 0 && !input.disclosures_published) blockers.push("UNEQUAL_ACCESS_NOT_PUBLISHED");
  if (missing.some((entry) => !entry.note)) blockers.push("MISSING_RESULTS_UNDESCRIBED");
  if (!sampleOk) blockers.push(`BRIEFS_BELOW_MINIMUM: ${briefsRecorded}/${protocol.min_briefs_for_thesis}`);
  if (comparators.length < Math.max(T.K03.min_comparators, T.K04.min_comparators)) {
    blockers.push(`COMPARATORS_BELOW_CONTRACT: ${comparators.length}/${T.K03.min_comparators}`);
  }
  const openGates = [
    "CONFIDENCE_INTERVALS_NOT_COMPUTED (bootstrap CI by brief, per BENCHMARKS.md §4)",
    "MAINTAINER_SIGNOFF_OPEN",
  ];

  return {
    ok: true,
    report: {
      schema: "layouthero.prelaunch-comparison.v1",
      protocol_id: protocol.protocol_id,
      frozen_digest: protocol.frozen_digest,
      results_origin: input.results_origin,
      products: rows,
      metrics,
      unequal_access: protocol.unequal_access,
      missing_results: missing,
      thesis: {
        claim_allowed: false,
        status: blockers.length > 0 ? "blocked" : "review_required",
        blockers,
        open_gates: openGates,
      },
      per_brief: perBrief,
    },
  };
}

const cell = (value: unknown) => (value === null || value === undefined ? "n/d" : String(value));

export function renderComparisonTable(report: PrelaunchReport): string {
  const head =
    "| Produkt | Wersja | Rola | Ocena ślepa (K04) | Min. wymiar | Wykonanie K02 (przyjęte/zaplanowane) | Odrzucone / limit / niedokończone | Czas mediana ms (K03) | Naprawa min (K05) | Koszt/przyjęty (K06) |\n|---|---|---|---:|---:|---|---|---:|---:|---:|";
  const rows = report.products.map(
    (p) =>
      `| ${p.name} (${p.blind_label}) | ${p.version} | ${p.role} | ${cell(p.blind_score_mean)} | ${cell(p.min_dimension_mean)} | ${p.accepted_attempts}/${p.planned_attempts} | ${p.rejected} / ${p.limit_exceeded} / ${p.unfinished_or_unrun} | ${cell(p.median_accepted_duration_ms)} | ${cell(p.median_correction_minutes)} | ${cell(p.cost_per_accepted)} ${p.currency} |`,
  );
  const verdicts = report.metrics.map((m) => `| ${m.metric} | ${m.verdict} | ${m.detail} |`);
  return [
    ...(report.results_origin === "synthetic_fixture"
      ? ["> **DANE SYNTETYCZNE (fixture testowy).** To nie są pomiary żadnego realnego produktu ani użytkownika.", ""]
      : []),
    `Pochodzenie wyników: **${report.results_origin}**. Protokół ${report.protocol_id}, digest \`${report.frozen_digest.slice(0, 12)}…\``,
    "",
    head,
    ...rows,
    "",
    "| Metryka | Werdykt względem progu kontraktu (kandydat) | Szczegóły |",
    "|---|---|---|",
    ...verdicts,
    "",
    `Teza publiczna: **${report.thesis.status}** (claim_allowed=false). Blokady: ${report.thesis.blockers.join("; ") || "brak"}. Otwarte bramki: ${report.thesis.open_gates.join("; ")}.`,
    report.unequal_access.length
      ? `Nierówny dostęp: ${report.unequal_access.map((u) => `${u.feature_id} — ${u.disclosure}`).join("; ")}.`
      : "Nierówny dostęp: brak zadeklarowanych różnic.",
    report.missing_results.length
      ? `Brakujące wyniki: ${report.missing_results.map((m) => `${m.brief_id}/${m.product_id}×${m.missing_attempts} (${m.note ?? "BEZ OPISU"})`).join("; ")}.`
      : "Brakujące wyniki: brak.",
  ].join("\n");
}

export function renderProtocol(protocol: FrozenPrelaunchProtocol): string {
  return [
    `# Protokół porównania ${protocol.protocol_id}`,
    `Zamrożono: ${protocol.frozen_at} · digest ${protocol.frozen_digest}`,
    "",
    "## Produkty (przypięte wersje)",
    ...protocol.products.map((p) => `- ${p.role}: ${p.name} (${p.vendor}) @ ${p.version}`),
    "",
    `## Próby identyczne dla wszystkich produktów (${protocol.briefs.length} briefów × ${protocol.attempts_per_product} prób)`,
    ...protocol.briefs.map((b) => `- ${b.brief_id}: kontekst ${b.context_fingerprint}, ${b.input_tokens} tokenów`),
    `Limity: ${protocol.limits.max_duration_ms} ms na próbę, koszt/próba ${protocol.limits.max_cost_per_attempt ?? "bez limitu"}.`,
    "",
    "## Zestaw ślepy",
    `Oceniający: ${protocol.blind.evaluator_ids.join(", ")}; wymiary: ${protocol.blind.dimensions.join(", ")}; etykiety: ${Object.values(protocol.blind_key).sort().join(", ")} (klucz odsłaniany po zablokowaniu ocen).`,
    "",
    "## Progi K01–K06 (BENCHMARKS.md §4)",
    ...Object.entries(protocol.thresholds).map(([id, t]) => `- ${id}: ${t.text}`),
    "",
    "## Dostęp do funkcji",
    protocol.unequal_access.length
      ? protocol.unequal_access.map((u) => `- ${u.feature_id}: ${JSON.stringify(u.access)} — ${u.disclosure}`).join("\n")
      : "- brak zadeklarowanych różnic",
    "",
    `Minimalna liczba briefów dla przeglądu tezy: ${protocol.min_briefs_for_thesis}.`,
  ].join("\n");
}
