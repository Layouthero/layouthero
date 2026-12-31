// SAVE-RACE — a change followed at once by a stage switch (or by leaving the project) must be
// written then, not after the autosave debounce, and a failed write must stay visible.
// Driven through the real App and the in-memory IndexedDB. The debounce is raised to 10 min so
// only a flush on navigation can store the change; with 500 ms the debounce would hide the bug.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { DocumentStore } from "@layouthero/core";
import App from "../App.tsx";
import { applyCanvasCommand } from "../canvas/connectCanvas.ts";
import { createRectCommand } from "../canvas/frameCommand.ts";
import { createBlankDocument, createCheckpointRepository } from "../storage/index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "../storage/__tests__/mockIndexedDb.ts";
import { resetPreferencesCacheForTests } from "../preferences.ts";

vi.mock("../storage/types.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../storage/types.ts")>()),
  DEFAULT_AUTOSAVE_DEBOUNCE_MS: 600_000,
  DEFAULT_AUTOSAVE_MAX_WAIT_MS: 600_000,
}));

let env: MockIndexedDbEnvironment;

function repo() {
  return createCheckpointRepository({
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    tabId: `tab-${Math.random().toString(36).slice(2)}`,
  });
}

async function seedProject(title: string) {
  const blank = createBlankDocument({ title });
  if (!blank.ok) throw new Error(blank.error.message);
  const store = new DocumentStore({ document: blank.value });
  const page = store.getDocument().manifest.pages[0]!;
  const rect = createRectCommand({
    document: store.getDocument(),
    pageId: page.id.value,
    name: "Przed",
    geometry: { x: 10, y: 10, width: 80, height: 60 },
  });
  if (!rect.ok) throw new Error(rect.message);
  const applied = applyCanvasCommand(store, rect.batch);
  if (!applied.ok) throw new Error(applied.error.message);
  const repository = repo();
  const created = await repository.createProject({ title, initialDocument: store.getDocument() });
  if (!created.ok) throw new Error(created.error.message);
  await repository.close();
  return { projectId: created.value.projectId, pageId: page.id.value };
}

async function storedNames(projectId: string): Promise<string[]> {
  const repository = repo();
  const opened = await repository.open(projectId);
  if (!opened.ok) throw new Error(opened.error.message);
  const names = opened.value.document.manifest.pages.flatMap((page) => page.nodes.map((node) => node.name));
  await repository.close();
  return names;
}

async function renameLayer(name: string) {
  fireEvent.click(await screen.findByRole("treeitem", { name: /^Przed,/ }));
  fireEvent.change(await screen.findByLabelText("Nazwa", { selector: "input" }), { target: { value: name } });
  await screen.findByRole("treeitem", { name: new RegExp(`^${name},`) });
}

function stageLink(name: string) {
  return within(screen.getByRole("navigation", { name: "Etapy pracy" })).getByRole("link", { name });
}

function beforeUnloadPrevented(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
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

describe("SAVE-RACE — stage switch right after a change", () => {
  it("Design edit -> Review: the change is stored on the switch, not after the debounce", async () => {
    const { projectId, pageId } = await seedProject("Race");
    window.history.pushState({}, "", `/p/${projectId}/design/${pageId}`);
    render(<App />);
    await renameLayer("Po zmianie");
    expect(await storedNames(projectId)).toEqual(["Przed"]);

    fireEvent.click(stageLink("Review"));
    await waitFor(() => expect(window.location.pathname).toBe(`/p/${projectId}/review`));
    await waitFor(async () => expect(await storedNames(projectId)).toEqual(["Po zmianie"]));

    fireEvent.click(stageLink("Design"));
    expect(await screen.findByRole("treeitem", { name: /^Po zmianie,/ })).toBeInTheDocument();
  });

  it("Design undo -> Review: the undone state is stored on the switch", async () => {
    const { projectId, pageId } = await seedProject("Cofnięcie");
    window.history.pushState({}, "", `/p/${projectId}/design/${pageId}`);
    render(<App />);
    await renameLayer("Druga nazwa");
    fireEvent.click(stageLink("Review"));
    await waitFor(async () => expect(await storedNames(projectId)).toEqual(["Druga nazwa"]));
    fireEvent.click(stageLink("Design"));
    const canvas = await screen.findByRole("application", { name: "Płótno projektu" });
    fireEvent.keyDown(canvas, { key: "z", code: "KeyZ", ctrlKey: true });
    await screen.findByRole("treeitem", { name: /^Przed,/ });

    fireEvent.click(stageLink("Review"));
    await waitFor(async () => expect(await storedNames(projectId)).toEqual(["Przed"]));
    fireEvent.click(stageLink("Design"));
    expect(await screen.findByRole("treeitem", { name: /^Przed,/ })).toBeInTheDocument();
  });

  it("a failed write on the switch shows a retry alert on Review and warns on tab close; retry stores it", async () => {
    const { projectId, pageId } = await seedProject("Błąd");
    window.history.pushState({}, "", `/p/${projectId}/design/${pageId}`);
    render(<App />);
    await renameLayer("Nie zapisze się");
    env.failNextPutWithQuota = true;
    fireEvent.click(stageLink("Review"));
    const banner = await screen.findByTestId("save-error-banner");
    expect(banner).toHaveAttribute("role", "alert");
    expect(banner).toHaveTextContent("Zmiany nie zostały zapisane lokalnie");
    expect(beforeUnloadPrevented()).toBe(true);
    expect(await storedNames(projectId)).toEqual(["Przed"]);

    fireEvent.click(within(banner).getByRole("button", { name: "Ponów zapis" }));
    // The alert goes when the write starts again, so the write itself may land a moment later.
    await waitFor(async () => expect(await storedNames(projectId)).toEqual(["Nie zapisze się"]));
    expect(screen.queryByTestId("save-error-banner")).not.toBeInTheDocument();
    await waitFor(() => expect(beforeUnloadPrevented()).toBe(false));
  });

  it("leaving the project with a failing write keeps the work, shows an alert and retry stores it", async () => {
    const { projectId, pageId } = await seedProject("Wyjście");
    window.history.pushState({}, "", `/p/${projectId}/design/${pageId}`);
    render(<App />);
    await renameLayer("Zostaje w pamięci");
    env.failNextPutWithQuota = true;
    fireEvent.click(screen.getByRole("link", { name: /projekty/i, hidden: false }));
    const banner = await screen.findByTestId("unsaved-left-banner");
    expect(banner).toHaveTextContent("Wyjście");
    // The warning listener is a passive effect of the same render; it may land just after the banner.
    await waitFor(() => expect(beforeUnloadPrevented()).toBe(true));
    expect(await storedNames(projectId)).toEqual(["Przed"]);

    fireEvent.click(within(banner).getByRole("button", { name: "Ponów zapis" }));
    await waitFor(() => expect(screen.queryByTestId("unsaved-left-banner")).not.toBeInTheDocument());
    expect(await storedNames(projectId)).toEqual(["Zostaje w pamięci"]);
    await waitFor(() => expect(beforeUnloadPrevented()).toBe(false));
  });

  it("no warning while nothing is pending", async () => {
    const { projectId, pageId } = await seedProject("Czysty");
    window.history.pushState({}, "", `/p/${projectId}/design/${pageId}`);
    render(<App />);
    await screen.findByRole("treeitem", { name: /^Przed,/ });
    expect(beforeUnloadPrevented()).toBe(false);
  });
});
