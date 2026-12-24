// GO12 — K14 design-partner pilot protocol, consent / data-handling checklist, K14 record
// schema and evaluator (M6-12).
//
// This module is a protocol + local harness only. It never contacts a partner, sends an
// invitation, stores a signature or produces a result: every record is caller-supplied.
// K14 can only ever be reported as "not claimable" by this code. Real partners, real
// signed consent and the maintainer sign-off are permanent open gates here.
//
// Privacy: the pilot data flow is registered in the SE06 register (disabled by default) and
// a record that fails the SE06 record validation cannot be used.

import { validateFlowRecord, type DataFlowRecord } from "@layouthero/secrets";

/** K14 contract copied from docs/competitive/BENCHMARKS.md §4 (targets, not results). */
export const K14_CONTRACT = {
  partners: 5,
  weekly_trials: 4,
  min_returning_partners: 3,
  min_paid_use_cases: 3,
  text: "5 consenting design partners; >=3 return across 4 weekly trials and >=3 express concrete paid use case; no fake traction; pricing hypotheses only",
} as const;

/** Where a record comes from. Only `real_partner_pilot` can ever leave `refused`. */
export type PilotDataOrigin = "synthetic_fixture" | "real_partner_pilot";

/** Consent / data-handling checklist items. Every item must be affirmed per partner. */
export const CONSENT_CHECKLIST = [
  { id: "written_consent", text: "Partner gave written consent to take part (signed document, reference recorded)." },
  { id: "purpose_explained", text: "Purpose explained: validate K14 only; no marketing use, no resale, no sharing with third parties." },
  { id: "data_categories_listed", text: "Data categories listed in advance (trial attendance, task outcome, free-text use case). No design content, credentials or client data." },
  { id: "no_secrets_or_client_designs", text: "Partner confirmed no secrets, API keys or third-party client designs are used in trials." },
  { id: "recording_opt_in", text: "Screen/audio recording only with separate explicit consent per session; default is no recording." },
  { id: "retention_stated", text: "Retention period stated and limited (raw notes deleted after the anonymised report is approved)." },
  { id: "withdrawal_right", text: "Partner can withdraw at any time without reason; withdrawal deletes raw data and removes the partner from counts." },
  { id: "deletion_contact", text: "Named contact and channel for deletion/access requests recorded." },
  { id: "anonymised_reporting", text: "Partner told the report is anonymous (pseudonym only) and which fields are published." },
  { id: "no_payment_or_invoice", text: "Partner told that no payment is requested, no contract is concluded and nothing here is a purchase commitment." },
  { id: "declaration_not_commitment", text: "Partner told a stated wish to buy is recorded as a declaration and is not counted as paid use." },
] as const;

export type ConsentChecklistId = (typeof CONSENT_CHECKLIST)[number]["id"];

/** Weekly trial protocol: four sessions, one per ISO week, same fixed task set. */
export const TRIAL_PROTOCOL = {
  weeks: [1, 2, 3, 4],
  sessions_per_week: 1,
  /** A return = a partner opens a trial session in at least one of weeks 2..4 after completing week 1. */
  return_definition:
    "Returned = completed week-1 trial AND an observed trial session in at least one of weeks 2, 3, 4. Unobserved weeks are 'not observed', never 'did not return'.",
  paid_use_case_definition:
    "Concrete paid use = partner names a specific recurring task/workflow, who would pay (role), what it replaces and the order of magnitude of current spend in the partner's own words, recorded and confirmed by the partner in writing. A general wish ('would buy') is a declaration and is counted separately as 0.",
  weekly_task_set_hint:
    "Fixed, project-independent tasks defined before week 1 (see evidence protocol). Never partner client files.",
} as const;

/** SE06 register entry for the pilot flow. Disabled by default; recipients are named per pilot. */
export function partnerPilotDataFlow(): DataFlowRecord {
  return {
    id: "partner-pilot",
    category: "partner-pilot",
    description: "K14 pilot notes: pseudonymous partner id, weekly attendance, task outcome, stated use case (partner's words).",
    recipient: "Maintainer team only; no third party. Anonymised aggregate report only after partner-approved wording.",
    purpose: "Evaluate K14 (return and concrete paid use) for 5 consenting design partners.",
    legalBasisVerification:
      "Signed per-partner consent (evidence reference + checklist); verify with evaluateK14 consent validation and the signed document, not with this code.",
    retention: "Raw notes deleted after the anonymised report is approved by partners; consent records kept for the legal limitation period set by the maintainer (OPEN).",
    deletion: "Withdrawal or deletion request removes the partner's raw rows and excludes the partner from all counts; evaluator flags records of withdrawn partners that still hold data.",
    enabledByDefault: false,
    optional: true,
  };
}

