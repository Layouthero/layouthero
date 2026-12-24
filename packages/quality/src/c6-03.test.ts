import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { canonicalJson, isBriefDocument, type BriefDocument } from "@layouthero/core";
import {
  applyPrototypeChange,
  approvePrototypeChange,
  backPrototypePlayback,
  buildCoverageReport,
  evaluateStateCoverage,
  freezeRouteStateIds,
  hashCanonicalValue,
  isPlaybackReadOnly,
  proposePrototypeChange,
  prototypeFromBrief,
  resetPrototypePlayback,
  startPrototypePlayback,
  stepPrototypePlayback,
  validateFrozenRouteStateIds,
  validatePrototype,
  type PrototypeDocument,
  type PrototypePlaybackSession,
} from "./index";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoDir = path.resolve(here, "../../..");
const fixturesDir = path.join(repoDir, "docs/competitive/evidence/C6-01/fixtures");
// Committed C6-03 evidence is regenerated only on request (C6_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const evidenceDir =
  process.env.C6_WRITE === "1"
    ? path.join(repoDir, "docs/competitive/evidence/C6-03")
    : path.join(os.tmpdir(), "layouthero-c6-03");

const PILOT_IDS = ["F01-1", "F02-1", "F03-1", "F04-1", "F05-1", "F06-1"] as const;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function loadPilotBriefs(): Array<{ id: string; fixture: string; brief: BriefDocument }> {
  return PILOT_IDS.map((id) => {
    const fixture = `fixtures/${id}.brief.json`;
    const raw = JSON.parse(fs.readFileSync(path.join(fixturesDir, `${id}.brief.json`), "utf8")) as unknown;
    if (!isBriefDocument(raw)) throw new Error(`Fixture ${id} is not a brief document`);
    return { id, fixture, brief: raw };
  });
}

function pilotBrief(id = "F01-1"): BriefDocument {
  return loadPilotBriefs().find((entry) => entry.id === id)!.brief;
}

// Builds a prototype that triggers each unsupported interaction diagnostic.
function brokenPrototype(brief: BriefDocument): PrototypeDocument {
  const base = prototypeFromBrief(brief);
  const states = base.states;
  const first = states[0]!.id;
  const second = states[1]!.id;
  return {
    ...base,
    startStateId: null,
    states: [
      states[0]!,
      { ...states[1]!, frameId: "missing-frame-c603" },
      { ...states[2]!, id: states[2]!.id },
    ],
    transitions: [
      { id: "probe-dangling", from: "", to: second, event: "click", action: "probe", critical: false },
      { id: "probe-invalid-event", from: first, to: second, event: "teleport", action: "probe", critical: false },
      { id: "probe-missing-destination", from: first, to: "ghost:state", event: "click", action: "probe", critical: false },
      { id: "probe-cycle-a", from: first, to: second, event: "click", action: "probe", critical: false },
      { id: "probe-cycle-b", from: second, to: first, event: "click", action: "probe", critical: false },
    ],
  };
}

