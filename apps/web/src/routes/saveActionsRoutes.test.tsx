// Batch H item 2: the quota and conflict ACTIONS (retry, recovery copy, save as copy, load latest) are
// offered by the global status bar on every project route, through the same components Design uses.
// Real project session over the mock IndexedDB, real Shell, real route components.
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Outlet, RouterProvider, createMemoryRouter } from "react-router-dom";
import { Shell } from "../components/Shell";
import { LocalProjectContext } from "../components/LocalProjectContext";
import { pl } from "../i18n/index.ts";
import { createPlanTestKit, type PlanTestKit } from "../test/planProject";
import { Plan } from "./Plan";
import { Explore } from "./Explore";
import { Review } from "./Review";
import { Deliver } from "./Deliver";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const ROUTES = [
  ["plan", <Plan key="plan" />],
  ["explore", <Explore key="explore" />],
  ["review", <Review key="review" />],
  ["deliver", <Deliver key="deliver" />],
] as const;

type Entry = Awaited<ReturnType<PlanTestKit["project"]>>;

async function mountOn(kit: PlanTestKit, stage: string) {
  const entry = await kit.project("proj-h2");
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
      { path: "/p/:projectId/design/:pageId", element: <p data-testid="design-target">design</p> },
    ],
    { initialEntries: [`/p/proj-h2/${stage}`] },
  );
  render(<RouterProvider router={router} />);
  return { entry, router };
}

async function failSave(kit: PlanTestKit, entry: Entry) {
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

async function makeConflict(kit: PlanTestKit, entry: Entry) {
  const base = entry.project.opened;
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
}

const notice = () => screen.getByTestId("storage-recovery");

describe("H2 quota actions on every route", () => {
  for (const [stage] of ROUTES) {
    it(`${stage}: quota error offers retry, and retry really saves`, async () => {
      const kit = createPlanTestKit(`layouthero-h2-retry-${stage}`);
      const { entry } = await mountOn(kit, stage);
      await failSave(kit, entry);
      expect(entry.session.getState()?.status).toBe("error");
      const retry = within(notice()).getByRole("button", { name: pl["projectDesign.retrySave"] });
      await act(async () => {
        fireEvent.click(retry);
      });
      await waitFor(() => expect(entry.session.getState()?.status).not.toBe("error"));
      expect(entry.session.getState()?.dirty).toBe(false);
      expect(screen.queryByTestId("storage-recovery")).toBeNull();
      const stored = await kit.repository.open("proj-h2");
      expect(stored.ok && stored.value.document.manifest.title).toBe("Zmieniony tytuł");
      await kit.dispose();
    });

    it(`${stage}: quota error offers a real recovery copy download`, async () => {
      const kit = createPlanTestKit(`layouthero-h2-recovery-${stage}`);
      const { entry } = await mountOn(kit, stage);
      await failSave(kit, entry);
      let blob: Blob | null = null;
      vi.stubGlobal("URL", Object.assign(URL, {
        createObjectURL: vi.fn((b: Blob) => {
          blob = b;
          return "blob:recovery";
        }),
        revokeObjectURL: vi.fn(),
      }));
      const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
        expect(this.download).toBe("layouthero-recovery-proj-h2.json");
      });
      await act(async () => {
        fireEvent.click(within(notice()).getByRole("button", { name: pl["projectDesign.downloadRecovery"] }));
      });
      await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
      expect(blob).not.toBeNull();
      const text = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob!);
      });
      expect(text).toContain("Zmieniony tytuł");
      await kit.dispose();
    });
  }
});

describe("H2 conflict actions on every route", () => {
  for (const [stage] of ROUTES) {
    it(`${stage}: conflict offers the comparison and "Zapisz jako kopię" really creates a copy`, async () => {
      const kit = createPlanTestKit(`layouthero-h2-copy-${stage}`);
      const { entry } = await mountOn(kit, stage);
      await makeConflict(kit, entry);
      const panel = notice();
      expect(within(panel).getByRole("button", { name: pl["projectDesign.conflict.loadLatest"] })).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(within(panel).getByRole("button", { name: pl["projectDesign.conflict.saveCopy"] }));
      });
      const done = await within(panel).findByRole("status");
      expect(done).toHaveTextContent("kopia lokalnych zmian");
      const projects = await kit.repository.listProjects();
      expect(projects.ok && projects.value.length).toBe(2);
      await kit.dispose();
    });

    it(`${stage}: conflict "Wczytaj najnowszą" asks first, then discards local changes and reloads`, async () => {
      const kit = createPlanTestKit(`layouthero-h2-load-${stage}`);
      const { entry } = await mountOn(kit, stage);
      await makeConflict(kit, entry);
      const reload = vi.fn();
      vi.stubGlobal("location", { ...window.location, reload });
      await act(async () => {
        fireEvent.click(within(notice()).getByRole("button", { name: pl["projectDesign.conflict.loadLatest"] }));
      });
      const dialog = await screen.findByRole("dialog");
      expect(dialog).toHaveTextContent(pl["projectDesign.conflict.loadLatestWarn"]);
      expect(reload).not.toHaveBeenCalled();
      await act(async () => {
        fireEvent.click(within(dialog).getByRole("button", { name: pl["projectDesign.conflict.loadLatestConfirm"] }));
      });
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
      expect(entry.session.getState()?.dirty).toBe(false);
      await kit.dispose();
    });
  }
});
