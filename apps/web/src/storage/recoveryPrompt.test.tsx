// Restore prompt on project open, driven through the real App over the mock IndexedDB:
// a close-time copy newer than the durable revision is offered; "Restore" applies it through the
// normal command + save path, "Discard" and a corrupt copy keep the durable version.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DocumentStore, parseId } from "@layouthero/core";
import App from "../App.tsx";
import { applyCanvasCommand } from "../canvas/connectCanvas.ts";
import { createRectCommand } from "../canvas/frameCommand.ts";
import { createBlankDocument, createCheckpointRepository, type IndexedDbCheckpointRepository } from "./index.ts";
import { RECOVERY_KEY_PREFIX, writeRecoveryCopy } from "./recoveryCopy.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "./__tests__/mockIndexedDb.ts";
import { resetPreferencesCacheForTests } from "../preferences.ts";

let env: MockIndexedDbEnvironment;

function repo(): IndexedDbCheckpointRepository {
  return createCheckpointRepository({
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    tabId: `tab-${Math.random().toString(36).slice(2)}`,
  });
}

async function seed(title: string) {
  const blank = createBlankDocument({ title });
  if (!blank.ok) throw new Error(blank.error.message);
  const repository = repo();
  const created = await repository.createProject({ title, initialDocument: blank.value });
  if (!created.ok) throw new Error(created.error.message);
  await repository.close();
  return created.value;
}

/** The unsaved edit the closed tab never got to save: one rectangle, via the command path. */
function unsavedEdit(durable: Awaited<ReturnType<typeof seed>>) {
  const store = new DocumentStore({ document: durable.document });
  const pageId = durable.document.manifest.pages[0]!.id.value;
  const rect = createRectCommand({
    document: store.getDocument(),
    pageId,
    name: "Warstwa z kopii",
    geometry: { x: 10, y: 10, width: 80, height: 60 },
  });
  if (!rect.ok) throw new Error(rect.message);
  const applied = applyCanvasCommand(store, rect.batch);
  if (!applied.ok) throw new Error(applied.error.message);
  return { pageId, document: store.getDocument() };
}

function plantCopy(durable: Awaited<ReturnType<typeof seed>>, sessionId = "tab-closed") {
  const edit = unsavedEdit(durable);
  writeRecoveryCopy(
    {
      projectId: durable.projectId,
      baseRevision: durable.revision,
      baseDocumentRevision: durable.documentRevision,
      document: edit.document,
      ops: null,
    },
    { storage: window.localStorage, sessionId, appVersion: "test", now: () => new Date("2026-12-21T10:30:00.000Z") },
  );
  return edit;
}

async function stored(projectId: string) {
  const repository = repo();
  const opened = await repository.open(projectId);
  if (!opened.ok) throw new Error(opened.error.message);
  const value = opened.value;
  await repository.close();
  return value;
}

const copyKeys = () =>
  Object.keys(window.localStorage).filter((key) => key.startsWith(RECOVERY_KEY_PREFIX));