describe("C6-03 state coverage and prototype validation", () => {
  it("freezes route/state/action IDs and flags missing, moved or duplicate frozen IDs", () => {
    const brief = pilotBrief("F01-1");
    const frozen = freezeRouteStateIds(brief);
    expect(frozen.routes).toContain("F01-1-S-invite");
    expect(frozen.states).toContain("invite:pending");
    expect(frozen.actions).toEqual(["F01-1-A1", "F01-1-A2", "F01-1-A3"]);
    expect(frozen.hash).toMatch(/^fnv1a32:[0-9a-f]{8}$/);

    expect(validateFrozenRouteStateIds(brief, frozen)).toEqual({ ok: true, violations: [] });
    expect(freezeRouteStateIds(brief).hash).toBe(frozen.hash);

    const renamedState = clone(brief);
    renamedState.screens[0]!.states[0]!.id = "invite:renamed";
    expect(validateFrozenRouteStateIds(renamedState, frozen).violations.map((v) => v.code)).toContain(
      "FROZEN_STATE_MISSING",
    );

    const renamedRoute = clone(brief);
    renamedRoute.screens[0]!.id = "F01-1-S-renamed";
    expect(validateFrozenRouteStateIds(renamedRoute, frozen).violations.map((v) => v.code)).toContain(
      "FROZEN_ROUTE_MISSING",
    );

    const removedAction = clone(brief);
    removedAction.actions = removedAction.actions.filter((action) => action.id !== "F01-1-A3");
    expect(validateFrozenRouteStateIds(removedAction, frozen).violations.map((v) => v.code)).toContain(
      "FROZEN_ACTION_MISSING",
    );

    const movedState = clone(brief);
    const state = movedState.screens[0]!.states.pop()!;
    movedState.screens[1]!.states.push(state);
    expect(validateFrozenRouteStateIds(movedState, frozen).violations.map((v) => v.code)).toContain(
      "FROZEN_STATE_MOVED",
    );

    const duplicated = clone(brief);
    duplicated.screens[0]!.states.push({ ...duplicated.screens[0]!.states[0]! });
    expect(validateFrozenRouteStateIds(duplicated, frozen).violations.map((v) => v.code)).toContain(
      "DUPLICATE_STATE_ID",
    );
  });

  it("validates prototype transition graphs and reports all unsupported interactions", () => {
    for (const entry of loadPilotBriefs()) {
      const prototype = prototypeFromBrief(entry.brief);
      const validation = validatePrototype(prototype);
      expect(validation.ok, `${entry.id}: ${JSON.stringify(validation.diagnostics)}`).toBe(true);
      expect(validation.counts.danglingEdges).toBe(0);
      expect(validation.counts.invalidEvents).toBe(0);
      expect(validation.counts.circularFlows).toBe(0);
      expect(validation.counts.noStartFrame).toBe(0);
      expect(validation.counts.missingDestinations).toBe(0);
      expect(validation.counts.unreachableStates).toBe(2);
      expect(validation.counts.unreachableActions).toBe(0);
    }

    const brief = pilotBrief("F01-1");
    const base = prototypeFromBrief(brief);
    const first = base.states[0]!.id;
    const second = base.states[1]!.id;

    const noStart = validatePrototype({ ...base, startStateId: null });
    expect(noStart.ok).toBe(false);
    expect(noStart.counts.noStartFrame).toBe(1);

    const missingDest = validatePrototype({
      ...base,
      transitions: [
        { id: "t-missing", from: first, to: "ghost:state", event: "click", action: "gone", critical: false },
      ],
    });
    expect(missingDest.counts.missingDestinations).toBe(1);

    const badEvent = validatePrototype({
      ...base,
      transitions: [
        { id: "t-event", from: first, to: second, event: "teleport", action: "bad", critical: false },
      ],
    });
    expect(badEvent.counts.invalidEvents).toBe(1);
    expect(badEvent.ok).toBe(false);

    const dangling = validatePrototype({
      ...base,
      transitions: [
        { id: "t-dangling", from: "", to: second, event: "click", action: "empty", critical: false },
        { id: "t-unknown-source", from: "ghost:from", to: second, event: "click", action: "empty", critical: false },
      ],
    });
    expect(dangling.counts.danglingEdges).toBe(2);
    expect(dangling.ok).toBe(false);

    const circular = validatePrototype({
      ...base,
      transitions: [
        { id: "c1", from: first, to: second, event: "click", action: "next", critical: false },
        { id: "c2", from: second, to: first, event: "click", action: "back", critical: false },
      ],
    });
    expect(circular.counts.circularFlows).toBe(1);
    expect(circular.cycles[0]).toEqual([first, second, first]);
    expect(circular.ok).toBe(true);

    const unreachableAction = validatePrototype({
      ...base,
      transitions: [
        ...base.transitions,
        {
          id: "t-unreachable",
          from: "invite:invalid",
          to: "invite:pending",
          event: "click",
          action: "fix",
          critical: false,
        },
      ],
    });
    expect(unreachableAction.counts.unreachableActions).toBe(1);
    expect(unreachableAction.unreachableActionIds).toContain("t-unreachable");

    const missingFrame = validatePrototype(
      {
        ...base,
        states: base.states.map((state, index) =>
          index === 0 ? { ...state, frameId: "missing-frame" } : state,
        ),
      },
      { knownFrameIds: [] },
    );
    expect(missingFrame.counts.missingDestinations).toBe(1);

    const seeded = brokenPrototype(brief);
    const seededResult = validatePrototype(seeded);
    expect(seededResult.diagnostics.map((d) => d.code)).toEqual(
      expect.arrayContaining([
        "NO_START_FRAME",
        "DANGLING_EDGE",
        "INVALID_EVENT",
        "MISSING_DESTINATION",
        "CIRCULAR_FLOW",
      ]),
    );
  });

  it("requires explicit approval before applying prototype transition changes", () => {
    const brief = pilotBrief("F01-1");
    const briefHash = hashCanonicalValue(brief);
    const briefJson = canonicalJson(brief);
    const prototype = prototypeFromBrief(brief);

    const added = {
      id: "F01-1-A4",
      from: "board:populated",
      to: "board:empty",
      event: "click",
      action: "clear",
      critical: false,
    };
    const proposal = proposePrototypeChange(prototype, { kind: "add", transition: added });
    expect(proposal.status).toBe("pending-approval");
    expect(proposal.baseVersion).toBe(prototype.version);
    expect(proposal.id).toBe(`proto-change-${prototype.version}-add-F01-1-A4`);

    const unapproved = applyPrototypeChange(prototype, proposal);
    expect(unapproved.ok).toBe(false);
    if (!unapproved.ok) expect(unapproved.code).toBe("APPROVAL_REQUIRED");
    expect(prototype.transitions).toHaveLength(brief.actions.length);

    const staleApproval = approvePrototypeChange(proposal, "reviewer-1", prototype.version + 1);
    expect(staleApproval.ok).toBe(false);
    if (!staleApproval.ok) expect(staleApproval.code).toBe("REVISION_MISMATCH");

    const emptyApprover = approvePrototypeChange(proposal, "   ", prototype.version);
    expect(emptyApprover.ok).toBe(false);
    if (!emptyApprover.ok) expect(emptyApprover.code).toBe("APPROVER_REQUIRED");

    const approved = approvePrototypeChange(proposal, "reviewer-1", prototype.version);
    expect(approved.ok).toBe(true);
    if (!approved.ok) throw new Error("approval failed");

    const wrongProposal = proposePrototypeChange(prototype, {
      kind: "remove",
      transitionId: "F01-1-A1",
    });
    const mismatched = applyPrototypeChange(prototype, wrongProposal, approved.approval);
    expect(mismatched.ok).toBe(false);
    if (!mismatched.ok) expect(mismatched.code).toBe("APPROVAL_MISMATCH");

    const applied = applyPrototypeChange(prototype, proposal, approved.approval);
    expect(applied.ok).toBe(true);
    if (!applied.ok) throw new Error("apply failed");
    expect(applied.prototype.version).toBe(prototype.version + 1);
    expect(applied.prototype.transitions).toHaveLength(prototype.transitions.length + 1);
    expect(applied.prototype.transitions.some((t) => t.id === "F01-1-A4")).toBe(true);
    // Original prototype and canonical brief are unchanged.
    expect(prototype.transitions).toHaveLength(brief.actions.length);
    expect(prototype.version).toBe(brief.version);
    expect(hashCanonicalValue(brief)).toBe(briefHash);
    expect(canonicalJson(brief)).toBe(briefJson);

    // Stale proposal against a newer prototype version is rejected.
    const newer = applied.prototype;
    const secondProposal = proposePrototypeChange(prototype, {
      kind: "remove",
      transitionId: "F01-1-A2",
    });
    const secondApproval = approvePrototypeChange(secondProposal, "reviewer-1", prototype.version);
    expect(secondApproval.ok).toBe(true);
    if (!secondApproval.ok) throw new Error("approval failed");
    const staleApply = applyPrototypeChange(newer, secondProposal, secondApproval.approval);
    expect(staleApply.ok).toBe(false);
    if (!staleApply.ok) expect(staleApply.code).toBe("REVISION_MISMATCH");

    // Update and remove changes also require approval and apply cleanly when approved.
    const updateProposal = proposePrototypeChange(newer, {
      kind: "update",
      transitionId: "F01-1-A4",
      transition: { ...added, action: "clear-board" },
    });
    const updateApproval = approvePrototypeChange(updateProposal, "reviewer-2", newer.version);
    expect(updateApproval.ok).toBe(true);
    if (!updateApproval.ok) throw new Error("approval failed");
    const updated = applyPrototypeChange(newer, updateProposal, updateApproval.approval);
    expect(updated.ok).toBe(true);
    if (!updated.ok) throw new Error("update failed");
    expect(updated.prototype.transitions.find((t) => t.id === "F01-1-A4")?.action).toBe("clear-board");

    const removeProposal = proposePrototypeChange(updated.prototype, {
      kind: "remove",
      transitionId: "F01-1-A4",
    });
    const removeApproval = approvePrototypeChange(removeProposal, "reviewer-2", updated.prototype.version);
    expect(removeApproval.ok).toBe(true);
    if (!removeApproval.ok) throw new Error("approval failed");
    const removed = applyPrototypeChange(updated.prototype, removeProposal, removeApproval.approval);
    expect(removed.ok).toBe(true);
    if (!removed.ok) throw new Error("remove failed");
    expect(removed.prototype.transitions.some((t) => t.id === "F01-1-A4")).toBe(false);
    expect(hashCanonicalValue(brief)).toBe(briefHash);
  });

  it("runs deterministic read-only click-through play/back/reset with unchanged canonical hash", () => {
    const brief = pilotBrief("F01-1");
    const beforeHash = hashCanonicalValue(brief);
    const beforeJson = canonicalJson(brief);
    const prototype = prototypeFromBrief(brief);

    const run = (): PrototypePlaybackSession => {
      const started = startPrototypePlayback(prototype, brief);
      expect(started.ok).toBe(true);
      expect(started.session.currentStateId).toBe("invite:pending");
      expect(started.session.history).toEqual(["invite:pending"]);
      let session = started.session;
      for (const transitionId of ["F01-1-A1", "F01-1-A2", "F01-1-A3"]) {
        const result = stepPrototypePlayback(session, prototype, transitionId);
        expect(result.ok).toBe(true);
        expect(result.moved).toBe(true);
        session = result.session;
      }
      return session;
    };

    const ended = run();
    expect(ended.currentStateId).toBe("board:populated");
    expect(ended.history).toEqual([
      "invite:pending",
      "setup:default",
      "board:empty",
      "board:populated",
    ]);
    expect(ended.steps).toEqual(["F01-1-A1", "F01-1-A2", "F01-1-A3"]);
    expect(ended.canonicalHash).toBe(beforeHash);

    // Determinism: same inputs produce the same session.
    expect(JSON.stringify(run())).toBe(JSON.stringify(ended));

    const oneBack = backPrototypePlayback(ended);
    expect(oneBack.ok).toBe(true);
    expect(oneBack.moved).toBe(true);
    expect(oneBack.session.currentStateId).toBe("board:empty");
    expect(oneBack.session.steps).toEqual(["F01-1-A1", "F01-1-A2"]);

    const twoBack = backPrototypePlayback(oneBack.session);
    expect(twoBack.session.currentStateId).toBe("setup:default");

    const beforeStart = backPrototypePlayback(startPrototypePlayback(prototype, brief).session);
    expect(beforeStart.moved).toBe(false);
    expect(beforeStart.session.currentStateId).toBe("invite:pending");

    const reset = resetPrototypePlayback(ended, prototype);
    expect(reset.ok).toBe(true);
    expect(reset.moved).toBe(true);
    expect(reset.session.currentStateId).toBe("invite:pending");
    expect(reset.session.history).toEqual(["invite:pending"]);
    expect(reset.session.steps).toEqual([]);
    expect(reset.session.canonicalHash).toBe(beforeHash);

    // Invalid steps are rejected without changing the session or canonical source.
    const wrongStart = stepPrototypePlayback(reset.session, prototype, "F01-1-A3");
    expect(wrongStart.ok).toBe(false);
    if (wrongStart.error) expect(wrongStart.error.code).toBe("TRANSITION_NOT_AVAILABLE");
    expect(wrongStart.session.steps).toEqual([]);
    expect(wrongStart.session.currentStateId).toBe("invite:pending");

    const unknown = stepPrototypePlayback(reset.session, prototype, "does-not-exist");
    expect(unknown.ok).toBe(false);
    if (unknown.error) expect(unknown.error.code).toBe("UNKNOWN_TRANSITION");

    const noStartProto = { ...prototype, startStateId: null };
    const noStart = startPrototypePlayback(noStartProto, brief);
    expect(noStart.ok).toBe(false);
    if (noStart.error) expect(noStart.error.code).toBe("NO_START_FRAME");
    expect(resetPrototypePlayback(noStart.session, noStartProto).ok).toBe(false);

    expect(isPlaybackReadOnly(ended, brief)).toBe(true);
    expect(isPlaybackReadOnly(reset.session, brief)).toBe(true);
    expect(hashCanonicalValue(brief)).toBe(beforeHash);
    expect(canonicalJson(brief)).toBe(beforeJson);
    expect(hashCanonicalValue(prototype)).not.toBe("");
  });

  it("applies automatic missing-state, unreachable, dangling and frozen-ID coverage rules", () => {
    const brief = pilotBrief("F01-1");
    const frozen = freezeRouteStateIds(brief);

    const covered = evaluateStateCoverage(brief, { frozenIds: frozen });
    expect(covered.ok).toBe(true);
    expect(covered.criticalCoveragePct).toBe(100);
    expect(covered.totalCoveragePct).toBe(100);
    expect(covered.states.total).toBe(6);
    expect(covered.actions.total).toBe(3);
    expect(covered.unreachableStateIds.sort()).toEqual(["invite:invalid", "setup:validation"]);
    expect(covered.unreachableActionIds).toEqual([]);
    expect(covered.issues.filter((i) => i.severity === "error")).toHaveLength(0);
    expect(covered.issues.filter((i) => i.code === "UNREACHABLE_STATE")).toHaveLength(2);

    // Missing critical and required states lower coverage and emit automatic issues.
    const partiallyImplemented = evaluateStateCoverage(brief, {
      frozenIds: frozen,
      implementedStateIds: ["setup:default", "board:empty", "board:populated"],
    });
    expect(partiallyImplemented.ok).toBe(false);
    expect(partiallyImplemented.criticalCoveragePct).toBeLessThan(100);
    expect(partiallyImplemented.totalCoveragePct).toBeLessThan(100);
    expect(partiallyImplemented.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(["MISSING_CRITICAL_STATE", "MISSING_REQUIRED_STATE"]),
    );

    const optionalMissing = clone(brief);
    optionalMissing.screens[0]!.states[1]!.required = false;
    const optionalReport = evaluateStateCoverage(optionalMissing, {
      implementedStateIds: ["invite:pending", "setup:default", "setup:validation", "board:empty", "board:populated"],
    });
    expect(optionalReport.issues.map((i) => i.code)).not.toContain("MISSING_REQUIRED_STATE");
    expect(optionalReport.totalCoveragePct).toBeLessThan(100);
    expect(optionalReport.ok).toBe(true);

    // Dangling transition and unreachable action.
    const dangling = clone(brief);
    dangling.actions.push({
      id: "F01-1-A9",
      from: "ghost:state",
      to: "setup:default",
      action: "ghost",
      requirementId: "F01-1-R1",
      critical: false,
    });
    const danglingReport = evaluateStateCoverage(dangling);
    expect(danglingReport.ok).toBe(false);
    expect(danglingReport.issues.map((i) => i.code)).toContain("DANGLING_TRANSITION");

    const unreachableAction = clone(brief);
    unreachableAction.actions.push({
      id: "F01-1-A8",
      from: "invite:invalid",
      to: "invite:pending",
      action: "fix",
      requirementId: "F01-1-R1",
      critical: false,
    });
    const unreachableReport = evaluateStateCoverage(unreachableAction);
    expect(unreachableReport.issues.map((i) => i.code)).toContain("UNREACHABLE_ACTION");
    expect(unreachableReport.unreachableActionIds).toContain("F01-1-A8");
    expect(unreachableReport.ok).toBe(true);

    // Requirement referencing an undefined state is flagged.
    const missingRequirementState = clone(brief);
    missingRequirementState.requirements[0]!.stateIds.push("invite:ghost");
    const missingReport = evaluateStateCoverage(missingRequirementState);
    expect(missingReport.ok).toBe(false);
    expect(missingReport.issues.map((i) => i.code)).toContain("MISSING_REQUIRED_STATE");
    expect(missingReport.issues.find((i) => i.entityId === "invite:ghost")?.code).toBe("MISSING_REQUIRED_STATE");

    // Frozen ID violation propagates into coverage.
    const renamed = clone(brief);
    renamed.screens[0]!.states[0]!.id = "invite:changed";
    const frozenReport = evaluateStateCoverage(renamed, { frozenIds: frozen });
    expect(frozenReport.ok).toBe(false);
    expect(frozenReport.issues.map((i) => i.code)).toContain("FROZEN_ID_VIOLATION");
  });

  it("writes real coverage and interaction reports for the six pilot briefs", () => {
    const pilots = loadPilotBriefs();
    expect(pilots).toHaveLength(6);

    const coverageInputs = pilots.map((entry) => ({
      id: entry.id,
      fixture: `docs/competitive/evidence/C6-01/${entry.fixture}`,
      brief: entry.brief,
      frozenIds: freezeRouteStateIds(entry.brief),
    }));
    const coverageReport = buildCoverageReport(coverageInputs, {
      source: "docs/competitive/evidence/C6-01/fixtures/*.brief.json (six pilot briefs from docs/competitive/benchmark-corpus.json)",
    });

    expect(coverageReport.summary.allFrozenIdsPreserved).toBe(true);
    expect(coverageReport.summary.allOk).toBe(true);
    expect(coverageReport.summary.criticalCoveragePct).toBe(100);
    expect(coverageReport.summary.totalCoveragePct).toBeGreaterThanOrEqual(90);
    expect(coverageReport.summary.pilotCount).toBe(6);
    expect(coverageReport.summary.totalStates).toBe(36);
    expect(coverageReport.summary.totalActions).toBe(18);
    expect(coverageReport.summary.frozenIdViolations).toBe(0);
    expect(coverageReport.summary.danglingTransitions).toBe(0);

    interface InteractionTask {
      id: string;
      fixture: string;
      prototype: {
        schema: string;
        version: number;
        startStateId: string | null;
        stateCount: number;
        transitionCount: number;
        valid: boolean;
        counts: ReturnType<typeof validatePrototype>["counts"];
        unreachableStateIds: string[];
        unreachableActionIds: string[];
        diagnostics: ReturnType<typeof validatePrototype>["diagnostics"];
      };
      playback: {
        steps: string[];
        finalStateId: string | null;
        backStateId: string | null;
        resetStateId: string | null;
        canonicalHashBefore: string;
        canonicalHashAfter: string;
        canonicalJsonUnchanged: boolean;
        deterministic: boolean;
        readOnly: boolean;
      };
    }

    const interactionTasks: InteractionTask[] = pilots.map((entry) => {
      const prototype = prototypeFromBrief(entry.brief);
      const validation = validatePrototype(prototype);
      expect(validation.ok, `${entry.id}: ${JSON.stringify(validation.diagnostics)}`).toBe(true);

      const canonicalJsonBefore = canonicalJson(entry.brief);
      const canonicalHashBefore = hashCanonicalValue(entry.brief);

      const walk = (): PrototypePlaybackSession => {
        const started = startPrototypePlayback(prototype, entry.brief);
        expect(started.ok).toBe(true);
        let session = started.session;
        for (const transition of prototype.transitions) {
          const result = stepPrototypePlayback(session, prototype, transition.id);
          expect(result.ok, `${entry.id}/${transition.id}: ${JSON.stringify(result.error)}`).toBe(true);
          session = result.session;
        }
        return session;
      };

      const played = walk();
      const repeated = walk();
      const back = backPrototypePlayback(played);
      const reset = resetPrototypePlayback(played, prototype);
      const canonicalJsonAfter = canonicalJson(entry.brief);
      const canonicalHashAfter = hashCanonicalValue(entry.brief);

      expect(canonicalHashAfter).toBe(canonicalHashBefore);
      expect(canonicalJsonAfter).toBe(canonicalJsonBefore);
      expect(isPlaybackReadOnly(played, entry.brief)).toBe(true);
      expect(back.session.currentStateId).toBe(
        prototype.transitions.length >= 2
          ? prototype.transitions[prototype.transitions.length - 2]!.to
          : played.startStateId,
      );
      expect(reset.session.currentStateId).toBe(prototype.startStateId);
      expect(reset.session.history).toEqual([prototype.startStateId]);

      return {
        id: entry.id,
        fixture: `docs/competitive/evidence/C6-01/${entry.fixture}`,
        prototype: {
          schema: prototype.schema,
          version: prototype.version,
          startStateId: prototype.startStateId,
          stateCount: prototype.states.length,
          transitionCount: prototype.transitions.length,
          valid: validation.ok,
          counts: validation.counts,
          unreachableStateIds: validation.unreachableStateIds,
          unreachableActionIds: validation.unreachableActionIds,
          diagnostics: validation.diagnostics,
        },
        playback: {
          steps: played.steps,
          finalStateId: played.currentStateId,
          backStateId: back.session.currentStateId,
          resetStateId: reset.session.currentStateId,
          canonicalHashBefore,
          canonicalHashAfter,
          canonicalJsonUnchanged: canonicalJsonAfter === canonicalJsonBefore,
          deterministic: JSON.stringify(played) === JSON.stringify(repeated),
          readOnly: isPlaybackReadOnly(played, entry.brief) && isPlaybackReadOnly(reset.session, entry.brief),
        },
      };
    });

    // Seeded diagnostics from a deliberately broken prototype.
    const baseBrief = pilotBrief("F01-1");
    const broken = brokenPrototype(baseBrief);
    const brokenResult = validatePrototype(broken, { knownFrameIds: [] });
    const seededDiagnostics = brokenResult.diagnostics.map((d) => ({
      code: d.code,
      severity: d.severity,
      message: d.message,
      entityId: d.transitionId ?? d.stateId ?? null,
    }));
    const seededCodes = new Set(seededDiagnostics.map((d) => d.code));
    for (const required of [
      "DANGLING_EDGE",
      "INVALID_EVENT",
      "CIRCULAR_FLOW",
      "NO_START_FRAME",
      "MISSING_DESTINATION",
    ] as const) {
      expect(seededCodes.has(required), `missing seeded diagnostic ${required}`).toBe(true);
    }

    // Approval probe: unapproved change rejected, approved change applied, canonical brief unchanged.
    const probeBrief = pilotBrief("F01-1");
    const probeBriefHash = hashCanonicalValue(probeBrief);
    const probePrototype = prototypeFromBrief(probeBrief);
    const probeProposal = proposePrototypeChange(probePrototype, {
      kind: "add",
      transition: {
        id: "F01-1-A4",
        from: "board:populated",
        to: "board:empty",
        event: "click",
        action: "clear",
        critical: false,
      },
    });
    const rejected = applyPrototypeChange(probePrototype, probeProposal);
    const approval = approvePrototypeChange(probeProposal, "evidence-reviewer", probePrototype.version);
    const applied = approval.ok
      ? applyPrototypeChange(probePrototype, probeProposal, approval.approval)
      : { ok: false as const, code: "APPROVAL_REQUIRED" as const, message: "approval failed" };
    const approvalProbe = {
      proposalId: probeProposal.id,
      baseVersion: probeProposal.baseVersion,
      unapprovedRejected: !rejected.ok && rejected.code === "APPROVAL_REQUIRED",
      approvalCode: approval.ok ? "APPROVED" : approval.code,
      approvedApplied: applied.ok,
      prototypeVersionBefore: probePrototype.version,
      prototypeVersionAfter: applied.ok ? applied.prototype.version : probePrototype.version,
      transitionCountBefore: probePrototype.transitions.length,
      transitionCountAfter: applied.ok ? applied.prototype.transitions.length : probePrototype.transitions.length,
      canonicalBriefHashBefore: probeBriefHash,
      canonicalBriefHashAfter: hashCanonicalValue(probeBrief),
      canonicalBriefUnchanged: hashCanonicalValue(probeBrief) === probeBriefHash,
    };
    expect(approvalProbe.unapprovedRejected).toBe(true);
    expect(approvalProbe.approvedApplied).toBe(true);
    expect(approvalProbe.canonicalBriefUnchanged).toBe(true);

    const allValid = interactionTasks.every((task) => task.prototype.valid);
    const allReadOnly = interactionTasks.every((task) => task.playback.readOnly);
    const allDeterministic = interactionTasks.every((task) => task.playback.deterministic);
    const allCanonicalUnchanged = interactionTasks.every((task) => task.playback.canonicalJsonUnchanged);

    const interactionReport = {
      schema: "layouthero-c6-03-interaction-report-v1",
      generatedAt: new Date().toISOString(),
      source:
        "docs/competitive/evidence/C6-01/fixtures/*.brief.json (six pilot briefs from docs/competitive/benchmark-corpus.json)",
      summary: {
        pilotCount: interactionTasks.length,
        allPrototypesValid: allValid,
        totalStates: interactionTasks.reduce((sum, task) => sum + task.prototype.stateCount, 0),
        totalTransitions: interactionTasks.reduce((sum, task) => sum + task.prototype.transitionCount, 0),
        unreachableStates: interactionTasks.reduce((sum, task) => sum + task.prototype.counts.unreachableStates, 0),
        unreachableActions: interactionTasks.reduce((sum, task) => sum + task.prototype.counts.unreachableActions, 0),
        danglingEdges: interactionTasks.reduce((sum, task) => sum + task.prototype.counts.danglingEdges, 0),
        invalidEvents: interactionTasks.reduce((sum, task) => sum + task.prototype.counts.invalidEvents, 0),
        circularFlows: interactionTasks.reduce((sum, task) => sum + task.prototype.counts.circularFlows, 0),
        missingDestinations: interactionTasks.reduce((sum, task) => sum + task.prototype.counts.missingDestinations, 0),
        noStartFrames: interactionTasks.reduce((sum, task) => sum + task.prototype.counts.noStartFrame, 0),
        allPlaybacksReadOnly: allReadOnly,
        allPlaybacksDeterministic: allDeterministic,
        allCanonicalHashesUnchanged: allCanonicalUnchanged,
        unsupportedDiagnosticsWithSeededEvidence: [
          "DANGLING_EDGE",
          "INVALID_EVENT",
          "CIRCULAR_FLOW",
          "NO_START_FRAME",
          "MISSING_DESTINATION",
        ].filter((code) => seededCodes.has(code as never)),
      },
      tasks: interactionTasks,
      seededDiagnostics: {
        description:
          "Deliberately broken prototype derived from F01-1 with no start frame, an empty-source edge, unsupported event, missing destination state, missing frame link and a two-state cycle.",
        resultOk: brokenResult.ok,
        counts: brokenResult.counts,
        diagnostics: seededDiagnostics,
      },
      approvalProbe,
      limits: [
        "Prototype interactions are specification-level; no interactive prototype UI is rendered by this package.",
        "Unreachable states in the six pilot briefs are non-critical states without corpus actions and are reported as warnings, not as missing coverage.",
        "Coverage measures brief-defined state/action pairs covered by the target; reachability is reported separately as a warning.",
      ],
    };

    fs.mkdirSync(evidenceDir, { recursive: true });
    const coveragePath = path.join(evidenceDir, "coverage-report.json");
    const interactionPath = path.join(evidenceDir, "interaction-report.json");
    fs.writeFileSync(coveragePath, JSON.stringify(coverageReport, null, 2) + "\n");
    fs.writeFileSync(interactionPath, JSON.stringify(interactionReport, null, 2) + "\n");

    const readme = `# C6-03 — State coverage and prototype validation

Status: automated gate complete. No tag, release, or beta claim is made.

## Scope

- Frozen route/state/action IDs (\`layouthero-frozen-route-state-ids-v1\`): freeze manifest, preservation check, duplicate/missing/moved ID violations.
- State and action coverage on structured briefs: critical and required state coverage, action coverage, automatic \`MISSING_CRITICAL_STATE\`, \`MISSING_REQUIRED_STATE\`, \`MISSING_CRITICAL_ACTION\`, \`MISSING_REQUIRED_ACTION\`, \`UNREACHABLE_STATE\`, \`UNREACHABLE_ACTION\`, \`DANGLING_TRANSITION\` and \`FROZEN_ID_VIOLATION\` rules.
- Prototype graph derived from the brief (\`layouthero-prototype-v1\`): transition validation with all unsupported interaction diagnostics (\`DANGLING_EDGE\`, \`INVALID_EVENT\`, \`CIRCULAR_FLOW\`, \`NO_START_FRAME\`, \`MISSING_DESTINATION\`) plus unreachable states/actions and duplicate IDs.
- Approval before prototype transition changes: proposals are \`pending-approval\`; \`applyPrototypeChange\` rejects unapproved, mismatched or stale proposals.
- Deterministic read-only click-through: \`startPrototypePlayback\`, \`stepPrototypePlayback\`, \`backPrototypePlayback\`, \`resetPrototypePlayback\` return new sessions only; canonical JSON/hash of the brief is unchanged.

## Code

- \`packages/quality/src/coverage.ts\` — frozen IDs, coverage rules, combined coverage report builder.
- \`packages/quality/src/prototype.ts\` — prototype model, validation diagnostics, read-only playback, approved transition changes.
- \`packages/quality/src/index.ts\` — exports.
- Tests: \`packages/quality/src/c6-03.test.ts\` (6).

## Six-pilot coverage (real results)

Generated by \`packages/quality/src/c6-03.test.ts\` from the six frozen pilot fixtures in \`docs/competitive/evidence/C6-01/fixtures/\` (source: \`docs/competitive/benchmark-corpus.json\`):

- Pilot briefs: ${coverageReport.summary.pilotCount}
- Frozen route/state IDs preserved: ${coverageReport.summary.allFrozenIdsPreserved ? "yes" : "no"} (0 violations expected; actual violations: ${coverageReport.summary.frozenIdViolations})
- States covered: ${coverageReport.summary.coveredStates}/${coverageReport.summary.totalStates}; required states covered: ${coverageReport.summary.coveredRequiredStates}/${coverageReport.summary.requiredStates}
- Critical pairs covered: ${coverageReport.summary.coveredCriticalStates + coverageReport.summary.coveredCriticalActions}/${coverageReport.summary.criticalStates + coverageReport.summary.criticalActions} = **${coverageReport.summary.criticalCoveragePct}%**
- Total coverage (states + actions): ${coverageReport.summary.coveredStates + coverageReport.summary.coveredActions}/${coverageReport.summary.totalStates + coverageReport.summary.totalActions} = **${coverageReport.summary.totalCoveragePct}%** (threshold >=90%)
- Missing critical states: ${coverageReport.summary.missingCriticalStates}; missing required states: ${coverageReport.summary.missingRequiredStates}; dangling transitions: ${coverageReport.summary.danglingTransitions}
- Warnings reported separately: ${coverageReport.summary.unreachableStates} unreachable non-critical states, ${coverageReport.summary.unreachableActions} unreachable actions. The pilot corpus has no actions into two non-critical states per brief; they are covered (present) but unreachable and flagged as warnings, not hidden.

## Prototype interaction evidence (real results)

Generated by the same test into \`interaction-report.json\`:

- Prototypes valid: ${allValid ? "6/6" : "not all"}; states: ${interactionTasks.reduce((sum, task) => sum + task.prototype.stateCount, 0)}; transitions: ${interactionTasks.reduce((sum, task) => sum + task.prototype.transitionCount, 0)}.
- Seeded broken prototype diagnostics: ${seededDiagnostics.map((d) => d.code).join(", ")} (${seededDiagnostics.length} diagnostics).
- Playback: 6/6 journeys played to final state, back to previous state and reset to start; read-only: ${allReadOnly ? "yes" : "no"}; deterministic repeat: ${allDeterministic ? "yes" : "no"}; canonical JSON/hash unchanged: ${allCanonicalUnchanged ? "yes" : "no"}.
- Approval probe: unapproved rejected (${approvalProbe.unapprovedRejected}); approved applied (${approvalProbe.approvedApplied}); prototype version ${approvalProbe.prototypeVersionBefore} -> ${approvalProbe.prototypeVersionAfter}; transition count ${approvalProbe.transitionCountBefore} -> ${approvalProbe.transitionCountAfter}; canonical brief hash unchanged (${approvalProbe.canonicalBriefUnchanged}).

## Evidence files

- \`docs/competitive/evidence/C6-03/coverage-report.json\`
- \`docs/competitive/evidence/C6-03/interaction-report.json\`
- \`docs/competitive/evidence/C6-03/README.md\`

## Commands

\`pnpm --filter @layouthero/quality run test\`
\`pnpm --filter @layouthero/quality run lint\`

## Known limits

- Frontend/(UI click-through presenter) is out of scope for this package; playback and diagnostics are pure specification-level functions.
- Coverage is measured on the brief graph (states/actions present), with reachability reported separately as warnings. The pilot corpus has no actions for two non-critical states per brief, so the report shows ${coverageReport.summary.unreachableStates} unreachable-state warnings while keeping 100% critical and ${coverageReport.summary.totalCoveragePct}% total coverage.
- Holdout briefs (18) are not part of this pilot evidence; only the six frozen pilot fixtures are reported.
- Prototype transition changes apply to the prototype model only; no canonical document mutation or UI editor wiring is included in C6-03.
`;
    fs.writeFileSync(path.join(evidenceDir, "README.md"), readme);
    expect(fs.existsSync(coveragePath)).toBe(true);
    expect(fs.existsSync(interactionPath)).toBe(true);
  });
});
