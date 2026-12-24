// D69: the layout-stress (pseudo-RTL) toggle lives in Preferences (Appearance section) and is app-wide.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import App from "../App";
import { LAYOUT_STRESS_KEY, resetLocaleCacheForTests } from "./index.ts";

describe("D69 layout stress toggle in Preferences", () => {
  beforeEach(() => {
    localStorage.clear();
    resetLocaleCacheForTests();
    window.history.replaceState({}, "", "/settings/preferences");
  });
  afterEach(() => {
    cleanup();
    localStorage.clear();
    resetLocaleCacheForTests();
    window.history.replaceState({}, "", "/");
  });

  it("is in the closed part for developers, flips the whole document and survives navigation", () => {
    const { container } = render(<App />);
    const developer = screen.getByTestId("prefs-developer");
    expect(developer).not.toHaveAttribute("open");
    const toggle = within(developer).getByTestId("layout-stress");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(document.documentElement.dir).not.toBe("rtl");

    fireEvent.click(toggle);
    expect(screen.getByTestId("layout-stress")).toHaveAttribute("aria-pressed", "true");
    expect(document.documentElement.dir).toBe("rtl");
    expect(document.documentElement.dataset.layoutStress).toBe("long-rtl");
    expect(localStorage.getItem(LAYOUT_STRESS_KEY)).toBe("1");

    // App-wide: leave Preferences; the document stays in stress mode and the toggle is not needed elsewhere.
    fireEvent.click(container.querySelector<HTMLAnchorElement>('a[href="/projects"]')!);
    expect(document.documentElement.dir).toBe("rtl");
    expect(screen.queryByTestId("layout-stress")).not.toBeInTheDocument();
  });
});
