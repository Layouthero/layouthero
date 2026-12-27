// D21 — the brief lives in the project (IndexedDB), is moved over from localStorage once,
// and a failed write is visible instead of swallowed.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { createEmptyBrief, createStarterBrief, type BriefDocument } from "@layouthero/core";
import { createPlanTestKit, waitForStoredBrief, type PlanTestKit } from "../test/planProject";

describe("Plan brief storage (D21)", () => {
  let kit: PlanTestKit;
  beforeEach(() => {
    window.localStorage.clear();
    kit = createPlanTestKit("layouthero-plan-storage");
  });
  afterEach(async () => {
    await kit.dispose();
  });

  it("edit → reload: the brief comes back from the project", async () => {
    const first = await kit.render("proj-reload");
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Read
    fireEvent.change(screen.getByTestId("requirement-new-title"), { target: { value: "Stays after a reload" } });
    fireEvent.click(screen.getByTestId("requirement-add"));
    await waitForStoredBrief(kit.repository, "proj-reload", (brief) => (brief as BriefDocument).requirements.length === 1);
    first.unmount();

    await kit.render("proj-reload");
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Read
    expect(screen.getByTestId("requirement-title-req-1")).toHaveValue("Stays after a reload");
    expect(window.localStorage.length).toBe(0);
  });

  it("moves a valid brief from localStorage into the project and removes the key", async () => {
    const legacy = createStarterBrief("Stary projekt");
    legacy.version = 4;
    window.localStorage.setItem("layouthero.brief.proj-legacy", JSON.stringify(legacy));
    await kit.render("proj-legacy");
    expect(screen.getByTestId("brief-version")).toHaveTextContent("Wersja briefu: 4");
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Read
    expect(screen.getByTestId("requirement-req-1")).toBeInTheDocument();
    expect(window.localStorage.getItem("layouthero.brief.proj-legacy")).toBeNull();
    const stored = await kit.repository.getProjectBrief("proj-legacy");
    expect(stored.ok && stored.value?.brief).toEqual(legacy);
  });

  it("keeps an unreadable localStorage brief and tells the user, without blocking", async () => {
    window.localStorage.setItem("layouthero.brief.proj-bad", "{broken");
    await kit.render("proj-bad");
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Read
    expect(screen.getByTestId("brief-notice-legacy-invalid")).toHaveTextContent("nieczytelny");
    expect(screen.getByTestId("brief-empty")).toBeInTheDocument();
    expect(window.localStorage.getItem("layouthero.brief.proj-bad")).toBe("{broken");
    expect(await kit.repository.getProjectBrief("proj-bad")).toEqual({ ok: true, value: null });
    // The editor is usable.
    fireEvent.change(screen.getByTestId("requirement-new-title"), { target: { value: "Działa mimo to" } });
    fireEvent.click(screen.getByTestId("requirement-add"));
    await waitForStoredBrief(kit.repository, "proj-bad", (brief) => (brief as BriefDocument).requirements.length === 1);
    expect(window.localStorage.getItem("layouthero.brief.proj-bad")).toBe("{broken");
  });

  it("shows a visible error with retry when the brief cannot be written, and clears it on success", async () => {
    await kit.render("proj-err");
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Read
    kit.env.failNextPutWithQuota = true;
    fireEvent.change(screen.getByTestId("requirement-new-title"), { target: { value: "Nie zapisze się" } });
    fireEvent.click(screen.getByTestId("requirement-add"));
    const alert = await screen.findByTestId("brief-save-error");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent("Nie udało się zapisać briefu");
    expect(kit.session("proj-err").getState()?.status).toBe("error");

    fireEvent.click(screen.getByTestId("brief-save-retry"));
    await waitFor(() => expect(screen.queryByTestId("brief-save-error")).not.toBeInTheDocument());
    const stored = await kit.repository.getProjectBrief("proj-err");
    expect(stored.ok && (stored.value?.brief as BriefDocument).requirements).toHaveLength(1);
    expect(kit.session("proj-err").getState()?.status).toBe("clean");
  });

  it("shows no new version and warns on tab close until the brief write commits (SAVE-RACE)", async () => {
    await kit.render("proj-label", { storedBrief: createStarterBrief("Projekt") });
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Read
    expect(screen.getByTestId("brief-version")).toHaveTextContent("Wersja briefu: 1");
    kit.env.failNextPutWithQuota = true;
    const title = screen.getByTestId("requirement-title-req-1");
    fireEvent.change(title, { target: { value: "Nie zapisane" } });
    fireEvent.keyDown(title, { key: "Enter" });
    await screen.findByTestId("brief-save-error");
    // The edit is in the editor, but the label must not claim a version that is not stored.
    expect(screen.getByTestId("brief-version")).toHaveTextContent("Wersja briefu: 1");
    const closing = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(true);

    fireEvent.click(screen.getByTestId("brief-save-retry"));
    await waitFor(() => expect(screen.getByTestId("brief-version")).toHaveTextContent("Wersja briefu: 2"));
    // The label and the warning follow the same write, but the warning goes with a later render.
    await waitFor(() => {
      const closed = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(closed);
      expect(closed.defaultPrevented).toBe(false);
    });
  });

  it("opens a brief of a newer schema read-only and never overwrites it", async () => {
    const future = { schema: "layouthero-brief-v9", sections: ["x"] };
    await kit.render("proj-future", { storedBrief: future });
    fireEvent.click(screen.getByTestId("plan-mode-edit")); // Plan opens on Read
    expect(screen.getByTestId("brief-notice-unsupported")).toHaveTextContent("layouthero-brief-v9");
    expect(screen.getByTestId("requirement-new-title")).toBeDisabled();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const stored = await kit.repository.getProjectBrief("proj-future");
    expect(stored.ok && stored.value?.brief).toEqual(future);
    expect(stored.ok && stored.value?.revision).toBe(1);
  });

  it("does not store anything for an untouched empty brief", async () => {
    await kit.render("proj-untouched");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await kit.repository.getProjectBrief("proj-untouched")).toEqual({ ok: true, value: null });
    expect(createEmptyBrief("x").requirements).toEqual([]);
  });
});
