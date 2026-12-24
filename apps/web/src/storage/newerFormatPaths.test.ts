import { describe, expect, it } from "vitest";
import { createId, toJson, type Document } from "@layouthero/core";
import { createCheckpointRepository, type IndexedDbCheckpointRepository } from "./index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "./__tests__/mockIndexedDb.ts";
import { clearRecoveryCopies, inspectRecovery, recoveryKey, writeRecoveryCopy } from "./recoveryCopy.ts";

// A document that needs a feature this build does not have must reach the "newer format" refusal on
// every load path, with the stored bytes left as they were.

const PROJECT = "proj-newer";
const FUTURE = "layout.future-thing.1";

function makeRepo(env: MockIndexedDbEnvironment): IndexedDbCheckpointRepository {
  return createCheckpointRepository({
    dbName: "layouthero-newer-format",
    tabId: "tab-a",
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
  });
}

/** What a newer build would have stored: declares a feature and carries a field we do not know. */
function futureJson(json: string): string {
  const wire = JSON.parse(json) as {
    manifest: Record<string, unknown> & { pages: { nodes: Record<string, unknown>[] }[] };
  };
  wire.manifest.required_features = [FUTURE];
  for (const page of wire.manifest.pages) for (const node of page.nodes) node.future_thing = { keep: 1 };
  return JSON.stringify(wire);
}

async function seed() {
  const env = new MockIndexedDbEnvironment();
  const repo = makeRepo(env);
  const created = await repo.createProject({
    projectId: PROJECT,
    documentId: "doc-newer",
    title: "Newer",
  });
  if (!created.ok) throw new Error(created.error.message);
  return { env, repo, document: created.value.document, revision: created.value.revision };
}

function data(env: MockIndexedDbEnvironment) {
  return env.databases.get("layouthero-newer-format")!.data;
}

function record(env: MockIndexedDbEnvironment, store: string): Record<string, unknown> {
  return data(env).get(store)!.get(PROJECT) as Record<string, unknown>;
}

function dump(env: MockIndexedDbEnvironment): string {
  return JSON.stringify([...data(env)].map(([name, rows]) => [name, [...rows]]));
}

describe("stored documents from a newer build", () => {
  it("refuses open, recover, rename, duplicate, export and commit without writing", async () => {
    const { env, repo, document, revision } = await seed();
    const row = record(env, "projects");
    row.documentJson = futureJson(row.documentJson as string);
    const before = dump(env);

    const results = [
      await repo.open(PROJECT),
      await repo.recover(PROJECT),
      await repo.renameProject({ projectId: PROJECT, title: "X", expectedRevision: revision }),
      await repo.duplicateProject({ projectId: PROJECT, expectedRevision: revision }),
      await repo.exportBackup({ projectId: PROJECT }),
      await repo.commit({ projectId: PROJECT, expectedRevision: revision, document }),
    ];
    for (const [index, result] of results.entries()) {
      expect([index, result.ok ? "ok" : result.error.code]).toEqual([index, "UNSUPPORTED_NEWER_FORMAT"]);
    }
    expect(dump(env)).toBe(before);
  });

  it("refuses open when only a named point needs a newer build", async () => {
    const { env, repo, document, revision } = await seed();
    const saved = await repo.commit({
      projectId: PROJECT,
      expectedRevision: revision,
      document,
      namedPoints: [
        { id: "p1", name: "v1", revision: document.manifest.revision, document, createdAt: "2026-12-21T00:00:00.000Z" },
      ],
    });
    expect(saved.ok).toBe(true);
    const points = record(env, "history").namedPoints as { documentJson: string }[];
    points[0]!.documentJson = futureJson(points[0]!.documentJson);
    const before = dump(env);

    const opened = await repo.open(PROJECT);
    expect(opened.ok ? "ok" : opened.error.code).toBe("UNSUPPORTED_NEWER_FORMAT");
    expect(dump(env)).toBe(before);
  });

  it("refuses restore from trash and import of a recovery bundle", async () => {
    const { env, repo, revision } = await seed();
    const backup = await repo.exportBackup({ projectId: PROJECT });
    if (!backup.ok) throw new Error(backup.error.message);
    const bundle = JSON.parse(backup.value.json) as { activeSnapshot: { documentJson: string } };
    bundle.activeSnapshot.documentJson = futureJson(bundle.activeSnapshot.documentJson);
    const imported = await repo.importRecovery({
      bundleOrJson: JSON.stringify(bundle),
      mode: "save_as_new",
      newProjectId: createId().value,
      newDocumentId: createId().value,
    });
    expect(imported.ok ? "ok" : imported.error.code).toBe("UNSUPPORTED_NEWER_FORMAT");

    const trashed = await repo.moveProjectToTrash({ projectId: PROJECT, expectedRevision: revision });
    expect(trashed.ok).toBe(true);
    const project = record(env, "trash").project as { documentJson: string };
    project.documentJson = futureJson(project.documentJson);
    const before = dump(env);
    const restored = await repo.restoreProjectFromTrash({ projectId: PROJECT });
    expect(restored.ok ? "ok" : restored.error.code).toBe("UNSUPPORTED_NEWER_FORMAT");
    expect(dump(env)).toBe(before);
  });

  it("keeps a newer recovery copy through inspect and discard", async () => {
    const { document } = await seed();
    const items = new Map<string, string>();
    const storage = {
      get length() {
        return items.size;
      },
      key: (index: number) => [...items.keys()][index] ?? null,
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    };
    const next: Document = structuredClone(document);
    next.manifest.revision += 1;
    writeRecoveryCopy(
      { projectId: PROJECT, document: next, baseRevision: 1, baseDocumentRevision: document.manifest.revision },
      { storage, sessionId: "s1", appVersion: "9" },
    );
    const key = recoveryKey(PROJECT, "s1");
    const copy = JSON.parse(items.get(key)!) as { documentJson: string };
    copy.documentJson = futureJson(toJson(next));
    items.set(key, JSON.stringify(copy));
    const before = items.get(key);

    // Also newer than a later durable revision: age alone must not remove it.
    for (const revision of [1, 5]) {
      expect(inspectRecovery(storage, { projectId: PROJECT, revision, document, history: null }).status).toBe(
        "newer-format",
      );
    }
    clearRecoveryCopies(storage, PROJECT);
    expect(items.get(key)).toBe(before);
  });
});
