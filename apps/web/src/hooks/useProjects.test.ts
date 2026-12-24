import { describe, expect, it, beforeEach, vi } from "vitest";
import {
  createCheckpointRepository,
  type IndexedDbCheckpointRepository,
} from "../storage/index.ts";
import {
  MockIndexedDbEnvironment,
  createMockBroadcastChannelBus,
} from "../storage/__tests__/mockIndexedDb.ts";
import { renderHook, act } from "@testing-library/react";
import { readAiMemory, writeAiMemory } from "../ai/aiMemory.ts";
import { useProjects } from "./useProjects";

function createTestRepository(): IndexedDbCheckpointRepository {
  const idbEnv = new MockIndexedDbEnvironment();
  const bus = createMockBroadcastChannelBus();
  let tick = 0;
  const now = () => new Date(Date.UTC(2026, 11, 17, 12, 0, tick++));
  return createCheckpointRepository({
    dbName: "layouthero-hook-test",
    tabId: "tab-hook",
    indexedDB: idbEnv.factory,
    broadcastChannelFactory: bus,
    now,
  });
}

function renderUseProjects() {
  const repository = createTestRepository();
  return { repository, ...renderHook(() => useProjects({ repository })) };
}

describe("useProjects (M1-07)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts with an empty list and loads projects from the repository", async () => {
    const { repository, result } = renderUseProjects();
    expect(result.current.summaries).toEqual([]);
    expect(result.current.loading).toBe(true);

    await act(async () => {
      await repository.createProject({ title: "Pierwszy projekt" });
      await repository.createProject({ title: "Drugi projekt" });
    });
    await act(async () => {
      await result.current.refresh();
    });

    expect(result.current.summaries).toHaveLength(2);
    expect(result.current.summaries[0].title).toBe("Drugi projekt");
    expect(result.current.summaries[1].title).toBe("Pierwszy projekt");
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("creates a project with a persistent id independent of the title", async () => {
    const { repository, result } = renderUseProjects();
    const id = await act(async () => {
      return await result.current.createProject("Mój projekt");
    });
    expect(typeof id).toBe("string");
    expect(id.length).toBeGreaterThan(0);
    expect(id).not.toBe("Mój projekt");

    const summaries = await act(async () => {
      await result.current.refresh();
      return result.current.summaries;
    });
    expect(summaries).toHaveLength(1);
    expect(summaries[0].projectId).toBe(id);
    expect(summaries[0].title).toBe("Mój projekt");
    expect(result.current.status).toBe("idle");
    expect(result.current.error).toBeNull();
  });

  it("rejects an empty title without calling storage", async () => {
    const { result } = renderUseProjects();
    const id = await act(async () => {
      return await result.current.createProject("   ");
    });
    expect(id).toBeNull();
    expect(result.current.error).toBe("Nieprawidłowe dane projektu.");
  });

  it("survives a new repository instance over the same database (reload)", async () => {
    const idbEnv = new MockIndexedDbEnvironment();
    const bus = createMockBroadcastChannelBus();
    const now = () => new Date("2026-12-17T12:00:00.000Z");
    const repoA = createCheckpointRepository({
      dbName: "layouthero-reload-test",
      tabId: "tab-a",
      indexedDB: idbEnv.factory,
      broadcastChannelFactory: bus,
      now,
    });
    await act(async () => {
      await repoA.createProject({ title: "Przeżyje przeładowanie" });
    });

    const repoB = createCheckpointRepository({
      dbName: "layouthero-reload-test",
      tabId: "tab-b",
      indexedDB: idbEnv.factory,
      broadcastChannelFactory: bus,
      now,
    });
    const { result } = renderHook(() => useProjects({ repository: repoB }));
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.summaries).toHaveLength(1);
    expect(result.current.summaries[0].title).toBe("Przeżyje przeładowanie");
  });

  it("renames a project and refreshes the list", async () => {
    const { repository, result } = renderUseProjects();
    const id = await act(async () => {
      return await result.current.createProject("Stara nazwa");
    });
    const summary = result.current.summaries[0];

    const ok = await act(async () => {
      return await result.current.renameProject(id, summary.revision, "Nowa nazwa");
    });
    expect(ok).toBe(true);
    expect(result.current.summaries[0].title).toBe("Nowa nazwa");
    expect(result.current.error).toBeNull();
  });

  it("renaming reports a revision conflict safely", async () => {
    const { repository, result } = renderUseProjects();
    const id = await act(async () => {
      return await result.current.createProject("Projekt");
    });
    // Commit a conflicting revision externally to simulate another tab.
    const loaded = await act(async () => {
      return await repository.open(id);
    });
    const nextDoc = structuredClone(loaded.value.document);
    nextDoc.manifest.title = "Zmiana z innej karty";
    nextDoc.manifest.revision += 1;
    await act(async () => {
      await repository.commit({ projectId: id, expectedRevision: loaded.value.revision, document: nextDoc });
    });

    const ok = await act(async () => {
      return await result.current.renameProject(id, 1, "Niezgodna nazwa");
    });
    expect(ok).toBe(false);
    expect(result.current.error).toBe(
      "Projekt został zmieniony w innym miejscu. Odśwież listę i spróbuj ponownie.",
    );
  });

  it("updates project settings through the hook and refreshes the list", async () => {
    const { result } = renderUseProjects();
    const id = await act(async () => {
      return await result.current.createProject("Projekt ustawień");
    });
    const updated = await act(async () => {
      return await result.current.updateProjectSettings(id, 1, {
        title: "Projekt po zmianie",
        artworkTheme: "dark",
      });
    });
    expect(updated).not.toBeNull();
    if (!updated) return;
    expect(updated.title).toBe("Projekt po zmianie");
    expect(updated.document.manifest.title).toBe("Projekt po zmianie");
    expect(updated.document.manifest.artwork_theme).toBe("dark");
    expect(updated.revision).toBe(2);
    expect(result.current.summaries[0].title).toBe("Projekt po zmianie");
    expect(result.current.summaries[0].revision).toBe(2);
    expect(result.current.status).toBe("idle");
    expect(result.current.error).toBeNull();
  });

  it("reports a stale revision conflict when updating project settings", async () => {
    const { result } = renderUseProjects();
    const id = await act(async () => {
      return await result.current.createProject("Konflikt ustawień");
    });
    await act(async () => {
      await result.current.updateProjectSettings(id, 1, { artworkTheme: "dark" });
    });
    const stale = await act(async () => {
      return await result.current.updateProjectSettings(id, 1, { title: "Nieaktualna nazwa" });
    });
    expect(stale).toBeNull();
    expect(result.current.error).toBe(
      "Projekt został zmieniony w innym miejscu. Odśwież listę i spróbuj ponownie.",
    );
    expect(result.current.summaries[0].title).toBe("Konflikt ustawień");
  });

  it("forgets the AI memory of a project that is deleted for good, and only of that one (AI20)", async () => {
    const { result } = renderUseProjects();
    const id = await act(async () => await result.current.createProject("Z pamięcią AI"));
    const decision = (project_id: string) => ({ id: `dec-${project_id}`, decision: "d", rationale: "", source: "person", approved_by: "owner-1", approved_at: "", project_revision: 1, status: "accepted" as const, scope: { document_id: "doc", project_id, targets: ["project"] } });
    writeAiMemory({ runs: [], decisions: [decision(id!), decision("inny")] });
    await act(async () => await result.current.moveProjectToTrash(id!, result.current.summaries[0]!.revision));
    expect(readAiMemory().decisions).toHaveLength(2);
    await act(async () => await result.current.deleteTrashedProject(id!, result.current.trash[0]!.trashRevision));
    expect(readAiMemory().decisions.map((entry) => entry.id)).toEqual(["dec-inny"]);
    window.localStorage.clear();
  });

  it("deletes a project only after explicit action", async () => {
    const { repository, result } = renderUseProjects();
    const id = await act(async () => {
      return await result.current.createProject("Do usunięcia");
    });

    const ok = await act(async () => {
      return await result.current.deleteProject(id, result.current.summaries[0].revision);
    });
    expect(ok).toBe(true);
    expect(result.current.summaries).toHaveLength(0);

    const notFound = await act(async () => {
      return await repository.deleteProject({ projectId: id, expectedRevision: 1 });
    });
    expect(notFound.ok).toBe(false);
    expect(notFound.error?.code).toBe("NOT_FOUND");
  });

  it("exports recovery json for an existing project", async () => {
    const { repository, result } = renderUseProjects();
    const id = await act(async () => {
      return await result.current.createProject("Eksportowany projekt");
    });

    const json = await act(async () => {
      return await result.current.exportRecoveryJson(id);
    });
    expect(json).not.toBeNull();
    const bundle = JSON.parse(json!);
    expect(bundle.bundleType).toBe("layouthero-recovery");
    expect(bundle.projectId).toBe(id);
    expect(bundle.activeSnapshot.source).toBe("committed");
  });

  it("duplicates, trashes, restores at an occupied name, and deletes trash via hook actions", async () => {
    const { result } = renderUseProjects();
    const sourceId = await act(async () => {
      return await result.current.createProject("Projekt źródłowy");
    });
    const duplicated = await act(async () => {
      return await result.current.duplicateProject(sourceId, 1, "Projekt źródłowy (kopia)");
    });
    expect(duplicated).not.toBeNull();
    if (!duplicated) return;
    const copyId = duplicated.project.projectId;
    expect(copyId).not.toBe(sourceId);
    expect(result.current.summaries).toHaveLength(2);

    const moved = await act(async () => {
      return await result.current.moveProjectToTrash(copyId, 1);
    });
    expect(moved).toBe(true);
    expect(result.current.summaries.map((item) => item.projectId)).toEqual([sourceId]);
    expect(result.current.trash).toHaveLength(1);
    expect(result.current.trash[0]).toMatchObject({
      projectId: copyId,
      title: "Projekt źródłowy (kopia)",
      trashRevision: 1,
    });

    await act(async () => {
      await result.current.createProject("Projekt źródłowy (kopia)");
    });
    const restored = await act(async () => {
      return await result.current.restoreFromTrash(copyId, 1);
    });
    expect(restored).not.toBeNull();
    if (!restored) return;
    expect(restored.titleAdjusted).toBe(true);
    expect(restored.project.title).toBe("Projekt źródłowy (kopia) (przywrócony)");
    expect(result.current.trash).toEqual([]);
    expect(result.current.summaries).toHaveLength(3);
    expect(result.current.error).toBeNull();

    const movedAgain = await act(async () => {
      return await result.current.moveProjectToTrash(copyId, restored.project.revision);
    });
    expect(movedAgain).toBe(true);
    const trashRevision = result.current.trash[0]?.trashRevision ?? 0;
    const removed = await act(async () => {
      return await result.current.deleteTrashedProject(copyId, trashRevision);
    });
    expect(removed).toBe(true);
    expect(result.current.trash).toEqual([]);
    expect(result.current.summaries).toHaveLength(2);

    const badDuplicate = await act(async () => {
      return await result.current.duplicateProject("nie-taki-id", 1);
    });
    expect(badDuplicate).toBeNull();
    expect(result.current.error).toBe("Projekt nie został znaleziony.");
  });

  it("maps storage errors to user messages", async () => {
    const { result } = renderUseProjects();
    const bad = await act(async () => {
      return await result.current.renameProject("nie-taki-id", 1, "x");
    });
    expect(bad).toBe(false);
    expect(result.current.error).toBe("Projekt nie został znaleziony.");
  });
});
