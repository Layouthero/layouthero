import { describe, expect, it } from "vitest";
import {
  addAction,
  createStarterBrief,
  currentAcceptedDecisions,
  linkScreenFrame,
  renameRequirement,
  resolveRequirementReview,
  supersedeDecision,
  updateRequirementAcceptance,
  validateBriefGraph,
  type BriefDocument,
} from "./brief";

function starter(): BriefDocument {
  return createStarterBrief("Demo", ["frame-a", "frame-b"]);
}

describe("brief graph", () => {
  it("starter brief is valid and reports 100% critical pair coverage", () => {
    const brief = starter();
    const result = validateBriefGraph(brief, { knownFrameIds: ["frame-a", "frame-b"] });
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.coverage.totalRequirements).toBe(2);
    expect(result.coverage.mappedRequirements).toBe(2);
    expect(result.coverage.totalCriticalPairs).toBe(3);
    expect(result.coverage.mappedCriticalPairs).toBe(3);
    expect(result.coverage.criticalCoveragePct).toBe(100);
  });

  it("renames a requirement without changing its ID or links, and bumps version", () => {
    const brief = starter();
    const next = renameRequirement(brief, "req-1", "Nowa nazwa wymagania");
    expect(next.version).toBe(2);
    const req = next.requirements.find((entry) => entry.id === "req-1")!;
    expect(req.title).toBe("Nowa nazwa wymagania");
    expect(req.screenIds).toEqual(["screen-1"]);
    expect(req.flowIds).toEqual(["flow-1"]);
    expect(validateBriefGraph(next).ok).toBe(true);
  });

  it("flags empty acceptance at the edited requirement and restores validity after edit", () => {
    const brief = starter();
    const empty = updateRequirementAcceptance(brief, "req-1", "   ");
    const invalid = validateBriefGraph(empty);
    expect(invalid.ok).toBe(false);
    expect(invalid.issues).toContainEqual(
      expect.objectContaining({
        code: "EMPTY_ACCEPTANCE",
        entityId: "req-1",
        path: "requirements.req-1.acceptance",
      }),
    );
    expect(invalid.coverage.mappedCriticalPairs).toBe(1);
    expect(invalid.coverage.criticalCoveragePct).toBe(33.33);

    const restored = updateRequirementAcceptance(empty, "req-1", "Projekt da się utworzyć i otworzyć.");
    expect(validateBriefGraph(restored).ok).toBe(true);
  });

  it("detects orphan references, dangling transitions and traceability mismatches", () => {
    const brief = starter();
    const broken: BriefDocument = structuredClone(brief);
    broken.scenarios[0]!.personaId = "missing-persona";
    broken.screens[0]!.frameId = "missing-frame";
    broken.actions.push({
      id: "act-bad",
      from: "screen-1:empty",
      to: "missing-state",
      action: "Zniknij",
      requirementId: "req-1",
      critical: true,
    });
    broken.flows[0]!.requirementIds.push("missing-requirement");
    const result = validateBriefGraph(broken, { knownFrameIds: ["frame-a", "frame-b"] });
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.code === "ORPHAN_REFERENCE")).toBe(true);
    expect(result.issues.some((issue) => issue.code === "DANGLING_TRANSITION")).toBe(true);
    expect(result.issues.some((issue) => issue.code === "MISSING_FRAME" && issue.entityId === "screen-1")).toBe(true);
    expect(result.issues.some((issue) => issue.code === "TRACEABILITY_MISMATCH")).toBe(true);
    expect(result.counts.orphans).toBeGreaterThan(0);
    expect(result.counts.danglingTransitions).toBe(1);
    expect(result.counts.missingFrames).toBe(1);
  });

  it("detects action cycles and requirement dependency cycles", () => {
    const brief = starter();
    const cyclic = addAction(brief, {
      id: "act-cycle",
      from: "screen-1:empty",
      to: "screen-1:default",
      action: "Pętla",
      requirementId: "req-1",
    });
    // Self-loop on the same state is a cycle too.
    const selfLoop = addAction(cyclic, {
      id: "act-self",
      from: "screen-1:empty",
      to: "screen-1:empty",
      action: "Samonapęd",
      requirementId: "req-1",
    });
    const withActionCycle = validateBriefGraph(selfLoop);
    expect(withActionCycle.ok).toBe(false);
    expect(withActionCycle.issues.filter((issue) => issue.code === "ACTION_CYCLE").length).toBeGreaterThan(0);
    expect(withActionCycle.counts.cycles).toBeGreaterThan(0);

    const reqCycle = structuredClone(brief);
    reqCycle.requirements.find((entry) => entry.id === "req-1")!.dependsOn = ["req-2"];
    reqCycle.requirements.find((entry) => entry.id === "req-2")!.dependsOn = ["req-1"];
    const withReqCycle = validateBriefGraph(reqCycle);
    expect(withReqCycle.ok).toBe(false);
    expect(withReqCycle.issues.some((issue) => issue.code === "REQUIREMENT_CYCLE")).toBe(true);
  });

  it("supersedes a decision, keeps history and marks dependent requirements for review", () => {
    const brief = starter();
    const next = supersedeDecision(brief, "dec-1", {
      decision: "Eksport tylko po zatwierdzeniu.",
      rationale: "Wymaganie audytu zmian.",
      source: "owner",
    });
    expect(next.version).toBe(2);
    const old = next.decisions.find((entry) => entry.id === "dec-1")!;
    const added = next.decisions.find((entry) => entry.id === "dec-2")!;
    expect(old.status).toBe("superseded");
    expect(old.supersededBy).toBe("dec-2");
    expect(added.status).toBe("accepted");
    expect(added.decision).toBe("Eksport tylko po zatwierdzeniu.");
    expect(currentAcceptedDecisions(next).map((entry) => entry.id)).toEqual(["dec-2"]);
    expect(next.requirements.every((entry) => entry.reviewNeeded === true)).toBe(true);
    expect(validateBriefGraph(next).ok).toBe(true);

    const resolved = resolveRequirementReview(next, "req-1");
    expect(resolved.version).toBe(3);
    expect(resolved.requirements.find((entry) => entry.id === "req-1")!.reviewNeeded).toBe(false);
    expect(resolved.requirements.find((entry) => entry.id === "req-2")!.reviewNeeded).toBe(true);
  });

  it("links a screen to an actual frame and flags missing frames for repair", () => {
    const brief = starter();
    const missing = validateBriefGraph(brief, { knownFrameIds: ["frame-b"] });
    expect(missing.ok).toBe(false);
    expect(missing.issues).toContainEqual(
      expect.objectContaining({ code: "MISSING_FRAME", entityId: "screen-1" }),
    );
    const repaired = linkScreenFrame(brief, "screen-1", "frame-b");
    expect(repaired.screens.find((entry) => entry.id === "screen-1")!.frameId).toBe("frame-b");
    expect(validateBriefGraph(repaired, { knownFrameIds: ["frame-b"] }).ok).toBe(true);
    const cleared = linkScreenFrame(repaired, "screen-1", null);
    expect(cleared.screens.find((entry) => entry.id === "screen-1")!.frameId).toBeNull();
  });

  it("adding a valid action updates the requirement mapping", () => {
    const brief = starter();
    const next = addAction(brief, {
      id: "act-3",
      from: "screen-1:default",
      to: "screen-1:empty",
      action: "Wróć",
      requirementId: "req-1",
      critical: false,
    });
    expect(next.actions.some((entry) => entry.id === "act-3")).toBe(true);
    expect(next.requirements.find((entry) => entry.id === "req-1")!.actionIds).toContain("act-3");
    const result = validateBriefGraph(next);
    expect(result.issues.filter((issue) => issue.code === "TRACEABILITY_MISMATCH")).toEqual([]);
    // The reverse edge closes a cycle with the existing create action.
    expect(result.issues.some((issue) => issue.code === "ACTION_CYCLE")).toBe(true);
  });
});
