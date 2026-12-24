// GO13 — pre-launch comparison protocol/harness on top of AI18. All data below is a
// synthetic fixture: no real product, user, competitor number or price is used.
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  blindedView,
  createPriceTable,
  evaluatePrelaunchComparison,
  freezePrelaunchProtocol,
  renderComparisonTable,
  renderProtocol,
  type BlindScore,
  type FreezePrelaunchInput,
  type ModelAttemptRecord,
} from "./index";

const PRODUCTS = [
  { product_id: "fx-cand", name: "Fixture Candidate", vendor: "fixture-v0", version: "build-001", role: "candidate" as const },
  { product_id: "fx-comp1", name: "Fixture Comparator One", vendor: "fixture-v1", version: "build-101", role: "comparator" as const },
  { product_id: "fx-comp2", name: "Fixture Comparator Two", vendor: "fixture-v2", version: "build-201", role: "comparator" as const },
];

function priceTable() {
  const rates = { input_per_million: 1, cached_input_per_million: 0.25, output_per_million: 1, tool_call: 0.1 };
  return createPriceTable({
    id: "go13-fixture-table",
    effective_date: "2026-12-19",
    currency: "CONFIG-UNITS",
    models: PRODUCTS.map((p) => ({ provider_id: p.vendor, model: p.name, rates })),
  });
}

function baseInput(overrides: Partial<FreezePrelaunchInput> = {}): FreezePrelaunchInput {
  return {
    protocol_id: "go13-fixture",
    frozen_at: "2026-12-19T12:00:00.000Z",
    products: PRODUCTS,
    briefs: [
      { brief_id: "brief-1", prompt: "Fixture brief one", context_fingerprint: "ctx:fixture-1", input_tokens: 1000, tools: ["read"] },
      { brief_id: "brief-2", prompt: "Fixture brief two", context_fingerprint: "ctx:fixture-2", input_tokens: 1000, tools: ["read"] },
    ],
    limits: { max_duration_ms: 60000, max_cost_per_attempt: 100 },
    attempts_per_product: 2,
    price_table: priceTable(),
    feature_access: [
      { feature_id: "export-html", access: { "fx-cand": "full", "fx-comp1": "full", "fx-comp2": "full" } },
    ],
    blind: { seed: "fixture-seed", evaluator_ids: ["ev-1", "ev-2"], dimensions: ["layout", "accessibility"] },
    min_briefs_for_thesis: 2,
    ...overrides,
  };
}

function attempt(
  productId: string,
  id: string,
  status: ModelAttemptRecord["status"],
  duration: number,
  correction: number | null,
  inputTokens = 1_000_000,
): ModelAttemptRecord {
  const product = PRODUCTS.find((p) => p.product_id === productId)!;
  return {
    attempt_id: id,
    model_id: productId,
    provider_id: product.vendor,
    model: product.name,
    version: product.version,
    status,
    duration_ms: duration,
    ...(status === "accepted" ? { correction_minutes: correction ?? 0 } : {}),
    usage: { input_tokens: inputTokens },
  };
}

/** Candidate faster/cheaper in the fixture so the threshold logic has something to evaluate. */
function fixtureAttempts(): Record<string, ModelAttemptRecord[]> {
  const make = (b: string) => [
    attempt("fx-cand", `${b}-c1`, "accepted", 600, 1, 500_000),
    attempt("fx-cand", `${b}-c2`, "accepted", 700, 1, 500_000),
    attempt("fx-comp1", `${b}-a1`, "accepted", 1000, 4),
    attempt("fx-comp1", `${b}-a2`, "accepted", 1100, 4),
    attempt("fx-comp2", `${b}-b1`, "accepted", 1200, 3),
    attempt("fx-comp2", `${b}-b2`, "accepted", 1300, 3),
  ];
  return { "brief-1": make("b1"), "brief-2": make("b2") };
}

function scores(labelOf: (id: string) => string, values: Record<string, number>): BlindScore[] {
  const out: BlindScore[] = [];
  for (const brief of ["brief-1", "brief-2"]) {
    for (const [productId, value] of Object.entries(values)) {
      for (const evaluator of ["ev-1", "ev-2"]) {
        for (const dimension of ["layout", "accessibility"]) {
          out.push({ evaluator_id: evaluator, brief_id: brief, label: labelOf(productId), dimension, score: value });
        }
      }
    }
  }
  return out;
}

