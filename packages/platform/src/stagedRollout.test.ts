// GO17 — staged rollout drill. Writes docs/production-plan/evidence/GO17/rollout-protocol.json
// only when GO17_PROTOCOL_PATH is set. Synthetic participants and documents only.
import fs from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { SUPPORTED_FORMAT_FEATURES } from "@layouthero/core";
import { runIncidentDrill, type IncidentRevoker } from "../../provider/src/incident";
import { FaultInjectingMemoryFs, atomicSave, documentJsonVerifier } from "./atomicSave";
import { makeRsDocumentJson } from "./rsTestDocuments";
import type { RcGateResult } from "./releaseCandidate";
import {
  checkRescueCompatibility,
  createRollout,
  type CandidateFile,
  type IncidentPort,
  type RolloutPlan,
} from "./stagedRollout";

const rcManifest = JSON.parse(
  fs.readFileSync(new URL("../../../docs/production-plan/evidence/GO15/rc-manifest.json", import.meta.url), "utf8"),
) as { artifactSetSha256: string; sourceTreeSha256: string; headCommit: string; rcGate: RcGateResult };

const OPEN_RC: RcGateResult = rcManifest.rcGate;
const BLOCKED_RC: RcGateResult = { gate: "BLOCKED", blockers: ["check SE13 failed: synthetic"] };

const OWNER = "owner-synthetic";
const DEPUTY = "deputy-synthetic";

// The rescue build predates two features the candidate may write.
const RESCUE_FEATURES = SUPPORTED_FORMAT_FEATURES.filter((f) => f !== "paint.network" && f !== "text.composition");

function plan(overrides: Partial<RolloutPlan> = {}): RolloutPlan {
  return {
    releaseId: `rc-${rcManifest.headCommit.slice(0, 12)}`,
    artifactSetSha256: rcManifest.artifactSetSha256,
    sourceTreeSha256: rcManifest.sourceTreeSha256,
    owner: OWNER,
    deputy: DEPUTY,
    participants: {
      "participant-i1": "internal",
      "participant-i2": "internal",
      "participant-l1": "limited",
      "participant-l2": "limited",
      "participant-x1": "expanded",
    },
    flags: [{ id: "candidate.save-path", minStage: "internal" }],
    // Drill parameters, not product thresholds: the real limits are an owner decision (OPEN).
    minVerifiedSaves: { internal: 3, limited: 3 },
    rescue: { version: "rescue-synthetic", formatVersion: 1, supportedFeatures: RESCUE_FEATURES },
    ...overrides,
  };
}

let tick = 0;
const clock = () => `2026-12-20T09:${String(tick++).padStart(2, "0")}:00.000Z`;

function incidentPort(ownerAvailable: boolean): IncidentPort {
  const revoker: IncidentRevoker = { async revoke() { return { ok: true }; }, isRevoked: () => true };
  return {
    async open(request) {
      const result = await runIncidentDrill(
        {
          leakDescription: request.summary + " Reported by tester ACME Corp (client.person@example.com) from /home/testuser/ACME/save.log.",
          riskClass: request.riskClass,
          affectedSecretIds: [],
          withdrawVersions: request.withdrawVersions,
        },
        { owner: OWNER, deputy: DEPUTY, ownerAvailable, revoker, now: clock, sensitiveNames: ["ACME Corp", "testuser"] },
      );
      return result;
    },
  };
}

const enc = new TextEncoder();
const goodFiles = (): CandidateFile[] => [
  { name: "plan-a.lhproj", json: makeRsDocumentJson("Plan A", 20) },
  { name: "plan-b.lhproj", json: makeRsDocumentJson("Plan B", 60) },
];
function withFeature(json: string, feature: string): string {
  const doc = JSON.parse(json);
  doc.manifest.required_features = [...(doc.manifest.required_features ?? []), feature];
  return JSON.stringify(doc);
}

function saveSeveral(rollout: ReturnType<typeof createRollout>, who: string[], n: number) {
  const memory = new FaultInjectingMemoryFs();
  for (let i = 0; i < n; i += 1) {
    const result = atomicSave(memory, `/p/${who[i % who.length]}.lhproj`, enc.encode(makeRsDocumentJson(`save ${i}`, i)), { verify: documentJsonVerifier });
    rollout.recordSave(who[i % who.length]!, result.ok);
  }
}

