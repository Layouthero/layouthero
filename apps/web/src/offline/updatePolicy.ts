import type { MessageKey } from "../i18n/pl.ts";

export interface UpdateDecisionInput {
  waitingVersion: string | null;
  currentVersion: string;
  dirty: boolean;
  requested: boolean;
  deferred: boolean;
}

export type UpdateDecision = "none" | "offer" | "defer" | "activate";

/** Message keys (not text): the UI translates them at display time with `t(...)`. */
export const UPDATE_AVAILABLE_MESSAGE = "update.available" satisfies MessageKey;
export const UPDATE_DEFERRED_MESSAGE = "update.deferred" satisfies MessageKey;
export const UPDATE_READY_MESSAGE = "update.ready" satisfies MessageKey;

/**
 * Version A (old tabs) and version B (new build) must never mix.
 * Activation of the waiting worker is deferred while the editor has unsaved changes,
 * and only an explicit request or a previous deferral starts the switch after save.
 */
export function decideUpdateAction(input: UpdateDecisionInput): UpdateDecision {
  if (!input.waitingVersion || input.waitingVersion === input.currentVersion) {
    return "none";
  }
  if (input.requested || input.deferred) {
    return input.dirty ? "defer" : "activate";
  }
  return "offer";
}
