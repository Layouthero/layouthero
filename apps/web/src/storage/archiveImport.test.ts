import { describe, expect, it } from "vitest";
import {
  decodeArchiveBytes,
  encodeArchiveBytes,
  packArchive,
  sha256Hex,
  type AssetManifest,
  type Document,
} from "@layouthero/core";
import {
  createCheckpointRepository,
  type IndexedDbCheckpointRepository,
} from "./index.ts";
import {
  MockIndexedDbEnvironment,
  createMockBroadcastChannelBus,
} from "./__tests__/mockIndexedDb.ts";
import {
  instantiateStarterKit,
  starterKitAssetDrafts,
} from "../kits/starterKits.ts";

const PNG_1X1_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function makePngBytes(): Uint8Array {
  return new Uint8Array(Buffer.from(PNG_1X1_BASE64, "base64"));
}

function createRepo(
  env: MockIndexedDbEnvironment,
  tabId: string,
  options: {
    onBeforeCommit?: (ctx: {
      projectId: string;
      nextRevision: number;
      byteLength: number;
      transaction: IDBTransaction;
    }) => void;
  } = {},
): IndexedDbCheckpointRepository {
  let tick = 0;
  return createCheckpointRepository({
    dbName: "layouthero-rs07-archive",
    tabId,
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    now: () => new Date(Date.UTC(2026, 11, 19, 12, 0, tick++)),
    ...(options.onBeforeCommit ? { onBeforeCommit: options.onBeforeCommit } : {}),
  });
}

async function createSourceProject(
  repo: IndexedDbCheckpointRepository,
): Promise<{
  projectId: string;
  revision: number;
  document: Document;
  archiveBytes: Uint8Array;
  manifest: AssetManifest;
  assetBytes: Record<string, Uint8Array>;
}> {
  const document = instantiateStarterKit("kit-saas", "RS07 Roundtrip");
  const created = await repo.createProject({
    projectId: "proj-rs07-source",
    documentId: "doc-rs07-source",
    title: "RS07 Roundtrip",
    initialDocument: document,
    initialAssets: [
      ...starterKitAssetDrafts("kit-saas"),
      { bytes: makePngBytes(), mimeType: "image/png", width: 1, height: 1 },
    ],
  });
  if (!created.ok) throw new Error(created.error.message);
  const opened = await repo.open(created.value.projectId);
  if (!opened.ok) throw new Error(opened.error.message);
  const listed = await repo.listProjectAssets(created.value.projectId);
  if (!listed.ok) throw new Error(listed.error.message);

  const assetBytes: Record<string, Uint8Array> = {};
  const manifest: AssetManifest = { assets: {} };
  for (const asset of listed.value.assets) {
    assetBytes[asset.sha256] = asset.bytes;
    manifest.assets[asset.sha256] = {
      sha256: asset.sha256,
      mime_type: asset.mimeType,
      byte_size: asset.byteSize,
      dimensions: { width: asset.width ?? 0, height: asset.height ?? 0 },
      license: asset.license ?? undefined,
      source: asset.source ?? undefined,
    };
  }
  const packed = await packArchive({
    document: opened.value.document,
    assets: assetBytes,
    manifest,
  });
  if (!packed.ok || !packed.bytes || !packed.archive) {
    throw new Error(packed.errors.join("; "));
  }
  return {
    projectId: created.value.projectId,
    revision: created.value.revision,
    document: opened.value.document,
    archiveBytes: packed.bytes,
    manifest: packed.archive.manifest,
    assetBytes,
  };
}

