import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { TokenRow } from "./TokenRow.tsx";

afterEach(cleanup);

describe("what was written about a saved style", () => {
  const row = (about?: string) =>
    render(
      <ul>
        <TokenRow name="text.body" value="Inter 16" uses="2" active={false} onOpen={() => undefined} about={about} />
      </ul>,
    );

  it("stands in the list and in the hint of the row", () => {
    row("For running text");
    expect(screen.getByText("For running text")).toBeVisible();
    expect(screen.getByRole("button")).toHaveAttribute("title", "text.body · Inter 16 · For running text · 2");
  });

  it("takes no place when there is none", () => {
    row();
    expect(screen.getByRole("button").querySelector(".lh-library-about")).toBeNull();
  });
});
