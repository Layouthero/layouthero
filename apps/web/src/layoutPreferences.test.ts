import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PREFERENCES_STORAGE_KEY, readPreferences, resetPreferencesCacheForTests } from "./preferences";
import {
  DEFAULT_LAYOUT,
  PANEL_LIMITS,
  getLayoutSnapshot,
  resetLayout,
  resetLayoutCacheForTests,
  sanitizeLayout,
  updateLayout,
} from "./layoutPreferences";

function stored(): Record<string, unknown> {
  return JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "{}") as Record<string, unknown>;
}

describe("UX04 layout preferences", () => {
  beforeEach(() => {
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
    resetPreferencesCacheForTests();
    resetLayoutCacheForTests();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
    resetPreferencesCacheForTests();
    resetLayoutCacheForTests();
  });

  it("defaults, clamps widths and persists next to theme/density without dropping them", () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ theme: "dark", density: "compact", other: 1 }));
    expect(getLayoutSnapshot()).toEqual(DEFAULT_LAYOUT);
    updateLayout({ leftWidth: 9999, rightWidth: 1, rightCollapsed: true });
    expect(getLayoutSnapshot()).toMatchObject({
      leftWidth: PANEL_LIMITS.left.max,
      rightWidth: PANEL_LIMITS.right.min,
      rightCollapsed: true,
    });
    expect(stored()).toMatchObject({ theme: "dark", density: "compact", other: 1, layout: { leftWidth: 360, rightWidth: 248 } });
    resetLayoutCacheForTests();
    expect(getLayoutSnapshot().rightCollapsed).toBe(true);
    // Reading theme preferences afterwards keeps the layout field.
    resetPreferencesCacheForTests();
    expect(readPreferences()).toEqual({ theme: "dark", density: "compact" });
    expect(stored().layout).toBeTruthy();
  });

  it("resetLayout restores every default including Focus", () => {
    updateLayout({ leftWidth: 300, leftCollapsed: true, focus: true });
    expect(resetLayout()).toEqual(DEFAULT_LAYOUT);
    resetLayoutCacheForTests();
    expect(getLayoutSnapshot()).toEqual(DEFAULT_LAYOUT);
  });

  it("falls back to defaults for corrupt JSON, wrong types and non-finite numbers", () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, "{not json");
    expect(getLayoutSnapshot()).toEqual(DEFAULT_LAYOUT);
    expect(sanitizeLayout("x")).toEqual(DEFAULT_LAYOUT);
    expect(sanitizeLayout([1])).toEqual(DEFAULT_LAYOUT);
    expect(
      sanitizeLayout({ leftWidth: "wide", rightWidth: Number.NaN, leftCollapsed: "yes", rightCollapsed: 1, focus: null }),
    ).toEqual(DEFAULT_LAYOUT);
    expect(sanitizeLayout({ leftWidth: 5, rightWidth: Infinity })).toMatchObject({ leftWidth: 180, rightWidth: 268 });
  });

  it("does not throw when storage throws; state stays in memory", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    expect(getLayoutSnapshot()).toEqual(DEFAULT_LAYOUT);
    expect(() => updateLayout({ focus: true })).not.toThrow();
    expect(getLayoutSnapshot().focus).toBe(true);
    expect(() => resetLayout()).not.toThrow();
  });
});
