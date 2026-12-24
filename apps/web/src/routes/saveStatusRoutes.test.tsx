// D13: a failed save or a save conflict must be visible on every project route, not only on Design.
// Real project session over the mock IndexedDB, real Shell (global status bar), real route components.
import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { Outlet, RouterProvider, createMemoryRouter } from "react-router-dom";
import { Shell } from "../components/Shell";
import { LocalProjectContext } from "../components/LocalProjectContext";
import { pl } from "../i18n/index.ts";
import { createPlanTestKit, type PlanTestKit } from "../test/planProject";
import { Plan } from "./Plan";
import { Explore } from "./Explore";
import { Review } from "./Review";
import { Deliver } from "./Deliver";

afterEach(cleanup);

const ROUTES = [
  ["plan", <Plan key="plan" />],
  ["explore", <Explore key="explore" />],
  ["review", <Review key="review" />],
  ["deliver", <Deliver key="deliver" />],
] as const;

async function mountOn(kit: PlanTestKit, stage: string) {
  const entry = await kit.project("proj-d13");
  const router = createMemoryRouter(
    [
      {
        path: "/p/:projectId",
        element: (
          <LocalProjectContext.Provider value={entry.project}>
            <Shell project={{ name: "Projekt", branch: "main" }} theme="light" onThemeToggle={() => {}}>
              <Outlet />
            </Shell>
          </LocalProjectContext.Provider>
        ),
        children: ROUTES.map(([path, element]) => ({ path, element })),
      },
    ],
    { initialEntries: [`/p/proj-d13/${stage}`] },
  );
  render(<RouterProvider router={router} />);
  return { entry, router };
}

const statusBar = () => screen.getByTestId("status-bar");

async function failSave(kit: PlanTestKit, entry: Awaited<ReturnType<PlanTestKit["project"]>>) {
  const doc = structuredClone(entry.session.getState()?.document ?? entry.project.opened.document);
  doc.manifest.title = "Zmieniony tytuł";
  entry.session.markDirty(doc);
  kit.env.faultInjector = (ctx) =>
    ctx.operation === "put" ? new DOMException("quota", "QuotaExceededError") : null;
  await act(async () => {
    await entry.session.save();
  });
  kit.env.faultInjector = null;
}

describe("D13 save error is visible on every project route", () => {
  for (const [stage] of ROUTES) {
    it(`${stage}: quota error from a failed save shows as an alert in the global status bar`, async () => {
      const kit = createPlanTestKit(`layouthero-d13-${stage}`);
      const { entry } = await mountOn(kit, stage);
      expect(entry.session.getState()?.status).not.toBe("error");
      await failSave(kit, entry);
      expect(entry.session.getState()?.status).toBe("error");
      const alert = within(statusBar()).getByRole("alert");
      expect(alert).toHaveTextContent(pl["messages.storage.quota"]);
      expect(alert).toHaveAttribute("data-loss", "true");
      await kit.dispose();
    });
  }

  it("the error survives a stage change (Plan -> Explore -> Review -> Deliver)", async () => {
    const kit = createPlanTestKit("layouthero-d13-nav");
    const { entry, router } = await mountOn(kit, "plan");
    await failSave(kit, entry);
    for (const [stage] of ROUTES) {
      await act(async () => {
        await router.navigate(`/p/proj-d13/${stage}`);
      });
      expect(within(statusBar()).getByRole("alert")).toHaveTextContent(pl["messages.storage.quota"]);
    }
    await kit.dispose();
  });

  for (const [stage] of ROUTES) {
    it(`${stage}: a revision conflict shows as an alert in the global status bar`, async () => {
      const kit = createPlanTestKit(`layouthero-d13-conflict-${stage}`);
      const { entry } = await mountOn(kit, stage);
      const base = entry.project.opened;
      // Another writer commits first; the session's stale base then conflicts.
      const other = structuredClone(base.document);
      other.manifest.title = "Z innej karty";
      const committed = await kit.repository.commit({
        projectId: base.projectId,
        expectedRevision: base.revision,
        document: other,
        journal: [],
      });
      expect(committed.ok).toBe(true);
      const mine = structuredClone(base.document);
      mine.manifest.title = "Moja zmiana";
      entry.session.markDirty(mine);
      await act(async () => {
        await entry.session.save();
      });
      expect(entry.session.getState()?.status).toBe("conflict");
      const alert = within(statusBar()).getByRole("alert");
      expect(alert.textContent).toMatch(/\S/);
      expect(alert).toHaveTextContent(
        new RegExp(
          [pl["messages.storage.tabConflict"], pl["messages.storage.revisionConflict"], pl["messages.storage.changesElsewhere"]]
            .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
            .join("|"),
        ),
      );
      await kit.dispose();
    });
  }
});
