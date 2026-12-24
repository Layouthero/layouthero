// D20 — new projects start with an empty brief; the user adds/edits/removes content.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { createStarterBrief, type BriefDocument } from "@layouthero/core";
import { Plan } from "./Plan";
import { createPlanTestKit, waitForStoredBrief, type PlanTestKit } from "../test/planProject";

function renderPlan(projectId = "proj-d20") {
  return render(
    <MemoryRouter initialEntries={[`/p/${projectId}/plan`]}>
      <Routes>
        <Route path="/p/:projectId/plan" element={<Plan />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("Plan empty brief (D20)", () => {
  let kit: PlanTestKit;
  beforeEach(() => {
    window.localStorage.clear();
    kit = createPlanTestKit("layouthero-plan-empty");
  });
  afterEach(async () => {
    await kit.dispose();
  });

  it("a new project has an empty brief with an inviting empty state and no LayoutHero starter content", () => {
    renderPlan();
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Podgląd; this test works in Edycja
    expect(screen.getByTestId("brief-empty")).toHaveTextContent("Dodaj cele");
    expect(screen.queryByTestId("brief-starter-notice")).not.toBeInTheDocument();
    expect(screen.queryByTestId("requirement-req-1")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain("apps/web/src/routes");
    expect(document.body.textContent).not.toContain("Właściciel projektu");
  });

  it("adds, edits and removes audience, scenarios and requirements", () => {
    renderPlan();
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Podgląd; this test works in Edycja
    fireEvent.change(screen.getByTestId("audience-new-name"), { target: { value: "Freelancerzy" } });
    fireEvent.click(screen.getByTestId("audience-add"));
    expect(screen.getByTestId("audience-name-aud-1")).toHaveValue("Freelancerzy");
    const name = screen.getByTestId("audience-name-aud-1");
    fireEvent.change(name, { target: { value: "Freelancerzy UI" } });
    fireEvent.blur(name);
    expect(screen.getByTestId("audience-name-aud-1")).toHaveValue("Freelancerzy UI");

    fireEvent.change(screen.getByTestId("scenario-new-title"), { target: { value: "Wysyła ofertę" } });
    fireEvent.click(screen.getByTestId("scenario-add"));
    expect(screen.getByTestId("scenario-title-sc-1")).toHaveValue("Wysyła ofertę");

    fireEvent.change(screen.getByTestId("requirement-new-title"), { target: { value: "Eksport PDF" } });
    fireEvent.change(screen.getByTestId("requirement-new-acceptance"), { target: { value: "PDF się pobiera" } });
    fireEvent.click(screen.getByTestId("requirement-add"));
    expect(screen.getByTestId("requirement-title-req-1")).toHaveValue("Eksport PDF");
    expect(screen.queryByTestId("brief-empty")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("scenario-remove-sc-1"));
    expect(screen.queryByTestId("scenario-sc-1")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("audience-remove-aud-1"));
    expect(screen.queryByTestId("audience-aud-1")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("requirement-remove-req-1"));
    expect(screen.queryByTestId("requirement-req-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("brief-empty")).toBeInTheDocument();
  });

  it("keeps added content in the project across remounts", async () => {
    const first = await kit.render("proj-d20-persist");
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Podgląd; this test works in Edycja
    fireEvent.change(screen.getByTestId("requirement-new-title"), { target: { value: "Zapis lokalny" } });
    fireEvent.click(screen.getByTestId("requirement-add"));
    await waitForStoredBrief(kit.repository, "proj-d20-persist", (brief) => (brief as BriefDocument).requirements.length === 1);
    first.unmount();
    await kit.render("proj-d20-persist");
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Podgląd; this test works in Edycja
    expect(screen.getByTestId("requirement-title-req-1")).toHaveValue("Zapis lokalny");
  });

  it("shows a sample-brief notice for an untouched stored starter brief, leaves it stored, and clears on click", async () => {
    await kit.render("proj-d20-starter", { storedBrief: createStarterBrief("Stary projekt") });
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Podgląd; this test works in Edycja
    expect(screen.getByTestId("brief-starter-notice")).toHaveTextContent("To przykładowy brief — wyczyść lub edytuj");
    expect(screen.getByTestId("requirement-req-1")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("brief-clear"));
    expect(screen.queryByTestId("brief-starter-notice")).not.toBeInTheDocument();
    expect(screen.queryByTestId("requirement-req-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("brief-empty")).toBeInTheDocument();
  });

  it("shows no sample notice once the starter brief was edited", async () => {
    await kit.render("proj-d20-edit2", { storedBrief: createStarterBrief("X") });
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Podgląd; this test works in Edycja
    const title = screen.getByTestId("requirement-title-req-1");
    fireEvent.change(title, { target: { value: "Moje wymaganie" } });
    fireEvent.blur(title);
    expect(screen.queryByTestId("brief-starter-notice")).not.toBeInTheDocument();
  });
});

describe("Plan decisions on an empty brief", () => {
  beforeEach(() => window.localStorage.clear());

  it("records the first decision, then supersedes it with the next one", () => {
    renderPlan("proj-first-decision");
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Podgląd; this test works in Edycja
    expect(screen.getByText("Co już ustalono i dlaczego.")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("decision-decision"), { target: { value: "Eksport po zatwierdzeniu." } });
    fireEvent.change(screen.getByTestId("decision-rationale"), { target: { value: "Audyt zmian." } });
    fireEvent.click(screen.getByTestId("decision-submit"));
    expect(screen.getByTestId("decision-dec-1")).toHaveAttribute("data-decision-status", "accepted");

    fireEvent.change(screen.getByTestId("decision-decision"), { target: { value: "Eksport bez zatwierdzenia." } });
    fireEvent.change(screen.getByTestId("decision-rationale"), { target: { value: "Szybsza praca." } });
    fireEvent.click(screen.getByTestId("decision-submit"));
    expect(screen.getByTestId("decision-dec-1")).toHaveAttribute("data-decision-status", "superseded");
    expect(screen.getByTestId("decision-dec-2")).toHaveAttribute("data-decision-status", "accepted");
  });
});