export interface PartnerConsent {
  /** Pseudonym only (e.g. "P1"); never a name, company, e-mail or domain. */
  partner_id: string;
  /** Evidence id/hash of the signed document held offline. Free text is not evidence. */
  signed_evidence_ref: string;
  signed_on: string;
  checklist: Partial<Record<ConsentChecklistId, boolean>>;
  deletion_contact_recorded: boolean;
  withdrawn_on?: string;
  /** Set when withdrawal was processed and raw data deleted. */
  raw_data_deleted?: boolean;
}

export interface TrialObservation {
  partner_id: string;
  week: 1 | 2 | 3 | 4;
  /** true = session observed; false = explicitly absent; the absence of a row = not observed. */
  attended: boolean;
  /** Reference to the session note; never the content. */
  note_ref?: string;
}

export interface PaidUseCase {
  partner_id: string;
  workflow: string;
  payer_role: string;
  replaces: string;
  /** Partner confirmed the wording in writing (evidence id). */
  partner_confirmation_ref?: string;
}

export interface PurchaseDeclaration {
  partner_id: string;
  statement: string;
}

export interface PricingHypothesis {
  id: string;
  statement: string;
  /** Must be literally "hypothesis"; it is never a result or revenue. */
  label: "hypothesis";
}

export interface K14Record {
  schema: "layouthero.k14-record.v1";
  protocol_id: string;
  origin: PilotDataOrigin;
  consents: PartnerConsent[];
  trials: TrialObservation[];
  paid_use_cases: PaidUseCase[];
  purchase_declarations: PurchaseDeclaration[];
  pricing_hypotheses: PricingHypothesis[];
  /** Maintainer sign-off on the anonymised report. Never produced by this code. */
  maintainer_signoff?: { signed_by: string; reference: string };
  /** Free key bag so the evaluator can refuse forbidden fields; typed schema has none of them. */
  [extra: string]: unknown;
}

export type K14Status = "refused" | "insufficient" | "review_required";

export interface PartnerRow {
  partner_id: string;
  consent_valid: boolean;
  consent_problems: string[];
  week1_completed: boolean;
  observed_later_weeks: number[];
  returned: boolean;
  weeks_not_observed: number[];
  concrete_paid_use: boolean;
}

export interface K14Report {
  schema: "layouthero.k14-report.v1";
  protocol_id: string;
  origin: PilotDataOrigin;
  status: K14Status;
  /** Literal false: this harness never allows a K14 claim. */
  claim_allowed: false;
  /** K14 is never marked done by this harness. */
  k14_done: false;
  refusals: string[];
  partners: PartnerRow[];
  counts: {
    consenting_partners: number;
    contract_partners: number;
    returning_partners: number;
    returning_target: number;
    concrete_paid_use_partners: number;
    paid_use_target: number;
    /** Reported separately and never added to paid use. */
    purchase_declarations_not_counted: number;
    pricing_hypotheses: number;
  };
  per_target: {
    returns: "met_point_estimate" | "not_met" | "not_evaluable";
    paid_use: "met_point_estimate" | "not_met" | "not_evaluable";
  };
  open_gates: string[];
}

const FORBIDDEN_FIELD = /revenue|forecast|projection|extrapolat|ltv|pipeline|conversion_rate|willingness|(^|_)(arr|mrr|tam|sam)(_|$)/i;
const IDENTIFYING = /@|https?:\/\/|\.(com|pl|io|eu|net|org)\b/i;

const PERMANENT_OPEN_GATES = [
  "REAL_PARTNERS_NOT_RECRUITED",
  "SIGNED_CONSENT_DOCUMENTS_HELD_OFFLINE_NOT_VERIFIED_BY_CODE",
  "ANONYMISED_REPORT_PARTNER_APPROVAL",
  "MAINTAINER_SIGNOFF_OPEN",
  "RETENTION_PERIOD_LEGAL_REVIEW_OPEN",
];

