// GO07 — honest gate for workspace actions; planned entries never report success.

import {
  findWorkspaceAction,
  type RolloutState,
  type WorkspaceAction,
} from "./workspaceFeatureMap";
import { translateNow } from "../i18n/index.ts";

export type WorkspaceAttemptCode =
  | "AVAILABLE"
  | "EXPERIMENTAL"
  | "NOT_IMPLEMENTED"
  | "UNKNOWN_ACTION";

export interface WorkspaceAttemptResult {
  ok: boolean;
  actionId: string;
  rollout: RolloutState | null;
  code: WorkspaceAttemptCode;
  message: string;
}

function result(
  action: WorkspaceAction | undefined,
  actionId: string,
): WorkspaceAttemptResult {
  if (!action) {
    return {
      ok: false,
      actionId,
      rollout: null,
      code: "UNKNOWN_ACTION",
      message: translateNow("workspaceAction.nieznanaAkcja", { actionId }),
    };
  }
  if (action.rollout === "planned") {
    return {
      ok: false,
      actionId: action.id,
      rollout: action.rollout,
      code: "NOT_IMPLEMENTED",
      message: translateNow("workspaceAction.nieJestJeszczeWdrozoneStan", { label: action.label }),
    };
  }
  if (action.rollout === "experimental") {
    return {
      ok: true,
      actionId: action.id,
      rollout: action.rollout,
      code: "EXPERIMENTAL",
      message: translateNow("workspaceAction.jestDostepneWTrybieEksperymentalnym", { label: action.label }),
    };
  }
  return {
    ok: true,
    actionId: action.id,
    rollout: action.rollout,
    code: "AVAILABLE",
    message: translateNow("workspaceAction.jestWdrozone", { label: action.label }),
  };
}

/** Programmatic honesty check — does not perform UI side effects. */
export function attemptWorkspaceAction(actionId: string): WorkspaceAttemptResult {
  return result(findWorkspaceAction(actionId), actionId);
}

/** Planned actions must never be advertised as successful completions. */
export function reportsSuccess(attempt: WorkspaceAttemptResult): boolean {
  return attempt.ok && attempt.code !== "NOT_IMPLEMENTED";
}