const protocols: Record<string, unknown> = {};
afterAll(() => {
  if (process.env.GO17_PROTOCOL_PATH) {
    fs.writeFileSync(
      process.env.GO17_PROTOCOL_PATH,
      JSON.stringify(
        {
          schema: "layouthero-go17-drill/1",
          synthetic: true,
          note: "Synthetic participants, simulated clock, in-memory filesystem. No real users or release.",
          rcPinned: { headCommit: rcManifest.headCommit, artifactSetSha256: rcManifest.artifactSetSha256, rcGate: rcManifest.rcGate.gate },
          drills: protocols,
        },
        null,
        2,
      ) + "\n",
    );
  }
});

describe("GO17 flags and kill switch", () => {
  it("exposes the flag only to participants of the current stage and below; kill switch turns it off for everyone", () => {
    const r = createRollout(plan(), clock);
    expect(r.isFlagEnabled("candidate.save-path", "participant-i1")).toBe(true);
    expect(r.isFlagEnabled("candidate.save-path", "participant-l1")).toBe(false);
    expect(r.isFlagEnabled("candidate.save-path", "unknown-person")).toBe(false);
    expect(r.isFlagEnabled("unknown.flag", "participant-i1")).toBe(false);
    expect(r.engageKillSwitch(OWNER, "drill")).toBe(true);
    expect(r.isFlagEnabled("candidate.save-path", "participant-i1")).toBe(false);
  });

  it("only the owner (or the deputy while the owner is unavailable) may engage the kill switch", () => {
    const r = createRollout(plan(), clock);
    expect(r.engageKillSwitch("stranger", "x")).toBe(false);
    expect(r.engageKillSwitch(DEPUTY, "owner reachable")).toBe(false);
    expect(r.killSwitchEngaged()).toBe(false);
    r.setOwnerAvailable(false);
    expect(r.engageKillSwitch(DEPUTY, "owner away")).toBe(true);
  });
});

describe("GO17 expansion decisions", () => {
  it("walks internal → limited → expanded with named decisions after enough verified saves", () => {
    const r = createRollout(plan(), clock);
    const ev = { rc: OPEN_RC, observedArtifactSetSha256: rcManifest.artifactSetSha256 };
    expect(r.decideExpansion(OWNER, "limited", ev).code).toBe("NOT_ENOUGH_VERIFIED_SAVES");
    saveSeveral(r, ["participant-i1", "participant-i2"], 3);
    expect(r.decideExpansion(OWNER, "limited", ev)).toMatchObject({ ok: true, stage: "limited" });
    expect(r.isFlagEnabled("candidate.save-path", "participant-l1")).toBe(true);
    expect(r.isFlagEnabled("candidate.save-path", "participant-x1")).toBe(false);
    saveSeveral(r, ["participant-l1", "participant-l2"], 3);
    expect(r.decideExpansion(OWNER, "expanded", ev)).toMatchObject({ ok: true, stage: "expanded" });
    expect(r.decideExpansion(OWNER, "expanded", ev).code).toBe("AT_FINAL_STAGE");
    expect(r.protocol().decisions.filter((d) => d.ok && d.action.startsWith("expand")).map((d) => d.actor)).toEqual([OWNER, OWNER]);
  });

  it("rejects strangers, skipped stages, a blocked RC and a swapped artifact set", () => {
    const r = createRollout(plan(), clock);
    saveSeveral(r, ["participant-i1"], 3);
    const ev = { rc: OPEN_RC, observedArtifactSetSha256: rcManifest.artifactSetSha256 };
    expect(r.decideExpansion("stranger", "limited", ev).code).toBe("NOT_AUTHORIZED");
    expect(r.decideExpansion(DEPUTY, "limited", ev).code).toBe("NOT_AUTHORIZED");
    expect(r.decideExpansion(OWNER, "expanded", ev).code).toBe("STAGE_SKIP");
    expect(r.decideExpansion(OWNER, "limited", { ...ev, rc: BLOCKED_RC }).code).toBe("RC_NOT_OPEN");
    expect(r.decideExpansion(OWNER, "limited", { ...ev, observedArtifactSetSha256: "0".repeat(64) }).code).toBe("ARTIFACT_CHANGED");
    expect(r.stage()).toBe("internal");
  });

  it("deputy decides when the owner is unavailable", () => {
    const r = createRollout(plan(), clock);
    saveSeveral(r, ["participant-i1"], 3);
    r.setOwnerAvailable(false);
    const result = r.decideExpansion(DEPUTY, "limited", { rc: OPEN_RC, observedArtifactSetSha256: rcManifest.artifactSetSha256 });
    expect(result.ok).toBe(true);
    expect(r.protocol().decisions.at(-1)?.actor).toBe(DEPUTY);
  });
});

