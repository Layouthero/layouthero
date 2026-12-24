// GO18 — privacy-respecting return/retention measurement: definitions, opt-in event schema and
// a local evaluator over SYNTHETIC labelled fixtures (M6-12, needs GO12 and SE06).
//
// Nothing here collects, stores or sends data: the session buffer is in-memory, there is no
// network code and the SE06 flow is disabled by default. Any retention claim stays blocked
// because there are no real users, no approved privacy text and no cloud (see open gates).

import { createDataFlowGate, validateFlowRecord, type DataFlowGate, type DataFlowRecord } from "@layouthero/secrets";
import type { PilotDataOrigin } from "./partnerPilot";

export type ReturnEventName = "first_edit" | "next_open" | "export";
export const RETURN_EVENTS: readonly ReturnEventName[] = ["first_edit", "next_open", "export"];
export const RETURN_WINDOWS_DAYS = [1, 7, 30] as const;
/** Cells with fewer observed people are suppressed (no rate published) to avoid re-identification. */
export const MIN_CELL_SIZE = 5;

/**
 * Opt-in event schema. Allowlist only: unknown keys are refused, so no content, project id,
 * file name, IP, device id or free text can ride along. Day precision, no time of day.
 */
export interface ReturnEvent {
  /** Random per-install pseudonym created only after opt-in; not derived from account, device or e-mail. */
  pseudonymous_id: string;
  event: ReturnEventName;
  /** UTC calendar day, YYYY-MM-DD. */
  day: string;
}
const EVENT_KEYS = ["pseudonymous_id", "event", "day"] as const;

export type ConsentStatus = "opted_in" | "opted_out";

export interface ConsentState {
  pseudonymous_id: string;
  status: ConsentStatus;
  changed_on: string;
  /** Set when observation ended before `as_of` (id reset, reinstall): later days are unobserved. */
  observation_ended_on?: string;
}

export interface ReturnDataset {
  schema: "layouthero.return-dataset.v1";
  origin: PilotDataOrigin;
  /** Human-readable label; synthetic datasets must say so. */
  label: string;
  as_of: string;
  consents: ConsentState[];
  events: unknown[];
}

/** SE06 register entry. Category `telemetry` (it is usage measurement); disabled by default. */
export function returnMeasurementDataFlow(): DataFlowRecord {
  return {
    id: "return-measurement",
    category: "telemetry",
    description: "Opt-in, content-free events: first edit, next open, export (pseudonymous id + UTC day).",
    recipient: "Maintainer-operated store, once one exists (OPEN: none at this revision; harness is local only).",
    purpose: "Measure whether users come back (D1/D7/D30) to decide product work; no advertising, no profiling.",
    legalBasisVerification:
      "Explicit opt-in recorded per install before any event; verify with the event allowlist validator and the consent state in the dataset. Privacy text is DRAFT pending maintainer/legal approval (SE06).",
    retention: "Events deleted after the measurement period set by the maintainer (OPEN); aggregates keep no ids.",
    deletion: "Opt-out deletes the local buffer and requests deletion of the pseudonymous id's events; opted-out ids are excluded from every count.",
    enabledByDefault: false,
    optional: true,
  };
}

export function validateReturnMeasurementFlow(): { ok: boolean; missing: string[] } {
  return validateFlowRecord(returnMeasurementDataFlow());
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function dayNumber(day: string): number | null {
  if (!DAY.test(day)) return null;
  const ms = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(ms)) return null;
  if (new Date(ms).toISOString().slice(0, 10) !== day) return null;
  return Math.round(ms / 86400000);
}

function weekStart(dayNum: number): string {
  const dow = (new Date(dayNum * 86400000).getUTCDay() + 6) % 7; // Monday = 0
  return new Date((dayNum - dow) * 86400000).toISOString().slice(0, 10);
}

