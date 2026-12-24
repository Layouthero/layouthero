// D19 — Explore must not show scripted direction cards.
import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Explore } from "./Explore";

afterEach(() => cleanup());

describe("Explore (D19)", () => {
  it("shows the real no-provider state with a link to Connections and no direction cards", () => {
    render(
      <MemoryRouter>
        <Explore />
      </MemoryRouter>,
    );
    expect(screen.getByTestId("explore-no-provider")).toHaveTextContent("Brak skonfigurowanego dostawcy AI");
    expect(screen.getByTestId("explore-connections-link")).toHaveAttribute("href", "/settings/connections");
    for (const fake of ["Editorial", "Data-first", "Guided"]) {
      expect(screen.queryByText(fake)).not.toBeInTheDocument();
    }
    expect(document.querySelector(".lh-direction-card")).toBeNull();
  });
});
