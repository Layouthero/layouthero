// Forma stage 8: storage error codes reach the user as Polish text (mapped at the UI layer). The
// developer message from the storage layer is kept behind a disclosure, the codes are unchanged.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { LocalProjectContext } from "../components/LocalProjectContext";
import { Plan } from "./Plan";
import { createPlanTestKit, type PlanTestKit } from "../test/planProject";
import { pl } from "../i18n/index.ts";

describe("Forma stage 8: Polish storage messages", () => {
  let kit: PlanTestKit;
  beforeEach(() => {
    window.localStorage.clear();
    kit = createPlanTestKit("layouthero-forma8-storage");
  });
  afterEach(async () => {
    cleanup();
    await kit.dispose();
  });

  it("Plan load error: CORRUPTED_DATA shows the Polish text, the English developer message only in the disclosure", async () => {
    const entry = await kit.project("proj-corrupt");
    const broken = {
      ...entry.session,
      loadBrief: async () => ({
        ok: false as const,
        error: { code: "CORRUPTED_DATA" as const, message: "Stored brief of proj-corrupt is invalid: missing audiences" },
      }),
    };
    render(
      <MemoryRouter initialEntries={["/p/proj-corrupt/plan"]}>
        <LocalProjectContext.Provider value={{ ...entry.project, session: broken as never }}>
          <Routes>
            <Route path="/p/:projectId/plan" element={<Plan />} />
          </Routes>
        </LocalProjectContext.Provider>
      </MemoryRouter>,
    );
    const panel = await screen.findByTestId("brief-load-error");
    const headline = panel.querySelector(".lh-state__body > p")!.textContent!;
    expect(headline).toContain(pl["projects.err.daneProjektuSaUszkodzoneUzyj"]);
    expect(headline).not.toMatch(/Stored brief/);
    const details = panel.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(within(panel).getByText(pl["state.technicalDetails"])).toBeInTheDocument();
    expect(details.textContent).toContain("Stored brief of proj-corrupt is invalid");
  });
});