export function validateReturnEvent(raw: unknown): { ok: true; event: ReturnEvent } | { ok: false; code: string } {
  if (typeof raw !== "object" || raw === null) return { ok: false, code: "NOT_AN_OBJECT" };
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!(EVENT_KEYS as readonly string[]).includes(key)) return { ok: false, code: `FIELD_NOT_ALLOWED:${key}` };
  }
  const { pseudonymous_id: id, event, day } = record;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{6,64}$/.test(id)) return { ok: false, code: "BAD_PSEUDONYMOUS_ID" };
  if (typeof event !== "string" || !(RETURN_EVENTS as readonly string[]).includes(event)) return { ok: false, code: "UNKNOWN_EVENT" };
  if (typeof day !== "string" || dayNumber(day) === null) return { ok: false, code: "BAD_DAY" };
  return { ok: true, event: { pseudonymous_id: id, event: event as ReturnEventName, day } };
}

/**
 * In-memory opt-in session. Recording requires both the SE06 flow to be enabled and the user's
 * opt-in. Refusal never affects the product: `featureAvailable` is unconditionally true.
 */
export interface MeasurementSession {
  consent(): ConsentStatus | "unset";
  optIn(): void;
  optOut(): void;
  record(raw: unknown): { recorded: boolean; reason: string };
  buffered(): readonly ReturnEvent[];
  /** Product features never depend on measurement consent. */
  featureAvailable(feature: string): true;
}

export function createMeasurementSession(gate?: DataFlowGate): MeasurementSession {
  const flows = gate ?? createDataFlowGate();
  if (!flows.flows().some((f) => f.id === "return-measurement")) flows.registerFlow(returnMeasurementDataFlow());
  let state: ConsentStatus | "unset" = "unset";
  let buffer: ReturnEvent[] = [];
  return {
    consent: () => state,
    optIn() {
      state = "opted_in";
    },
    optOut() {
      state = "opted_out";
      buffer = [];
    },
    record(raw) {
      if (state !== "opted_in") return { recorded: false, reason: state === "unset" ? "no opt-in yet" : "opted out" };
      const decision = flows.share("return-measurement");
      if (!decision.allowed) return { recorded: false, reason: decision.reason };
      const checked = validateReturnEvent(raw);
      if (!checked.ok) return { recorded: false, reason: checked.code };
      buffer.push(checked.event);
      return { recorded: true, reason: "buffered locally; nothing is sent" };
    },
    buffered: () => buffer,
    featureAvailable: () => true,
  };
}

export type ReturnMetric = "next_open" | "export";

export interface CohortCell {
  cohort_week: string;
  window_days: 1 | 7 | 30;
  metric: ReturnMetric;
  /** Unique opted-in people whose first edit fell in the cohort week. */
  cohort_size: number;
  /** Of those, people observable for the whole window (denominator). */
  denominator: number;
  /** cohort_size − denominator: not yet matured or observation ended. Never counted as non-return. */
  not_observable: number;
  /** null when suppressed (a small count would defeat the suppression). */
  returned: number | null;
  rate: number | null;
  suppressed: boolean;
}

export interface ReturnReport {
  schema: "layouthero.return-report.v1";
  origin: PilotDataOrigin;
  label: string;
  as_of: string;
  definitions: typeof RETURN_DEFINITIONS;
  people: {
    unique_with_consent_record: number;
    opted_in: number;
    opted_out_excluded: number;
    in_cohort: number;
    without_first_edit: number;
  };
  ignored_events: {
    no_consent_record: number;
    opted_out: number;
    invalid: number;
    duplicates: number;
    before_first_edit: number;
    after_observation_end: number;
  };
  cells: CohortCell[];
  /** Literal "blocked": no retention claim can be derived from this harness. */
  retention_claim: "blocked";
  blockers: string[];
  open_gates: string[];
}

