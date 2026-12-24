import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import App from "./App";
import {
  DEFAULT_PREFERENCES,
  PREFERENCES_STORAGE_KEY,
  getPreferencesSnapshot,
  readPreferences,
  resetPreferences,
  resetPreferencesCacheForTests,
  resolveTheme,
  subscribePreferences,
  updatePreferences,
} from "./preferences";

function stubMatchMedia(dark: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: dark && query.includes("prefers-color-scheme: dark"),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

describe("app preferences (M1-07.02)", () => {
  beforeEach(() => {
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
    resetPreferencesCacheForTests();
    stubMatchMedia(false);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.removeItem(PREFERENCES_STORAGE_KEY);
    resetPreferencesCacheForTests();
    document.documentElement.classList.remove("dark");
    document.body.classList.remove("dark");
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.themePreference;
    delete document.documentElement.dataset.density;
    window.history.replaceState({}, "", "/");
  });

  it("persists the working resolved theme when the stored theme is missing and preserves user fields", () => {
    stubMatchMedia(true);
    localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({ density: "compact", unrelatedSetting: "keep-me" }),
    );
    const read = readPreferences();
    expect(read).toEqual({ theme: "dark", density: "compact" });
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "{}")).toEqual({
      density: "compact",
      unrelatedSetting: "keep-me",
      theme: "dark",
    });
  });

  it("writes the initial working theme when no preferences exist yet", () => {
    expect(readPreferences()).toEqual({ theme: "light", density: "comfortable" });
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "{}")).toEqual({
      theme: "light",
      density: "comfortable",
    });
  });

  it("resolves system theme and cycles theme and density values", () => {
    expect(resolveTheme("system")).toBe("light");
    stubMatchMedia(true);
    expect(resolveTheme("system")).toBe("dark");
    const seen: string[] = [];
    const unsubscribe = subscribePreferences(() => {
      seen.push(getPreferencesSnapshot().theme);
    });
    updatePreferences({ theme: "dark" });
    updatePreferences({ density: "compact" });
    resetPreferences();
    unsubscribe();
    expect(seen).toEqual(["dark", "dark", "system"]);
    expect(getPreferencesSnapshot()).toEqual(DEFAULT_PREFERENCES);
  });

  it("guards localStorage failures without throwing or losing defaults", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage full");
    });
    expect(() => readPreferences()).not.toThrow();
    expect(readPreferences()).toEqual({ theme: "light", density: "comfortable" });
    expect(() => updatePreferences({ theme: "dark", density: "compact" })).not.toThrow();
    expect(getPreferencesSnapshot()).toEqual({ theme: "dark", density: "compact" });
    expect(() => resetPreferences()).not.toThrow();
  });

  it("App loads persisted theme and density, applies them to chrome, and persists the theme toggle", () => {
    localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({ theme: "dark", density: "compact", unrelatedSetting: "keep-me" }),
    );
    resetPreferencesCacheForTests();
    window.history.replaceState({}, "", "/settings/preferences");
    render(<App />);
    expect(document.documentElement).toHaveClass("dark");
    expect(document.body).toHaveClass("dark");
    expect(document.documentElement.dataset.density).toBe("compact");
    expect(document.documentElement.dataset.themePreference).toBe("dark");

    fireEvent.click(screen.getByRole("button", { name: "Przełącz motyw" }));
    expect(document.documentElement).not.toHaveClass("dark");
    expect(document.body).not.toHaveClass("dark");
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "{}")).toEqual({
      theme: "light",
      density: "compact",
      unrelatedSetting: "keep-me",
    });
  });
});
