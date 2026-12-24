// Staged rollout — GO17 (M5-05).
// Internal trial → limited group → wider group, each step decided by a named
// owner (or the deputy when the owner is unavailable). A kill switch turns every
// rollout flag off at once. A save regression or confirmed data loss halts the
// rollout; rollback opens an incident through an injected port (SE14
// `runIncidentDrill` in tests) and checks that files written by the candidate
// open in the rescue build. Publication needs a separate consent record and is
// never performed here. Participants are opaque ids; no user data is stored.
//
// Rollout flags are runtime exposure switches. They do not change the document
// format (format features stay behind packages/core/src/migrations.ts).
import { computeRequiredFeatures, readRequiredFeatures } from "@layouthero/core";
import type { RcGateResult } from "./releaseCandidate";

export type RolloutStage = "internal" | "limited" | "expanded";
export const ROLLOUT_STAGES: readonly RolloutStage[] = ["internal", "limited", "expanded"];

const rank = (stage: RolloutStage): number => ROLLOUT_STAGES.indexOf(stage);

export interface RolloutFlag {
  id: string;
  /** First stage at which participants of that stage receive the flag. */
  minStage: RolloutStage;
}

export interface RescueBuild {
  version: string;
  /** Newest document format_version the rescue build opens. */
  formatVersion: number;
  /** required_features values the rescue build can read. */
  supportedFeatures: readonly string[];
}

export interface RolloutPlan {
  releaseId: string;
  /** Pins from the GO15 manifest; a different artifact set voids the plan. */
  artifactSetSha256: string;
  sourceTreeSha256: string;
  owner: string;
  deputy: string;
  /** Opaque participant id → stage it belongs to. */
  participants: Readonly<Record<string, RolloutStage>>;
  flags: readonly RolloutFlag[];
  /** Verified saves (without regression) needed in the current stage before widening. */
  minVerifiedSaves: Readonly<Record<"internal" | "limited", number>>;
  rescue: RescueBuild;
}

export type RolloutStatus = "active" | "held" | "halted" | "rolled-back";

export type RolloutSignal =
  | { kind: "save-regression"; participantId: string; detail: string }
  | { kind: "data-loss-suspected"; participantId: string; detail: string }
  | { kind: "data-loss-confirmed"; participantId: string; detail: string };

export interface RolloutDecision {
  at: string;
  actor: string;
  action: string;
  ok: boolean;
  detail: string;
}

export interface IncidentRequest {
  summary: string;
  riskClass: "low" | "medium" | "high" | "critical";
  withdrawVersions: string[];
}

/** Structural subset of the SE14 `IncidentDrillResult`. */
export interface IncidentOutcome {
  timeline: ReadonlyArray<{ at: string; step: string; actor: string; detail: string }>;
  withdrawn: readonly string[];
  reverified: boolean;
  publicDescription: string;
  deputyActivated: boolean;
}

export interface IncidentPort {
  open(request: IncidentRequest): Promise<IncidentOutcome>;
}

export interface CandidateFile {
  name: string;
  json: string;
}

export interface FileCompatibility {
  name: string;
  ok: boolean;
  reasons: string[];
}

export interface RescueCompatibilityReport {
  compatible: boolean;
  files: FileCompatibility[];
}

/** Can the rescue build open these files without losing data? Refuses newer versions and features. */
export function checkRescueCompatibility(
  files: readonly CandidateFile[],
  rescue: RescueBuild,
): RescueCompatibilityReport {
  const supported = new Set(rescue.supportedFeatures);
  const report: FileCompatibility[] = files.map((file) => {
    const reasons: string[] = [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(file.json);
    } catch {
      return { name: file.name, ok: false, reasons: ["not valid JSON"] };
    }
    const manifest =
      parsed && typeof parsed === "object" && "manifest" in parsed
        ? ((parsed as { manifest?: unknown }).manifest as Record<string, unknown> | undefined)
        : undefined;
    if (!manifest || typeof manifest !== "object") return { name: file.name, ok: false, reasons: ["no manifest"] };
    const version = manifest.format_version;
    if (typeof version !== "number" || !Number.isInteger(version)) reasons.push("format_version missing");
    else if (version > rescue.formatVersion) {
      reasons.push(`format_version ${version} is newer than rescue ${rescue.version} (${rescue.formatVersion})`);
    }
    const declared = readRequiredFeatures(manifest.required_features);
    if (!declared.ok) reasons.push(declared.message);
    const required = new Set<string>([...(declared.ok ? declared.features : []), ...computeRequiredFeatures(parsed)]);
    const unsupported = [...required].filter((feature) => !supported.has(feature)).sort();
    if (unsupported.length > 0) reasons.push(`rescue lacks features: ${unsupported.join(", ")}`);
    return { name: file.name, ok: reasons.length === 0, reasons };
  });
  return { compatible: report.every((r) => r.ok), files: report };
}

export type ExpansionCode =
  | "OK"
  | "NOT_AUTHORIZED"
  | "STAGE_SKIP"
  | "AT_FINAL_STAGE"
  | "KILL_SWITCH_ENGAGED"
  | "ROLLOUT_NOT_ACTIVE"
  | "DATA_LOSS_HOLD"
  | "RC_NOT_OPEN"
  | "ARTIFACT_CHANGED"
  | "NOT_ENOUGH_VERIFIED_SAVES";

