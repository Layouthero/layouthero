import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { toJson, unpackArchiveBytes, type Document } from "@layouthero/core";
import {
  createCheckpointRepository,
  type IndexedDbCheckpointRepository,
} from "./index.ts";
import {
  MockIndexedDbEnvironment,
  createMockBroadcastChannelBus,
} from "./__tests__/mockIndexedDb.ts";

const fixturesDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../packages/core/src/__fixtures__",
);

function readFixture(name: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(fixturesDir, name)));
}

function sha256Bytes(bytes: Uint8Array): string {
  return crypto.createHash("sha256").update(Buffer.from(bytes)).digest("hex");
}

function normalizedContent(document: Document): string {
  const copy = structuredClone(document);
  copy.manifest.project_id = { value: "project-id-placeholder" };
  copy.manifest.document_id = { value: "document-id-placeholder" };
  return toJson(copy);
}

function createRepo(
  env: MockIndexedDbEnvironment,
  tabId: string,
): IndexedDbCheckpointRepository {
  let tick = 0;
  return createCheckpointRepository({
    dbName: "layouthero-rs08-archive-migrations",
    tabId,
    indexedDB: env.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
    now: () => new Date(Date.UTC(2026, 11, 19, 12, 0, tick++)),
  });
}

describe("RS08 .lhproj format migrations in storage", () => {
  it("imports the oldest fixture, keeps assets, and repeated imports keep identical content", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env, "tab-rs08");
    const oldest = readFixture("archive-v0-doc-v0.lhproj");
    const current = readFixture("archive-v1-doc-v1.lhproj");
    const coreOldest = await unpackArchiveBytes(oldest);
    const coreCurrent = await unpackArchiveBytes(current);
    expect(coreOldest.ok && coreCurrent.ok).toBe(true);
    if (!coreOldest.ok || !coreCurrent.ok) return;
    const expectedCanonical = normalizedContent(coreOldest.archive!.document as Document);
    expect(normalizedContent(coreCurrent.archive!.document as Document)).toBe(expectedCanonical);

    const first = await repo.importProjectArchive({
      bytes: oldest,
      newProjectId: "proj-rs08-first",
      newDocumentId: "doc-rs08-first",
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.document.manifest.format_version).toBe(1);
    expect(first.value.document.manifest.revision).toBe(2);
    expect(normalizedContent(first.value.document)).toBe(expectedCanonical);
    expect(first.value.archiveMigrations).toEqual([
      "archive:verify-v0",
      "document:0->1",
      "archive:0->1",
    ]);

    const firstAssets = await repo.listProjectAssets(first.value.projectId);
    expect(firstAssets.ok).toBe(true);
    if (!firstAssets.ok) return;
    expect(firstAssets.value.rejected).toEqual([]);
    expect(firstAssets.value.assets).toHaveLength(1);
    const expectedAssets = coreOldest.archive!.assets;
    for (const asset of firstAssets.value.assets) {
      expect(asset.bytes).toEqual(expectedAssets[asset.sha256]);
    }

    const second = await repo.importProjectArchive({
      bytes: oldest,
      newProjectId: "proj-rs08-second",
      newDocumentId: "doc-rs08-second",
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.projectId).not.toBe(first.value.projectId);
    expect(normalizedContent(second.value.document)).toBe(expectedCanonical);

    const third = await repo.importProjectArchive({
      bytes: current,
      newProjectId: "proj-rs08-current",
      newDocumentId: "doc-rs08-current",
    });
    expect(third.ok).toBe(true);
    if (!third.ok) return;
    expect(third.value.archiveMigrations).toEqual([]);
    expect(normalizedContent(third.value.document)).toBe(expectedCanonical);

    const listed = await repo.listProjects();
    expect(listed.ok).toBe(true);
    if (listed.ok) expect(listed.value).toHaveLength(3);

    const reloaded = createRepo(env, "tab-rs08-reload");
    const reopened = await reloaded.open(first.value.projectId);
    expect(reopened.ok).toBe(true);
    if (reopened.ok) expect(normalizedContent(reopened.value.document)).toBe(expectedCanonical);
    const reopenedAssets = await reloaded.listProjectAssets(first.value.projectId);
    expect(reopenedAssets.ok).toBe(true);
    if (reopenedAssets.ok) {
      expect(reopenedAssets.value.assets).toHaveLength(1);
      for (const asset of reopenedAssets.value.assets) {
        expect(asset.bytes).toEqual(expectedAssets[asset.sha256]);
      }
    }
  });

  it("interruption at every migration step leaves storage empty and original bytes unchanged", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env, "tab-rs08-interrupt");
    const original = readFixture("archive-v0-doc-v0.lhproj");
    const snapshot = Buffer.from(original);
    const originalDigest = sha256Bytes(original);
    const steps = ["archive:verify-v0", "document:0->1", "archive:0->1"];
    const rows: Array<{ hook: string; index: number; step: string; errorCode: string }> = [];

    for (const hook of ["before", "after"] as const) {
      for (let index = 0; index < steps.length; index += 1) {
        const bytes = original.slice();
        const result = await repo.importProjectArchive({
          bytes,
          newProjectId: `proj-rs08-abort-${hook}-${index}`,
          newDocumentId: `doc-rs08-abort-${hook}-${index}`,
          migrationOptions: {
            onBeforeStep: (step, stepIndex) => {
              if (hook === "before" && stepIndex === index) {
                throw new Error(`injected ${hook} ${step} #${stepIndex}`);
              }
            },
            onAfterStep: (step, stepIndex) => {
              if (hook === "after" && stepIndex === index) {
                throw new Error(`injected ${hook} ${step} #${stepIndex}`);
              }
            },
          },
        });
        expect(result.ok).toBe(false);
        if (!result.ok) rows.push({ hook, index, step: steps[index]!, errorCode: result.error.code });
        expect(sha256Bytes(bytes)).toBe(originalDigest);
        expect(Buffer.from(bytes).equals(snapshot)).toBe(true);
        const projects = await repo.listProjects();
        expect(projects.ok).toBe(true);
        if (projects.ok) expect(projects.value).toEqual([]);
        const trash = await repo.listTrash();
        expect(trash.ok).toBe(true);
        if (trash.ok) expect(trash.value).toEqual([]);
        const missing = await repo.open(`proj-rs08-abort-${hook}-${index}`);
        expect(missing.ok).toBe(false);
      }
    }
    expect(rows).toHaveLength(6);
    expect(rows.every((row) => row.errorCode === "VALIDATION")).toBe(true);
    expect(sha256Bytes(readFixture("archive-v0-doc-v0.lhproj"))).toBe(originalDigest);
  });
});