async function frozen(overrides: Partial<FreezePrelaunchInput> = {}) {
  const outcome = await freezePrelaunchProtocol(baseInput(overrides));
  if (!outcome.ok) throw new Error(outcome.error.message);
  return outcome.protocol;
}

describe("GO13 pre-launch comparison protocol", () => {
  it("Odbiór: freezes pinned versions, identical briefs, blind set and K01–K06 limits; compares score, execution, time and cost with contract thresholds", async () => {
    const protocol = await frozen();
    expect(protocol.schema).toBe("layouthero.prelaunch-comparison-protocol.v1");
    expect(protocol.frozen_digest).toMatch(/^[0-9a-f]{64}$/);
    expect(protocol.products.map((p) => p.version)).toEqual(["build-001", "build-101", "build-201"]);
    expect(Object.keys(protocol.thresholds)).toEqual(["K01", "K02", "K03", "K04", "K05", "K06"]);
    // Identical trials: one AI18 plan per brief, same models, limits and price table.
    expect(protocol.plans).toHaveLength(2);
    expect(new Set(protocol.plans.map((p) => JSON.stringify([p.models, p.limits, p.attempts_per_model, p.price_table])))).toHaveProperty("size", 1);
    // Blind set: labels A..C hide identity; view reveals neither id nor name.
    expect(new Set(Object.values(protocol.blind_key))).toEqual(new Set(["A", "B", "C"]));
    const view = JSON.stringify(blindedView(protocol));
    for (const product of PRODUCTS) {
      expect(view).not.toContain(product.product_id);
      expect(view).not.toContain(product.name);
    }

    const label = (id: string) => protocol.blind_key[id]!;
    const outcome = await evaluatePrelaunchComparison({
      protocol,
      attempts: fixtureAttempts(),
      blind_scores: scores(label, { "fx-cand": 4.5, "fx-comp1": 3.5, "fx-comp2": 3.8 }),
      k01: { "fx-cand": { in_scope: { satisfied: 10, total: 10 }, all_frozen: { satisfied: 19, total: 20 } } },
      results_origin: "synthetic_fixture",
      disclosures_published: false,
    });
    if (!outcome.ok) throw new Error(outcome.error.message);
    const report = outcome.report;
    const cand = report.products.find((p) => p.product_id === "fx-cand")!;
    expect(cand).toMatchObject({
      blind_score_mean: 4.5,
      planned_attempts: 4,
      accepted_attempts: 4,
      acceptance_rate: 1,
      median_accepted_duration_ms: 650,
      median_correction_minutes: 1,
    });
    expect(cand.cost_per_accepted).toBe(0.5);
    expect(report.products.find((p) => p.product_id === "fx-comp1")!.cost_per_accepted).toBe(1);
    const verdict = Object.fromEntries(report.metrics.map((m) => [m.metric, m.verdict]));
    expect(verdict).toEqual({
      K01: "met_point_estimate",
      K02: "met_point_estimate",
      K03: "met_point_estimate",
      K04: "met_point_estimate",
      K05: "met_point_estimate",
      K06: "met_point_estimate",
    });
    // Even with every threshold met the claim is not allowed: synthetic data, CI and sign-off open.
    expect(report.thesis.claim_allowed).toBe(false);
    expect(report.thesis.status).toBe("blocked");
    expect(report.thesis.blockers.join()).toContain("SYNTHETIC_DATA");
    expect(report.thesis.open_gates.join()).toContain("MAINTAINER_SIGNOFF_OPEN");

    const table = renderComparisonTable(report);
    expect(table).toContain("Fixture Candidate");
    expect(table).toContain("K06");
    expect(renderProtocol(protocol)).toContain("Zestaw ślepy");

    if (process.env.GO13_WRITE === "1") {
      const dir = resolve(process.cwd(), "../../docs/production-plan/evidence/GO13");
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${dir}/fixture-table.md`, `${table}\n`);
      writeFileSync(`${dir}/protocol.md`, `${renderProtocol(protocol)}\n`);
      writeFileSync(`${dir}/fixture-report.json`, `${JSON.stringify({ ...report, per_brief: undefined }, null, 2)}\n`);
    }
  });

  it("Próba negatywna: unequal feature access must be described before the run, and stays a thesis blocker until published", async () => {
    const unequal = [
      { feature_id: "code-export", access: { "fx-cand": "full" as const, "fx-comp1": "limited" as const, "fx-comp2": "none" as const } },
    ];
    const rejected = await freezePrelaunchProtocol(baseInput({ feature_access: unequal }));
    expect(rejected).toMatchObject({ ok: false, error: { code: "UNEQUAL_ACCESS_UNDISCLOSED" } });

    const protocol = await frozen({
      feature_access: [{ ...unequal[0]!, disclosure: "Comparator One free tier lacks code export; Comparator Two has none." }],
    });
    expect(protocol.unequal_access).toHaveLength(1);
    const label = (id: string) => protocol.blind_key[id]!;
    const input = {
      protocol,
      attempts: fixtureAttempts(),
      blind_scores: scores(label, { "fx-cand": 4.5, "fx-comp1": 3.5, "fx-comp2": 3.8 }),
      results_origin: "measured" as const,
    };
    const undisclosed = await evaluatePrelaunchComparison({ ...input, disclosures_published: false });
    if (!undisclosed.ok) throw new Error(undisclosed.error.message);
    expect(undisclosed.report.thesis.status).toBe("blocked");
    expect(undisclosed.report.thesis.blockers).toContain("UNEQUAL_ACCESS_NOT_PUBLISHED");
    expect(renderComparisonTable(undisclosed.report)).toContain("code-export");

    const published = await evaluatePrelaunchComparison({ ...input, disclosures_published: true });
    if (!published.ok) throw new Error(published.error.message);
    expect(published.report.thesis.blockers).not.toContain("UNEQUAL_ACCESS_NOT_PUBLISHED");
    // Still never an allowed claim: CI and sign-off are open gates.
    expect(published.report.thesis.claim_allowed).toBe(false);
    expect(published.report.thesis.open_gates.length).toBeGreaterThan(0);
  });

  it("Próba negatywna: missing results stay in the denominator and block the thesis until described", async () => {
    const protocol = await frozen();
    const attempts = fixtureAttempts();
    attempts["brief-2"] = attempts["brief-2"]!.filter((a) => a.attempt_id !== "b2-a2" && a.attempt_id !== "b2-a1");
    const label = (id: string) => protocol.blind_key[id]!;
    const base = {
      protocol,
      attempts,
      blind_scores: scores(label, { "fx-cand": 4.5, "fx-comp1": 3.5, "fx-comp2": 3.8 }),
      results_origin: "measured" as const,
      disclosures_published: true,
    };
    const silent = await evaluatePrelaunchComparison(base);
    if (!silent.ok) throw new Error(silent.error.message);
    const comp1 = silent.report.products.find((p) => p.product_id === "fx-comp1")!;
    expect(comp1).toMatchObject({ planned_attempts: 4, accepted_attempts: 2, acceptance_rate: 0.5, unfinished_or_unrun: 2 });
    expect(silent.report.missing_results).toEqual([
      { brief_id: "brief-2", product_id: "fx-comp1", missing_attempts: 2, note: null },
    ]);
    expect(silent.report.thesis.blockers).toContain("MISSING_RESULTS_UNDESCRIBED");
    expect(renderComparisonTable(silent.report)).toContain("BEZ OPISU");

    const described = await evaluatePrelaunchComparison({
      ...base,
      missing_result_notes: { "brief-2/fx-comp1": "Comparator One run aborted by vendor rate limit (fixture)." },
    });
    if (!described.ok) throw new Error(described.error.message);
    expect(described.report.thesis.blockers).not.toContain("MISSING_RESULTS_UNDESCRIBED");
    expect(described.report.metrics.find((m) => m.metric === "K02")?.detail).toContain("4/4");
  });

  it("Próba negatywna: speed is not claimed when the candidate acceptance drops below a comparator", async () => {
    const protocol = await frozen();
    const attempts = fixtureAttempts();
    attempts["brief-1"] = attempts["brief-1"]!.map((a) => (a.attempt_id === "b1-c2" ? attempt("fx-cand", "b1-c2", "rejected", 650, null) : a));
    const label = (id: string) => protocol.blind_key[id]!;
    const outcome = await evaluatePrelaunchComparison({
      protocol,
      attempts,
      blind_scores: scores(label, { "fx-cand": 4.5, "fx-comp1": 3.5, "fx-comp2": 3.8 }),
      results_origin: "measured",
      disclosures_published: true,
    });
    if (!outcome.ok) throw new Error(outcome.error.message);
    const k03 = outcome.report.metrics.find((m) => m.metric === "K03")!;
    expect(k03.verdict).toBe("not_met");
    expect(k03.detail).toContain("speed not claimable");
    expect(outcome.report.metrics.find((m) => m.metric === "K02")!.verdict).toBe("not_met");
  });

  it("Próba negatywna: protocol rejects floating versions, a single product, and tampering after freeze", async () => {
    expect(await freezePrelaunchProtocol(baseInput({ products: [PRODUCTS[0]!] }))).toMatchObject({ ok: false, error: { code: "TOO_FEW_PRODUCTS" } });
    for (const floating of ["latest", "Stable", "main", ""]) {
      const products = PRODUCTS.map((p, i) => (i === 1 ? { ...p, version: floating } : p));
      expect(await freezePrelaunchProtocol(baseInput({ products }))).toMatchObject({ ok: false, error: { code: "VERSION_NOT_PINNED" } });
    }
    expect(await freezePrelaunchProtocol(baseInput({ products: PRODUCTS.map((p) => ({ ...p, role: "comparator" as const })) }))).toMatchObject({ ok: false, error: { code: "INVALID_ROLES" } });

    const protocol = await frozen();
    const tampered = structuredClone(protocol);
    (tampered.thresholds.K03 as { min_reduction: number }).min_reduction = 0.01;
    expect(await evaluatePrelaunchComparison({ protocol: tampered, attempts: {}, blind_scores: [], results_origin: "measured", disclosures_published: true })).toMatchObject({ ok: false, error: { code: "PROTOCOL_DIGEST_MISMATCH" } });
    const retargeted = structuredClone(protocol);
    retargeted.products[1]!.version = "build-999";
    expect(await evaluatePrelaunchComparison({ protocol: retargeted, attempts: {}, blind_scores: [], results_origin: "measured", disclosures_published: true })).toMatchObject({ ok: false, error: { code: "PROTOCOL_DIGEST_MISMATCH" } });
  });

  it("Próba negatywna: blind scores keyed by product identity, unknown evaluators or out-of-range values are refused", async () => {
    const protocol = await frozen();
    const run = (blind_scores: BlindScore[]) =>
      evaluatePrelaunchComparison({ protocol, attempts: {}, blind_scores, results_origin: "measured", disclosures_published: true });
    const ok: BlindScore = { evaluator_id: "ev-1", brief_id: "brief-1", label: "A", dimension: "layout", score: 4 };
    expect(await run([{ ...ok, label: "fx-cand" }])).toMatchObject({ ok: false, error: { code: "BLIND_BREACH" } });
    expect(await run([{ ...ok, label: "Fixture Candidate" }])).toMatchObject({ ok: false, error: { code: "BLIND_BREACH" } });
    expect(await run([{ ...ok, label: "Z" }])).toMatchObject({ ok: false, error: { code: "UNKNOWN_LABEL" } });
    expect(await run([{ ...ok, evaluator_id: "ev-9" }])).toMatchObject({ ok: false, error: { code: "UNKNOWN_EVALUATOR" } });
    expect(await run([{ ...ok, score: 7 }])).toMatchObject({ ok: false, error: { code: "INVALID_SCORE" } });
  });

  it("Próba negatywna: with a single comparator K03/K04 are insufficient and small samples are inconclusive, never met", async () => {
    const two = PRODUCTS.slice(0, 2);
    const protocol = await frozen({ products: two });
    const label = (id: string) => protocol.blind_key[id]!;
    const outcome = await evaluatePrelaunchComparison({
      protocol,
      attempts: { "brief-1": fixtureAttempts()["brief-1"]!.filter((a) => a.model_id !== "fx-comp2") },
      blind_scores: scores(label, { "fx-cand": 5, "fx-comp1": 1 }),
      results_origin: "measured",
      disclosures_published: true,
    });
    if (!outcome.ok) throw new Error(outcome.error.message);
    const verdict = Object.fromEntries(outcome.report.metrics.map((m) => [m.metric, m.verdict]));
    expect(verdict.K03).toBe("insufficient_comparators");
    expect(verdict.K04).toBe("insufficient_comparators");
    expect(verdict.K05).toBe("inconclusive_sample");
    expect(verdict.K01).toBe("not_measured");
    expect(outcome.report.thesis.status).toBe("blocked");
    expect(outcome.report.thesis.blockers.join()).toContain("COMPARATORS_BELOW_CONTRACT");
  });
});
