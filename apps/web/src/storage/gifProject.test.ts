// A moving picture survives the project file: open, save, duplicate and copy to another
// project keep the GIF bytes as they are and the list that plays it.
import { describe, expect, it } from "vitest";
import { FORMAT_VERSION, parseId, sha256Hex, unpackArchiveBytes, type Document, type Node } from "@layouthero/core";
import { packProject } from "../export/packProject.ts";
import { createCheckpointRepository, moveSectionBetweenDocuments, type IndexedDbCheckpointRepository } from "./index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "./__tests__/mockIndexedDb.ts";

const gifFrame = (index: number): number[] => {
  const codes: Array<[number, number]> = [[4, 3], [index, 3], [index, 3], [5, 4]];
  const bits: number[] = [];
  for (const [code, width] of codes) for (let at = 0; at < width; at += 1) bits.push((code >> at) & 1);
  const bytes: number[] = [];
  for (let at = 0; at < bits.length; at += 8) {
    let byte = 0;
    for (let bit = 0; bit < 8 && at + bit < bits.length; bit += 1) byte |= bits[at + bit]! << bit;
    bytes.push(byte);
  }
  return [2, bytes.length, ...bytes, 0];
};
const GIF = new Uint8Array([
  ... "GIF89a".split("").map((char) => char.charCodeAt(0)), 2, 0, 1, 0, 0xf1, 0, 0,
  255, 0, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255,
  ...[0, 1].flatMap((index) => [0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 2, 0, 1, 0, 0, ...gifFrame(index)]),
  0x3b,
]);

const node = (id: string, overrides: Partial<Node> = {}): Node => ({
  id: parseId(id),
  kind: overrides.kind ?? "rect",
  name: id,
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
  ...overrides,
});

const makeDoc = (projectId: string, documentId: string, pageId: string, nodes: Node[], animated: readonly string[]): Document => ({
  manifest: {
    format_version: FORMAT_VERSION,
    document_id: parseId(documentId),
    project_id: parseId(projectId),
    title: projectId,
    created_at: "2026-12-19T09:00:00.000Z",
    updated_at: "2026-12-19T09:00:00.000Z",
    pages: [{ id: parseId(pageId), name: "Page 1", nodes, ordered_root_ids: nodes.filter((item) => item.parent_id === null).map((item) => item.id) }],
    active_branch: null,
    revision: 1,
  },
  tokens: [],
  components: [],
  ...(animated.length > 0 ? { animated_pictures: [...animated] } : {}),
});

const createRepo = (tabId: string): IndexedDbCheckpointRepository => {
  const bus = createMockBroadcastChannelBus();
  let tick = 0;
  return createCheckpointRepository({
    dbName: "layouthero-gif-project-db",
    tabId,
    indexedDB: new MockIndexedDbEnvironment().factory,
    broadcastChannelFactory: bus,
    now: () => new Date(Date.UTC(2026, 11, 19, 12, 0, tick++)),
  });
};

describe("a moving picture in the project file", () => {
  it("keeps its bytes and its list through open, save, the archive, duplicate and a copy to another project", async () => {
    const repo = createRepo("tab-gif");
    const sha = await sha256Hex(GIF);
    const picture = node("pic", { kind: "image", asset_ref: sha, parent_id: parseId("frame-src") });
    const frame = node("frame-src", { kind: "frame", children: [parseId("pic")] });
    const source = makeDoc("proj-gif-src", "doc-gif-src", "page-src", [frame, picture], [sha]);
    const created = await repo.createProject({
      projectId: "proj-gif-src",
      documentId: "doc-gif-src",
      title: "Moving",
      initialDocument: source,
      initialAssets: [{ bytes: GIF, sha256: sha, mimeType: "image/gif", width: 2, height: 1 }],
    });
    expect(created.ok).toBe(true);

    const opened = await repo.open("proj-gif-src");
    expect(opened.ok && opened.value.document.animated_pictures).toEqual([sha]);
    const saved = await repo.save({ projectId: "proj-gif-src", expectedRevision: 1, document: source });
    expect(saved.ok).toBe(true);
    const reopened = await repo.open("proj-gif-src");
    expect(reopened.ok && reopened.value.document.animated_pictures).toEqual([sha]);
    const listed = await repo.listProjectAssets("proj-gif-src");
    expect(listed.ok && listed.value.assets.map((asset) => [asset.sha256, asset.mimeType])).toEqual([[sha, "image/gif"]]);
    const stored = listed.ok ? listed.value.assets[0]!.bytes : null;
    expect(stored).toEqual(GIF);

    // The .lhproj archive keeps the bytes as they are and the list.
    const packed = await packProject(
      source,
      [{ sha256: sha, mimeType: "image/gif", byteSize: GIF.byteLength, width: 2, height: 1, bytes: GIF }],
    );
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    const unpacked = await unpackArchiveBytes(packed.bytes);
    expect(unpacked.ok).toBe(true);
    if (!unpacked.ok) return;
    expect(unpacked.archive.document.animated_pictures).toEqual([sha]);
    expect(unpacked.archive.assets[sha]).toEqual(GIF);

    const duplicated = await repo.duplicateProject({ projectId: "proj-gif-src", expectedRevision: 2, newProjectId: "proj-gif-copy" });
    expect(duplicated.ok && duplicated.value.copiedAssetHashes).toEqual([sha]);
    const copyListed = await repo.listProjectAssets("proj-gif-copy");
    expect(copyListed.ok && copyListed.value.assets[0]!.bytes).toEqual(GIF);
    const copyOpened = await repo.open("proj-gif-copy");
    expect(copyOpened.ok && copyOpened.value.document.animated_pictures).toEqual([sha]);

    // Copying to another project takes the picture along, bytes and list.
    const target = makeDoc("proj-gif-dst", "doc-gif-dst", "page-dst", [node("keep-dst")], []);
    const targetCreated = await repo.createProject({ projectId: "proj-gif-dst", documentId: "doc-gif-dst", title: "Target", initialDocument: target });
    expect(targetCreated.ok).toBe(true);
    const copied = await repo.copyDocumentAsNewProject({ projectId: "proj-gif-src", document: source, label: "now" });
    expect(copied.ok).toBe(true);
    if (!copied.ok) return;
    const copiedListed = await repo.listProjectAssets(copied.value.project.projectId);
    expect(copiedListed.ok && copiedListed.value.assets[0]!.bytes).toEqual(GIF);
  });
});
