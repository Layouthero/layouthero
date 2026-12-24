// GO18 — return measurement over a SYNTHETIC labelled fixture (year-2000 dates, `syn-` ids).
// No real user exists; nothing is sent anywhere.
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createDataFlowGate } from "@layouthero/secrets";
import { describe, expect, it } from "vitest";
import {
  buildSyntheticReturnDataset,
  createMeasurementSession,
  evaluateReturns,
  renderReturnDefinitions,
  renderReturnTable,
  returnMeasurementDataFlow,
  validateReturnEvent,
  validateReturnMeasurementFlow,
  type CohortCell,
} from "./index";

function cell(cells: CohortCell[], week: string, windowDays: number, metric: string): CohortCell {
  const found = cells.find((c) => c.cohort_week === week && c.window_days === windowDays && c.metric === metric);
  if (!found) throw new Error("cell missing");
  return found;
}

describe("GO18 return measurement", () => {
  const report = evaluateReturns(buildSyntheticReturnDataset());

  it("Acceptance: unique people and per-cohort denominators on the synthetic sample", () => {
    expect(report.people).toEqual({ unique_with_consent_record: 27, opted_in: 26, opted_out_excluded: 1, in_cohort: 25, without_first_edit: 1 });
    // cohort 2000-01-03: 12 fixture people + 2 edge-case people
    expect(cell(report.cells, "2000-01-03", 7, "next_open")).toMatchObject({ cohort_size: 14, denominator: 14, returned: 8, rate: 0.571 });
    expect(cell(report.cells, "2000-01-03", 1, "next_open")).toMatchObject({ denominator: 14, returned: 5, rate: 0.357 });
    // one person's observation ended 16 days after the anchor: not observable for D30, not a non-return
    expect(cell(report.cells, "2000-01-03", 30, "next_open")).toMatchObject({ cohort_size: 14, denominator: 13, not_observable: 1, returned: 8, rate: 0.615 });
    // as_of 2000-02-10: only 4 of 8 people in cohort 2 have a full 30-day window
    expect(cell(report.cells, "2000-01-10", 30, "next_open")).toMatchObject({ cohort_size: 8, denominator: 4, not_observable: 4, suppressed: true, rate: null, returned: null });
    expect(cell(report.cells, "2000-01-10", 7, "next_open").denominator).toBe(8);
    // exports use a 0..N window and are reported separately from next_open
    expect(cell(report.cells, "2000-01-03", 30, "export").returned).toBeGreaterThan(0);
  });

  it("Negative test: unobserved, opted-out and unknown people are not counted as abandonment", () => {
    const d30 = cell(report.cells, "2000-01-03", 30, "next_open");
    expect(d30.denominator + d30.not_observable).toBe(d30.cohort_size);
    expect(d30.denominator).toBeLessThan(d30.cohort_size);
    expect(report.people.opted_out_excluded).toBe(1);
    expect(report.ignored_events).toEqual({
      no_consent_record: 1,
      opted_out: 2,
      invalid: 1,
      duplicates: 3,
      before_first_edit: 1,
      after_observation_end: 1,
    });
    // opted-out person's events appear in no cell: all cohort-2 sizes are the 8 fixture people
    expect(new Set(report.cells.filter((c) => c.cohort_week === "2000-01-10").map((c) => c.cohort_size))).toEqual(new Set([8]));
    // person with no first edit has no anchor and is in no cohort
    expect(report.people.without_first_edit).toBe(1);
  });

  it("small cells are suppressed instead of published", () => {
    const tiny = report.cells.filter((c) => c.cohort_week === "2000-01-17");
    expect(tiny.length).toBeGreaterThan(0);
    expect(tiny.every((c) => c.suppressed && c.rate === null && c.returned === null)).toBe(true);
    expect(report.blockers.some((b) => b.startsWith("SMALL_CELLS_SUPPRESSED"))).toBe(true);
  });

  it("retention claim stays blocked: synthetic data, no real users, GO12/SE06/cloud open", () => {
    expect(report.retention_claim).toBe("blocked");
    expect(report.blockers.join(" ")).toContain("SYNTHETIC_DATA");
    expect(report.open_gates).toEqual(
      expect.arrayContaining(["NO_REAL_USERS", "GO12_PARTNER_PILOT_NOT_RUN", "SE06_PRIVACY_TEXT_PENDING_MAINTAINER_LEGAL_APPROVAL", "NO_CLOUD_OR_STORE_FOR_EVENTS"]),
    );
    const real = evaluateReturns({ ...buildSyntheticReturnDataset(), origin: "real_partner_pilot" });
    expect(real.retention_claim).toBe("blocked");
    expect(real.open_gates).toContain("MAINTAINER_SIGNOFF_OPEN");
  });

  it("event schema is an allowlist: content, project and device fields are refused", () => {
    const ok = { pseudonymous_id: "syn-abcdef", event: "first_edit", day: "2000-01-05" };
    expect(validateReturnEvent(ok).ok).toBe(true);
    for (const extra of ["project_name", "file_name", "ip", "device_id", "email", "user_agent", "time"]) {
      expect(validateReturnEvent({ ...ok, [extra]: "x" })).toEqual({ ok: false, code: `FIELD_NOT_ALLOWED:${extra}` });
    }
    expect(validateReturnEvent({ ...ok, event: "click" })).toEqual({ ok: false, code: "UNKNOWN_EVENT" });
    expect(validateReturnEvent({ ...ok, day: "2000-02-30" })).toEqual({ ok: false, code: "BAD_DAY" });
    expect(validateReturnEvent({ ...ok, day: "2000-01-05T10:00:00Z" })).toEqual({ ok: false, code: "BAD_DAY" });
    expect(validateReturnEvent({ ...ok, pseudonymous_id: "a@b.co" })).toEqual({ ok: false, code: "BAD_PSEUDONYMOUS_ID" });
  });

  it("opt-in session: nothing recorded before consent, after opt-out or while the SE06 flow is disabled; features never blocked", () => {
    const event = { pseudonymous_id: "syn-abcdef", event: "next_open", day: "2000-01-05" };
    const gate = createDataFlowGate();
    const session = createMeasurementSession(gate);
    expect(session.record(event)).toMatchObject({ recorded: false, reason: "no opt-in yet" });
    session.optIn();
    // flow still disabled by default in SE06 → nothing is recorded
    expect(session.record(event).recorded).toBe(false);
    gate.setEnabled("return-measurement", true);
    expect(session.record(event).recorded).toBe(true);
    expect(session.record({ ...event, project_name: "x" })).toMatchObject({ recorded: false, reason: "FIELD_NOT_ALLOWED:project_name" });
    expect(session.buffered()).toHaveLength(1);
    session.optOut();
    expect(session.buffered()).toHaveLength(0);
    expect(session.record(event)).toMatchObject({ recorded: false, reason: "opted out" });
    for (const feature of ["edit", "export", "save"]) expect(session.featureAvailable(feature)).toBe(true);
  });

  it("SE06: flow is valid and denied until enabled", () => {
    expect(validateReturnMeasurementFlow()).toEqual({ ok: true, missing: [] });
    const gate = createDataFlowGate();
    gate.registerFlow(returnMeasurementDataFlow());
    expect(gate.share("return-measurement").allowed).toBe(false);
    // the default register still states that no telemetry exists at this revision
    expect(gate.flows().find((f) => f.id === "telemetry")?.enabledByDefault).toBe(false);
  });

  it("writes evidence artifacts (GO18_WRITE=1)", () => {
    const table = renderReturnTable(report);
    expect(table).toContain("SYNTHETIC FIXTURE");
    if (process.env.GO18_WRITE === "1") {
      const dir = resolve(process.cwd(), "../../docs/production-plan/evidence/GO18");
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${dir}/definitions.md`, `${renderReturnDefinitions()}\n`);
      writeFileSync(`${dir}/fixture-table.md`, `${table}\n`);
      writeFileSync(`${dir}/fixture-report.json`, `${JSON.stringify({ DATA_IS_SYNTHETIC: true, report }, null, 2)}\n`);
    }
  });
});
