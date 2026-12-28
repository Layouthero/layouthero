import type { SlotProblem } from "@layouthero/core";
import { translateNow } from "./index.ts";
import type { MessageKey } from "./index.ts";
import { slotProblemText } from "./commandErrors.ts";

/** A refused migration or swap reason as the core returns it: a code, names, and the raw text for a disclosure. */
export interface MigrationReason {
  code?: string;
  params?: Record<string, string>;
  field?: string;
  reason?: string;
  slot_problem?: SlotProblem;
}

const REASON_KEYS: Record<string, MessageKey> = {
  variant_axis_missing: "migration.reason.variantAxisMissing",
  variant_unknown_axis: "migration.reason.variantAxisMissing",
  variant_value_missing: "migration.reason.variantValueMissing",
  variant_invalid_value: "migration.reason.variantValueMissing",
  variant_combination_undefined: "migration.reason.variantCombinationUndefined",
  override_nested_invalid: "migration.reason.overrideNestedInvalid",
  override_value_invalid: "migration.reason.overrideValueInvalid",
  override_path_invalid: "migration.reason.overridePathInvalid",
  override_unsupported: "migration.reason.overrideUnsupported",
  switch_no_source: "migration.reason.switchNoSource",
  switch_slot_content: "migration.reason.switchSlotContent",
};

/**
 * A readable sentence for a refused change, written from the reason's code and names. The core's
 * English text is never shown; an unknown code gets one general sentence.
 */
export function migrationReasonText(conflict: MigrationReason): string {
  if (conflict.slot_problem) return slotProblemText(conflict.slot_problem);
  const key = REASON_KEYS[conflict.code ?? ""];
  if (!key) return translateNow("migration.reasonUnknown");
  return translateNow(key, { ...(conflict.params ?? {}), field: conflict.params?.field ?? conflict.field ?? "" });
}
