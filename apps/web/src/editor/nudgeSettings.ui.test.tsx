// V5-F08, 0.4.8, F232: the two steps are set beside the keys.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { setLocale } from "../i18n/index.ts";
import { getNudgeSnapshot, resetPreferencesCacheForTests } from "../preferences.ts";
import { KeymapSettings } from "./KeymapSettings.tsx";

beforeEach(() => setLocale("en"));
afterEach(() => {
  cleanup();
  localStorage.clear();
  resetPreferencesCacheForTests();
  setLocale("en");
});

const field = (size: "small" | "big") => screen.getByTestId(`nudge-${size}-step`) as HTMLInputElement;
const enter = (size: "small" | "big", value: string) => {
  fireEvent.change(field(size), { target: { value } });
  fireEvent.keyDown(field(size), { key: "Enter" });
};

describe("the steps of the arrow keys in the keyboard settings", () => {
  it("stores what is typed, puts it into the range and leaves the old value for what is not a number", () => {
    render(<KeymapSettings />);
    expect([field("small").value, field("big").value]).toEqual(["1", "10"]);
    enter("small", "0.5");
    fireEvent.change(field("big"), { target: { value: "5000" } });
    fireEvent.blur(field("big"));
    expect(getNudgeSnapshot()).toEqual({ small: 0.5, big: 1000 });
    expect(field("big").value).toBe("1000");
    enter("small", "a lot");
    expect([getNudgeSnapshot().small, field("small").value]).toEqual([0.5, "0.5"]);
    enter("small", "0");
    expect(getNudgeSnapshot().small).toBe(0.01);
  });

  it("reads a comma where the language writes one", () => {
    setLocale("pl");
    render(<KeymapSettings />);
    enter("small", "0,25");
    expect(getNudgeSnapshot().small).toBe(0.25);
  });
});

describe("a step written with the decimal sign of the other language", () => {
  it.each([
    ["en", "0,5", "read two ways"],
    ["pl", "0.5", "odczytać na dwa sposoby"],
    ["en", "a lot", "not a number"],
  ] as const)("says why nothing changed (%s, %s)", (locale, typed, says) => {
    setLocale(locale);
    render(<KeymapSettings />);
    enter("small", typed);
    expect(getNudgeSnapshot().small).toBe(1);
    expect(screen.getByRole("alert").textContent).toContain(says);
    expect(field("small").getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
    // Gone once something else is typed.
    fireEvent.change(field("small"), { target: { value: "2" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
