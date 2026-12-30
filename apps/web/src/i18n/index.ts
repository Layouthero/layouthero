import * as React from "react";
import { safeStorageGet, safeStorageSet } from "../preferences.ts";
import { pl as basePl, type MessageKey } from "./pl.ts";
import { en as baseEn } from "./en.ts";
import {
  formatLocaleNumber,
  lengthenMessage,
  pluralCategory,
  localeTag as localeTagFor,
  type LocaleId,
} from "./format.ts";
import { isolate, isolateQuantities } from "./bidi.ts";
import { withShownNames } from "./shownName.ts";

export type Locale = LocaleId;
export const BASE_LOCALE: Locale = "pl";
export const SUPPORTED_LOCALES: readonly Locale[] = ["pl", "en"];
export const LOCALE_STORAGE_KEY = "layouthero:locale-v1";
export const LAYOUT_STRESS_KEY = "layouthero:layout-stress-v1";

export type MessageParams = Record<string, string | number>;
export type { MessageKey };

export interface MissingKeyReportEntry {
  locale: Locale;
  key: string;
}

interface AddOnTexts { pl: Record<string, string>; en: Record<string, string>; sameInBoth: string[] }

/** Texts of an optional area, when its folder is part of the sources (extension/addOn.ts). */
export const addOnTexts: AddOnTexts[] = Object.values(import.meta.glob<{ messages: AddOnTexts }>("../cloud/messages/index.ts", { eager: true })).map((part) => part.messages);

/** The whole catalogs: the texts of the editor and of the optional areas. */
const pl = Object.assign({}, basePl, ...addOnTexts.map((part) => part.pl)) as Record<MessageKey, string>;
const en = Object.assign({}, baseEn, ...addOnTexts.map((part) => part.en)) as Record<MessageKey, string>;

const CATALOGS: Record<Locale, Record<string, string>> = { pl, en };
const missingKeys: MissingKeyReportEntry[] = [];

export function localeTag(locale: Locale): string {
  return localeTagFor(locale);
}

/** pl/en are LTR. The long-interface stress mode is the pseudo-RTL direction. */
export function dirForLocale(_locale: Locale, stress = getLayoutStressSnapshot()): "ltr" | "rtl" {
  return stress ? "rtl" : "ltr";
}

/** QA report of keys that were missing and fell back to the base catalog or the key. */
export function getMissingKeyReport(): MissingKeyReportEntry[] {
  return missingKeys.map((entry) => ({ ...entry }));
}

export function clearMissingKeyReport(): void {
  missingKeys.length = 0;
}

/** A value may come in the marks that keep it in one piece on a page from right to left. */
const isOne = (value: unknown): boolean => String(value).replace(/[\u2066-\u2069]/g, "") === "1";

