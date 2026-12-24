// GO12 — K14 partner pilot protocol/evaluator. All records below are SYNTHETIC FIXTURES:
// pseudonyms "FIXTURE-Pn", no real partner, signature or result exists.
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createDataFlowGate } from "@layouthero/secrets";
import { describe, expect, it } from "vitest";
import {
  CONSENT_CHECKLIST,
  K14_CONTRACT,
  emptyK14Record,
  evaluateK14,
  partnerPilotDataFlow,
  renderPilotProtocol,
  validatePilotDataFlow,
  type K14Record,
  type PartnerConsent,
} from "./index";

function fullChecklist(): PartnerConsent["checklist"] {
  return Object.fromEntries(CONSENT_CHECKLIST.map((c) => [c.id, true]));
}

function consent(id: string, overrides: Partial<PartnerConsent> = {}): PartnerConsent {
  return {
    partner_id: id,
    signed_evidence_ref: `FIXTURE-EVIDENCE-${id}`,
    signed_on: "2000-01-01",
    checklist: fullChecklist(),
    deletion_contact_recorded: true,
    ...overrides,
  };
}

/** Fixture shaped so the point estimates would meet K14 — only to prove the refusal is not about counts. */
function fixture(overrides: Partial<K14Record> = {}): K14Record {
  const ids = ["FIXTURE-P1", "FIXTURE-P2", "FIXTURE-P3", "FIXTURE-P4", "FIXTURE-P5"];
  return {
    schema: "layouthero.k14-record.v1",
    protocol_id: "go12-synthetic-fixture",
    origin: "synthetic_fixture",
    consents: ids.map((id) => consent(id)),
    trials: ids.flatMap((id, i) => [
      { partner_id: id, week: 1 as const, attended: true },
      ...(i < 3 ? [{ partner_id: id, week: 2 as const, attended: true }] : []),
    ]),
    paid_use_cases: ids.slice(0, 3).map((id) => ({
      partner_id: id,
      workflow: "fixture workflow",
      payer_role: "fixture role",
      replaces: "fixture tool",
      partner_confirmation_ref: `FIXTURE-CONFIRM-${id}`,
    })),
    purchase_declarations: [{ partner_id: "FIXTURE-P4", statement: "fixture: would probably buy" }],
    pricing_hypotheses: [{ id: "h1", label: "hypothesis", statement: "fixture: per-seat monthly price to be tested" }],
    ...overrides,
  };
}

