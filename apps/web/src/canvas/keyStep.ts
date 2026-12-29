/**
 * One press of a key held is one step of undo. The first press is applied at once; what is held after it joins the
 * same step, as long as it is about the same thing and nothing else was changed in between.
 */
import type { ApplyResult, CommandResult } from "@layouthero/core";
import type { CanvasBatch } from "./types.ts";

export interface KeyStep {
  /**
   * `of` names what the key works on; `held` is true for all but the first press. A null batch (nothing to change)
   * sends nothing, and on a first press ends the step before.
   */
  apply: (of: string, held: boolean, batch: CanvasBatch | null, send: (batch: CanvasBatch) => CommandResult<ApplyResult>) => CommandResult<ApplyResult> | null;
}

export function createKeyStep(): KeyStep {
  let last: { of: string; revision: number; start: number } | null = null;
  return {
    apply: (of, held, batch, send) => {
      if (!held) last = null;
      if (!batch) return null;
      const start = last?.of === of && last.revision === batch.expected_revision ? last.start : undefined;
      const applied = send(start === undefined ? batch : { ...batch, join_step: start });
      last = applied.ok ? { of, revision: applied.value.revision, start: start ?? batch.expected_revision } : null;
      return applied;
    },
  };
}