describe("RS09 newer format handling in storage", () => {
  it("refuses a future archive with an update notice and creates no project or asset", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env, "tab-rs09");
    for (const fixture of [
      "archive-v2-doc-v2.lhproj",
      "archive-v1-required-feature-future.lhproj",
      "archive-v1-doc-required-feature-future.lhproj",
    ]) {
      const bytes = readFixture(fixture);
      const snapshot = Buffer.from(bytes);
      const result = await repo.importProjectArchive({ bytes });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.error.code).toBe("UNSUPPORTED_NEWER_FORMAT");
      const details = result.error.details as {
        preserveOriginal?: boolean;
        updateRequired?: boolean;
        downgrade?: string;
        newerFormat?: { preserveOriginal?: boolean; message?: string };
      };
      expect(details.preserveOriginal).toBe(true);
      expect(details.updateRequired).toBe(true);
      expect(details.downgrade).toBe("forbidden");
      expect(details.newerFormat?.preserveOriginal).toBe(true);
      expect(details.newerFormat?.message).toMatch(/Update LayoutHero/);
      expect(result.error.message).toMatch(/Update LayoutHero/);
      expect(Buffer.from(bytes).equals(snapshot)).toBe(true);
    }
    const projects = await repo.listProjects();
    expect(projects.ok).toBe(true);
    if (projects.ok) expect(projects.value).toEqual([]);
    const trash = await repo.listTrash();
    expect(trash.ok).toBe(true);
    if (trash.ok) expect(trash.value).toEqual([]);
  });

  it("blocks saving a future document and leaves the existing project unchanged", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env, "tab-rs09-save");
    const created = await repo.createProject({
      projectId: "proj-rs09-save",
      documentId: "doc-rs09-save",
      title: "RS09 Save",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const before = await repo.open(created.value.projectId);
    expect(before.ok).toBe(true);
    if (!before.ok) return;
    const futureDoc = {
      ...structuredClone(before.value.document),
      manifest: {
        ...structuredClone(before.value.document.manifest),
        format_version: 2 as unknown as 1,
        future_layers: [{ id: "layer-future" }],
      },
    };
    const committed = await repo.commit({
      projectId: created.value.projectId,
      expectedRevision: before.value.revision,
      document: futureDoc,
    });
    expect(committed.ok).toBe(false);
    if (!committed.ok) expect(committed.error.code).toBe("VALIDATION");
    const after = await repo.open(created.value.projectId);
    expect(after.ok).toBe(true);
    if (after.ok) {
      expect(after.value.revision).toBe(before.value.revision);
      expect(toJson(after.value.document)).toBe(toJson(before.value.document));
    }
  });
});