describe("RS07 full .lhproj export, clear and atomic import", () => {
  it("exports a versioned manifest, clears local data and reimports matching content, references and hashes", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env, "tab-rs07");
    const source = await createSourceProject(repo);

    expect(source.manifest.archive_version).toBe(1);
    expect(source.manifest.format_version).toBe(1);
    expect(source.manifest.document).toMatchObject({
      entry: "document.json",
      title: "RS07 Roundtrip",
      project_id: "proj-rs07-source",
      document_id: "doc-rs07-source",
      revision: 1,
    });
    expect(source.manifest.document?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(source.manifest.tokens?.count).toBe(source.document.tokens.length);
    expect(source.manifest.dependencies?.components).toContain("comp-saas-btn");
    for (const assetSha of source.manifest.dependencies?.assets ?? []) {
      expect(assetSha in source.assetBytes).toBe(true);
    }
    expect(source.manifest.dependencies?.assets.length).toBe(1);
    expect(Object.keys(source.assetBytes)).toHaveLength(2);
    expect(source.manifest.dependencies?.sha256).toMatch(/^[0-9a-f]{64}$/);

    const deleted = await repo.deleteProject({
      projectId: source.projectId,
      expectedRevision: source.revision,
    });
    expect(deleted.ok).toBe(true);
    const empty = await repo.listProjects();
    expect(empty.ok).toBe(true);
    if (empty.ok) expect(empty.value).toEqual([]);
    const missing = await repo.open(source.projectId);
    expect(missing.ok).toBe(false);

    const imported = await repo.importProjectArchive({
      bytes: source.archiveBytes,
      newProjectId: "proj-rs07-import",
      newDocumentId: "doc-rs07-import",
    });
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.value.projectId).toBe("proj-rs07-import");
    expect(imported.value.documentId).toBe("doc-rs07-import");
    expect(imported.value.title).toBe("RS07 Roundtrip");
    expect(imported.value.revision).toBe(1);
    expect(imported.value.documentRevision).toBe(source.document.manifest.revision);

    const expectedDocument = structuredClone(source.document);
    expectedDocument.manifest.project_id = imported.value.document.manifest.project_id;
    expectedDocument.manifest.document_id = imported.value.document.manifest.document_id;
    expect(imported.value.document).toEqual(expectedDocument);
    expect(imported.value.document.manifest.pages[0]!.nodes.map((n) => n.id.value)).toEqual(
      source.document.manifest.pages[0]!.nodes.map((n) => n.id.value),
    );
    expect(imported.value.document.tokens.map((t) => t.id.value)).toEqual(
      source.document.tokens.map((t) => t.id.value),
    );
    expect(imported.value.document.components.map((c) => c.id.value)).toEqual(
      source.document.components.map((c) => c.id.value),
    );

    const referencedAssets = new Set(
      imported.value.document.manifest.pages
        .flatMap((page) => page.nodes)
        .map((node) => node.asset_ref)
        .filter((ref): ref is string => Boolean(ref)),
    );
    const importedAssets = await repo.listProjectAssets(imported.value.projectId);
    expect(importedAssets.ok).toBe(true);
    if (!importedAssets.ok) return;
    expect(importedAssets.value.rejected).toEqual([]);
    expect(new Set(importedAssets.value.assets.map((a) => a.sha256))).toEqual(
      new Set(Object.keys(source.assetBytes)),
    );
    for (const ref of referencedAssets) {
      expect(importedAssets.value.assets.some((a) => a.sha256 === ref)).toBe(true);
    }
    for (const asset of importedAssets.value.assets) {
      expect(asset.bytes).toEqual(source.assetBytes[asset.sha256]);
      expect(await sha256Hex(asset.bytes)).toBe(asset.sha256);
    }

    const reloadedRepo = createRepo(env, "tab-rs07-reload");
    const reopened = await reloadedRepo.open(imported.value.projectId);
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(reopened.value.document).toEqual(imported.value.document);
    const reloadedAssets = await reloadedRepo.listProjectAssets(imported.value.projectId);
    expect(reloadedAssets.ok).toBe(true);
    if (reloadedAssets.ok) {
      expect(reloadedAssets.value.assets).toHaveLength(
        Object.keys(source.assetBytes).length,
      );
    }
  });

  it("rejects incomplete, tampered or truncated packages before creating any project entry", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env, "tab-rs07-negative");
    const source = await createSourceProject(repo);
    await repo.deleteProject({
      projectId: source.projectId,
      expectedRevision: source.revision,
    });

    const decoded = decodeArchiveBytes(source.archiveBytes);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;

    const missingAssetEntries = decoded.entries.filter(
      (entry) => !entry.name.startsWith("assets/"),
    );
    const missingAssetBytes = encodeArchiveBytes(missingAssetEntries);
    const missingAssetImport = await repo.importProjectArchive({ bytes: missingAssetBytes });
    expect(missingAssetImport.ok).toBe(false);
    if (!missingAssetImport.ok) {
      expect(missingAssetImport.error.code).toBe("VALIDATION");
      expect(missingAssetImport.error.message).toMatch(/missing asset|Invalid \.lhproj archive/i);
    }

    const missingManifestBytes = encodeArchiveBytes(
      decoded.entries.filter((entry) => entry.name !== "manifest.json"),
    );
    const missingManifestImport = await repo.importProjectArchive({
      bytes: missingManifestBytes,
    });
    expect(missingManifestImport.ok).toBe(false);

    const truncatedImport = await repo.importProjectArchive({
      bytes: source.archiveBytes.slice(0, source.archiveBytes.length - 7),
    });
    expect(truncatedImport.ok).toBe(false);

    const projects = await repo.listProjects();
    expect(projects.ok).toBe(true);
    if (projects.ok) expect(projects.value).toEqual([]);
    const trash = await repo.listTrash();
    expect(trash.ok).toBe(true);
    if (trash.ok) expect(trash.value).toEqual([]);
  });

  it("rejects a valid archive whose document references an asset absent from the package", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env, "tab-rs07-missing-ref");
    const source = await createSourceProject(repo);
    await repo.deleteProject({
      projectId: source.projectId,
      expectedRevision: source.revision,
    });

    const decoded = decodeArchiveBytes(source.archiveBytes);
    if (!decoded.ok) throw new Error(decoded.errors.join("; "));
    const manifestEntry = decoded.entries.find((entry) => entry.name === "manifest.json")!;
    const manifest = JSON.parse(new TextDecoder().decode(manifestEntry.data)) as AssetManifest;
    const firstAsset = manifest.dependencies!.assets[0]!;
    delete manifest.assets[firstAsset];
    const patchedEntries = decoded.entries
      .filter((entry) => entry.name !== `assets/${firstAsset}`)
      .map((entry) =>
        entry.name === "manifest.json"
          ? {
              name: entry.name,
              data: new TextEncoder().encode(JSON.stringify(manifest, null, 2)),
            }
          : entry,
      );
    const result = await repo.importProjectArchive({
      bytes: encodeArchiveBytes(patchedEntries),
    });
    expect(result.ok).toBe(false);
    const projects = await repo.listProjects();
    expect(projects.ok).toBe(true);
    if (projects.ok) expect(projects.value).toEqual([]);
  });
});

