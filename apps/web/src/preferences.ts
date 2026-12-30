import * as React from "react";
import { DEFAULT_CODE_UNITS, sanitizeCodeUnits, type CodeUnitsPreference } from "./canvas/codeUnits.ts";
import { DEFAULT_KEYMAP, sanitizeKeymap, type KeymapPreference } from "./editor/keymap.ts";
import { DEFAULT_NUDGE, isDefaultNudge, sanitizeNudge, type NudgeSteps } from "./editor/nudgeSteps.ts";

export type ThemePreference = "light" | "dark" | "system";
export type DensityPreference = "compact" | "comfortable";

export interface AppPreferences {
  theme: ThemePreference;
  density: DensityPreference;
}

export const PREFERENCES_STORAGE_KEY = "layouthero:preferences-v1";

export const DEFAULT_PREFERENCES: AppPreferences = {
  theme: "system",
  density: "comfortable",
};

const THEME_VALUES: readonly ThemePreference[] = ["light", "dark", "system"];
const DENSITY_VALUES: readonly DensityPreference[] = ["compact", "comfortable"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === "string" && (THEME_VALUES as readonly string[]).includes(value);
}

function isDensityPreference(value: unknown): value is DensityPreference {
  return typeof value === "string" && (DENSITY_VALUES as readonly string[]).includes(value);
}

/**
 * localStorage can be unavailable or throw (private mode, blocked storage,
 * quota). Preferences and tutorial state must never crash the editor or
 * touch the document store because of it.
 */
