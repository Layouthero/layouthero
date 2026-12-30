// 0.5.2: the code view's colour and unit choice is a browser preference like
// the nudge steps: one field in the shared stored object, the default stored
// as absent, and a broken stored value falls back to the default.
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { DEFAULT_CODE_UNITS } from "./canvas/codeUnits";
import {
  getCodeUnitsSnapshot,
  PREFERENCES_STORAGE_KEY,
  readCodeUnits,
  resetPreferencesCacheForTests,
  setCodeUnits,
  useCodeUnits,
} from "./preferences";

beforeEach(() => {
  localStorage.removeItem(PREFERENCES_STORAGE_KEY);
  resetPreferencesCacheForTests();
});

afterEach(() => {
  cleanup();
  localStorage.removeItem(PREFERENCES_STORAGE_KEY);
  resetPreferencesCacheForTests();
});

describe("code units preference", () => {
  it("defaults when nothing is stored, and stores nothing for the default", () => {
    expect(readCodeUnits()).toEqual(DEFAULT_CODE_UNITS);
    setCodeUnits({ color: "hex", unit: "px", scale: 1 });
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "{}")).not.toHaveProperty("codeUnits");
    expect(getCodeUnitsSnapshot()).toEqual(DEFAULT_CODE_UNITS);
  });

  it("keeps a chosen value, and a broken stored value falls back", () => {
    setCodeUnits({ color: "android", unit: "dp", scale: 2 });
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "{}").codeUnits).toEqual({ color: "android", unit: "dp", scale: 2 });
    resetPreferencesCacheForTests();
    expect(readCodeUnits()).toEqual({ color: "android", unit: "dp", scale: 2 });

    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ theme: "dark", codeUnits: { color: "neon", unit: "furlong", scale: 9 } }));
    resetPreferencesCacheForTests();
    expect(readCodeUnits()).toEqual(DEFAULT_CODE_UNITS);
    expect(getCodeUnitsSnapshot()).toEqual(DEFAULT_CODE_UNITS);

    localStorage.setItem(PREFERENCES_STORAGE_KEY, "not json");
    resetPreferencesCacheForTests();
    expect(readCodeUnits()).toEqual(DEFAULT_CODE_UNITS);
  });

  it("keeps other fields in the stored object and notifies subscribers", () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ theme: "dark", density: "compact" }));
    const Probe = () => {
      const prefs = useCodeUnits();
      return <p data-testid="probe">{`${prefs.color}/${prefs.unit}/${prefs.scale}`}</p>;
    };
    render(<Probe />);
    expect(screen.getByTestId("probe").textContent).toBe("hex/px/1");
    act(() => setCodeUnits({ color: "oklch", unit: "rem", scale: 3 }));
    expect(screen.getByTestId("probe").textContent).toBe("oklch/rem/1");
    const stored = JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "{}");
    expect(stored.theme).toBe("dark");
    expect(stored.density).toBe("compact");
    expect(stored.codeUnits).toEqual({ color: "oklch", unit: "rem", scale: 1 });
  });
});
