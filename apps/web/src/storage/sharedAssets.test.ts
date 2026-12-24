import { describe, expect, it } from "vitest";
import { DocumentStore, sha256Hex, type Node } from "@layouthero/core";
import {
  createCheckpointRepository,
  type IndexedDbCheckpointRepository,
} from "./index.ts";
import {
  MockIndexedDbEnvironment,
  createMockBroadcastChannelBus,
} from "./__tests__/mockIndexedDb.ts";

const DB_NAME = "layouthero-rs11-shared-assets";
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#222222"/></svg>';

function svgBytes(): Uint8Array {
  return new TextEncoder().encode(SVG);
}

function createRepo(
  env: MockIndexedDbEnvironment,
  tabId: string,
  options: {
    maxCheckpointsPerProject?: number;
    onBeforeAssetReferenceReviewCommit?: (context: { transaction: IDBTransaction }) => void;
  } = {},
): IndexedDbCheckpointRepository {
  let tick = 0;
  return createCheckpointRepository({
    dbName: DB_NAME,
    tabId,
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    now: () => new Date(Date.UTC(2026, 11, 19, 12, 0, tick++)),
    ...(options.maxCheckpointsPerProject !== undefined
      ? { maxCheckpointsPerProject: options.maxCheckpointsPerProject }
      : {}),
    ...(options.onBeforeAssetReferenceReviewCommit
      ? { onBeforeAssetReferenceReviewCommit: options.onBeforeAssetReferenceReviewCommit }
      : {}),
  });
}

function draft() {
  return { bytes: svgBytes(), mimeType: "image/svg+xml", width: 8, height: 8 };
}