describe("RS10 atomic .lhproj import", () => {
  it("imports the same package twice as separate projects and keeps both projects' assets intact", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env, "tab-rs10-double");
    const source = await createSourceProject(repo);
    await repo.deleteProject({
      projectId: source.projectId,
      expectedRevision: source.revision,
    });

    const first = await repo.importProjectArchive({ bytes: source.archiveBytes });
    const second = await repo.importProjectArchive({ bytes: source.archiveBytes });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.value.projectId).not.toBe(second.value.projectId);
    expect(first.value.documentId).not.toBe(second.value.documentId);

    for (const imported of [first.value, second.value]) {
      expect(imported.document.manifest.pages[0]!.nodes.length).toBeGreaterThan(0);
      const assets = await repo.listProjectAssets(imported.projectId);
      expect(assets.ok).toBe(true);
      if (!assets.ok) return;
      expect(assets.value.rejected).toEqual([]);
      expect(assets.value.assets).toHaveLength(Object.keys(source.assetBytes).length);
      for (const asset of assets.value.assets) {
        expect(asset.projectId).toBe(imported.projectId);
        expect(asset.bytes).toEqual(source.assetBytes[asset.sha256]);
        expect(await sha256Hex(asset.bytes)).toBe(asset.sha256);
      }
    }

    const listed = await repo.listProjects();
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value.map((item) => item.projectId).sort()).toEqual(
        [first.value.projectId, second.value.projectId].sort(),
      );
    }

    const deletedFirst = await repo.deleteProject({
      projectId: first.value.projectId,
      expectedRevision: first.value.revision,
    });
    expect(deletedFirst.ok).toBe(true);
    const firstAssetsAfterDelete = await repo.listProjectAssets(first.value.projectId);
    expect(firstAssetsAfterDelete.ok).toBe(true);
    if (firstAssetsAfterDelete.ok) expect(firstAssetsAfterDelete.value.assets).toEqual([]);
    const secondStillOpen = await repo.open(second.value.projectId);
    expect(secondStillOpen.ok).toBe(true);
    const secondAssets = await repo.listProjectAssets(second.value.projectId);
    expect(secondAssets.ok).toBe(true);
    if (secondAssets.ok) {
      expect(secondAssets.value.assets).toHaveLength(Object.keys(source.assetBytes).length);
      for (const asset of secondAssets.value.assets) {
        expect(asset.bytes).toEqual(source.assetBytes[asset.sha256]);
      }
    }
  });

  it("rolls back project and asset writes when the transaction aborts after the last asset", async () => {
    const env = new MockIndexedDbEnvironment();
    let abortArmed = false;
    const repo = createRepo(env, "tab-rs10-abort", {
      onBeforeCommit: ({ transaction }) => {
        if (abortArmed) {
          abortArmed = false;
          transaction.abort();
        }
      },
    });
    const source = await createSourceProject(repo);
    await repo.deleteProject({
      projectId: source.projectId,
      expectedRevision: source.revision,
    });

    abortArmed = true;
    const failed = await repo.importProjectArchive({
      bytes: source.archiveBytes,
      newProjectId: "proj-rs10-abort",
      newDocumentId: "doc-rs10-abort",
    });
    expect(abortArmed).toBe(false);
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(["TRANSACTION_ABORTED", "IO_FAILURE"]).toContain(failed.error.code);
    }

    const projects = await repo.listProjects();
    expect(projects.ok).toBe(true);
    if (projects.ok) expect(projects.value).toEqual([]);
    const trash = await repo.listTrash();
    expect(trash.ok).toBe(true);
    if (trash.ok) expect(trash.value).toEqual([]);
    const assets = await repo.listProjectAssets("proj-rs10-abort");
    expect(assets.ok).toBe(true);
    if (assets.ok) {
      expect(assets.value.assets).toEqual([]);
      expect(assets.value.rejected).toEqual([]);
    }
    const openFailed = await repo.open("proj-rs10-abort");
    expect(openFailed.ok).toBe(false);
  });
});

