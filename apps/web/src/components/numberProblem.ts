import type { useI18n } from "../i18n/index.ts";
import type { NumberFieldInvalidReason } from "./NumberField.tsx";

export interface NumberLimits {
  min?: number;
  max?: number;
}

/** What to tell a person whose number a field did not take: the limits it broke, or that it is no number. */
export function numberProblem(t: ReturnType<typeof useI18n>["t"], reason: NumberFieldInvalidReason | undefined, { min, max }: NumberLimits = {}): string {
  if (reason === "range") {
    if (min !== undefined && max !== undefined) return t("number.error.range", { min, max });
    if (min !== undefined) return t("number.error.rangeMin", { min });
    if (max !== undefined) return t("number.error.rangeMax", { max });
  }
  return t("surface.error.number");
}