describe("GO12 K14 partner pilot", () => {
  it("Acceptance: returns and concrete paid use are counted separately; declarations are not paid use", () => {
    const report = evaluateK14(fixture());
    expect(report.counts.returning_partners).toBe(3);
    expect(report.counts.concrete_paid_use_partners).toBe(3);
    expect(report.counts.purchase_declarations_not_counted).toBe(1);
    expect(report.counts.consenting_partners).toBe(5);
    expect(report.partners.find((p) => p.partner_id === "FIXTURE-P4")).toMatchObject({ returned: false, concrete_paid_use: false });
    // counts would meet targets, still refused because data is synthetic
    expect(report.status).toBe("refused");
    expect(report.refusals[0]).toMatch(/^SYNTHETIC_DATA/);
    expect(report.per_target).toEqual({ returns: "not_evaluable", paid_use: "not_evaluable" });
    expect(report.claim_allowed).toBe(false);
    expect(report.k14_done).toBe(false);
    expect(K14_CONTRACT.min_returning_partners).toBe(3);
  });

  it("Negative test: a declaration without a named workflow/partner confirmation is not a paid use case", () => {
    const record = fixture({
      paid_use_cases: [
        { partner_id: "FIXTURE-P1", workflow: "", payer_role: "r", replaces: "x", partner_confirmation_ref: "c" },
        { partner_id: "FIXTURE-P2", workflow: "w", payer_role: "r", replaces: "x" },
      ],
    });
    const report = evaluateK14(record);
    expect(report.counts.concrete_paid_use_partners).toBe(0);
  });

  it("Negative test: revenue extrapolation fields and projection-like pricing text are refused", () => {
    const withRevenue = evaluateK14({ ...fixture(), revenue_projection: 1 });
    expect(withRevenue.refusals.some((r) => r.startsWith("REVENUE_EXTRAPOLATION_REJECTED"))).toBe(true);
    const withArr = evaluateK14({ ...fixture(), arr: 1 });
    expect(withArr.refusals.some((r) => r.includes("'arr'"))).toBe(true);
    const projection = evaluateK14(
      fixture({ pricing_hypotheses: [{ id: "h2", label: "hypothesis", statement: "5 partners x price = ARR" }] }),
    );
    expect(projection.refusals.some((r) => r.startsWith("PRICING_HYPOTHESIS_LOOKS_LIKE_PROJECTION"))).toBe(true);
    const unlabelled = evaluateK14(
      fixture({ pricing_hypotheses: [{ id: "h3", label: "result" as unknown as "hypothesis", statement: "x" }] }),
    );
    expect(unlabelled.refusals).toContain("PRICING_NOT_LABELLED_HYPOTHESIS:h3");
  });

  it("refuses claims without real signed partner data: empty real record is insufficient/refused", () => {
    const empty = evaluateK14(emptyK14Record("go12-template"));
    expect(empty.status).toBe("refused");
    expect(empty.refusals).toContain("PARTNERS_BELOW_CONTRACT: 0/5 with valid signed consent");
    expect(empty.refusals).toContain("MAINTAINER_SIGNOFF_MISSING");
    expect(empty.claim_allowed).toBe(false);
    expect(empty.open_gates).toContain("REAL_PARTNERS_NOT_RECRUITED");
  });

  it("consent problems exclude the partner: missing signature ref, unticked checklist, withdrawal, undeleted data", () => {
    const record = fixture({
      origin: "real_partner_pilot",
      consents: [
        consent("FIXTURE-P1", { signed_evidence_ref: "" }),
        consent("FIXTURE-P2", { checklist: { ...fullChecklist(), withdrawal_right: false } }),
        consent("FIXTURE-P3", { withdrawn_on: "2000-02-01" }),
        consent("FIXTURE-P4", { deletion_contact_recorded: false }),
        consent("FIXTURE-P5", { partner_id: "someone@example.com" }),
      ],
    });
    const report = evaluateK14(record);
    expect(report.counts.consenting_partners).toBe(0);
    expect(report.counts.returning_partners).toBe(0);
    const problems = report.partners.flatMap((p) => p.consent_problems);
    expect(problems).toContain("NO_SIGNED_EVIDENCE_REF");
    expect(problems).toContain("CHECKLIST_NOT_AFFIRMED:withdrawal_right");
    expect(problems).toContain("WITHDRAWN");
    expect(problems).toContain("WITHDRAWN_DATA_NOT_DELETED");
    expect(problems).toContain("NO_DELETION_CONTACT");
    expect(problems).toContain("PARTNER_ID_NOT_PSEUDONYMOUS");
    expect(report.status).toBe("refused");
  });

  it("data for a partner without a consent record is refused; unobserved weeks are not 'did not return'", () => {
    const record = fixture();
    record.trials.push({ partner_id: "FIXTURE-GHOST", week: 1, attended: true });
    const report = evaluateK14(record);
    expect(report.refusals).toContain("DATA_WITHOUT_CONSENT_RECORD:FIXTURE-GHOST");
    const p5 = report.partners.find((p) => p.partner_id === "FIXTURE-P5");
    expect(p5?.weeks_not_observed).toEqual([2, 3, 4]);
    expect(p5?.returned).toBe(false);
  });

  it("logic check only (ids are test-only, not partners): complete record with sign-off still cannot claim", () => {
    const report = evaluateK14({ ...fixture(), origin: "real_partner_pilot", maintainer_signoff: { signed_by: "TEST-ONLY", reference: "TEST-ONLY-REF" } });
    expect(report.status).toBe("review_required");
    expect(report.claim_allowed).toBe(false);
    expect(report.k14_done).toBe(false);
    expect(report.per_target.returns).toBe("met_point_estimate");
  });

  it("SE06: pilot data flow is valid, registered disabled by default and shares nothing until enabled", () => {
    expect(validatePilotDataFlow()).toEqual({ ok: true, missing: [] });
    const gate = createDataFlowGate();
    expect(gate.registerFlow(partnerPilotDataFlow())).toEqual({ ok: true });
    expect(gate.canShare("partner-pilot")).toBe(false);
    expect(gate.share("partner-pilot").allowed).toBe(false);
    expect(gate.canShare("some-other-pilot-flow")).toBe(false);
  });

  it("writes evidence artifacts (GO12_WRITE=1)", () => {
    const protocol = renderPilotProtocol();
    expect(protocol).toContain("There are no real partners");
    if (process.env.GO12_WRITE === "1") {
      const dir = resolve(process.cwd(), "../../docs/production-plan/evidence/GO12");
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${dir}/protocol.md`, `${protocol}\n`);
      writeFileSync(`${dir}/k14-record-template.json`, `${JSON.stringify(emptyK14Record("go12-REPLACE-ME"), null, 2)}\n`);
      writeFileSync(`${dir}/fixture-report.json`, `${JSON.stringify({ DATA_IS_SYNTHETIC: true, report: evaluateK14(fixture()) }, null, 2)}\n`);
    }
  });
});