export const RETURN_DEFINITIONS = {
  anchor: "Day 0 = earliest `first_edit` of a unique opted-in pseudonymous id. Cohort = Monday-start UTC week of the anchor.",
  windows: "D1, D7, D30 = within 1, 7, 30 days after day 0 (inclusive of day N).",
  next_open: "Returned = at least one `next_open` event on day 1..N after the anchor.",
  export: "Exported = at least one `export` event on day 0..N after the anchor.",
  unique_people: "Counted by distinct pseudonymous id; repeated events and duplicate rows count once.",
  denominator:
    "Opted-in people whose observation covers the whole window (as_of ≥ anchor+N and not ended earlier). Others are 'not observable', not churn.",
  opt_out: "Opted-out ids are excluded from all counts and their events are discarded; measurement refusal never blocks a feature.",
  small_cells: `Cells with denominator < ${MIN_CELL_SIZE} are suppressed (no rate).`,
  no_extrapolation: "Rates describe only the observed denominator. No annualised, projected or 'retention' claim is derived.",
} as const;

const PERMANENT_OPEN_GATES = [
  "NO_REAL_USERS",
  "GO12_PARTNER_PILOT_NOT_RUN",
  "SE06_PRIVACY_TEXT_PENDING_MAINTAINER_LEGAL_APPROVAL",
  "NO_CLOUD_OR_STORE_FOR_EVENTS",
  "MAINTAINER_SIGNOFF_OPEN",
];

export function evaluateReturns(dataset: ReturnDataset): ReturnReport {
  const asOf = dayNumber(dataset.as_of);
  if (asOf === null) throw new Error("as_of must be a valid YYYY-MM-DD day");

  const ignored = { no_consent_record: 0, opted_out: 0, invalid: 0, duplicates: 0, before_first_edit: 0, after_observation_end: 0 };
  const consents = new Map<string, ConsentState>();
  for (const consent of dataset.consents) consents.set(consent.pseudonymous_id, consent);

  // valid, deduplicated events per opted-in id
  const seen = new Set<string>();
  const byPerson = new Map<string, ReturnEvent[]>();
  for (const raw of dataset.events) {
    const checked = validateReturnEvent(raw);
    if (!checked.ok) {
      ignored.invalid += 1;
      continue;
    }
    const event = checked.event;
    const consent = consents.get(event.pseudonymous_id);
    if (!consent) {
      ignored.no_consent_record += 1;
      continue;
    }
    if (consent.status !== "opted_in") {
      ignored.opted_out += 1;
      continue;
    }
    const key = `${event.pseudonymous_id}|${event.event}|${event.day}`;
    if (seen.has(key)) {
      ignored.duplicates += 1;
      continue;
    }
    seen.add(key);
    const list = byPerson.get(event.pseudonymous_id) ?? [];
    list.push(event);
    byPerson.set(event.pseudonymous_id, list);
  }

  const optedIn = [...consents.values()].filter((c) => c.status === "opted_in");
  const cohorts = new Map<string, { anchor: number; id: string; events: ReturnEvent[]; ended: number | null }[]>();
  let withoutFirstEdit = 0;
  for (const consent of optedIn) {
    const events = byPerson.get(consent.pseudonymous_id) ?? [];
    const firsts = events.filter((e) => e.event === "first_edit").map((e) => dayNumber(e.day) as number);
    if (firsts.length === 0) {
      withoutFirstEdit += 1;
      continue;
    }
    const anchor = Math.min(...firsts);
    const ended = consent.observation_ended_on ? dayNumber(consent.observation_ended_on) : null;
    const week = weekStart(anchor);
    const list = cohorts.get(week) ?? [];
    list.push({ anchor, id: consent.pseudonymous_id, events, ended });
    cohorts.set(week, list);
  }

  const cells: CohortCell[] = [];
  for (const week of [...cohorts.keys()].sort()) {
    const members = cohorts.get(week) ?? [];
    for (const windowDays of RETURN_WINDOWS_DAYS) {
      for (const metric of ["next_open", "export"] as const) {
        let denominator = 0;
        let returned = 0;
        for (const person of members) {
          const end = person.anchor + windowDays;
          const observable = asOf >= end && (person.ended === null || person.ended >= end);
          if (!observable) continue;
          denominator += 1;
          const lo = metric === "next_open" ? 1 : 0;
          const hit = person.events.some((e) => {
            if (e.event !== metric) return false;
            const offset = (dayNumber(e.day) as number) - person.anchor;
            return offset >= lo && offset <= windowDays;
          });
          if (hit) returned += 1;
        }
        const suppressed = denominator < MIN_CELL_SIZE;
        cells.push({
          cohort_week: week,
          window_days: windowDays,
          metric,
          cohort_size: members.length,
          denominator,
          not_observable: members.length - denominator,
          returned: suppressed ? null : returned,
          rate: suppressed ? null : Math.round((returned / denominator) * 1000) / 1000,
          suppressed,
        });
      }
    }
  }

  // events outside their useful range (reported once, not per cell)
  for (const members of cohorts.values()) {
    for (const person of members) {
      for (const e of person.events) {
        const day = dayNumber(e.day) as number;
        if (e.event !== "first_edit" && day < person.anchor) ignored.before_first_edit += 1;
        if (person.ended !== null && day > person.ended) ignored.after_observation_end += 1;
      }
    }
  }

  const blockers: string[] = [];
  if (dataset.origin === "synthetic_fixture") blockers.push("SYNTHETIC_DATA: fixture rows are labelled test data, not users");
  const smallest = cells.filter((c) => c.suppressed).length;
  if (smallest > 0) blockers.push(`SMALL_CELLS_SUPPRESSED: ${smallest} cells below ${MIN_CELL_SIZE} people`);
  blockers.push(...PERMANENT_OPEN_GATES);

  return {
    schema: "layouthero.return-report.v1",
    origin: dataset.origin,
    label: dataset.label,
    as_of: dataset.as_of,
    definitions: RETURN_DEFINITIONS,
    people: {
      unique_with_consent_record: consents.size,
      opted_in: optedIn.length,
      opted_out_excluded: consents.size - optedIn.length,
      in_cohort: [...cohorts.values()].reduce((n, m) => n + m.length, 0),
      without_first_edit: withoutFirstEdit,
    },
    ignored_events: ignored,
    cells,
    retention_claim: "blocked",
    blockers,
    open_gates: [...PERMANENT_OPEN_GATES],
  };
}