/** `{count}` is the value; `{count|layer|layers}` is the first word for 1 and the second for any other number. */
function interpolate(message: string, params?: MessageParams): string {
  if (!params) return message;
  const template = message.replace(/\{([a-zA-Z0-9_]+)\|([^{}|]*)\|([^{}|]*)\}/g, (match, name: string, one: string, more: string) =>
    params[name] === undefined ? match : isOne(params[name]) ? one : more);
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

function recordMissingKey(locale: Locale, key: string): void {
  if (missingKeys.some((entry) => entry.locale === locale && entry.key === key)) return;
  missingKeys.push({ locale, key });
  console.warn(
    `[i18n] Missing message "${key}" for locale "${locale}"; using base locale "${BASE_LOCALE}".`,
  );
}

/**
 * Resolve one message. Keys missing in the active locale use the base (Polish)
 * catalog and are reported for QA. `catalogOverride` is intended for tests and
 * tooling that check incomplete catalogs.
 */
export function resolveMessage(
  locale: Locale,
  key: string,
  params?: MessageParams,
  catalogOverride?: Record<string, string>,
): string {
  const catalog = catalogOverride ?? CATALOGS[locale];
  const baseCatalog: Record<string, string> = pl;
  const template = catalog[key];
  if (typeof template === "string") return interpolate(template, params);
  if (locale !== BASE_LOCALE || catalogOverride !== undefined) {
    recordMissingKey(locale, key);
  }
  const fallback = baseCatalog[key];
  if (typeof fallback === "string") return interpolate(fallback, params);
  if (locale === BASE_LOCALE) recordMissingKey(locale, key);
  return key;
}

export function translate(locale: Locale, key: MessageKey, given?: MessageParams): string {
  const params = withShownNames(locale, key, given);
  if (!getLayoutStressSnapshot()) return resolveMessage(locale, key, params);
  // Only a page from right to left needs the marks: elsewhere a text is exactly what the catalog says.
  const pieces = params && Object.fromEntries(Object.entries(params).map(([name, value]) => [name, isolate(String(value))]));
  return lengthenMessage(isolateQuantities(resolveMessage(locale, key, pieces)));
}

/** A name or a number with its unit that stands alone, outside a message: one piece on a page of either direction. */
export function onePiece(text: string): string {
  return dirForLocale(getLocaleSnapshot()) === "rtl" ? isolate(text) : text;
}

/** Non-hook translate for pure functions and async callbacks: reads the active locale at call time. */
export function translateNow(key: MessageKey, params?: MessageParams): string {
  return translate(getLocaleSnapshot(), key, params);
}

/**
 * Translate a machine value (state, status, code) to a label when the catalog has
 * `${prefix}.${value}`; otherwise show the raw value. The stored value is never changed.
 */
export function stateLabel(locale: Locale, prefix: string, value: string): string {
  const key = `${prefix}.${value}`;
  return key in pl ? translate(locale, key as MessageKey) : value;
}

function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

let cachedLocale: Locale | null = null;
let stressCached: boolean | null = null;
const listeners = new Set<() => void>();

function emitLocaleChange(): void {
  for (const listener of [...listeners]) listener();
}

let firstLocale: Locale = BASE_LOCALE;

/** The language for a person who has not chosen one: the first language of the browser that the app has, otherwise English. */
export function localeOfBrowser(languages: readonly string[]): Locale {
  for (const language of languages) {
    const name = language.toLowerCase().split("-")[0];
    if (isLocale(name)) return name;
  }
  return "en";
}

/** Called once at the start of the app. The choice in the language menu always wins and is the only one that is stored. */
export function followBrowserLanguage(languages: readonly string[] = navigator.languages): void {
  firstLocale = localeOfBrowser(languages);
  cachedLocale = null;
}

export function readLocale(): Locale {
  const stored = safeStorageGet(LOCALE_STORAGE_KEY);
  return isLocale(stored) ? stored : firstLocale;
}

export function readLayoutStress(): boolean {
  return safeStorageGet(LAYOUT_STRESS_KEY) === "1";
}

export function getLocaleSnapshot(): Locale {
  if (cachedLocale === null) cachedLocale = readLocale();
  return cachedLocale;
}

export function getLayoutStressSnapshot(): boolean {
  if (stressCached === null) stressCached = readLayoutStress();
  return stressCached;
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function applyLocaleToDocument(locale: Locale): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.lang = locale;
  root.dir = dirForLocale(locale);
  root.dataset.locale = locale;
  root.dataset.layoutStress = getLayoutStressSnapshot() ? "long-rtl" : "off";
}

export function setLocale(locale: Locale): void {
  if (!isLocale(locale)) return;
  safeStorageSet(LOCALE_STORAGE_KEY, locale);
  cachedLocale = locale;
  applyLocaleToDocument(locale);
  emitLocaleChange();
}

/** Pseudo-locale: lengthen chrome copy by 40% and reverse navigation direction. */
export function setLayoutStress(enabled: boolean): void {
  safeStorageSet(LAYOUT_STRESS_KEY, enabled ? "1" : "0");
  stressCached = enabled;
  applyLocaleToDocument(getLocaleSnapshot());
  emitLocaleChange();
}

/** Test-only cache reset so each test reads localStorage again. */
export function resetLocaleCacheForTests(): void {
  firstLocale = BASE_LOCALE;
  cachedLocale = null;
  stressCached = null;
  missingKeys.length = 0;
  if (typeof document !== "undefined") {
    document.documentElement.lang = "";
    document.documentElement.dir = "";
    delete document.documentElement.dataset.locale;
    delete document.documentElement.dataset.layoutStress;
  }
  emitLocaleChange();
}

const PLURAL_KEYS: Record<string, MessageKey> = {
  one: "layers.plural.one",
  few: "layers.plural.few",
  many: "layers.plural.many",
  other: "layers.plural.other",
  two: "layers.plural.other",
  zero: "layers.plural.many",
};

/** Nominative layer count: pl 1 warstwa / 2 warstwy / 5 warstw, en 1 layer / 2 layers. */
export function pluralLayers(count: number, locale: Locale = getLocaleSnapshot()): string {
  const key = PLURAL_KEYS[pluralCategory(count, locale)] ?? "layers.plural.other";
  return translate(locale, key, { count: formatLocaleNumber(count, locale) });
}

/** The messages that exist for one, for a few and for many: `<key>.one`, `.few`, `.many`, `.other`. */
export type CountKey = MessageKey extends infer Key ? (Key extends `${infer Base}.one` ? Base : never) : never;

/** A number with the word that fits it: 1 ostrzeżenie, 2 ostrzeżenia, 5 ostrzeżeń. */
export function translateCount(locale: Locale, key: CountKey, count: number, params?: MessageParams): string {
  return translate(locale, `${key}.${pluralCategory(count, locale)}` as MessageKey, { count: formatLocaleNumber(count, locale), ...params });
}

export interface I18n {
  locale: Locale;
  dir: "ltr" | "rtl";
  tag: string;
  stress: boolean;
  t: (key: MessageKey, params?: MessageParams) => string;
  tCount: (key: CountKey, count: number, params?: MessageParams) => string;
}

export function useI18n(): I18n {
  const locale = React.useSyncExternalStore(
    subscribeLocale,
    getLocaleSnapshot,
    getLocaleSnapshot,
  );
  const stress = React.useSyncExternalStore(
    subscribeLocale,
    getLayoutStressSnapshot,
    getLayoutStressSnapshot,
  );
  const t = React.useCallback(
    (key: MessageKey, params?: MessageParams) => translate(locale, key, params),
    [locale, stress],
  );
  const tCount = React.useCallback(
    (key: CountKey, count: number, params?: MessageParams) => translateCount(locale, key, count, params),
    [locale, stress],
  );
  return {
    locale,
    dir: dirForLocale(locale, stress),
    tag: localeTag(locale),
    stress,
    t,
    tCount,
  };
}

export { pl, en };

/**
 * Attach text fields to a catalog entry that read the active locale at access time.
 * The key stays available as `${field}Key`. Ids and data fields of `base` are unchanged,
 * so catalogs keep their shape while the displayed text follows the locale.
 */
export function localizedFields<T extends object, M extends Record<string, MessageKey>>(
  base: T,
  keys: M,
): T & { readonly [K in keyof M]: string } & { readonly [K in keyof M as `${K & string}Key`]: M[K] } {
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [field, key] of Object.entries(keys)) {
    out[`${field}Key`] = key;
    Object.defineProperty(out, field, { enumerable: true, get: () => translateNow(key) });
  }
  return out as never;
}
