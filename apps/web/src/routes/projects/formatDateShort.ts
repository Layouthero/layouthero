import { formatDateShort as formatWithLocale } from "../../i18n/format.ts";
import { getLocaleSnapshot, type Locale } from "../../i18n/index.ts";

/** Display-only. `iso` stays the canonical UTC timestamp. */
export function formatDateShort(iso: string, locale: Locale = getLocaleSnapshot()): string {
  return formatWithLocale(iso, locale);
}