function makeImageNode(id: string, assetRef: string): Node {
  return {
    id: { value: id },
    kind: "image",
    name: "Shared image",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 8, height: 8, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: assetRef,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

describe("RS11 shared asset references", () => {
  it("tracks usage across projects, trash and restore, and removes the blob only after the last reference", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env, "tab-rs11");
    const sha = await sha256Hex(svgBytes());

    const first = await repo.createProject({
      projectId: "proj-rs11-first",
      documentId: "doc-rs11-first",
      title: "First",
      initialAssets: [draft()],
    });
    const second = await repo.createProject({
      projectId: "proj-rs11-second",
      documentId: "doc-rs11-second",
      title: "Second",
      initialAssets: [draft()],
    });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;

    // Two projects share one content-addressed shared blob (single raw blob key).
    expect(env.readRawStoreKeys(DB_NAME, "assetBlobs")).toEqual([sha]);
    const sharedAfterCreate = await repo.listSharedAssets();
    expect(sharedAfterCreate.ok).toBe(true);
    if (!sharedAfterCreate.ok) return;
    expect(sharedAfterCreate.value).toHaveLength(1);
    const initialSummary = sharedAfterCreate.value[0]!;
    expect(initialSummary.sha256).toBe(sha);
    expect(initialSummary.blobPresent).toBe(true);
    expect(initialSummary.byteSize).toBe(svgBytes().byteLength);
    expect(initialSummary.references).toMatchObject({
      projectCount: 2,
      trashCount: 0,
      projects: ["proj-rs11-first", "proj-rs11-second"],
      trash: [],
    });
    expect(initialSummary.references?.totalCount).toBe(2);

    // Delete the first of two files sharing the image: it goes to trash.
    const trashed = await repo.moveProjectToTrash({
      projectId: "proj-rs11-first",
      expectedRevision: first.value.revision,
    });
    expect(trashed.ok).toBe(true);
    const afterTrash = await repo.listSharedAssets();
    expect(afterTrash.ok).toBe(true);
    if (!afterTrash.ok) return;
    expect(afterTrash.value).toHaveLength(1);
    expect(afterTrash.value[0]!.blobPresent).toBe(true);
    expect(afterTrash.value[0]!.references).toMatchObject({
      projectCount: 1,
      trashCount: 1,
      projects: ["proj-rs11-second"],
      trash: ["proj-rs11-first"],
    });
    // The second project keeps its bytes and the trash entry can still restore.
    const secondAssets = await repo.listProjectAssets("proj-rs11-second");
    expect(secondAssets.ok).toBe(true);
    if (secondAssets.ok) {
      expect(secondAssets.value.assets).toHaveLength(1);
      expect(Array.from(secondAssets.value.assets[0]!.bytes)).toEqual(Array.from(svgBytes()));
      expect(await sha256Hex(secondAssets.value.assets[0]!.bytes)).toBe(sha);
    }
    const restored = await repo.restoreProjectFromTrash({ projectId: "proj-rs11-first" });
    expect(restored.ok).toBe(true);
    const restoredAssets = await repo.listProjectAssets("proj-rs11-first");
    expect(restoredAssets.ok).toBe(true);
    if (restoredAssets.ok) {
      expect(restoredAssets.value.assets).toHaveLength(1);
      expect(await sha256Hex(restoredAssets.value.assets[0]!.bytes)).toBe(sha);
    }

    // Trash again and delete permanently: the second project still keeps the shared blob.
    const trashedAgain = await repo.moveProjectToTrash({
      projectId: "proj-rs11-first",
      expectedRevision: restored.ok ? restored.value.project.revision : first.value.revision,
    });
    expect(trashedAgain.ok).toBe(true);
    const permanent = await repo.deleteTrashedProject({
      projectId: "proj-rs11-first",
      expectedTrashRevision: 1,
    });
    expect(permanent.ok).toBe(true);
    const afterTrashDelete = await repo.listSharedAssets();
    expect(afterTrashDelete.ok).toBe(true);
    if (!afterTrashDelete.ok) return;
    expect(afterTrashDelete.value).toHaveLength(1);
    expect(afterTrashDelete.value[0]!.blobPresent).toBe(true);
    expect(afterTrashDelete.value[0]!.references).toMatchObject({
      projectCount: 1,
      trashCount: 0,
      projects: ["proj-rs11-second"],
      trash: [],
    });

    // Removing the last project removes the unreferenced shared blob and counter.
    const deletedSecond = await repo.deleteProject({
      projectId: "proj-rs11-second",
      expectedRevision: second.value.revision,
    });
    expect(deletedSecond.ok).toBe(true);
    const afterAllDeleted = await repo.listSharedAssets();
    expect(afterAllDeleted.ok).toBe(true);
    if (afterAllDeleted.ok) expect(afterAllDeleted.value).toEqual([]);
    expect(env.readRawStoreKeys(DB_NAME, "assetBlobs")).toEqual([]);
    expect(env.readRawStoreKeys(DB_NAME, "assetRefs")).toEqual([]);
  });

  it("keeps a blob while a retained revision references it and releases it when revisions are gone", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env, "tab-rs11-revisions", { maxCheckpointsPerProject: 2 });
    const sha = await sha256Hex(svgBytes());
    const created = await repo.createProject({
      projectId: "proj-rs11-rev",
      documentId: "doc-rs11-rev",
      title: "Revisions",
      initialAssets: [draft()],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const store = new DocumentStore({ document: created.value.document });
    const withAsset = store.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "CreateNode", node: makeImageNode("node-rs11-image", sha) }],
    });
    expect(withAsset.ok).toBe(true);
    const docWithAsset = store.getDocument();
    const savedWithAsset = await repo.commit({
      projectId: "proj-rs11-rev",
      expectedRevision: 1,
      document: docWithAsset,
    });
    expect(savedWithAsset.ok).toBe(true);
    if (!savedWithAsset.ok) return;

    // Commit a document without the image node, preserving the old document in a named point.
    const updated = store.applyBatch({
      expected_revision: docWithAsset.manifest.revision,
      operations: [{ kind: "UpdateNode", id: { value: "node-rs11-image" }, patch: { asset_ref: null } }],
    });
    expect(updated.ok).toBe(true);
    const docWithoutAsset = store.getDocument();
    const namedPoint = {
      id: "point-rs11-image",
      name: "With image",
      revision: docWithAsset.manifest.revision,
      document: structuredClone(docWithAsset),
      createdAt: "2026-12-19T12:00:00.000Z",
    };
    const savedWithout = await repo.commit({
      projectId: "proj-rs11-rev",
      expectedRevision: savedWithAsset.value.revision,
      document: docWithoutAsset,
      namedPoints: [namedPoint],
    });
    expect(savedWithout.ok).toBe(true);
    if (!savedWithout.ok) return;

    // Remove the project-owned asset record; only the named point/history revision references it.
    const deletedAsset = await repo.deleteProjectAsset({
      projectId: "proj-rs11-rev",
      sha256: sha,
      expectedRevision: savedWithout.value.revision,
    });
    expect(deletedAsset.ok).toBe(true);
    const afterAssetDelete = await repo.listSharedAssets();
    expect(afterAssetDelete.ok).toBe(true);
    if (!afterAssetDelete.ok) return;
    expect(afterAssetDelete.value).toHaveLength(1);
    expect(afterAssetDelete.value[0]!.blobPresent).toBe(true);
    expect(afterAssetDelete.value[0]!.references?.projectCount).toBe(0);
    expect(afterAssetDelete.value[0]!.references?.revisionCount).toBeGreaterThanOrEqual(2);

    // Final commit without the named point and with maxCheckpoints=1 drops all preserved
    // revisions that referenced the asset; the unreferenced blob is removed.
    const finalDoc = structuredClone(docWithoutAsset);
    finalDoc.manifest.revision = docWithoutAsset.manifest.revision + 1;
    finalDoc.manifest.updated_at = "2026-12-19T12:01:00.000Z";
    const cleared = await repo.commit({
      projectId: "proj-rs11-rev",
      expectedRevision: savedWithout.value.revision,
      document: finalDoc,
      namedPoints: [],
    });
    expect(cleared.ok).toBe(true);
    const afterClear = await repo.listSharedAssets();
    expect(afterClear.ok).toBe(true);
    if (afterClear.ok) expect(afterClear.value).toEqual([]);
    expect(env.readRawStoreKeys(DB_NAME, "assetBlobs")).toEqual([]);
  });

  it("interrupted reference review removes nothing and keeps every raw record", async () => {
    const env = new MockIndexedDbEnvironment();
    let abortArmed = false;
    let reviewHookCalls = 0;
    const repo = createRepo(env, "tab-rs11-abort", {
      onBeforeAssetReferenceReviewCommit: ({ transaction }) => {
        reviewHookCalls += 1;
        if (abortArmed) {
          abortArmed = false;
          transaction.abort();
        }
      },
    });
    const sha = await sha256Hex(svgBytes());
    const created = await repo.createProject({
      projectId: "proj-rs11-abort",
      documentId: "doc-rs11-abort",
      title: "Abort review",
      initialAssets: [draft()],
    });
    expect(created.ok).toBe(true);

    // Seed an orphan shared blob and a stale reference counter directly.
    const orphanSha = "ab".repeat(32);
    const orphanBytes = new Uint8Array([1, 2, 3, 4]);
    env.corruptRawRecord(DB_NAME, "assetBlobs", orphanSha, {
      schemaVersion: 1,
      sha256: orphanSha,
      mimeType: "image/png",
      byteSize: orphanBytes.byteLength,
      width: 1,
      height: 1,
      bytes: orphanBytes,
      createdAt: "2026-12-19T10:00:00.000Z",
      updatedAt: "2026-12-19T10:00:00.000Z",
    });
    env.corruptRawRecord(DB_NAME, "assetRefs", orphanSha, {
      schemaVersion: 1,
      sha256: orphanSha,
      projectCount: 1,
      trashCount: 0,
      revisionCount: 0,
      totalCount: 1,
      projects: ["proj-rs11-gone"],
      trash: [],
      revisions: [],
      updatedAt: "2026-12-19T10:00:00.000Z",
    });
    const snapshot = {
      assetBlobs: env
        .readRawStoreKeys(DB_NAME, "assetBlobs")
        .sort()
        .map((key) => [key, env.readRawRecord(DB_NAME, "assetBlobs", key)]),
      assetRefs: env
        .readRawStoreKeys(DB_NAME, "assetRefs")
        .sort()
        .map((key) => [key, env.readRawRecord(DB_NAME, "assetRefs", key)]),
      projects: env
        .readRawStoreKeys(DB_NAME, "projects")
        .sort()
        .map((key) => [key, env.readRawRecord(DB_NAME, "projects", key)]),
      assets: env
        .readRawStoreKeys(DB_NAME, "assets")
        .sort()
        .map((key) => [key, env.readRawRecord(DB_NAME, "assets", key)]),
    };
    expect(env.readRawStoreKeys(DB_NAME, "assetBlobs")).toContain(orphanSha);
    expect(env.readRawStoreKeys(DB_NAME, "assetBlobs")).toContain(sha);

    abortArmed = true;
    const aborted = await repo.reviewAssetReferences();
    expect(aborted.ok).toBe(false);
    if (!aborted.ok) {
      expect(["TRANSACTION_ABORTED", "IO_FAILURE"]).toContain(aborted.error.code);
    }
    expect(abortArmed).toBe(false);
    expect(reviewHookCalls).toBe(1);
    // Interrupted review changed nothing: orphan blob and stale counter are still present.
    expect(env.readRawStoreKeys(DB_NAME, "assetBlobs").sort()).toEqual(
      snapshot.assetBlobs.map(([key]) => key),
    );
    expect(
      snapshot.assetBlobs.map(([key]) => [
        key,
        env.readRawRecord(DB_NAME, "assetBlobs", key as string),
      ]),
    ).toEqual(snapshot.assetBlobs);
    expect(
      snapshot.assetRefs.map(([key]) => [
        key,
        env.readRawRecord(DB_NAME, "assetRefs", key as string),
      ]),
    ).toEqual(snapshot.assetRefs);
    expect(
      snapshot.projects.map(([key]) => [
        key,
        env.readRawRecord(DB_NAME, "projects", key as string),
      ]),
    ).toEqual(snapshot.projects);
    expect(
      snapshot.assets.map(([key]) => [
        key,
        env.readRawRecord(DB_NAME, "assets", key as string),
      ]),
    ).toEqual(snapshot.assets);

    const reviewed = await repo.reviewAssetReferences();
    expect(reviewed.ok).toBe(true);
    if (!reviewed.ok) return;
    expect(reviewed.value.removedBlobs).toEqual([orphanSha]);
    expect(reviewed.value.keptBlobs).toContain(sha);
    expect(env.readRawStoreKeys(DB_NAME, "assetBlobs")).toEqual([sha]);
    expect(env.readRawStoreKeys(DB_NAME, "assetRefs")).toEqual([sha]);
    expect(reviewHookCalls).toBe(2);
  });
});
