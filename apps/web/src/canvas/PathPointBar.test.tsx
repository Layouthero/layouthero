import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PointBar, type PointBarState } from "./PathPointBar.tsx";

const state: PointBarState = {
  type: "corner",
  chosen: 2,
  can: { break: true, join: true, close: true, open: false, deleteSegment: true, delete: true },
  lasso: false,
  adding: false,
};

describe("PointBar", () => {
  it("keeps Close and Done outside the scrolling row", () => {
    render(
      <PointBar
        state={state}
        onType={() => {}}
        onAction={() => {}}
        onLasso={() => {}}
        onAdding={() => {}}
        onKey={() => {}}
      />,
    );
    const bar = screen.getByTestId("point-bar");
    const scroll = bar.querySelector(".lh-point-bar-scroll")!;
    expect(scroll).not.toBeNull();
    // Close sits beside the scroll row, so a phone shows it whole without scrolling.
    const close = screen.getByRole("button", { name: /Zamknij|Close/ });
    expect(scroll.contains(close)).toBe(false);
    expect(bar.children).toContain(close);
    const done = screen.getByRole("button", { name: /Gotowe|Done/ });
    expect(scroll.contains(done)).toBe(false);
  });
});
