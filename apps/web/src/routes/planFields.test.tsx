// What a person types or chooses in the edit view of the plan is kept, and only an entry that is still there is used.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEvent, fireEvent, screen } from "@testing-library/react";
import { createStarterBrief, type BriefDocument } from "@layouthero/core";
import { createPlanTestKit, waitForStoredBrief, type PlanTestKit } from "../test/planProject";

let kit: PlanTestKit;

async function renderPlan(projectId: string) {
  const rendered = await kit.render(projectId, { storedBrief: createStarterBrief("Projekt") });
  fireEvent.click(screen.getByTestId("plan-mode-edit"));
  return rendered;
}

const stored = (projectId: string, predicate: (brief: BriefDocument) => boolean) =>
  waitForStoredBrief(kit.repository, projectId, (brief) => predicate(brief as BriefDocument)) as Promise<BriefDocument>;

describe("the fields of the plan", () => {
  beforeEach(() => {
    window.localStorage.clear();
    kit = createPlanTestKit("layouthero-plan-fields");
  });
  afterEach(async () => {
    await kit.dispose();
  });

  // The browser's "back" takes the field away without a blur.
  it("keep what is still being typed when the plan is left", async () => {
    const rendered = await renderPlan("proj-left");
    fireEvent.change(screen.getByTestId("requirement-title-req-1"), { target: { value: "Zamawianie części" } });
    rendered.unmount();
    const brief = await stored("proj-left", (value) => value.requirements[0]?.title === "Zamawianie części");
    expect(brief.requirements).toHaveLength(2);
  });

  it.each([
    ["isComposing", { isComposing: true }],
    ["the key code of WebKit", { keyCode: 229 }],
  ])("leave Enter and Escape of a composed character to the input method (%s)", async (_, init) => {
    await renderPlan("proj-compose");
    const field = screen.getByTestId("requirement-title-req-1");
    fireEvent.change(field, { target: { value: "部品" } });
    for (const key of ["Escape", "Enter"]) {
      const press = createEvent.keyDown(field, { key, ...init });
      fireEvent(field, press);
      expect(press.defaultPrevented).toBe(false);
      expect(field).toHaveValue("部品");
    }
    fireEvent.keyDown(field, { key: "Escape" });
    expect(field).not.toHaveValue("部品");
  });

  it("add a scenario for a person who is still there after one was removed", async () => {
    await renderPlan("proj-persona");
    fireEvent.change(screen.getByTestId("audience-new-name"), { target: { value: "Kupujący" } });
    fireEvent.click(screen.getByTestId("audience-add"));
    fireEvent.change(screen.getByTestId("scenario-new-persona"), { target: { value: "aud-2" } });
    fireEvent.click(screen.getByTestId("audience-remove-aud-2"));
    fireEvent.change(screen.getByTestId("scenario-new-title"), { target: { value: "Kupuje" } });
    fireEvent.click(screen.getByTestId("scenario-add"));
    const brief = await stored("proj-persona", (value) => value.scenarios.length === 2);
    expect(brief.scenarios[1]!.personaId).toBe("aud-1");
  });

  it("add a transition between states that are still there after a requirement was removed", async () => {
    await renderPlan("proj-stale");
    const first = createStarterBrief("Projekt").requirements[0]!.id;
    const gone = createStarterBrief("Projekt").screens.find((entry) => entry.requirementId !== first)!;
    for (const list of ["action-from", "action-to"]) fireEvent.change(screen.getByTestId(list), { target: { value: gone.states[0]!.id } });
    fireEvent.change(screen.getByTestId("action-requirement"), { target: { value: gone.requirementId } });
    fireEvent.click(screen.getByTestId(`requirement-remove-${gone.requirementId}`));
    fireEvent.change(screen.getByTestId("action-name"), { target: { value: "Zapisz" } });
    fireEvent.click(screen.getByTestId("action-add"));
    const brief = await stored("proj-stale", (value) => value.actions.some((action) => action.action === "Zapisz"));
    const left = brief.screens.flatMap((entry) => entry.states.map((state) => state.id));
    const added = brief.actions.find((action) => action.action === "Zapisz")!;
    expect(left).toContain(added.from);
    expect(left).toContain(added.to);
    expect(added.requirementId).toBe(first);
  });

  it("make no frame in a tab whose plan can no longer be saved", async () => {
    await renderPlan("proj-frame-conflict");
    expect(screen.getByTestId("create-frame-req-1")).toBeEnabled();
    // Somebody else saved the plan in the meantime.
    await kit.repository.putProjectBrief({ projectId: "proj-frame-conflict", brief: createStarterBrief("Inny") });
    const field = screen.getByTestId("requirement-title-req-1");
    fireEvent.change(field, { target: { value: "Zmiana z tej karty" } });
    fireEvent.blur(field);
    await screen.findByTestId("brief-save-error");
    expect(screen.getByTestId("create-frame-req-1")).toBeDisabled();
  });
});