/**
 * Deterministic SYNTHETIC fixture (no Math.random). Pseudonyms are `syn-…`; dates are in year
 * 2000 so they cannot be mistaken for real activity. Patterns are arbitrary and say nothing
 * about real return behaviour.
 */
export function buildSyntheticReturnDataset(): ReturnDataset {
  const consents: ConsentState[] = [];
  const events: unknown[] = [];
  const add = (id: string, event: ReturnEventName, day: string) => events.push({ pseudonymous_id: id, event, day });
  const dayAt = (base: string, offset: number) => new Date(Date.parse(`${base}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
  const cohorts: { week: string; size: number }[] = [
    { week: "2000-01-03", size: 12 },
    { week: "2000-01-10", size: 8 },
    { week: "2000-01-17", size: 3 },
  ];
  for (const { week, size } of cohorts) {
    for (let i = 0; i < size; i += 1) {
      const id = `syn-${week.slice(5)}-${String(i).padStart(2, "0")}`;
      const anchor = dayAt(week, i % 5);
      consents.push({ pseudonymous_id: id, status: "opted_in", changed_on: anchor });
      add(id, "first_edit", anchor);
      if (i % 3 === 0) add(id, "next_open", dayAt(anchor, 1));
      if (i % 2 === 0) add(id, "next_open", dayAt(anchor, 6));
      if (i % 4 === 0) add(id, "next_open", dayAt(anchor, 20));
      if (i % 5 === 1) add(id, "export", anchor);
      if (i % 6 === 0) add(id, "export", dayAt(anchor, 10));
      if (i === 2) add(id, "next_open", dayAt(anchor, 1)); // repeated event across devices
      if (i === 2) add(id, "next_open", dayAt(anchor, 1));
    }
  }
  // Edge cases, all synthetic:
  consents.push({ pseudonymous_id: "syn-optout-01", status: "opted_out", changed_on: "2000-01-12" });
  add("syn-optout-01", "first_edit", "2000-01-11");
  add("syn-optout-01", "next_open", "2000-01-12");
  consents.push({ pseudonymous_id: "syn-ended-01", status: "opted_in", changed_on: "2000-01-04", observation_ended_on: "2000-01-20" });
  add("syn-ended-01", "first_edit", "2000-01-04");
  add("syn-ended-01", "next_open", "2000-01-25"); // after observation end: ignored
  consents.push({ pseudonymous_id: "syn-nofirst-01", status: "opted_in", changed_on: "2000-01-05" });
  add("syn-nofirst-01", "next_open", "2000-01-06"); // no anchor
  consents.push({ pseudonymous_id: "syn-before-01", status: "opted_in", changed_on: "2000-01-05" });
  add("syn-before-01", "next_open", "2000-01-04"); // before first edit
  add("syn-before-01", "first_edit", "2000-01-05");
  add("syn-unknown-01", "first_edit", "2000-01-05"); // no consent record at all
  events.push({ pseudonymous_id: "syn-invalid-01", event: "first_edit", day: "2000-01-05", project_name: "must be refused" });
  return {
    schema: "layouthero.return-dataset.v1",
    origin: "synthetic_fixture",
    label: "SYNTHETIC FIXTURE — not real users, not a measurement",
    as_of: "2000-02-10",
    consents,
    events,
  };
}

export function renderReturnDefinitions(): string {
  return [
    "# GO18 — Definicje pomiaru powrotów",
    "",
    "> Pomiar dobrowolny (opt-in), bez treści projektów, bez wysyłki. Tabela poniżej w README pochodzi z **danych syntetycznych**. Brak prawdziwych użytkowników.",
    "",
    "## Schemat zdarzenia (lista dozwolonych pól)",
    "",
    "```json",
    '{ "pseudonymous_id": "losowy identyfikator instalacji po zgodzie", "event": "first_edit | next_open | export", "day": "YYYY-MM-DD (UTC)" }',
    "```",
    "",
    "Każde inne pole jest odrzucane (`FIELD_NOT_ALLOWED`).",
    "",
    "## Definicje",
    "",
    ...Object.entries(RETURN_DEFINITIONS).map(([k, v]) => `- **${k}** — ${v}`),
    "",
    "## Przepływ danych SE06 (domyślnie wyłączony)",
    "",
    ...Object.entries(returnMeasurementDataFlow()).map(([k, v]) => `- **${k}**: ${String(v)}`),
    "",
    "## Otwarte bramki",
    "",
    ...PERMANENT_OPEN_GATES.map((g) => `- ${g}`),
  ].join("\n");
}

export function renderReturnTable(report: ReturnReport): string {
  const rows = report.cells.map(
    (c) =>
      `| ${c.cohort_week} | D${c.window_days} | ${c.metric} | ${c.cohort_size} | ${c.denominator} | ${c.not_observable} | ${c.returned ?? "—"} | ${c.suppressed ? "suppressed (<" + MIN_CELL_SIZE + ")" : c.rate} |`,
  );
  return [
    `**${report.label}** · as_of ${report.as_of}`,
    "",
    "| cohort (Mon) | window | metric | cohort size | denominator | not observable | returned | rate |",
    "|---|---|---|---:|---:|---:|---:|---:|",
    ...rows,
    "",
    `Retention claim: **${report.retention_claim}**. Blockers: ${report.blockers.join("; ")}.`,
  ].join("\n");
}