it("imports and reopens a GIF asset with its original bytes", async () => {
  const { solidGif } = await import("../test/gifFixture.ts");
  const { documentOf, layer } = await import("../test/realDoc.ts");
  const bytes = solidGif(180, 140, [50, 50]);
  const sha256 = await sha256Hex(bytes);
  const document = documentOf("Moving project", [[
    layer("frame", "Home", [0, 0, 420, 500]),
    layer("image", "Picture", [30, 30, 180, 140], {
      asset_ref: sha256, inside: "Home",
      surface: { corners: { radii: [28, 28, 28, 28], smooth: 0, proportion_lock: true } },
    }),
  ]]);
  document.animated_pictures = [sha256];
  const packed = await packArchive({
    document,
    assets: { [sha256]: bytes },
    manifest: { assets: { [sha256]: { sha256, mime_type: "image/gif", byte_size: bytes.length, dimensions: { width: 180, height: 140 } } } },
  });
  expect(packed.ok, packed.errors.join("; ")).toBe(true);
  const repo = createRepo(new MockIndexedDbEnvironment(), "gif");
  const loaded = await repo.importProjectArchive({ bytes: packed.bytes! });
  expect(loaded.ok, loaded.ok ? "" : loaded.error.message).toBe(true);
  if (!loaded.ok) return;
  expect(loaded.value.document.animated_pictures).toEqual([sha256]);
  const assets = await repo.listProjectAssets(loaded.value.projectId);
  expect(assets.ok, assets.ok ? "" : assets.error.message).toBe(true);
  if (assets.ok) expect(assets.value.assets).toMatchObject([{ mimeType: "image/gif", bytes }]);
  await repo.close();
});
