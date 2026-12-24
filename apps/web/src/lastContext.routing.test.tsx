// UX01 / UX02 — routing and last-context contract, driven through the real App,
// the real storage repository (mock IndexedDB) and the real preference storage.
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DocumentStore } from "@layouthero/core";
import App from "./App.tsx";
import { applyCanvasCommand } from "./canvas/connectCanvas.ts";
import { createRectCommand } from "./canvas/frameCommand.ts";
import { createPageCommand } from "./canvas/pageCommand.ts";
import { createBlankDocument, createCheckpointRepository, type IndexedDbCheckpointRepository } from "./storage/index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "./storage/__tests__/mockIndexedDb.ts";
import { resetPreferencesCacheForTests } from "./preferences.ts";

// Literal on purpose: the tests describe the stored contract, not the module's constants.
const KEY = "layouthero:last-context-v1";

let env: MockIndexedDbEnvironment;

function repo(): IndexedDbCheckpointRepository {
  return createCheckpointRepository({
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    tabId: `tab-${Math.random().toString(36).slice(2)}`,
  });
}

interface Seeded {
  projectId: string;
  pages: { id: string; name: string }[];
  rectIds: string[];
}

/** Project with two pages and one rectangle on each, saved through the real repository. */
async function seedProject(title: string, pageCount = 2): Promise<Seeded> {
  const blank = createBlankDocument({ title });
  if (!blank.ok) throw new Error(blank.error.message);
  const store = new DocumentStore({ document: blank.value });
  for (let i = 1; i < pageCount; i++) {
    const page = createPageCommand({ document: store.getDocument() });
    if (!page.ok) throw new Error(page.message);
    const applied = applyCanvasCommand(store, page.batch);
    if (!applied.ok) throw new Error(applied.error.message);
  }
  const rectIds: string[] = [];
  for (const page of store.getDocument().manifest.pages) {
    const rect = createRectCommand({
      document: store.getDocument(),
      pageId: page.id.value,
      name: `Prostokąt ${page.name}`,
      geometry: { x: 10, y: 10, width: 80, height: 60 },
    });
    if (!rect.ok) throw new Error(rect.message);
    const applied = applyCanvasCommand(store, rect.batch);
    if (!applied.ok) throw new Error(applied.error.message);
  }
  const document = store.getDocument();
  for (const page of document.manifest.pages) rectIds.push(page.nodes[0]!.id.value);
  const repository = repo();
  const created = await repository.createProject({ title, initialDocument: document });
  if (!created.ok) throw new Error(created.error.message);
  await repository.close();
  return {
    projectId: created.value.projectId,
    pages: document.manifest.pages.map((page) => ({ id: page.id.value, name: page.name })),
    rectIds,
  };
}

async function snapshotStored(projectId: string) {
  const repository = repo();
  const opened = await repository.open(projectId);
  if (!opened.ok) throw new Error(opened.error.message);
  const value = opened.value;
  const snapshot = {
    revision: value.revision,
    documentRevision: value.documentRevision,
    document: JSON.stringify(value.document),
  };
  await repository.close();
  return snapshot;
}

function setRecord(projectId: string, record: Record<string, unknown>) {
  const current = JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>;
  current[projectId] = { updatedAt: 1, ...record };
  window.localStorage.setItem(KEY, JSON.stringify(current));
}

function readRecords(): Record<string, Record<string, unknown>> {
  return JSON.parse(window.localStorage.getItem(KEY) ?? "{}");
}

function boot(path: string) {
  window.history.pushState({}, "", path);
  return render(<App />);
}

async function designReady() {
  return screen.findByRole("application", { name: "Płótno projektu" });
}

