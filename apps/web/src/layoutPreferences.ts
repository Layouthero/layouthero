import * as React from "react";
import { PREFERENCES_STORAGE_KEY, readRawObject, safeStorageSet } from "./preferences.ts";

/**
 * UX04: per-device Design panel layout. Lives in the same preferences object as theme and density
 * (under `layout`), never in the document and never in history. Any invalid or unreadable
 * value falls back to the default for that field.
 */
export interface LayoutPreferences {
  leftWidth: number;
  rightWidth: number;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  focus: boolean;
}

export const PANEL_LIMITS = {
  left: { min: 180, max: 360, default: 228 },
  right: { min: 248, max: 420, default: 268 },
} as const;

export const DEFAULT_LAYOUT: LayoutPreferences = {
  leftWidth: PANEL_LIMITS.left.default,
  rightWidth: PANEL_LIMITS.right.default,
  leftCollapsed: false,
  rightCollapsed: false,
  focus: false,
};

export function clampPanelWidth(side: "left" | "right", value: number): number {
  const { min, max } = PANEL_LIMITS[side];
  return Math.min(max, Math.max(min, Math.round(value)));
}

function width(side: "left" | "right", value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? clampPanelWidth(side, value)
    : PANEL_LIMITS[side].default;
}

function flag(value: unknown): boolean {
  return value === true;
}

export function sanitizeLayout(raw: unknown): LayoutPreferences {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ...DEFAULT_LAYOUT };
  const r = raw as Record<string, unknown>;
  return {
    leftWidth: width("left", r.leftWidth),
    rightWidth: width("right", r.rightWidth),
    leftCollapsed: flag(r.leftCollapsed),
    rightCollapsed: flag(r.rightCollapsed),
    focus: flag(r.focus),
  };
}

let cached: LayoutPreferences | null = null;
const listeners = new Set<() => void>();

export function getLayoutSnapshot(): LayoutPreferences {
  if (cached === null) cached = sanitizeLayout(readRawObject(PREFERENCES_STORAGE_KEY)?.layout);
  return cached;
}

export function subscribeLayout(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function persist(next: LayoutPreferences): void {
  const existing = readRawObject(PREFERENCES_STORAGE_KEY) ?? {};
  safeStorageSet(PREFERENCES_STORAGE_KEY, JSON.stringify({ ...existing, layout: next }));
}

function commit(next: LayoutPreferences): LayoutPreferences {
  const current = getLayoutSnapshot();
  if (JSON.stringify(current) === JSON.stringify(next)) return current;
  cached = next;
  persist(next);
  for (const listener of [...listeners]) listener();
  return next;
}

export function updateLayout(patch: Partial<LayoutPreferences>): LayoutPreferences {
  return commit(sanitizeLayout({ ...getLayoutSnapshot(), ...patch }));
}

export function resetLayout(): LayoutPreferences {
  return commit({ ...DEFAULT_LAYOUT });
}

/** Test-only: forget the in-memory copy so the next read goes to localStorage. */
export function resetLayoutCacheForTests(): void {
  cached = null;
}

export function useLayoutPreferences(): LayoutPreferences {
  return React.useSyncExternalStore(subscribeLayout, getLayoutSnapshot, () => DEFAULT_LAYOUT);
}