describe("GO17 acceptance: rollback after a save regression", () => {
  it("halts on a real failed save, keeps the user's file, rolls back to the rescue build and checks file compatibility", async () => {
    const r = createRollout(plan(), clock);
    const ev = { rc: OPEN_RC, observedArtifactSetSha256: rcManifest.artifactSetSha256 };
    saveSeveral(r, ["participant-i1", "participant-i2"], 3);
    expect(r.decideExpansion(OWNER, "limited", ev).ok).toBe(true);

    // Candidate save regression: the medium breaks mid-write while a limited participant saves.
    const memory = new FaultInjectingMemoryFs();
    const before = enc.encode(makeRsDocumentJson("before", 10));
    memory.seed("/p/l1.lhproj", before);
    memory.failAt(1, "torn-write");
    const result = atomicSave(memory, "/p/l1.lhproj", enc.encode(makeRsDocumentJson("after", 99)), { verify: documentJsonVerifier });
    expect(result.ok).toBe(false);
    memory.reconnect();
    expect(Buffer.from(memory.readFile("/p/l1.lhproj")!).equals(Buffer.from(before))).toBe(true); // last good content kept

    r.recordSave("participant-l1", result.ok, `${result.ok ? "" : result.code}`);
    expect(r.status()).toBe("halted");
    expect(r.killSwitchEngaged()).toBe(true);
    expect(r.isFlagEnabled("candidate.save-path", "participant-i1")).toBe(false);
    expect(r.decideExpansion(OWNER, "expanded", ev).code).toBe("KILL_SWITCH_ENGAGED");

    const rolled = await r.rollback(OWNER, { incident: incidentPort(true), candidateFiles: goodFiles() });
    expect(rolled.code).toBe("ROLLED_BACK");
    expect(rolled.compatibility?.compatible).toBe(true);
    expect(rolled.incident?.timeline.map((t) => t.step)).toEqual(
      expect.arrayContaining(["intake", "triage", "decision", "withdrawal", "communication", "re-verification"]),
    );
    expect(r.status()).toBe("rolled-back");
    expect(r.activeBuild()).toBe("rescue-synthetic");
    expect(JSON.stringify(rolled.incident)).not.toMatch(/ACME|client\.person|testuser/);
    protocols["save-regression-rollback"] = r.protocol();
  });

  it("Negative test: a candidate file the rescue build cannot open keeps the rollout halted and is named", async () => {
    const r = createRollout(plan(), clock);
    r.recordSave("participant-i1", false, "synthetic torn write");
    const files = [...goodFiles(), { name: "uses-network-paint.lhproj", json: withFeature(makeRsDocumentJson("Newer", 5), "paint.network") }];
    const rolled = await r.rollback(OWNER, { incident: incidentPort(true), candidateFiles: files });
    expect(rolled.code).toBe("ROLLBACK_INCOMPATIBLE_FILES");
    expect(rolled.ok).toBe(false);
    expect(rolled.compatibility?.files.find((f) => !f.ok)).toMatchObject({
      name: "uses-network-paint.lhproj",
      reasons: ["rescue lacks features: paint.network"],
    });
    expect(r.status()).toBe("halted");
    expect(r.activeBuild()).not.toBe("rescue-synthetic");
    protocols["rollback-incompatible-files"] = r.protocol();
  });

  it("rollback with the owner unavailable runs through the deputy (SE14 substitution)", async () => {
    const r = createRollout(plan(), clock);
    r.setOwnerAvailable(false);
    r.recordSave("participant-i1", false, "synthetic");
    expect((await r.rollback("stranger", { incident: incidentPort(false), candidateFiles: goodFiles() })).code).toBe("NOT_AUTHORIZED");
    const rolled = await r.rollback(DEPUTY, { incident: incidentPort(false), candidateFiles: goodFiles() });
    expect(rolled.code).toBe("ROLLED_BACK");
    expect(rolled.incident?.deputyActivated).toBe(true);
    protocols["rollback-by-deputy"] = r.protocol();
  });

  it("an incident that did not re-verify or withdraw the release blocks the rollback", async () => {
    const r = createRollout(plan(), clock);
    r.recordSave("participant-i1", false, "synthetic");
    const broken: IncidentPort = { async open() { return { timeline: [], withdrawn: [], reverified: false, publicDescription: "", deputyActivated: false }; } };
    expect((await r.rollback(OWNER, { incident: broken, candidateFiles: goodFiles() })).code).toBe("INCIDENT_NOT_VERIFIED");
    expect(r.status()).toBe("halted");
  });
});

