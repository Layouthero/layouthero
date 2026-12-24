import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { createStarterBrief, type BriefDocument } from "@layouthero/core";
import { createPlanTestKit, waitForStoredBrief, type PlanTestKit } from "../test/planProject";

// These tests exercise brief mechanics on a populated brief. New projects start empty (D20),
// so the populated brief is stored in the project explicitly, exactly as a saved brief would be (D21).
let kit: PlanTestKit;

async function renderPlan(projectId = "proj-c601", storedBrief: unknown = createStarterBrief("Projekt")) {
  const rendered = await kit.render(projectId, { storedBrief });
  fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Podgląd; these tests work in Edycja
  return rendered;
}

describe("Plan structured brief (C6-01)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    kit = createPlanTestKit("layouthero-plan-brief");
  });
  afterEach(async () => {
    await kit.dispose();
  });

  it("keeps stable requirement IDs while renaming and editing acceptance", async () => {
    await renderPlan();
    expect(screen.getByRole("heading", { level: 2, name: "Brief produktu" })).toBeInTheDocument();
    expect(screen.getByTestId("requirement-id-req-1")).toHaveTextContent("#1");
    expect(screen.getByTestId("brief-version")).toHaveTextContent("Wersja briefu: 1");

    const title = screen.getByTestId("requirement-title-req-1");
    fireEvent.change(title, { target: { value: "Zmieniona nazwa wymagania" } });
    fireEvent.blur(title);
    expect(screen.getByTestId("requirement-id-req-1")).toHaveTextContent("#1");
    expect(title).toHaveValue("Zmieniona nazwa wymagania");
    await waitFor(() => expect(screen.getByTestId("brief-version")).toHaveTextContent("Wersja briefu: 2"));

    const acceptance = screen.getByTestId("requirement-acceptance-req-1");
    fireEvent.change(acceptance, { target: { value: "" } });
    expect(screen.getByTestId("requirement-acceptance-error-req-1")).toHaveTextContent("Brak kryteriów akceptacji");
    expect(screen.getByTestId("brief-issues")).toHaveAttribute("data-ok", "false");
    expect(screen.getByTestId("brief-issue-list").querySelector('[data-code="EMPTY_ACCEPTANCE"]')).not.toBeNull();

    fireEvent.change(acceptance, { target: { value: "Nowe kryterium akceptacji." } });
    expect(screen.queryByTestId("requirement-acceptance-error-req-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("brief-issues")).toHaveAttribute("data-ok", "true");
  });

  it("supersedes decisions with history and review marker, then resolves review", async () => {
    await renderPlan();
    fireEvent.change(screen.getByTestId("decision-decision"), { target: { value: "Eksport tylko po zatwierdzeniu." } });
    fireEvent.change(screen.getByTestId("decision-rationale"), { target: { value: "Wymaganie audytu zmian." } });
    fireEvent.click(screen.getByTestId("decision-submit"));

    expect(screen.getByTestId("decision-dec-1")).toHaveAttribute("data-decision-status", "superseded");
    const newDecision = screen.getByTestId("decision-dec-2");
    expect(newDecision).toHaveAttribute("data-decision-status", "accepted");
    expect(newDecision).toHaveTextContent("Eksport tylko po zatwierdzeniu.");
    expect(screen.getByTestId("review-needed-req-1")).toBeInTheDocument();
    expect(screen.getByTestId("review-needed-req-2")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("resolve-review-req-1"));
    expect(screen.queryByTestId("review-needed-req-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("review-needed-req-2")).toBeInTheDocument();
  });

  it("flags missing frames and repairs the screen link", async () => {
    const broken = createStarterBrief("Demo", []);
    broken.version = 3;
    broken.screens[0]!.frameId = "deleted-frame";
    await await renderPlan("proj-repair", broken);

    expect(screen.getByTestId("missing-frame-screen-1")).toHaveTextContent("Połączonej ramki nie ma już w projekcie.");
    expect(screen.getByTestId("brief-issue-list").querySelector('[data-code="MISSING_FRAME"]')).not.toBeNull();
    fireEvent.click(screen.getByTestId("repair-frame-screen-1"));
    expect(screen.queryByTestId("missing-frame-screen-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("screen-frame-screen-1")).toHaveValue("");
  });

  it("adds a transition through the UI and reports an action cycle", async () => {
    await renderPlan();
    fireEvent.change(screen.getByTestId("action-name"), { target: { value: "Pętla" } });
    // Default from/to is the first state, so the new edge is a self-loop.
    fireEvent.click(screen.getByTestId("action-add"));
    const issues = screen.getByTestId("brief-issue-list");
    expect(issues.querySelector('[data-code="ACTION_CYCLE"]')).not.toBeNull();
    expect(screen.getByTestId("brief-issues")).toHaveAttribute("data-ok", "false");
  });

  it("persists edits in the project, not in local storage", async () => {
    const first = await renderPlan("proj-persist");
    fireEvent.change(screen.getByTestId("requirement-title-req-1"), {
      target: { value: "Zapisany tytuł" },
    });
    fireEvent.blur(screen.getByTestId("requirement-title-req-1"));
    await waitFor(() => expect(screen.getByTestId("brief-version")).toHaveTextContent("Wersja briefu: 2"));
    await waitForStoredBrief(kit.repository, "proj-persist", (brief) => (brief as BriefDocument).version === 2);
    expect(window.localStorage.getItem("layouthero.brief.proj-persist")).toBeNull();
    first.unmount();

    await renderPlan("proj-persist");
    expect(screen.getByTestId("requirement-title-req-1")).toHaveValue("Zapisany tytuł");
    await waitFor(() => expect(screen.getByTestId("brief-version")).toHaveTextContent("Wersja briefu: 2"));
  });

  it("creates one brief version per committed title edit, not per keystroke", async () => {
    await renderPlan("proj-commit");
    const title = screen.getByTestId("requirement-title-req-1") as HTMLInputElement;
    const version = screen.getByTestId("brief-version");
    const next = "Nowy tytuł wymagania";
    for (let i = 1; i <= next.length; i += 1) {
      fireEvent.change(title, { target: { value: next.slice(0, i) } });
    }
    expect(title).toHaveValue(next);
    expect(version).toHaveTextContent("Wersja briefu: 1");
    fireEvent.blur(title);
    await waitFor(() => expect(version).toHaveTextContent("Wersja briefu: 2"));
    fireEvent.blur(title);
    await waitFor(() => expect(version).toHaveTextContent("Wersja briefu: 2"));

    fireEvent.change(title, { target: { value: "Enter tytuł" } });
    fireEvent.keyDown(title, { key: "Enter" });
    await waitFor(() => expect(version).toHaveTextContent("Wersja briefu: 3"));
    expect(title).toHaveValue("Enter tytuł");
  });

  it("does not create a version when the title is unchanged or Escape cancels the edit", async () => {
    await renderPlan("proj-cancel");
    const title = screen.getByTestId("requirement-title-req-1") as HTMLInputElement;
    const original = title.value;
    const version = screen.getByTestId("brief-version");
    fireEvent.focus(title);
    fireEvent.blur(title);
    expect(version).toHaveTextContent("Wersja briefu: 1");

    fireEvent.change(title, { target: { value: "Porzucona zmiana" } });
    fireEvent.keyDown(title, { key: "Escape" });
    expect(title).toHaveValue(original);
    fireEvent.blur(title);
    expect(version).toHaveTextContent("Wersja briefu: 1");
    expect(title).toHaveValue(original);
  });
});
