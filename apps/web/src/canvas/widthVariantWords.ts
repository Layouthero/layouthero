// What a person reads about a set that follows the width (`components.width-variant.1`).
import { pluralCategory } from "../i18n/format.ts";
import type { LocaleId } from "../i18n/format.ts";
import type { MessageKey } from "../i18n/index.ts";

type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;

/** Which sets stop changing with the width, or "" when none does. */
export function widthLossText(t: Translate, locale: LocaleId, losses: ReadonlyArray<{ set: string; ranges: string[] }>): string {
  if (losses.length === 0) return "";
  const names = losses.map((loss) => `${loss.set} (${loss.ranges.join(", ")})`).join(", ");
  return t(`sets.width.loss.${pluralCategory(losses.length, locale)}` as MessageKey, { count: losses.length, names });
}