function boot(projectId: string, pageId: string) {
  window.history.pushState({}, "", `/p/${projectId}/design/${pageId}`);
  return render(<App />);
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

describe("restore prompt for a close-time recovery copy", () => {
  it("offers the copy with a short summary and nothing is applied before the owner chooses", async () => {
    const durable = await seed("Kopia");
    const edit = plantCopy(durable);
    boot(durable.projectId, edit.pageId);

    expect(await screen.findByTestId("recovery-prompt")).toBeInTheDocument();
    expect(screen.getByText("Znaleziono niezapisane zmiany")).toBeInTheDocument();
    expect(screen.getByTestId("recovery-summary").textContent).toMatch(/Zmienione warstwy: 1\. Kopia z .*2026/);
    expect(screen.getByRole("button", { name: "Przywróć niezapisane zmiany" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Odrzuć" })).toBeInTheDocument();
    const after = await stored(durable.projectId);
    expect(after.revision).toBe(durable.revision);
    expect(copyKeys()).toHaveLength(1);
  });

  it("says that the change is outside the layers when no layer changed", async () => {
    const durable = await seed("Obszar");
    const document = structuredClone(durable.document);
    document.manifest.revision += 1;
    document.tokens.push({ id: parseId("brand"), name: "brand", kind: { kind: "color" }, value: "#ff0000", alias: null } as unknown as (typeof document.tokens)[number]);
    writeRecoveryCopy(
      { projectId: durable.projectId, baseRevision: durable.revision, baseDocumentRevision: durable.documentRevision, document, ops: null },
      { storage: window.localStorage, sessionId: "tab-closed", appVersion: "test", now: () => new Date("2026-12-21T10:30:00.000Z") },
    );
    boot(durable.projectId, document.manifest.pages[0]!.id.value);

    const summary = await screen.findByTestId("recovery-summary");
    expect(summary.textContent).toMatch(/Żadna warstwa na stronie się nie zmieniła\. .*Kopia z .*2026/);
    expect(summary.textContent).not.toContain("Zmienione warstwy");
  });

  it("Restore applies the edit through the normal path: editor shows it and the stored revision advances", async () => {
    const durable = await seed("Przywróć");
    const edit = plantCopy(durable);
    boot(durable.projectId, edit.pageId);

    fireEvent.click(await screen.findByRole("button", { name: "Przywróć niezapisane zmiany" }));
    expect(await screen.findByRole("application", { name: "Płótno projektu" })).toBeInTheDocument();
    expect(await screen.findByRole("treeitem", { name: /Warstwa z kopii/ })).toBeInTheDocument();

    await waitFor(async () => {
      const now = await stored(durable.projectId);
      expect(now.revision).toBeGreaterThan(durable.revision);
      expect(now.document.manifest.pages[0]!.nodes.map((node) => node.name)).toContain("Warstwa z kopii");
    });
    await waitFor(() => expect(copyKeys()).toHaveLength(0));
    expect(screen.queryByTestId("recovery-prompt")).not.toBeInTheDocument();
  });

  it("Discard keeps the durable version, drops the copy and opens the editor", async () => {
    const durable = await seed("Odrzuć");
    const edit = plantCopy(durable);
    boot(durable.projectId, edit.pageId);

    fireEvent.click(await screen.findByRole("button", { name: "Odrzuć" }));
    expect(await screen.findByRole("application", { name: "Płótno projektu" })).toBeInTheDocument();
    expect(screen.queryByRole("treeitem", { name: /Warstwa z kopii/ })).not.toBeInTheDocument();
    expect(copyKeys()).toHaveLength(0);
    const now = await stored(durable.projectId);
    expect(now.revision).toBe(durable.revision);
    expect(now.document.manifest.pages[0]!.nodes).toHaveLength(0);
  });

  it("a corrupt copy shows a clear error and opens the durable version", async () => {
    const durable = await seed("Uszkodzona");
    const edit = plantCopy(durable);
    const key = copyKeys()[0]!;
    const record = JSON.parse(window.localStorage.getItem(key)!);
    window.localStorage.setItem(key, JSON.stringify({ ...record, documentJson: '{"manifest":{}}' }));
    boot(durable.projectId, edit.pageId);

    expect(await screen.findByTestId("recovery-corrupt")).toBeInTheDocument();
    expect(screen.getByText("Nie udało się przywrócić zmian")).toBeInTheDocument();
    expect(screen.queryByTestId("recovery-restore")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Rozumiem" }));
    expect(await screen.findByRole("application", { name: "Płótno projektu" })).toBeInTheDocument();
    expect((await stored(durable.projectId)).revision).toBe(durable.revision);
    expect(copyKeys()).toHaveLength(0);
  });

  it("a copy not newer than the durable revision is dropped without a prompt", async () => {
    const durable = await seed("Stara");
    const edit = plantCopy(durable);
    // Another tab saved since: bump the durable revision past the copy's base.
    const repository = repo();
    const opened = await repository.open(durable.projectId);
    if (!opened.ok) throw new Error(opened.error.message);
    const next = structuredClone(opened.value.document);
    next.manifest.title = "Zapisane gdzie indziej";
    next.manifest.revision += 1;
    const saved = await repository.commit({
      projectId: durable.projectId,
      expectedRevision: opened.value.revision,
      document: next,
    });
    expect(saved.ok).toBe(true);
    await repository.close();

    boot(durable.projectId, edit.pageId);
    expect(await screen.findByRole("application", { name: "Płótno projektu" })).toBeInTheDocument();
    expect(screen.queryByTestId("recovery-prompt")).not.toBeInTheDocument();
    expect(copyKeys()).toHaveLength(0);
  });
});