describe("GO17 negative test: confirmed data loss stops expansion; publication needs separate consent", () => {
  it("confirmed loss halts, blocks every later expansion even with an OPEN RC, and is not cleared by a dismissed triage", () => {
    const r = createRollout(plan(), clock);
    const ev = { rc: OPEN_RC, observedArtifactSetSha256: rcManifest.artifactSetSha256 };
    saveSeveral(r, ["participant-i1"], 3);
    r.reportSignal({ kind: "data-loss-confirmed", participantId: "participant-i1", detail: "synthetic: layer tree lost after reopen" }, OWNER);
    expect(r.status()).toBe("halted");
    const denied = r.decideExpansion(OWNER, "limited", ev);
    expect(denied.ok).toBe(false);
    expect(denied.code).toBe("DATA_LOSS_HOLD");
    expect(r.triage(OWNER, "dismissed")).toBe(true);
    expect(r.decideExpansion(OWNER, "limited", ev).ok).toBe(false);
    expect(r.stage()).toBe("internal");
    protocols["confirmed-data-loss"] = r.protocol();
  });

  it("a suspected loss holds expansion until the owner dismisses it in triage; stranger cannot triage", () => {
    const r = createRollout(plan(), clock);
    const ev = { rc: OPEN_RC, observedArtifactSetSha256: rcManifest.artifactSetSha256 };
    saveSeveral(r, ["participant-i1"], 3);
    r.reportSignal({ kind: "data-loss-suspected", participantId: "participant-i1", detail: "synthetic report" }, OWNER);
    expect(r.status()).toBe("held");
    expect(r.decideExpansion(OWNER, "limited", ev).code).toBe("ROLLOUT_NOT_ACTIVE");
    expect(r.triage("stranger", "dismissed")).toBe(false);
    expect(r.triage(OWNER, "dismissed")).toBe(true);
    expect(r.decideExpansion(OWNER, "limited", ev).ok).toBe(true);
  });

  it("publication stays refused before the final stage and without a consent record, and never publishes itself", () => {
    const r = createRollout(plan(), clock);
    const ev = { rc: OPEN_RC, observedArtifactSetSha256: rcManifest.artifactSetSha256 };
    expect(r.requestPublication({ by: OWNER, ref: "consent-1" }).code).toBe("NOT_AT_FINAL_STAGE");
    saveSeveral(r, ["participant-i1"], 3);
    r.decideExpansion(OWNER, "limited", ev);
    saveSeveral(r, ["participant-l1"], 3);
    r.decideExpansion(OWNER, "expanded", ev);
    expect(r.requestPublication()).toEqual({ allowed: false, code: "SEPARATE_CONSENT_REQUIRED" });
    expect(r.requestPublication({ by: " ", ref: "x" }).allowed).toBe(false);
    expect(r.requestPublication({ by: OWNER, ref: "consent-synthetic-1" })).toEqual({ allowed: true, code: "CONSENT_RECORDED" });
    r.engageKillSwitch(OWNER, "later problem");
    expect(r.requestPublication({ by: OWNER, ref: "consent-synthetic-1" }).code).toBe("ROLLOUT_NOT_HEALTHY");
    protocols["staged-expansion-to-consent"] = r.protocol();
  });
});

describe("GO17 rescue compatibility", () => {
  it("accepts files within the rescue format and feature set; refuses newer format and unknown features", () => {
    const newer = JSON.parse(makeRsDocumentJson("Newer", 1));
    newer.manifest.format_version = 2;
    const report = checkRescueCompatibility(
      [
        ...goodFiles(),
        { name: "newer-format.lhproj", json: JSON.stringify(newer) },
        { name: "composition.lhproj", json: withFeature(makeRsDocumentJson("C", 1), "text.composition") },
        { name: "broken.lhproj", json: "{not json" },
      ],
      plan().rescue,
    );
    expect(report.files.map((f) => [f.name, f.ok])).toEqual([
      ["plan-a.lhproj", true],
      ["plan-b.lhproj", true],
      ["newer-format.lhproj", false],
      ["composition.lhproj", false],
      ["broken.lhproj", false],
    ]);
    expect(report.compatible).toBe(false);
  });
});
