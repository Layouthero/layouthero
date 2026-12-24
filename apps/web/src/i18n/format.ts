/**
 * Presentation of numbers, dates and plurals. Document fields stay canonical
 * (IEEE numbers and UTC ISO strings). Parsing never guesses a foreign decimal mark.
 */

export type LocaleId = "pl" | "en";

export type ParsedNumber =
  | { ok: true; value: number }
  | { ok: false; reason: "invalid" | "ambiguous" };

export function localeTag(locale: LocaleId): string {
  return locale === "en" ? "en-US" : "pl-PL";
}

/** To make an Intl formatter takes up to a millisecond, and the editor writes many numbers after every edit: one per language. */
function perLocale<T>(make: (tag: string) => T): (locale: LocaleId) => T {
  const made = new Map<LocaleId, T>();
  return (locale) => {
    let formatter = made.get(locale);
    if (!formatter) made.set(locale, (formatter = make(localeTag(locale))));
    return formatter;
  };
}

const numbers = perLocale((tag) => new Intl.NumberFormat(tag, { maximumFractionDigits: 6, useGrouping: false }));
const plurals = perLocale((tag) => new Intl.PluralRules(tag));

export function formatLocaleNumber(value: number, locale: LocaleId): string {
  return numbers(locale).format(value);
}

export function pluralCategory(count: number, locale: LocaleId): Intl.LDMLPluralRule {
  return plurals(locale).select(count);
}

/**
 * When something changed, as a person says it: "today, 14:37", "yesterday, 9:05", "19 December", "19 December 2025".
 * In the time of the device. The exact instant stays in the ISO text.
 */
export function formatWhen(iso: string, locale: LocaleId, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const tag = localeTag(locale);
  const midnight = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((midnight(date) - midnight(now)) / 86_400_000);
  if (days === 0 || days === -1) {
    const day = new Intl.RelativeTimeFormat(tag, { numeric: "auto" }).format(days, "day");
    return `${day}, ${new Intl.DateTimeFormat(tag, { hour: "numeric", minute: "2-digit" }).format(date)}`;
  }
  const sameYear = date.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat(tag, { day: "numeric", month: "long", ...(sameYear ? {} : { year: "numeric" }) }).format(date);
}

/**
 * Format a UTC instant for display. The ISO input is not rewritten.
 * `timeZone: "UTC"` keeps the calendar day stable across host zones.
 */
export function formatDateShort(iso: string, locale: LocaleId): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(localeTag(locale), {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

/** A UTC instant with its time, labelled as UTC. */
export function formatDateTimeUtc(iso: string, locale: LocaleId): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const time = new Intl.DateTimeFormat(localeTag(locale), { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" }).format(date);
  return `${formatDateShort(iso, locale)} ${time} UTC`;
}

/** When something happened, in the time of the user: the hour today, with the day before that. */
export function formatMoment(iso: string, locale: LocaleId, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const day = date.toDateString() === now.toDateString() ? {} : ({ day: "2-digit", month: "2-digit", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) } as const);
  return new Intl.DateTimeFormat(localeTag(locale), { ...day, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
}

function isGroupedInteger(intRaw: string, group: string): boolean {
  if (/^\d+$/.test(intRaw)) return true;
  const parts = intRaw.split(group);
  if (parts.length < 2) return false;
  if (!/^\d{1,3}$/.test(parts[0] ?? "")) return false;
  return parts.slice(1).every((part) => /^\d{3}$/.test(part));
}

/**
 * Accept the locale's own decimal mark. A foreign decimal (12.5 in pl, 12,5 in en)
 * or a single grouping mark that is also a plausible foreign decimal is ambiguous:
 * the caller must keep the previous canonical value.
 */
export function parseLocaleNumber(raw: string, locale: LocaleId): ParsedNumber {
  const text = raw.trim().replace(/[\u00a0\u202f ]+/g, "");
  if (text.length === 0 || !/^[+-]?[0-9.,]+$/.test(text)) {
    return { ok: false, reason: "invalid" };
  }

  const decimal = locale === "pl" ? "," : ".";
  const group = locale === "pl" ? "." : ",";
  const body = text.replace(/^[+-]/, "");
  const sign = text.startsWith("-") ? -1 : 1;
  const decimalParts = body.split(decimal);
  if (decimalParts.length > 2) return { ok: false, reason: "invalid" };

  const intRaw = decimalParts[0] ?? "";
  const fracRaw = decimalParts.length === 2 ? decimalParts[1]! : null;
  if (fracRaw !== null && fracRaw.length === 0) return { ok: false, reason: "invalid" };
  if (fracRaw !== null && !/^\d+$/.test(fracRaw)) return { ok: false, reason: "invalid" };

  const hasForeign = body.includes(group);
  if (!isGroupedInteger(intRaw, group)) {
    return { ok: false, reason: hasForeign ? "ambiguous" : "invalid" };
  }
  // "1.234" in pl (and "1,234" is accepted in en as thousands — a lone foreign
  // decimal with exactly three fraction-looking digits is two readings).
  if (fracRaw === null && hasForeign && intRaw.split(group).length === 2) {
    return { ok: false, reason: "ambiguous" };
  }

  const digits = intRaw.split(group).join("");
  if (!/^\d+$/.test(digits)) return { ok: false, reason: "invalid" };
  const value = Number(`${sign < 0 ? "-" : ""}${digits}${fracRaw !== null ? `.${fracRaw}` : ""}`);
  if (!Number.isFinite(value)) return { ok: false, reason: "invalid" };
  return { ok: true, value };
}

/** Visible 40% expansion. The original message stays a prefix; nothing is sliced off. */
export function lengthenMessage(text: string): string {
  const extra = Math.ceil(text.length * 0.4);
  if (extra <= 0) return text;
  return `${text}${"·".repeat(extra)}`;
}