beforeEach(() => {
  env = new MockIndexedDbEnvironment();
  vi.stubGlobal("indexedDB", env.factory);
  window.localStorage.clear();
  resetPreferencesCacheForTests();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("UX01 — create opens editable Design", () => {
  it("create blank lands on /design/<pageId> with the Select tool active", async () => {
    boot("/projects/new");
    fireEvent.change(await screen.findByLabelText(/Nazwa projektu/i), { target: { value: "Pusty" } });
    fireEvent.click(screen.getByRole("button", { name: /Utwórz (pusty )?projekt/i }));
    await designReady();

    const match = /^\/p\/([^/]+)\/design\/([^/]+)$/.exec(window.location.pathname);
    expect(match).not.toBeNull();
    const stored = repo();
    const opened = await stored.open(decodeURIComponent(match![1]!));
    if (!opened.ok) throw new Error(opened.error.message);
    expect(decodeURIComponent(match![2]!)).toBe(opened.value.document.manifest.pages[0]!.id.value);
    await stored.close();
    expect(screen.getByRole("button", { name: "Wybierz (V)" })).toHaveAttribute("aria-pressed", "true");
  });

  it("opening from Home uses the generic URL so context can be restored", async () => {
    const seeded = await seedProject("Z listy");
    boot("/projects");
    const link = await screen.findByRole("link", { name: "Z listy" });
    expect(link.getAttribute("href")).toBe(`/p/${seeded.projectId}`);
  });
});

describe("UX02 — generic project URL", () => {
  it("with no record opens Design on the first page", async () => {
    const seeded = await seedProject("Bez zapisu");
    boot(`/p/${seeded.projectId}`);
    await designReady();
    expect(window.location.pathname).toBe(`/p/${seeded.projectId}/design/${seeded.pages[0]!.id}`);
  });

  it("the short address of Design opens the page that was open last, or the first one", async () => {
    const seeded = await seedProject("Short address");
    const first = boot(`/p/${seeded.projectId}/design`);
    await designReady();
    expect(window.location.pathname).toMatch(new RegExp(`^/p/${seeded.projectId}/design/`));
    expect(screen.queryByRole("heading", { name: "Projekty" })).not.toBeInTheDocument();
    first.unmount();

    const last = seeded.pages.at(-1)!.id;
    setRecord(seeded.projectId, { stage: "design", pageId: last });
    boot(`/p/${seeded.projectId}/design`);
    await designReady();
    expect(window.location.pathname).toBe(`/p/${seeded.projectId}/design/${last}`);
  });

  it("restores the remembered stage", async () => {
    const seeded = await seedProject("Stage");
    setRecord(seeded.projectId, { stage: "review" });
    boot(`/p/${seeded.projectId}`);
    await waitFor(() => expect(window.location.pathname).toBe(`/p/${seeded.projectId}/review`));
  });

  it("restores page, camera and selection that still exist", async () => {
    const seeded = await seedProject("Pełny");
    const [, second] = seeded.pages;
    setRecord(seeded.projectId, {
      stage: "design",
      pageId: second!.id,
      camera: { x: 30, y: 15, zoom: 2 },
      selection: [seeded.rectIds[1]],
    });
    boot(`/p/${seeded.projectId}`);
    const view = await designReady();
    expect(window.location.pathname).toBe(`/p/${seeded.projectId}/design/${second!.id}`);
    expect(view.getAttribute("data-camera")).toBe("30.0,15.0,2.000");
    const row = await screen.findByRole("treeitem", { name: new RegExp(`Prostokąt ${second!.name}`) });
    expect(row).toHaveAttribute("aria-selected", "true");
  });

  it("deleted remembered page falls back to a valid page and explains it", async () => {
    const seeded = await seedProject("Usunięta");
    setRecord(seeded.projectId, { stage: "design", pageId: "page-that-was-deleted", selection: ["gone"] });
    boot(`/p/${seeded.projectId}`);
    await designReady();
    expect(window.location.pathname).toBe(`/p/${seeded.projectId}/design/${seeded.pages[0]!.id}`);
    expect(await screen.findByText(/Tej strony nie ma w projekcie\. Otwarto stronę/)).toBeInTheDocument();
  });

  it("an unknown address says so: a part of a project opens its Design, anything else opens the list", async () => {
    const seeded = await seedProject("Zły adres");
    const view = boot(`/p/${seeded.projectId}/zly-etap`);
    await designReady();
    expect(window.location.pathname).toBe(`/p/${seeded.projectId}/design/overview`);
    expect(await screen.findByText("Ten projekt nie ma takiej strony. Otwarto go w Design.")).toBeInTheDocument();
    view.unmount();
    boot("/nie/ma");
    const notice = await screen.findByTestId("projects-notice");
    expect(window.location.pathname).toBe("/projects");
    expect(notice).toHaveTextContent("Nie ma takiej strony. Pokazujemy listę projektów.");
    expect(notice).toHaveClass("lh-alert--info");
    fireEvent.click(within(notice).getByRole("button", { name: "Zamknij wiadomość" }));
    expect(screen.queryByTestId("projects-notice")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("the pages about the app are in the left bar, before the settings, and the open one is marked", async () => {
    boot("/product");
    const bar = within(await screen.findByRole("complementary", { name: "Panel boczny projektów" }));
    await screen.findByTestId("product-page");
    const names = () => bar.getAllByRole("link").map((link) => link.textContent);
    expect(names()).toEqual(["Wszystkie projekty", "Materiały startowe", "Strona produktu", "Ustawienia"]);
    expect(bar.getByRole("link", { name: "Strona produktu" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(bar.getByRole("link", { name: "Materiały startowe" }));
    await screen.findByTestId("starter-materials-page");
    expect(bar.getByRole("link", { name: "Materiały startowe" })).toHaveAttribute("aria-current", "page");
    expect(names()).toHaveLength(4);
  });

  it("drops stale selection IDs and keeps the valid one", async () => {
    const seeded = await seedProject("Stare ID", 1);
    setRecord(seeded.projectId, {
      stage: "design",
      pageId: seeded.pages[0]!.id,
      selection: ["no-such-node", seeded.rectIds[0]],
    });
    boot(`/p/${seeded.projectId}`);
    await designReady();
    const row = await screen.findByRole("treeitem", { name: new RegExp(`Prostokąt ${seeded.pages[0]!.name}`) });
    expect(row).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("treeitem").filter((item) => item.getAttribute("aria-selected") === "true")).toHaveLength(1);
  });

  it("an explicit deep link wins over the remembered state", async () => {
    const seeded = await seedProject("Deep link");
    setRecord(seeded.projectId, { stage: "design", pageId: seeded.pages[1]!.id });
    boot(`/p/${seeded.projectId}/plan`);
    await waitFor(() => expect(screen.getByRole("heading", { name: /Plan/ })).toBeInTheDocument());
    expect(window.location.pathname).toBe(`/p/${seeded.projectId}/plan`);
    await waitFor(() => expect(readRecords()[seeded.projectId]?.stage).toBe("plan"));

    cleanup();
    boot(`/p/${seeded.projectId}/design/${seeded.pages[0]!.id}`);
    await designReady();
    expect(window.location.pathname).toBe(`/p/${seeded.projectId}/design/${seeded.pages[0]!.id}`);
  });

  it("does not redirect-loop: one replace, no pushes, URL stays put", async () => {
    const seeded = await seedProject("Pętla");
    const push = vi.spyOn(window.history, "pushState");
    const replace = vi.spyOn(window.history, "replaceState");
    window.history.pushState({}, "", `/p/${seeded.projectId}`);
    push.mockClear();
    render(<App />);
    await designReady();
    const target = window.location.pathname;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
    });
    expect(window.location.pathname).toBe(target);
    expect(push).not.toHaveBeenCalled();
    expect(replace.mock.calls.length).toBeGreaterThan(0);
    expect(replace.mock.calls.length).toBeLessThan(10);
  });

  it("two projects keep separate selection and camera records", async () => {
    const a = await seedProject("Projekt A", 1);
    const b = await seedProject("Projekt B", 1);
    boot(`/p/${a.projectId}/design/${a.pages[0]!.id}`);
    const view = await designReady();
    fireEvent.click(await screen.findByRole("treeitem", { name: new RegExp(`Prostokąt ${a.pages[0]!.name}`) }));
    fireEvent.wheel(view, { deltaX: 30, deltaY: 15 });
    const moved = view.getAttribute("data-camera")!;
    expect(moved).not.toBe("0.0,0.0,1.000");
    await waitFor(() => {
      const record = readRecords()[a.projectId]!;
      expect(record.selection).toEqual([a.rectIds[0]]);
      const camera = record.camera as { x: number; y: number; zoom: number };
      expect(`${camera.x.toFixed(1)},${camera.y.toFixed(1)},${camera.zoom.toFixed(3)}`).toBe(moved);
    });
    expect(readRecords()[b.projectId]).toBeUndefined();

    cleanup();
    boot(`/p/${b.projectId}`);
    await designReady();
    expect(screen.queryAllByRole("treeitem").filter((item) => item.getAttribute("aria-selected") === "true")).toHaveLength(0);
    expect(readRecords()[a.projectId]!.selection).toEqual([a.rectIds[0]]);
    expect(readRecords()[b.projectId]!.selection ?? []).toEqual([]);
    expect(readRecords()[b.projectId]!.camera).toBeUndefined();
  });

  it("reload on the same URL restores camera and selection", async () => {
    const seeded = await seedProject("Reload", 1);
    boot(`/p/${seeded.projectId}`);
    const view = await designReady();
    fireEvent.click(await screen.findByRole("treeitem", { name: new RegExp(`Prostokąt ${seeded.pages[0]!.name}`) }));
    fireEvent.wheel(view, { deltaX: 40, deltaY: 20 });
    const moved = view.getAttribute("data-camera")!;
    expect(moved).not.toBe("0.0,0.0,1.000");
    await waitFor(() => expect(readRecords()[seeded.projectId]?.camera).toBeDefined());
    await waitFor(() => {
      const camera = readRecords()[seeded.projectId]!.camera as { x: number; y: number; zoom: number };
      expect(`${camera.x.toFixed(1)},${camera.y.toFixed(1)},${camera.zoom.toFixed(3)}`).toBe(moved);
    });

    cleanup();
    boot(window.location.pathname);
    const again = await designReady();
    expect(again.getAttribute("data-camera")).toBe(moved);
    expect(await screen.findByRole("treeitem", { name: new RegExp(`Prostokąt ${seeded.pages[0]!.name}`) }))
      .toHaveAttribute("aria-selected", "true");
  });

  it("stage, page and zoom changes leave the stored document revision and content unchanged", async () => {
    const seeded = await seedProject("Hash");
    const before = await snapshotStored(seeded.projectId);

    const { unmount } = boot(`/p/${seeded.projectId}`);
    const view = await designReady();
    fireEvent.click(screen.getByTitle(seeded.pages[1]!.name));
    await waitFor(() =>
      expect(window.location.pathname).toBe(`/p/${seeded.projectId}/design/${seeded.pages[1]!.id}`));
    fireEvent.wheel(await designReady(), { ctrlKey: true, deltaY: -100, clientX: 50, clientY: 50 });
    fireEvent.keyDown(view, { key: "+" });
    const stages = within(screen.getByRole("navigation", { name: "Etapy pracy" }));
    fireEvent.click(stages.getByRole("link", { name: "Review" }));
    await waitFor(() => expect(window.location.pathname).toBe(`/p/${seeded.projectId}/review`));
    fireEvent.click(stages.getByRole("link", { name: "Plan" }));
    await waitFor(() => expect(window.location.pathname).toBe(`/p/${seeded.projectId}/plan`));
    fireEvent.click(stages.getByRole("link", { name: "Design" }));
    await waitFor(() =>
      expect(window.location.pathname).toBe(`/p/${seeded.projectId}/design/${seeded.pages[1]!.id}`));
    unmount();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });

    expect(await snapshotStored(seeded.projectId)).toEqual(before);
  });

  it("browser Back returns to the previous page, not through the generic URL", async () => {
    const seeded = await seedProject("Wstecz");
    boot(`/p/${seeded.projectId}`);
    await designReady();
    fireEvent.click(screen.getByTitle(seeded.pages[1]!.name));
    await waitFor(() =>
      expect(window.location.pathname).toBe(`/p/${seeded.projectId}/design/${seeded.pages[1]!.id}`));
    act(() => window.history.back());
    await waitFor(() =>
      expect(window.location.pathname).toBe(`/p/${seeded.projectId}/design/${seeded.pages[0]!.id}`));
    act(() => window.history.forward());
    await waitFor(() =>
      expect(window.location.pathname).toBe(`/p/${seeded.projectId}/design/${seeded.pages[1]!.id}`));
  });

  it("unavailable preference storage still opens Design without crashing", async () => {
    const seeded = await seedProject("Bez storage");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    boot(`/p/${seeded.projectId}`);
    await designReady();
    expect(window.location.pathname).toBe(`/p/${seeded.projectId}/design/${seeded.pages[0]!.id}`);
    expect(screen.queryByText(/Coś poszło nie tak/i)).not.toBeInTheDocument();
  });
});