export interface ExpansionEvidence {
  /** Current GO15 gate result for the candidate. */
  rc: RcGateResult;
  /** Artifact set digest observed now (GO15 `verify`). */
  observedArtifactSetSha256: string;
}

export interface ExpansionResult {
  ok: boolean;
  code: ExpansionCode;
  stage: RolloutStage;
  reasons: string[];
}

export type RollbackCode = "ROLLED_BACK" | "ROLLBACK_INCOMPATIBLE_FILES" | "INCIDENT_NOT_VERIFIED" | "NOT_AUTHORIZED";

export interface RollbackResult {
  ok: boolean;
  code: RollbackCode;
  incident: IncidentOutcome | null;
  compatibility: RescueCompatibilityReport | null;
}

export type PublicationCode = "SEPARATE_CONSENT_REQUIRED" | "NOT_AT_FINAL_STAGE" | "ROLLOUT_NOT_HEALTHY" | "CONSENT_RECORDED";

export interface PublicationConsent {
  by: string;
  /** Reference to the consent record kept outside this module. */
  ref: string;
}

export interface RolloutProtocol {
  schema: "layouthero-go17-rollout-protocol/1";
  releaseId: string;
  stage: RolloutStage;
  status: RolloutStatus;
  killSwitch: boolean;
  dataLossHold: boolean;
  activeBuild: string;
  verifiedSaves: Record<RolloutStage, number>;
  decisions: RolloutDecision[];
  signals: RolloutSignal[];
}

export interface RolloutController {
  stage(): RolloutStage;
  status(): RolloutStatus;
  killSwitchEngaged(): boolean;
  /** Which build serves users now: the candidate, or the rescue build after rollback. */
  activeBuild(): string;
  isFlagEnabled(flagId: string, participantId: string): boolean;
  setOwnerAvailable(available: boolean): void;
  recordSave(participantId: string, ok: boolean, detail?: string): void;
  reportSignal(signal: RolloutSignal, actor: string): void;
  engageKillSwitch(actor: string, reason: string): boolean;
  decideExpansion(actor: string, to: RolloutStage, evidence: ExpansionEvidence): ExpansionResult;
  /** Owner decision after a suspected loss was triaged. Confirmed loss keeps the hold. */
  triage(actor: string, outcome: "dismissed" | "confirmed"): boolean;
  rollback(actor: string, input: { incident: IncidentPort; candidateFiles: readonly CandidateFile[] }): Promise<RollbackResult>;
  requestPublication(consent?: PublicationConsent): { allowed: boolean; code: PublicationCode };
  protocol(): RolloutProtocol;
}

