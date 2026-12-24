// Stage 5: an empty plan has one first step, a filled one says only what is there.
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { addAudience, addDecision, addRequirement, createEmptyBrief, type BriefDocument } from "@layouthero/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPlanTestKit, waitForStoredBrief, type PlanTestKit } from "../test/planProject";

let kit: PlanTestKit;
beforeEach(() => {
  window.localStorage.clear();
  kit = createPlanTestKit("layouthero-plan-stage5");
});
afterEach(async () => {
  await kit.dispose();
});

const filled = () =>
  addDecision(addRequirement(createEmptyBrief("Kawiarnia"), { title: "Lista zamówień", priority: "must", acceptance: "" }), {
    decision: "Bez kont",
    rationale: "Jedno urządzenie",
    source: "owner",
  });

describe("an empty plan", () => {
  it("offers one first step; the empty parts are rows, not seven cards without entries", async () => {
    await kit.render("proj-first");
    const page = screen.getByTestId("plan-read");
    expect(within(page).getAllByRole("textbox")).toHaveLength(1);
    expect(within(page).getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["Zacznij od jednego wymagania", "Ekrany", "Odbiorcy", "Scenariusze", "Decyzje"]);
    expect(page).not.toHaveTextContent("No entries");

    // Without a title nothing is written.
    fireEvent.click(screen.getByTestId("plan-first-add"));
    expect(screen.getByTestId("plan-first-step")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Napisz, co produkt ma umieć.");
    expect(screen.getByTestId("plan-first-title")).toHaveFocus();

    fireEvent.change(screen.getByTestId("plan-first-title"), { target: { value: " Lista zamówień " } });
    fireEvent.click(screen.getByTestId("plan-first-add"));
    await waitForStoredBrief(kit.repository, "proj-first", (brief) => (brief as BriefDocument).requirements[0]?.title === "Lista zamówień");
    // The next thing to write is how to know that it works.
    expect(screen.getByTestId("requirement-acceptance-req-1")).toHaveFocus();
  });

  it("\"Preview\" is only the prototype: the plan itself is read or edited", async () => {
    await kit.render("proj-names", { storedBrief: filled() });
    expect(within(screen.getByTestId("plan-mode")).getAllByRole("button").map((button) => button.textContent)).toEqual(["Czytanie", "Edycja"]);
    const named = [...screen.getByTestId("stage-plan").querySelectorAll("a, button, h1, h2")].filter((element) => element.textContent!.includes("Podgląd"));
    expect(named).toEqual([screen.getByTestId("plan-open-prototype")]);
  });

  it("has nothing to read yet, so it does not say that it is being read; the whole form is one press away", async () => {
    await kit.render("proj-nothing");
    expect(screen.queryByTestId("plan-mode")).toBeNull();
    expect(screen.queryByText("Czytanie")).toBeNull();
    // A plan without entries has no version to speak of either.
    expect(screen.queryByTestId("brief-version")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Otwórz cały formularz" }));
    expect(screen.getByTestId("plan-mode-edit")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: "Brief produktu" })).toHaveFocus();
  });

  it("shows what a finished requirement looks like, and one press writes it into the field without saving", async () => {
    await kit.render("proj-example");
    expect(screen.getByTestId("plan-example")).toHaveTextContent("Po czym poznasz, że działa");
    fireEvent.click(screen.getByRole("button", { name: "Wpisz ten przykład" }));
    expect(screen.getByTestId("plan-first-title")).toHaveValue("Pokazać zamówienia z dzisiaj");
    expect(screen.getByTestId("plan-first-title")).toHaveFocus();
    expect(screen.getByTestId("plan-first-step")).toBeInTheDocument();
    // Each empty part says what could stand in it.
    expect(screen.getByRole("region", { name: "Odbiorcy" })).toHaveTextContent("Na przykład:");
  });

  it("every part has a button, the screens too: they start from a requirement", async () => {
    await kit.render("proj-screens");
    fireEvent.click(screen.getByRole("button", { name: "Dodaj ekran, zaczynając od wymagania" }));
    expect(screen.getByTestId("plan-first-title")).toHaveFocus();
  });

  it("each part opens the edit view at its own field", async () => {
    await kit.render("proj-parts");
    fireEvent.click(screen.getByRole("button", { name: "Dodaj odbiorcę" }));
    expect(screen.getByTestId("audience-new-name")).toHaveFocus();
    fireEvent.click(screen.getByTestId("plan-mode-read"));
    // A scenario needs a person first: the part says so instead of opening a form that is not there.
    fireEvent.click(screen.getByRole("button", { name: "Dodaj scenariusz" }));
    expect(screen.getByRole("heading", { name: "Scenariusze" })).toHaveFocus();
    expect(screen.getByTestId("scenario-needs-audience")).toBeInTheDocument();
  });

  it("a press right after the plan has loaded, before React has run its effects, still leads to the field", async () => {
    const pressed = new Promise<void>((resolve) => {
      const seen = new MutationObserver(() => {
        const button = screen.queryByRole("button", { name: "Dodaj odbiorcę" });
        if (!button) return;
        seen.disconnect();
        button.click();
        resolve();
      });
      seen.observe(window.document.body, { childList: true, subtree: true });
    });
    await kit.render("proj-fast");
    await pressed;
    await waitFor(() => expect(screen.getByTestId("audience-new-name")).toHaveFocus());
  });

  it("does not ask to start a plan that only a newer version can read", async () => {
    await kit.render("proj-newer", { storedBrief: { schema: "layouthero-brief-v9", projectId: "proj-newer" } as never });
    expect(screen.getByTestId("brief-notice-unsupported")).toBeInTheDocument();
    expect(screen.queryByTestId("plan-first-step")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("a plan with entries", () => {
  it("says what is there in words, and leaves zeros and codes out", async () => {
    await kit.render("proj-words", { storedBrief: filled() });
    const requirements = screen.getByTestId("plan-read-requirements");
    expect(requirements).toHaveTextContent("konieczne");
    expect(requirements).toHaveTextContent("Brak kryteriów akceptacji");
    expect(requirements).toHaveTextContent("Bez ekranu");
    expect(requirements).not.toHaveTextContent(/must|stany: 0|akcje: brak/);
    expect(screen.getByTestId("plan-read-decisions")).toHaveTextContent("Źródło: właściciel projektu");
    // The parts that are still empty keep their way in.
    expect(screen.getByRole("button", { name: "Dodaj odbiorcę" })).toBeEnabled();
    fireEvent.click(within(screen.getByTestId("plan-no-screens")).getByRole("button", { name: "Dodaj ekran, zaczynając od wymagania" }));
    expect(screen.getByTestId("create-frame-req-1")).toHaveFocus();
  });

  it("a form that only continues a list starts closed, and stays open while entries are added", async () => {
    await kit.render("proj-forms", { storedBrief: addAudience(filled(), { name: "Barista", jobs: "" }) });
    fireEvent.click(screen.getByTestId("plan-mode-edit"));
    const form = (testId: string) => screen.getByTestId(testId).closest("details")!;
    expect(form("audience-add").open).toBe(false);
    expect(form("scenario-add").open).toBe(true);
    for (const title of ["Rano", "Wieczorem"]) {
      fireEvent.change(screen.getByTestId("scenario-new-title"), { target: { value: title } });
      fireEvent.click(screen.getByTestId("scenario-add"));
    }
    await waitFor(() => expect(screen.getByTestId("scenario-title-sc-2")).toHaveValue("Wieczorem"));
    expect(form("scenario-add").open).toBe(true);
  });

  it("offers no transition between states before there is a screen", async () => {
    await kit.render("proj-transition", { storedBrief: filled() });
    fireEvent.click(screen.getByTestId("plan-mode-edit"));
    expect(screen.queryByTestId("action-add")).toBeNull();
    fireEvent.click(screen.getByTestId("create-frame-req-1"));
    expect(screen.getByTestId("action-add")).toBeInTheDocument();
  });
});