function consentProblems(consent: PartnerConsent): string[] {
  const problems: string[] = [];
  if (!consent.partner_id.trim()) problems.push("EMPTY_PARTNER_ID");
  if (IDENTIFYING.test(consent.partner_id)) problems.push("PARTNER_ID_NOT_PSEUDONYMOUS");
  if (!consent.signed_evidence_ref?.trim()) problems.push("NO_SIGNED_EVIDENCE_REF");
  if (!consent.signed_on?.trim()) problems.push("NO_SIGNED_DATE");
  for (const item of CONSENT_CHECKLIST) {
    if (consent.checklist[item.id] !== true) problems.push(`CHECKLIST_NOT_AFFIRMED:${item.id}`);
  }
  if (!consent.deletion_contact_recorded) problems.push("NO_DELETION_CONTACT");
  if (consent.withdrawn_on) problems.push("WITHDRAWN");
  return problems;
}

/** Checks the pilot data flow with the SE06 validator (reuse, not a copy of the rules). */
export function validatePilotDataFlow(): { ok: boolean; missing: string[] } {
  return validateFlowRecord(partnerPilotDataFlow());
}

export function evaluateK14(record: K14Record): K14Report {
  const refusals: string[] = [];

  if (record.origin === "synthetic_fixture") {
    refusals.push("SYNTHETIC_DATA: fixture records are not partner data; no K14 statement possible");
  }
  for (const key of Object.keys(record)) {
    if (FORBIDDEN_FIELD.test(key)) refusals.push(`REVENUE_EXTRAPOLATION_REJECTED: field '${key}' is not part of the schema`);
  }
  for (const hypothesis of record.pricing_hypotheses) {
    if (hypothesis.label !== "hypothesis") refusals.push(`PRICING_NOT_LABELLED_HYPOTHESIS:${hypothesis.id}`);
    if (/\d\s*(%|x\b)|\b(arr|mrr|revenue)\b/i.test(hypothesis.statement)) {
      refusals.push(`PRICING_HYPOTHESIS_LOOKS_LIKE_PROJECTION:${hypothesis.id}`);
    }
  }
  if (record.origin === "real_partner_pilot" && !record.maintainer_signoff?.reference?.trim()) {
    refusals.push("MAINTAINER_SIGNOFF_MISSING");
  }

  const seen = new Set<string>();
  const rows: PartnerRow[] = [];
  for (const consent of record.consents) {
    if (seen.has(consent.partner_id)) {
      refusals.push(`DUPLICATE_PARTNER:${consent.partner_id}`);
      continue;
    }
    seen.add(consent.partner_id);
    const problems = consentProblems(consent);
    if (consent.withdrawn_on && consent.raw_data_deleted !== true) problems.push("WITHDRAWN_DATA_NOT_DELETED");
    const valid = problems.length === 0;
    const rowsOf = record.trials.filter((t) => t.partner_id === consent.partner_id);
    const attended = new Set(rowsOf.filter((t) => t.attended).map((t) => t.week));
    const observed = new Set(rowsOf.map((t) => t.week));
    const later = [2, 3, 4].filter((w) => attended.has(w as 2 | 3 | 4));
    const week1 = attended.has(1);
    const useCase = record.paid_use_cases.find(
      (u) =>
        u.partner_id === consent.partner_id &&
        u.workflow.trim() &&
        u.payer_role.trim() &&
        u.replaces.trim() &&
        u.partner_confirmation_ref?.trim(),
    );
    rows.push({
      partner_id: consent.partner_id,
      consent_valid: valid,
      consent_problems: problems,
      week1_completed: week1,
      observed_later_weeks: later,
      // Counted only with a valid consent: data of a partner without consent is not used.
      returned: valid && week1 && later.length > 0,
      weeks_not_observed: TRIAL_PROTOCOL.weeks.filter((w) => !observed.has(w as 1 | 2 | 3 | 4)),
      concrete_paid_use: valid && Boolean(useCase),
    });
  }

  // Rows that reference a partner without any consent record are refused, not counted.
  for (const id of new Set([...record.trials.map((t) => t.partner_id), ...record.paid_use_cases.map((u) => u.partner_id), ...record.purchase_declarations.map((d) => d.partner_id)])) {
    if (!seen.has(id)) refusals.push(`DATA_WITHOUT_CONSENT_RECORD:${id}`);
  }

  const consenting = rows.filter((r) => r.consent_valid).length;
  const returning = rows.filter((r) => r.returned).length;
  const paid = rows.filter((r) => r.concrete_paid_use).length;
  const enough = consenting >= K14_CONTRACT.partners;

  if (record.origin === "real_partner_pilot" && !enough) {
    refusals.push(`PARTNERS_BELOW_CONTRACT: ${consenting}/${K14_CONTRACT.partners} with valid signed consent`);
  }

  const evaluable = enough && refusals.length === 0;
  const status: K14Status = refusals.length > 0 ? "refused" : !enough ? "insufficient" : "review_required";

  return {
    schema: "layouthero.k14-report.v1",
    protocol_id: record.protocol_id,
    origin: record.origin,
    status,
    claim_allowed: false,
    k14_done: false,
    refusals,
    partners: rows,
    counts: {
      consenting_partners: consenting,
      contract_partners: K14_CONTRACT.partners,
      returning_partners: returning,
      returning_target: K14_CONTRACT.min_returning_partners,
      concrete_paid_use_partners: paid,
      paid_use_target: K14_CONTRACT.min_paid_use_cases,
      purchase_declarations_not_counted: record.purchase_declarations.length,
      pricing_hypotheses: record.pricing_hypotheses.length,
    },
    per_target: {
      returns: !evaluable ? "not_evaluable" : returning >= K14_CONTRACT.min_returning_partners ? "met_point_estimate" : "not_met",
      paid_use: !evaluable ? "not_evaluable" : paid >= K14_CONTRACT.min_paid_use_cases ? "met_point_estimate" : "not_met",
    },
    open_gates: [...PERMANENT_OPEN_GATES],
  };
}