export function createRollout(plan: RolloutPlan, now: () => string = () => new Date().toISOString()): RolloutController {
  let stage: RolloutStage = "internal";
  let status: RolloutStatus = "active";
  let killSwitch = false;
  let dataLossHold = false;
  let ownerAvailable = true;
  let activeBuild = plan.releaseId;
  const verifiedSaves: Record<RolloutStage, number> = { internal: 0, limited: 0, expanded: 0 };
  const decisions: RolloutDecision[] = [];
  const signals: RolloutSignal[] = [];

  const log = (actor: string, action: string, ok: boolean, detail: string) => {
    decisions.push({ at: now(), actor, action, ok, detail });
  };
  const authorized = (actor: string) => actor === plan.owner || (actor === plan.deputy && !ownerAvailable);

  const halt = (actor: string, reason: string) => {
    killSwitch = true;
    if (status !== "rolled-back") status = "halted";
    log(actor, "kill-switch", true, reason);
  };

  const controller: RolloutController = {
    stage: () => stage,
    status: () => status,
    killSwitchEngaged: () => killSwitch,
    activeBuild: () => activeBuild,
    isFlagEnabled(flagId, participantId) {
      if (killSwitch || status === "halted" || status === "rolled-back") return false;
      const flag = plan.flags.find((f) => f.id === flagId);
      const cohort = plan.participants[participantId];
      if (!flag || !cohort) return false;
      return rank(cohort) <= rank(stage) && rank(flag.minStage) <= rank(stage);
    },
    setOwnerAvailable(available) {
      ownerAvailable = available;
    },
    recordSave(participantId, ok, detail = "") {
      if (ok) {
        verifiedSaves[stage] += 1;
        return;
      }
      controller.reportSignal({ kind: "save-regression", participantId, detail: detail || "save did not verify" }, "automatic-monitor");
    },
    reportSignal(signal, actor) {
      signals.push(signal);
      if (signal.kind === "save-regression") {
        halt(actor, `save regression: ${signal.detail}`);
      } else if (signal.kind === "data-loss-suspected") {
        if (status === "active") status = "held";
        log(actor, "signal", true, `data loss suspected: ${signal.detail}`);
      } else {
        dataLossHold = true;
        halt(actor, `confirmed data loss: ${signal.detail}`);
      }
    },
    engageKillSwitch(actor, reason) {
      if (!authorized(actor) && actor !== "automatic-monitor") {
        log(actor, "kill-switch", false, "actor is neither owner nor active deputy");
        return false;
      }
      halt(actor, reason);
      return true;
    },
    decideExpansion(actor, to, evidence) {
      const reasons: string[] = [];
      let code: ExpansionCode = "OK";
      const fail = (c: ExpansionCode, reason: string) => {
        if (code === "OK") code = c;
        reasons.push(reason);
      };
      if (!authorized(actor)) fail("NOT_AUTHORIZED", `${actor} is neither the owner nor the deputy acting for an unavailable owner`);
      if (dataLossHold) fail("DATA_LOSS_HOLD", "confirmed data loss stops expansion");
      if (killSwitch) fail("KILL_SWITCH_ENGAGED", "kill switch is engaged");
      if (status !== "active") fail("ROLLOUT_NOT_ACTIVE", `rollout status is ${status}`);
      if (stage === "expanded") fail("AT_FINAL_STAGE", "already at the final stage");
      else if (rank(to) !== rank(stage) + 1) fail("STAGE_SKIP", `cannot go from ${stage} to ${to}`);
      if (evidence.rc.gate !== "OPEN") fail("RC_NOT_OPEN", `release candidate gate is ${evidence.rc.gate}`);
      if (evidence.observedArtifactSetSha256 !== plan.artifactSetSha256) {
        fail("ARTIFACT_CHANGED", "artifact set differs from the one this rollout was planned for");
      }
      if (stage !== "expanded") {
        const need = plan.minVerifiedSaves[stage];
        if (verifiedSaves[stage] < need) {
          fail("NOT_ENOUGH_VERIFIED_SAVES", `${verifiedSaves[stage]} verified saves in ${stage}, need ${need}`);
        }
      }
      const ok = code === "OK";
      if (ok) stage = to;
      log(actor, `expand:${to}`, ok, ok ? `advanced to ${to}` : reasons.join("; "));
      return { ok, code, stage, reasons };
    },
    triage(actor, outcome) {
      if (!authorized(actor)) {
        log(actor, "triage", false, "actor is neither owner nor active deputy");
        return false;
      }
      if (outcome === "confirmed") {
        dataLossHold = true;
        halt(actor, "suspected data loss confirmed in triage");
        return true;
      }
      if (status === "held") status = "active";
      log(actor, "triage", true, "suspected loss dismissed");
      return true;
    },
    async rollback(actor, input) {
      if (!authorized(actor)) {
        log(actor, "rollback", false, "actor is neither owner nor active deputy");
        return { ok: false, code: "NOT_AUTHORIZED", incident: null, compatibility: null };
      }
      halt(actor, "rollback started: every rollout flag is off");
      const incident = await input.incident.open({
        summary: `Rollout ${plan.releaseId} halted by save regression or data loss`,
        riskClass: dataLossHold ? "critical" : "high",
        withdrawVersions: [plan.releaseId],
      });
      log(actor, "incident", true, `SE14 incident handled: ${incident.timeline.length} steps, deputy=${incident.deputyActivated}`);
      if (!incident.reverified || !incident.withdrawn.includes(plan.releaseId)) {
        log(actor, "rollback", false, "incident re-verification or withdrawal missing; staying halted");
        return { ok: false, code: "INCIDENT_NOT_VERIFIED", incident, compatibility: null };
      }
      const compatibility = checkRescueCompatibility(input.candidateFiles, plan.rescue);
      if (!compatibility.compatible) {
        const bad = compatibility.files.filter((f) => !f.ok).map((f) => f.name);
        log(actor, "rollback", false, `rescue build ${plan.rescue.version} cannot open: ${bad.join(", ")}; rollout stays halted, files untouched`);
        return { ok: false, code: "ROLLBACK_INCOMPATIBLE_FILES", incident, compatibility };
      }
      status = "rolled-back";
      activeBuild = plan.rescue.version;
      log(actor, "rollback", true, `serving rescue build ${plan.rescue.version}; ${compatibility.files.length} candidate files open there`);
      return { ok: true, code: "ROLLED_BACK", incident, compatibility };
    },
    requestPublication(consent) {
      if (stage !== "expanded") return { allowed: false, code: "NOT_AT_FINAL_STAGE" };
      if (status !== "active" || killSwitch || dataLossHold) return { allowed: false, code: "ROLLOUT_NOT_HEALTHY" };
      if (!consent || !consent.by.trim() || !consent.ref.trim()) return { allowed: false, code: "SEPARATE_CONSENT_REQUIRED" };
      log(consent.by, "publication-consent", true, `consent record ${consent.ref}; publication itself is a separate process`);
      return { allowed: true, code: "CONSENT_RECORDED" };
    },
    protocol() {
      return {
        schema: "layouthero-go17-rollout-protocol/1",
        releaseId: plan.releaseId,
        stage,
        status,
        killSwitch,
        dataLossHold,
        activeBuild,
        verifiedSaves: { ...verifiedSaves },
        decisions: [...decisions],
        signals: [...signals],
      };
    },
  };
  return controller;
}