export function safeStorageGet(key: string): string | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeStorageSet(key: string, value: string): boolean {
  try {
    if (typeof window === "undefined") return false;
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function safeStorageRemove(key: string): boolean {
  try {
    if (typeof window === "undefined") return false;
    window.localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function readRawObject(key: string): Record<string, unknown> | null {
  const raw = safeStorageGet(key);
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function systemTheme(): "light" | "dark" {
  try {
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
  } catch {
    // Fall through to the neutral light theme.
  }
  return "light";
}

export function resolveTheme(preference: ThemePreference): "light" | "dark" {
  return preference === "system" ? systemTheme() : preference;
}

function parseStoredPreferences(raw: Record<string, unknown> | null): {
  preferences: AppPreferences;
  needsPersist: boolean;
  missingTheme: boolean;
} {
  const storedTheme = raw?.theme;
  const storedDensity = raw?.density;
  const themeValid = isThemePreference(storedTheme);
  const densityValid = isDensityPreference(storedDensity);
  // A missing or invalid theme persists the working resolved theme so the next
  // reload keeps the same appearance. Valid user fields are preserved.
  const theme = themeValid ? storedTheme : systemTheme();
  const density = densityValid ? storedDensity : DEFAULT_PREFERENCES.density;
  return {
    preferences: { theme, density },
    needsPersist: raw === null || !themeValid || !densityValid || Object.keys(raw).some(
      (key) => key !== "theme" && key !== "density" && key !== "layout" && key !== "keymap" && key !== "aiProfiles" && key !== "mcpServers" && key !== "canvasView" && key !== "nudge" && key !== "codeUnits",
    ),
    missingTheme: !themeValid,
  };
}

/** Read preferences safely. Persists a working theme when the stored theme is missing. */
export function readPreferences(): AppPreferences {
  const raw = readRawObject(PREFERENCES_STORAGE_KEY);
  const { preferences, missingTheme, needsPersist } = parseStoredPreferences(raw);
  if (needsPersist || missingTheme) {
    // Preserve unrelated fields that may exist in the same user settings object.
    const merged = raw ? { ...raw, ...preferences } : { ...preferences };
    safeStorageSet(PREFERENCES_STORAGE_KEY, JSON.stringify(merged));
  }
  return preferences;
}

export function writePreferences(preferences: AppPreferences): AppPreferences {
  const existing = readRawObject(PREFERENCES_STORAGE_KEY);
  const merged = {
    ...(existing ?? {}),
    theme: preferences.theme,
    density: preferences.density,
  };
  safeStorageSet(PREFERENCES_STORAGE_KEY, JSON.stringify(merged));
  return preferences;
}

let cachedPreferences: AppPreferences | null = null;
const listeners = new Set<() => void>();

function emitPreferencesChange(): void {
  for (const listener of [...listeners]) listener();
}

export function getPreferencesSnapshot(): AppPreferences {
  if (cachedPreferences === null) cachedPreferences = readPreferences();
  return cachedPreferences;
}

export function subscribePreferences(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function updatePreferences(patch: Partial<AppPreferences>): AppPreferences {
  const current = getPreferencesSnapshot();
  const next: AppPreferences = {
    theme: patch.theme !== undefined && isThemePreference(patch.theme) ? patch.theme : current.theme,
    density:
      patch.density !== undefined && isDensityPreference(patch.density)
        ? patch.density
        : current.density,
  };
  cachedPreferences = writePreferences(next);
  emitPreferencesChange();
  return cachedPreferences;
}

export function resetPreferences(): AppPreferences {
  const next = { ...DEFAULT_PREFERENCES };
  cachedPreferences = writePreferences(next);
  emitPreferencesChange();
  return cachedPreferences;
}

export function nextThemePreference(current: ThemePreference): ThemePreference {
  if (current === "light") return "dark";
  if (current === "dark") return "system";
  return "light";
}

export function nextDensityPreference(current: DensityPreference): DensityPreference {
  return current === "compact" ? "comfortable" : "compact";
}

/** Test-only cache reset so each test reads localStorage again. */
export function resetPreferencesCacheForTests(): void {
  cachedPreferences = null;
  cachedKeymap = null;
  cachedNudge = null;
  cachedCodeUnits = null;
}

/**
 * UX09: keymap profile and overrides are a device preference in the same stored object
 * (`keymap` field). They never touch the project document. The default keymap is stored as
 * an absent field so existing preference snapshots stay byte-identical.
 */
let cachedKeymap: KeymapPreference | null = null;

export function readKeymap(): KeymapPreference {
  const raw = readRawObject(PREFERENCES_STORAGE_KEY);
  return sanitizeKeymap(raw?.keymap);
}

export function getKeymapSnapshot(): KeymapPreference {
  if (cachedKeymap === null) cachedKeymap = readKeymap();
  return cachedKeymap;
}

export function setKeymap(next: KeymapPreference): KeymapPreference {
  const clean = sanitizeKeymap(next);
  const existing = readRawObject(PREFERENCES_STORAGE_KEY) ?? {};
  const merged: Record<string, unknown> = { ...existing };
  if (clean.profile !== "default") merged.keymap = clean;
  else delete merged.keymap;
  safeStorageSet(PREFERENCES_STORAGE_KEY, JSON.stringify(merged));
  cachedKeymap = clean.profile !== "default" ? clean : DEFAULT_KEYMAP;
  emitPreferencesChange();
  return cachedKeymap;
}

export function useKeymap(): KeymapPreference {
  return React.useSyncExternalStore(subscribePreferences, getKeymapSnapshot, () => DEFAULT_KEYMAP);
}

/** F232: the steps of the arrow keys, in the same stored object (`nudge`). The default is stored as an absent field. */
let cachedNudge: NudgeSteps | null = null;

export function getNudgeSnapshot(): NudgeSteps {
  if (cachedNudge === null) cachedNudge = sanitizeNudge(readRawObject(PREFERENCES_STORAGE_KEY)?.nudge);
  return cachedNudge;
}

export function setNudge(next: NudgeSteps): NudgeSteps {
  const clean = sanitizeNudge(next);
  const merged: Record<string, unknown> = { ...(readRawObject(PREFERENCES_STORAGE_KEY) ?? {}) };
  if (isDefaultNudge(clean)) delete merged.nudge;
  else merged.nudge = clean;
  safeStorageSet(PREFERENCES_STORAGE_KEY, JSON.stringify(merged));
  cachedNudge = clean;
  emitPreferencesChange();
  return cachedNudge;
}

export function useNudge(): NudgeSteps {
  return React.useSyncExternalStore(subscribePreferences, getNudgeSnapshot, () => DEFAULT_NUDGE);
}

/** 0.5.2: the code view's colour and unit choice, in the same stored object (`codeUnits`). The default is stored as an absent field. */
let cachedCodeUnits: CodeUnitsPreference | null = null;

export function readCodeUnits(): CodeUnitsPreference {
  return sanitizeCodeUnits(readRawObject(PREFERENCES_STORAGE_KEY)?.codeUnits);
}

export function getCodeUnitsSnapshot(): CodeUnitsPreference {
  if (cachedCodeUnits === null) cachedCodeUnits = readCodeUnits();
  return cachedCodeUnits;
}

export function setCodeUnits(next: CodeUnitsPreference): CodeUnitsPreference {
  const clean = sanitizeCodeUnits(next);
  const merged: Record<string, unknown> = { ...(readRawObject(PREFERENCES_STORAGE_KEY) ?? {}) };
  if (clean.color === DEFAULT_CODE_UNITS.color && clean.unit === DEFAULT_CODE_UNITS.unit && clean.scale === DEFAULT_CODE_UNITS.scale) delete merged.codeUnits;
  else merged.codeUnits = clean;
  safeStorageSet(PREFERENCES_STORAGE_KEY, JSON.stringify(merged));
  cachedCodeUnits = clean;
  emitPreferencesChange();
  return cachedCodeUnits;
}

export function useCodeUnits(): CodeUnitsPreference {
  return React.useSyncExternalStore(subscribePreferences, getCodeUnitsSnapshot, () => DEFAULT_CODE_UNITS);
}

export function usePreferences(): AppPreferences {
  return React.useSyncExternalStore(
    subscribePreferences,
    getPreferencesSnapshot,
    () => DEFAULT_PREFERENCES,
  );
}
