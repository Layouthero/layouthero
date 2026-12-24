// Forma stage 7: Plan states (brief load error with a real retry, read-only brief as an inline alert)
// and the view error boundary as a Forma error state.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { LocalProjectContext } from "../components/LocalProjectContext";
import { ViewErrorBoundary } from "../components/ViewErrorBoundary";
import { Plan } from "./Plan";
import { createPlanTestKit, type PlanTestKit } from "../test/planProject";
import { pl } from "../i18n/index.ts";

describe("Forma stage 7: Plan states", () => {
  let kit: PlanTestKit;
  beforeEach(() => {
    window.localStorage.clear();
    kit = createPlanTestKit("layouthero-forma7-plan");
  });
  afterEach(async () => {
    cleanup();
    await kit.dispose();
  });

  it("a brief that cannot be read is an error state with a retry that loads it", async () => {
    const entry = await kit.project("proj-load");
    let calls = 0;
    const flaky = {
      ...entry.session,
      loadBrief: async () => {
        calls += 1;
        if (calls === 1) return { ok: false as const, error: { code: "IO_FAILURE" as const, message: "Błąd odczytu bazy" } };
        return entry.session.loadBrief();
      },
    };
    render(
      <MemoryRouter initialEntries={["/p/proj-load/plan"]}>
        <LocalProjectContext.Provider value={{ ...entry.project, session: flaky as never }}>
          <Routes>
            <Route path="/p/:projectId/plan" element={<Plan />} />
          </Routes>
        </LocalProjectContext.Provider>
      </MemoryRouter>,
    );
    const error = await screen.findByTestId("brief-load-error");
    expect(error).toHaveAttribute("role", "alert");
    expect(error).toHaveTextContent("Błąd odczytu bazy");
    expect(screen.getByRole("heading", { level: 2, name: pl["plan.briefLoadErrorTitle"] })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("brief-load-retry"));
    await screen.findByTestId("plan-first-step");
    expect(screen.queryByTestId("brief-load-error")).toBeNull();
    expect(calls).toBe(2);
  });

  it("a brief of a newer schema is announced as a warning alert and its form stays disabled", async () => {
    await kit.render("proj-future", { storedBrief: { schema: "layouthero-brief-v9", sections: ["x"] } });
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Read; this test works in Edit
    const notice = screen.getByTestId("brief-notice-unsupported");
    expect(notice).toHaveAttribute("role", "status");
    expect(notice).toHaveClass("lh-alert", "lh-alert--warning");
    expect(screen.getByTestId("requirement-new-title")).toBeDisabled();
  });

  it("an unreadable legacy brief is an info alert, not a bare hint", async () => {
    window.localStorage.setItem("layouthero.brief.proj-bad", "{broken");
    await kit.render("proj-bad");
    expect(screen.getByTestId("brief-notice-legacy-invalid")).toHaveClass("lh-alert", "lh-alert--info");
  });
});

describe("Forma stage 7: view error boundary", () => {
  function Boom(): React.ReactElement {
    throw new Error("the view failed");
  }

  beforeEach(() => {
    sessionStorage.clear();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("is one alert with a heading, the cause, a count and real recovery actions", () => {
    render(
      <ViewErrorBoundary scope="panel" label="Warstwy" onDownloadRecovery={async () => true}>
        <Boom />
      </ViewErrorBoundary>,
    );
    const panel = screen.getByTestId("view-error-panel");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(panel).toHaveAttribute("role", "alert");
    expect(screen.getByRole("heading", { level: 2, name: /Widok „Warstwy” napotkał błąd/ })).toBeInTheDocument();
    expect(panel).toHaveTextContent("the view failed");
    expect(panel.querySelector(".lh-state__mark")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("button", { name: pl["viewError.download"] })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: pl["viewError.retry"] })).toBeInTheDocument();
    // a panel failure does not need a tab reload
    expect(screen.queryByRole("button", { name: pl["viewError.reload"] })).toBeNull();
  });

  it("the shell fallback adds a tab reload that really reloads", () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    render(
      <ViewErrorBoundary scope="shell" label="Powłoka aplikacji">
        <Boom />
      </ViewErrorBoundary>,
    );
    fireEvent.click(screen.getByRole("button", { name: pl["viewError.reload"] }));
    expect(reload).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("a failed recovery download is shown inside the panel without a nested live region", async () => {
    render(
      <ViewErrorBoundary scope="panel" label="Warstwy" onDownloadRecovery={async () => false}>
        <Boom />
      </ViewErrorBoundary>,
    );
    fireEvent.click(screen.getByRole("button", { name: pl["viewError.download"] }));
    const status = await screen.findByTestId("view-recovery-status");
    expect(status).toHaveTextContent(pl["viewError.recoveryFailed"]);
    expect(status).toHaveClass("lh-alert--error");
    expect(status).not.toHaveAttribute("role");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });
});
