// ED19 — moving sections between documents (M2-02).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  FORMAT_VERSION,
  parseId,
  sha256Hex,
  toJson,
  type Document,
  type Node,
} from "@layouthero/core";
import {
  createCheckpointRepository,
  moveSectionBetweenDocuments,
  type IndexedDbCheckpointRepository,
} from "./index.ts";
import {
  MockIndexedDbEnvironment,
  createMockBroadcastChannelBus,
} from "./__tests__/mockIndexedDb.ts";

const PNG_BYTES = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (char) => char.charCodeAt(0),
);

function makeNode(
  id: string,
  name: string,
  overrides: Partial<Node> = {},
): Node {
  return {
    id: parseId(id),
    kind: overrides.kind ?? "rect",
    name,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: true,
    locked: false,
    geometry: overrides.geometry ?? { x: 16, y: 24, width: 200, height: 120, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [100000, 100000],
    paint: overrides.paint ?? { kind: "solid", r: 20, g: 120, b: 240, a: 255 },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function makeDoc(input: {
  projectId: string;
  documentId: string;
  pageId: string;
  nodes: Node[];
  sectionName?: string;
  sectionId?: string;
  sectionFrameId?: string;
}): Document {
  const iso = "2026-12-19T09:00:00.000Z";
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId(input.documentId),
      project_id: parseId(input.projectId),
      title: input.projectId,
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId(input.pageId),
          name: "Page 1",
          nodes: input.nodes,
          ordered_root_ids: input.nodes
            .filter((node) => node.parent_id === null)
            .map((node) => node.id),
          ...(input.sectionId && input.sectionFrameId
            ? {
                sections: [
                  {
                    id: parseId(input.sectionId),
                    name: input.sectionName ?? "Hero",
                    frame_ids: [parseId(input.sectionFrameId)],
                  },
                ],
              }
            : {}),
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function createRepo(
  env: MockIndexedDbEnvironment,
  tabId: string,
  dbName = "layouthero-ed19-db",
): IndexedDbCheckpointRepository {
  const bus = createMockBroadcastChannelBus();
  let tick = 0;
  return createCheckpointRepository({
    dbName,
    tabId,
    indexedDB: env.factory,
    broadcastChannelFactory: bus,
    now: () => new Date(Date.UTC(2026, 11, 19, 12, 0, tick++)),
  });
}

/** The section holds a text in a project font, and the source project holds its file. */
async function seedWithFont(targetFonts: Document["fonts"] = [], written?: Node["text"]) {
  const env = new MockIndexedDbEnvironment();
  const repo = createRepo(env, "tab-ed19-font");
  // A real file: the store reads a font before it keeps one.
  const bytes = new Uint8Array(readFileSync(join(__dirname, "../../../../packages/core/src/__fixtures__/fonts/box-polish.ttf")));
  const sha = await sha256Hex(bytes);
  const own = { sha256: sha, family: "Box Sans", name: "box.ttf", weight: 400, license: "OFL-1.1", source: { kind: "file" as const } };
  const title = makeNode("title-src", "Title", { kind: "text", parent_id: parseId("frame-src") });
  title.text = written ?? { characters: "A", font_size: 14, font_id: `font:${sha}@400` };
  const frame = makeNode("frame-src", "Frame Hero", { kind: "frame", children: [parseId("title-src")] });
  const source = makeDoc({ projectId: "proj-move-src", documentId: "doc-move-src", pageId: "page-src", nodes: [frame, title], sectionId: "section-hero", sectionFrameId: "frame-src" });
  const target = makeDoc({ projectId: "proj-move-dst", documentId: "doc-move-dst", pageId: "page-dst", nodes: [makeNode("keep-dst", "Existing layer")] });
  const created = [
    await repo.createProject({ projectId: "proj-move-src", documentId: "doc-move-src", title: "Source", initialDocument: { ...source, fonts: [own] }, initialAssets: [{ bytes, sha256: sha, mimeType: "font/ttf" }] }),
    await repo.createProject({ projectId: "proj-move-dst", documentId: "doc-move-dst", title: "Target", initialDocument: targetFonts?.length ? { ...target, fonts: targetFonts } : target }),
  ];
  for (const project of created) if (!project.ok) throw new Error(project.error.message);
  return { repo, sha, own };
}

async function seed() {
  const env = new MockIndexedDbEnvironment();
  const repo = createRepo(env, "tab-ed19");
  const assetSha = await sha256Hex(PNG_BYTES);
  const image = makeNode("img-src", "Photo", { kind: "image", asset_ref: assetSha, parent_id: parseId("frame-src") });
  const frame = makeNode("frame-src", "Frame Hero", {
    kind: "frame",
    children: [parseId("img-src")],
    geometry: { x: 40, y: 60, width: 320, height: 200, rotation: 0 },
  });
  const staying = makeNode("stay-src", "Staying card");
  const sourceDoc = makeDoc({
    projectId: "proj-move-src",
    documentId: "doc-move-src",
    pageId: "page-src",
    nodes: [frame, image, staying],
    sectionId: "section-hero",
    sectionFrameId: "frame-src",
    sectionName: "Hero",
  });
  const targetDoc = makeDoc({
    projectId: "proj-move-dst",
    documentId: "doc-move-dst",
    pageId: "page-dst",
    nodes: [makeNode("keep-dst", "Existing layer")],
  });
  const srcCreated = await repo.createProject({
    projectId: "proj-move-src",
    documentId: "doc-move-src",
    title: "Source",
    initialDocument: sourceDoc,
    initialAssets: [{ bytes: PNG_BYTES, sha256: assetSha, mimeType: "image/png", width: 1, height: 1 }],
  });
  if (!srcCreated.ok) throw new Error(srcCreated.error.message);
  const dstCreated = await repo.createProject({
    projectId: "proj-move-dst",
    documentId: "doc-move-dst",
    title: "Target",
    initialDocument: targetDoc,
  });
  if (!dstCreated.ok) throw new Error(dstCreated.error.message);
  return { env, repo, assetSha };
}

const moveInput = {
  sourceProjectId: "proj-move-src",
  sourcePageId: "page-src",
  sectionId: "section-hero",
  targetProjectId: "proj-move-dst",
  targetPageId: "page-dst",
};

describe("ED19 move section between documents", () => {
  it("takes along the picture of a fill, as a copy of the project does", async () => {
    const repo = createRepo(new MockIndexedDbEnvironment(), "tab-ed19-fill");
    const sha256 = await sha256Hex(PNG_BYTES);
    const frame = makeNode("frame-src", "Frame Hero", { kind: "frame" });
    const picture = (id: string, asset_ref: string) => ({ id, visible: true, opacity: 1, blend: "normal" as const, paint: { kind: "image" as const, asset_ref, status: "ok" as const } });
    // The second picture has no file in the project: that stops neither a copy nor a move.
    frame.surface = { fills: [picture("f", sha256), picture("g", "e".repeat(64))] };
    const source = makeDoc({ projectId: "proj-move-src", documentId: "doc-move-src", pageId: "page-src", nodes: [frame], sectionId: "section-hero", sectionFrameId: "frame-src" });
    const target = makeDoc({ projectId: "proj-move-dst", documentId: "doc-move-dst", pageId: "page-dst", nodes: [makeNode("keep-dst", "Existing layer")] });
    const created = [
      await repo.createProject({ projectId: "proj-move-src", documentId: "doc-move-src", title: "Source", initialDocument: source, initialAssets: [{ bytes: PNG_BYTES, sha256, mimeType: "image/png", width: 1, height: 1 }] }),
      await repo.createProject({ projectId: "proj-move-dst", documentId: "doc-move-dst", title: "Target", initialDocument: target }),
    ];
    expect(created.map((project) => project.ok)).toEqual([true, true]);
    const files = async (projectId: string) => {
      const listed = await repo.listProjectAssets(projectId);
      return listed.ok ? listed.value.assets.map((asset) => asset.sha256) : listed.error;
    };

    const duplicated = await repo.duplicateProject({ projectId: "proj-move-src", expectedRevision: 1, newProjectId: "proj-copy" });
    expect(duplicated.ok && duplicated.value.copiedAssetHashes).toEqual([sha256]);
    expect(await files("proj-copy")).toEqual([sha256]);

    const copied = await repo.copyDocumentAsNewProject({ projectId: "proj-move-src", document: source, label: "now" });
    expect(copied.ok ? await files(copied.value.project.projectId) : copied.error).toEqual([sha256]);

    const moved = await moveSectionBetweenDocuments({ repository: repo, ...moveInput });
    expect(moved.ok ? moved.copiedAssetHashes : moved).toEqual([sha256]);
    expect(await files("proj-move-dst")).toEqual([sha256]);
  });

  it("keeps the site icon and the page web picture on a move, and copies the icon with a project", async () => {
    const repo = createRepo(new MockIndexedDbEnvironment(), "tab-ed19-site-search");
    const sha256 = await sha256Hex(PNG_BYTES);
    const frame = makeNode("frame-src", "Frame Hero", { kind: "frame" });
    const source = makeDoc({ projectId: "proj-move-src", documentId: "doc-move-src", pageId: "page-src", nodes: [frame], sectionId: "section-hero", sectionFrameId: "frame-src" });
    source.manifest.site = { url: "https://example.com", icon: { asset_ref: sha256 } };
    const target = makeDoc({ projectId: "proj-move-dst", documentId: "doc-move-dst", pageId: "page-dst", nodes: [makeNode("keep-dst", "Existing layer")] });
    target.manifest.pages[0]!.web = { path: "index", image: { asset_ref: sha256 } };
    const created = [
      await repo.createProject({ projectId: "proj-move-src", documentId: "doc-move-src", title: "Source", initialDocument: source, initialAssets: [{ bytes: PNG_BYTES, sha256, mimeType: "image/png", width: 1, height: 1 }] }),
      await repo.createProject({ projectId: "proj-move-dst", documentId: "doc-move-dst", title: "Target", initialDocument: target, initialAssets: [{ bytes: PNG_BYTES, sha256, mimeType: "image/png", width: 1, height: 1 }] }),
    ];
    expect(created.map((project) => project.ok)).toEqual([true, true]);
    const duplicated = await repo.duplicateProject({ projectId: "proj-move-src", expectedRevision: 1, newProjectId: "proj-copy" });
    expect(duplicated.ok && duplicated.value.copiedAssetHashes).toEqual([sha256]);
    const moved = await moveSectionBetweenDocuments({ repository: repo, ...moveInput });
    expect(moved.ok).toBe(true);
    const opened = await repo.open("proj-move-dst");
    expect(opened.ok && opened.value.document.manifest.pages[0]!.web).toEqual({ path: "index", image: { asset_ref: sha256 } });
  });

  it("a duplicated project loses the site address but keeps the icon", async () => {
    const repo = createRepo(new MockIndexedDbEnvironment(), "tab-ed19-duplicate-site");
    const sha256 = await sha256Hex(PNG_BYTES);
    const source = makeDoc({ projectId: "proj-move-src", documentId: "doc-move-src", pageId: "page-src", nodes: [makeNode("keep", "Keep")] });
    source.manifest.site = { url: "https://example.com", icon: { asset_ref: sha256 } };
    const created = await repo.createProject({ projectId: "proj-move-src", documentId: "doc-move-src", title: "Source", initialDocument: source, initialAssets: [{ bytes: PNG_BYTES, sha256, mimeType: "image/png", width: 1, height: 1 }] });
    expect(created.ok).toBe(true);
    const duplicated = await repo.duplicateProject({ projectId: "proj-move-src", expectedRevision: 1, newProjectId: "proj-copy" });
    expect(duplicated.ok).toBe(true);
    if (!duplicated.ok) return;
    expect(duplicated.value.droppedSiteUrl).toBe(true);
    expect(duplicated.value.project.document.manifest.site).toEqual({ icon: { asset_ref: sha256 } });
  });

  it("a duplicated project keeps custom site files while dropping the site address", async () => {
    const repo = createRepo(new MockIndexedDbEnvironment(), "tab-ed19-duplicate-site-files");
    const source = makeDoc({ projectId: "proj-move-src", documentId: "doc-move-src", pageId: "page-src", nodes: [makeNode("keep", "Keep")] });
    source.manifest.site = { url: "https://example.com", files: [{ path: "llms.txt", text: "hi" }] };
    const created = await repo.createProject({ projectId: "proj-move-src", documentId: "doc-move-src", title: "Source", initialDocument: source });
    expect(created.ok).toBe(true);
    const duplicated = await repo.duplicateProject({ projectId: "proj-move-src", expectedRevision: 1, newProjectId: "proj-copy" });
    expect(duplicated.ok).toBe(true);
    if (!duplicated.ok) return;
    expect(duplicated.value.droppedSiteUrl).toBe(true);
    expect(duplicated.value.project.document.manifest.site).toEqual({ files: [{ path: "llms.txt", text: "hi" }] });
  });

  it("takes along the picture a look value of an instance names", async () => {
    const repo = createRepo(new MockIndexedDbEnvironment(), "tab-ed19-look");
    const sha256 = await sha256Hex(PNG_BYTES);
    const cardRoot = makeNode("card-root", "Card root", { kind: "frame", children: [parseId("pic")] });
    const pic = makeNode("pic", "Picture", { kind: "image", parent_id: parseId("card-root") });
    const card = { id: parseId("card"), name: "Card", root_node_id: parseId("card-root"), nodes: [cardRoot, pic], overrides_whitelist: ["pic.paint"] };
    const instance = makeNode("use-src", "Card use", { kind: "instance", parent_id: parseId("frame-src") });
    instance.component_ref = parseId("card");
    instance.overrides = { "pic.asset_ref": sha256 };
    const frame = makeNode("frame-src", "Frame Hero", { kind: "frame", children: [parseId("use-src")] });
    const source = makeDoc({ projectId: "proj-move-src", documentId: "doc-move-src", pageId: "page-src", nodes: [frame, instance], sectionId: "section-hero", sectionFrameId: "frame-src" });
    source.components = [card];
    const target = makeDoc({ projectId: "proj-move-dst", documentId: "doc-move-dst", pageId: "page-dst", nodes: [makeNode("keep-dst", "Existing layer")] });
    const created = [
      await repo.createProject({ projectId: "proj-move-src", documentId: "doc-move-src", title: "Source", initialDocument: source, initialAssets: [{ bytes: PNG_BYTES, sha256, mimeType: "image/png", width: 1, height: 1 }] }),
      await repo.createProject({ projectId: "proj-move-dst", documentId: "doc-move-dst", title: "Target", initialDocument: target }),
    ];
    expect(created.map((project) => project.ok)).toEqual([true, true]);
    const duplicated = await repo.duplicateProject({ projectId: "proj-move-src", expectedRevision: 1, newProjectId: "proj-copy" });
    expect(duplicated.ok && duplicated.value.copiedAssetHashes).toEqual([sha256]);
    const moved = await moveSectionBetweenDocuments({ repository: repo, ...moveInput });
    expect(moved.ok ? moved.copiedAssetHashes : moved).toEqual([sha256]);
    const listed = await repo.listProjectAssets("proj-move-dst");
    expect(listed.ok && listed.value.assets.map((asset) => asset.sha256)).toEqual([sha256]);
  });

  it("copies section with photo, confirms durable target, deletes source, and both projects stay correct after restart", async () => {
    const { env, repo, assetSha } = await seed();
    const sourceBefore = await repo.open("proj-move-src");
    expect(sourceBefore.ok).toBe(true);
    if (!sourceBefore.ok) return;
    const targetBefore = await repo.open("proj-move-dst");
    expect(targetBefore.ok).toBe(true);
    if (!targetBefore.ok) return;

    const result = await moveSectionBetweenDocuments({ repository: repo, ...moveInput });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.reusedTargetCopy).toBe(false);
    expect(result.sourceAlreadyDeleted).toBe(false);
    expect(result.copiedAssetHashes).toEqual([assetSha]);

    // Target holds one copied frame with its photo and section; source no longer has the section/frame.
    const sourceAfter = await repo.open("proj-move-src");
    expect(sourceAfter.ok).toBe(true);
    if (!sourceAfter.ok) return;
    const targetAfter = await repo.open("proj-move-dst");
    expect(targetAfter.ok).toBe(true);
    if (!targetAfter.ok) return;
    expect(sourceAfter.value.document.manifest.pages[0]!.sections ?? []).toEqual([]);
    expect(sourceAfter.value.document.manifest.pages[0]!.nodes.map((n) => n.id.value)).toEqual([
      "stay-src",
    ]);
    expect(sourceAfter.value.document.manifest.pages[0]!.nodes[0]!.name).toBe("Staying card");
    const targetPage = targetAfter.value.document.manifest.pages[0]!;
    expect(targetPage.sections).toHaveLength(1);
    expect(targetPage.sections![0]!.name).toBe("Hero");
    expect(targetPage.sections![0]!.frame_ids).toHaveLength(1);
    const copiedFrameId = targetPage.sections![0]!.frame_ids[0]!.value;
    const copiedFrame = targetPage.nodes.find((n) => n.id.value === copiedFrameId)!;
    expect(copiedFrame.kind).toBe("frame");
    expect(copiedFrame.name).toBe("Frame Hero");
    expect(copiedFrame.geometry).toEqual({
      x: 40,
      y: 60,
      width: 320,
      height: 200,
      rotation: 0,
    });
    const copiedImage = targetPage.nodes.find(
      (n) => n.parent_id?.value === copiedFrameId && n.kind === "image",
    )!;
    expect(copiedImage.name).toBe("Photo");
    expect(copiedImage.asset_ref).toBe(assetSha);
    expect(copiedFrameId).not.toBe("frame-src");
    expect(copiedImage.id.value).not.toBe("img-src");
    expect(targetPage.nodes.some((n) => n.id.value === "keep-dst")).toBe(true);
    const targetAssets = await repo.listProjectAssets("proj-move-dst");
    expect(targetAssets.ok).toBe(true);
    if (!targetAssets.ok) return;
    expect(targetAssets.value.assets.map((asset) => asset.sha256)).toEqual([assetSha]);
    expect(targetAssets.value.assets[0]!.bytes).toEqual(PNG_BYTES);

    // Restart: close connection and reopen both projects with a fresh repository.
    await repo.close();
    const restarted = createRepo(env, "tab-ed19-restarted");
    const sourceReopened = await restarted.open("proj-move-src");
    expect(sourceReopened.ok).toBe(true);
    if (!sourceReopened.ok) return;
    const targetReopened = await restarted.open("proj-move-dst");
    expect(targetReopened.ok).toBe(true);
    if (!targetReopened.ok) return;
    expect(sourceReopened.value.document.manifest.pages[0]!.sections ?? []).toEqual([]);
    expect(sourceReopened.value.document.manifest.pages[0]!.nodes.map((n) => n.name)).toEqual([
      "Staying card",
    ]);
    expect(targetReopened.value.document.manifest.pages[0]!.sections![0]!.name).toBe("Hero");
    expect(
      targetReopened.value.document.manifest.pages[0]!.nodes.filter((n) => n.kind === "image"),
    ).toHaveLength(1);
    const restartedAssets = await restarted.listProjectAssets("proj-move-dst");
    expect(restartedAssets.ok).toBe(true);
    if (restartedAssets.ok) {
      expect(restartedAssets.value.assets.map((asset) => asset.sha256)).toEqual([assetSha]);
    }
    await restarted.close();
  });

  it("leaves the source intact when the target write fails and a retry does not duplicate the copy", async () => {
    const { env, repo } = await seed();
    const sourceBefore = await repo.open("proj-move-src");
    expect(sourceBefore.ok).toBe(true);
    if (!sourceBefore.ok) return;
    const sourceJsonBefore = toJson(sourceBefore.value.document);

    // Interrupt the target commit (checkpoints put fails and the transaction rolls back).
    env.faultInjector = (ctx) => {
      if (ctx.storeName === "checkpoints" && ctx.operation === "put" && ctx.key.startsWith("proj-move-dst:")) {
        return new DOMException("Simulated interrupted target write", "QuotaExceededError");
      }
      return null;
    };
    const failed = await moveSectionBetweenDocuments({ repository: repo, ...moveInput });
    env.faultInjector = null;
    expect(failed.ok).toBe(false);
    if (failed.ok) return;
    expect(failed.stage).toBe("target-write");
    expect(failed.originalPreserved).toBe(true);
    expect(failed.targetCopyConfirmed).toBe(false);

    const sourceAfterFail = await repo.open("proj-move-src");
    expect(sourceAfterFail.ok).toBe(true);
    if (!sourceAfterFail.ok) return;
    expect(toJson(sourceAfterFail.value.document)).toBe(sourceJsonBefore);
    expect(sourceAfterFail.value.document.manifest.pages[0]!.sections).toHaveLength(1);
    expect(
      sourceAfterFail.value.document.manifest.pages[0]!.nodes.map((n) => n.id.value),
    ).toEqual(["frame-src", "img-src", "stay-src"]);
    const targetAfterFail = await repo.open("proj-move-dst");
    expect(targetAfterFail.ok).toBe(true);
    if (!targetAfterFail.ok) return;
    expect(targetAfterFail.value.document.manifest.pages[0]!.sections ?? []).toEqual([]);
    expect(targetAfterFail.value.document.manifest.pages[0]!.nodes.map((n) => n.id.value)).toEqual([
      "keep-dst",
    ]);
    const targetAssetsAfterFail = await repo.listProjectAssets("proj-move-dst");
    expect(targetAssetsAfterFail.ok).toBe(true);
    if (!targetAssetsAfterFail.ok) return;
    // The asset may have been stored before the aborted commit; it must not create a layer.
    expect(targetAfterFail.value.document.manifest.pages[0]!.nodes).toHaveLength(1);

    // Retry with the same move (derived move id is stable).
    const retried = await moveSectionBetweenDocuments({ repository: repo, ...moveInput });
    expect(retried.ok).toBe(true);
    if (!retried.ok) return;
    expect(retried.reusedTargetCopy).toBe(false);

    const targetAfterRetry = await repo.open("proj-move-dst");
    expect(targetAfterRetry.ok).toBe(true);
    if (!targetAfterRetry.ok) return;
    const targetPage = targetAfterRetry.value.document.manifest.pages[0]!;
    expect(targetPage.sections).toHaveLength(1);
    expect(targetPage.nodes.filter((n) => n.kind === "frame")).toHaveLength(1);
    expect(targetPage.nodes.filter((n) => n.kind === "image")).toHaveLength(1);
    const sourceAfterRetry = await repo.open("proj-move-src");
    expect(sourceAfterRetry.ok).toBe(true);
    if (!sourceAfterRetry.ok) return;
    expect(sourceAfterRetry.value.document.manifest.pages[0]!.sections ?? []).toEqual([]);
    expect(sourceAfterRetry.value.document.manifest.pages[0]!.nodes.map((n) => n.id.value)).toEqual([
      "stay-src",
    ]);

    // A third call after the move completed is idempotent and creates no duplicate.
    const again = await moveSectionBetweenDocuments({ repository: repo, ...moveInput });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.reusedTargetCopy).toBe(true);
    expect(again.sourceAlreadyDeleted).toBe(true);
    const targetAfterAgain = await repo.open("proj-move-dst");
    expect(targetAfterAgain.ok).toBe(true);
    if (!targetAfterAgain.ok) return;
    expect(targetAfterAgain.value.document.manifest.pages[0]!.nodes.filter((n) => n.kind === "frame")).toHaveLength(1);
    await repo.close();
  });

  it("keeps the original when source deletion fails after the target copy is durable, and retry removes the source without duplicating the target", async () => {
    const { env, repo, assetSha } = await seed();

    // Target commit succeeds; source commit fails inside checkpoints.
    env.faultInjector = (ctx) => {
      if (ctx.storeName === "checkpoints" && ctx.operation === "put" && ctx.key.startsWith("proj-move-src:")) {
        return new DOMException("Simulated interrupted source commit", "QuotaExceededError");
      }
      return null;
    };
    const interrupted = await moveSectionBetweenDocuments({ repository: repo, ...moveInput });
    env.faultInjector = null;
    expect(interrupted.ok).toBe(false);
    if (interrupted.ok) return;
    expect(interrupted.stage).toBe("source-write");
    expect(interrupted.originalPreserved).toBe(true);
    expect(interrupted.targetCopyConfirmed).toBe(true);

    // Source still has the original section, frame, image and asset.
    const sourceMid = await repo.open("proj-move-src");
    expect(sourceMid.ok).toBe(true);
    if (!sourceMid.ok) return;
    expect(sourceMid.value.document.manifest.pages[0]!.sections).toHaveLength(1);
    expect(
      sourceMid.value.document.manifest.pages[0]!.nodes.map((n) => n.id.value),
    ).toEqual(["frame-src", "img-src", "stay-src"]);
    const sourceAssetsMid = await repo.listProjectAssets("proj-move-src");
    expect(sourceAssetsMid.ok).toBe(true);
    if (sourceAssetsMid.ok) {
      expect(sourceAssetsMid.value.assets.map((asset) => asset.sha256)).toEqual([assetSha]);
    }

    // Target already has exactly one durable copy.
    const targetMid = await repo.open("proj-move-dst");
    expect(targetMid.ok).toBe(true);
    if (!targetMid.ok) return;
    const midPage = targetMid.value.document.manifest.pages[0]!;
    expect(midPage.sections).toHaveLength(1);
    expect(midPage.nodes.filter((n) => n.kind === "frame")).toHaveLength(1);
    expect(midPage.nodes.filter((n) => n.kind === "image")).toHaveLength(1);

    // Retry: detects the durable target copy, does not copy again, deletes source.
    const retried = await moveSectionBetweenDocuments({ repository: repo, ...moveInput });
    expect(retried.ok).toBe(true);
    if (!retried.ok) return;
    expect(retried.reusedTargetCopy).toBe(true);
    expect(retried.sourceAlreadyDeleted).toBe(false);
    expect(retried.copiedAssetHashes).toEqual([assetSha]);

    const targetFinal = await repo.open("proj-move-dst");
    expect(targetFinal.ok).toBe(true);
    if (!targetFinal.ok) return;
    const finalTargetPage = targetFinal.value.document.manifest.pages[0]!;
    expect(finalTargetPage.sections).toHaveLength(1);
    expect(finalTargetPage.nodes.filter((n) => n.kind === "frame")).toHaveLength(1);
    expect(finalTargetPage.nodes.filter((n) => n.kind === "image")).toHaveLength(1);
    expect(finalTargetPage.nodes.find((n) => n.kind === "frame")!.id.value).toBe(
      `${retried.moveId}-n0`,
    );
    const sourceFinal = await repo.open("proj-move-src");
    expect(sourceFinal.ok).toBe(true);
    if (!sourceFinal.ok) return;
    expect(sourceFinal.value.document.manifest.pages[0]!.sections ?? []).toEqual([]);
    expect(sourceFinal.value.document.manifest.pages[0]!.nodes.map((n) => n.id.value)).toEqual([
      "stay-src",
    ]);
    await repo.close();
  });

  it("takes the collection of a token along with the section", async () => {
    const env = new MockIndexedDbEnvironment();
    const repo = createRepo(env, "tab-ed19-collection");
    const title = makeNode("title-src", "Title", { parent_id: parseId("frame-src") });
    title.token_bindings = { fill: parseId("ink") };
    const frame = makeNode("frame-src", "Frame Hero", { kind: "frame", children: [parseId("title-src")] });
    const source: Document = {
      ...makeDoc({ projectId: "proj-move-src", documentId: "doc-move-src", pageId: "page-src", nodes: [frame, title], sectionId: "section-hero", sectionFrameId: "frame-src" }),
      tokens: [{ id: parseId("ink"), name: "ink", kind: { kind: "color" }, value: "#102030", alias: null, collection: parseId("brand") }],
      token_collections: [{ id: parseId("brand"), name: "Brand" }],
    };
    const target = makeDoc({ projectId: "proj-move-dst", documentId: "doc-move-dst", pageId: "page-dst", nodes: [makeNode("keep-dst", "Existing layer")] });
    await repo.createProject({ projectId: "proj-move-src", documentId: "doc-move-src", title: "Source", initialDocument: source });
    await repo.createProject({ projectId: "proj-move-dst", documentId: "doc-move-dst", title: "Target", initialDocument: target });
    const moved = await moveSectionBetweenDocuments({ repository: repo, ...moveInput });
    expect(moved.ok ? "" : moved.message).toBe("");
    const after = await repo.open("proj-move-dst");
    expect(after.ok && after.value.document.token_collections).toEqual([{ id: parseId("brand"), name: "Brand" }]);
    expect(after.ok && after.value.document.tokens[0]!.collection).toEqual(parseId("brand"));
  });

  it("takes the font of the section along, with its file", async () => {
    const { repo, sha, own } = await seedWithFont();
    const result = await moveSectionBetweenDocuments({ repository: repo, ...moveInput });
    expect(result).toMatchObject({ ok: true, copiedAssetHashes: [sha] });
    const target = await repo.open("proj-move-dst");
    if (!target.ok) throw new Error(target.error.message);
    expect(target.value.document.fonts).toEqual([own]);
    const stored = await repo.listProjectAssets("proj-move-dst");
    expect(stored.ok && stored.value.assets.map((asset) => asset.sha256)).toEqual([sha]);
  });

  it("takes along the font that only a range of a text names", async () => {
    const { repo, sha, own } = await seedWithFont([], { characters: "Ab", font_size: 14, font_id: "inter-regular-4.0", runs: [{ start: 0, end: 1, font_family: "Box Sans" }] });
    const result = await moveSectionBetweenDocuments({ repository: repo, ...moveInput });
    expect(result).toMatchObject({ ok: true, copiedAssetHashes: [sha] });
    const target = await repo.open("proj-move-dst");
    if (!target.ok) throw new Error(target.error.message);
    expect(target.value.document.fonts).toEqual([own]);
  });

  it("does not move a section whose font the target cannot take, and says which", async () => {
    const other = { sha256: "cc".repeat(32), family: "Box Sans", name: "other.ttf", weight: 400, license: "not stated", source: { kind: "file" as const } };
    const { repo } = await seedWithFont([other]);
    const result = await moveSectionBetweenDocuments({ repository: repo, ...moveInput });
    expect(result).toMatchObject({ ok: false, stage: "target-fonts", fonts: ["Box Sans"], originalPreserved: true });
    const source = await repo.open("proj-move-src");
    expect(source.ok && source.value.document.manifest.pages[0]!.sections).toHaveLength(1);
  });
});
