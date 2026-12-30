// AI03 / AI04: what the person told LayoutHero about one model: how much it can read, how much room to
// keep for its answer, and what it costs. Nothing here is a default from a provider: without an entry the
// limits are LayoutHero's own and every price is unknown. Lives in the per-device preferences object
// (`aiModels` field), keyed by saved profile and model, so another model never inherits the values.
import * as React from "react";
import { createPriceTable, type PriceRate, type PriceTable } from "@layouthero/provider";
import { PREFERENCES_STORAGE_KEY, readRawObject, safeStorageGet, safeStorageSet } from "../preferences.ts";
import type { SavedAiProfile } from "./aiProfiles.ts";

export interface AiModelPrices {
  /** Day the prices apply from, YYYY-MM-DD. */
  date: string;
  currency: string;
  /** Per 1M tokens (tool: per call). A rate that is absent is unknown, never zero. */
  rates: PriceRate;
}

export interface AiModelSettings {
  /** Tokens the model can read and write in one request; absent: LayoutHero's own document limit. */
  contextTokens?: number;
  /** Tokens kept free for the answer, also sent as the answer's upper limit. */
  answerTokens?: number;
  prices?: AiModelPrices;
}

export const RATE_KEYS = ["input_per_million", "cached_input_per_million", "output_per_million", "tool_call"] as const;

type ProfileKey = Pick<SavedAiProfile, "id" | "model">;

const FIELD = "aiModels";
const listeners = new Set<() => void>();
let cache: { raw: string | null; all: Record<string, AiModelSettings> } | null = null;

const keyOf = ({ id, model }: ProfileKey) => `${id}|${model}`;
const positive = (value: unknown): number | undefined => (Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : undefined);

function sanitizePrices(raw: unknown): AiModelPrices | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { date, currency, rates } = raw as Partial<Record<keyof AiModelPrices, unknown>>;
  if (typeof date !== "string" || typeof currency !== "string" || typeof rates !== "object" || rates === null) return undefined;
  const kept: PriceRate = {};
  for (const key of RATE_KEYS) {
    const value = (rates as Record<string, unknown>)[key];
    if (typeof value === "number") kept[key] = value;
  }
  if (Object.keys(kept).length === 0) return undefined;
  const prices = { date, currency: currency.trim(), rates: kept };
  try {
    toPriceTable({ id: "check", model: "check" }, prices);
    return prices;
  } catch {
    return undefined;
  }
}

function sanitize(raw: unknown): AiModelSettings {
  if (typeof raw !== "object" || raw === null) return {};
  const record = raw as Record<string, unknown>;
  const contextTokens = positive(record.contextTokens);
  const answerTokens = positive(record.answerTokens);
  const prices = sanitizePrices(record.prices);
  return { ...(contextTokens ? { contextTokens } : {}), ...(answerTokens ? { answerTokens } : {}), ...(prices ? { prices } : {}) };
}

function readAll(): Record<string, AiModelSettings> {
  const raw = safeStorageGet(PREFERENCES_STORAGE_KEY);
  if (cache && cache.raw === raw) return cache.all;
  const stored = readRawObject(PREFERENCES_STORAGE_KEY)?.[FIELD];
  const all: Record<string, AiModelSettings> = {};
  if (typeof stored === "object" && stored !== null) for (const [key, value] of Object.entries(stored)) all[key] = sanitize(value);
  cache = { raw, all };
  return all;
}

function writeAll(all: Record<string, AiModelSettings>): void {
  const existing = { ...(readRawObject(PREFERENCES_STORAGE_KEY) ?? {}) } as Record<string, unknown>;
  if (Object.keys(all).length === 0) delete existing[FIELD];
  else existing[FIELD] = all;
  safeStorageSet(PREFERENCES_STORAGE_KEY, JSON.stringify(existing));
  cache = null;
  for (const listener of [...listeners]) listener();
}

const EMPTY: AiModelSettings = {};

export function aiModelSettings(profile: ProfileKey): AiModelSettings {
  return readAll()[keyOf(profile)] ?? EMPTY;
}

/** Null when a date, currency or rate is not usable; nothing is stored then. */
export function saveAiModelSettings(profile: ProfileKey, settings: AiModelSettings): AiModelSettings | null {
  const clean = sanitize(settings);
  if (settings.prices && !clean.prices) return null;
  const all = { ...readAll() };
  if (Object.keys(clean).length === 0) delete all[keyOf(profile)];
  else all[keyOf(profile)] = clean;
  writeAll(all);
  return clean;
}

/** A removed profile takes its limits and prices with it. */
export function forgetAiModelSettings(profileId: string): void {
  const entries = Object.entries(readAll());
  const kept = entries.filter(([key]) => !key.startsWith(`${profileId}|`));
  if (kept.length !== entries.length) writeAll(Object.fromEntries(kept));
}

function toPriceTable({ id, model }: ProfileKey, prices: AiModelPrices): PriceTable {
  return createPriceTable({
    id: `own-prices-${prices.date}`,
    effective_date: prices.date,
    currency: prices.currency,
    models: [{ provider_id: id, model, rates: prices.rates }],
  });
}

/** Stands in a price table for a currency nobody has said; never shown. */
export const NO_CURRENCY = "?";

/** The person's prices for this model, or an empty table: then every amount is unknown. */
export function priceTableFor(profile: ProfileKey): PriceTable {
  const prices = aiModelSettings(profile).prices;
  if (prices) return toPriceTable(profile, prices);
  return createPriceTable({ id: "no-prices", effective_date: new Date().toISOString().slice(0, 10), currency: NO_CURRENCY, models: [] });
}

export function useAiModelSettings(profile: ProfileKey): AiModelSettings {
  return React.useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      window.addEventListener("storage", listener);
      return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", listener);
      };
    },
    () => aiModelSettings(profile),
    () => EMPTY,
  );
}