/** Empty record the maintainer fills with REAL data later. Contains no partner. */
export function emptyK14Record(protocolId: string): K14Record {
  return {
    schema: "layouthero.k14-record.v1",
    protocol_id: protocolId,
    origin: "real_partner_pilot",
    consents: [],
    trials: [],
    paid_use_cases: [],
    purchase_declarations: [],
    pricing_hypotheses: [],
  };
}

export function renderPilotProtocol(): string {
  const lines = [
    "# GO12 — Protokół próby partnerów K14",
    "",
    "> Protokół i lista kontrolna. **Brak prawdziwych partnerów, zgód ani wyników.** Nic tu nie jest wynikiem K14.",
    "",
    `Kontrakt K14 (BENCHMARKS.md §4): ${K14_CONTRACT.text}.`,
    "",
    "## Układ próby",
    "",
    `- ${K14_CONTRACT.partners} partnerów, ${K14_CONTRACT.weekly_trials} cotygodniowe sesje (tygodnie 1–4), jedna sesja na tydzień, stały zestaw zadań ustalony przed tygodniem 1.`,
    `- Powrót: ${TRIAL_PROTOCOL.return_definition}`,
    `- Konkretne płatne zastosowanie: ${TRIAL_PROTOCOL.paid_use_case_definition}`,
    "- Powroty i płatne zastosowania liczone osobno; cele: ≥3 powroty w cyklu, ≥3 wskazania zastosowania.",
    "- Brak deklaracji nie jest chęcią zakupu; deklaracja zakupu jest zapisywana osobno i liczona jako 0 płatnych zastosowań.",
    "- Hipotezy cenowe wyłącznie z etykietą `hypothesis`; brak pól przychodu, ekstrapolacji i prognoz (ewaluator odmawia).",
    "",
    "## Lista zgody i obsługi danych (każda pozycja per partner)",
    "",
    ...CONSENT_CHECKLIST.map((c) => `- [ ] \`${c.id}\` — ${c.text}`),
    "",
    "## Przepływ danych (rejestr SE06, domyślnie wyłączony)",
    "",
    ...Object.entries(partnerPilotDataFlow()).map(([k, v]) => `- **${k}**: ${String(v)}`),
    "",
    "## Zasady ewaluatora",
    "",
    "- `origin=synthetic_fixture` → `refused` (SYNTHETIC_DATA).",
    "- Zgoda bez wskazania podpisanego dokumentu, z niepotwierdzoną pozycją listy, wycofana lub bez skasowanych danych → partner nie jest liczony.",
    "- Dane bez rekordu zgody → odmowa. Poniżej 5 partnerów z ważną zgodą → odmowa/niewystarczające.",
    "- `claim_allowed` i `k14_done` zawsze `false`.",
    "",
    "## Otwarte bramki",
    "",
    ...PERMANENT_OPEN_GATES.map((g) => `- ${g}`),
  ];
  return lines.join("\n");
}
