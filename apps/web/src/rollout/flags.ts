// GO17 enforcement: local flag source for the web app. No network. The rollout state is read from
// localStorage (`lh.rollout.v1`); a missing or invalid value means the local-build default.
// Flags only expose editing controls. They never change or drop document data: a document that
// already contains flagged data still opens and renders when its flag is off.
import { createRollout, type RolloutController, type RolloutPlan } from "@layouthero/platform/src/stagedRollout.ts";

export type FlagId = "paint.network" | "text.composition";
export const FLAG_IDS: readonly FlagId[] = ["paint.network", "text.composition"];

export const ROLLOUT_STORAGE_KEY = "lh.rollout.v1";
const LOCAL_PARTICIPANT = "local";

/** Stored state. `killSwitch: true` turns every flag off; anything else keeps the local-build default. */
export interface StoredRollout {
  killSwitch?: boolean;
}

/**
 * Local-build default: this machine is the only participant, in the `internal` stage, and both
 * flagged features are available from that stage. The artifact pins and rescue build belong to
 * the release process (GO15/GO17), not to a local build, and are not used for flag reads.
 */
const LOCAL_PLAN: RolloutPlan = {
  releaseId: "local-build",
  artifactSetSha256: "local",
  sourceTreeSha256: "local",
  owner: "local-owner",
  deputy: "local-deputy",
  participants: { [LOCAL_PARTICIPANT]: "internal" },
  flags: FLAG_IDS.map((id) => ({ id, minStage: "internal" as const })),
  minVerifiedSaves: { internal: 0, limited: 0 },
  rescue: { version: "local-build", formatVersion: 1, supportedFeatures: [] },
};

function readStored(): StoredRollout {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(ROLLOUT_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    return { killSwitch: (parsed as Record<string, unknown>).killSwitch === true };
  } catch {
    return {};
  }
}

export function loadRollout(): RolloutController {
  const stored = readStored();
  const rollout = createRollout(LOCAL_PLAN);
  if (stored.killSwitch) rollout.engageKillSwitch("automatic-monitor", "stored kill switch");
  return rollout;
}

export function isFlagOn(flag: FlagId): boolean {
  return loadRollout().isFlagEnabled(flag, LOCAL_PARTICIPANT);
}

export function setStoredRollout(state: StoredRollout | null): void {
  if (state === null) localStorage.removeItem(ROLLOUT_STORAGE_KEY);
  else localStorage.setItem(ROLLOUT_STORAGE_KEY, JSON.stringify(state));
}
