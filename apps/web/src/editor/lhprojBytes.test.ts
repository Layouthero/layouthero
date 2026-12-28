/**
 * The bytes of the project file on the computer: made by packing alone, and the project is whole in them.
 */
import { DocumentStore, createOwnerActor, parseId, sha256Hex, unpackArchiveBytes, type Node } from "@layouthero/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildExportBundle } from "../export/exportBundle.ts";
import { createCheckpointRepository, createProjectSession } from "../storage/index.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "../storage/__tests__/mockIndexedDb.ts";
import { buildLhprojBytes } from "./lhprojDownload.ts";

const calls = vi.hoisted(() => ({ bundle: 0 }));
vi.mock("../export/exportBundle.ts", async (load) => {
  const real = await load<typeof import("../export/exportBundle.ts")>();
  return {
    ...real,
    buildExportBundle: (...args: Parameters<typeof real.buildExportBundle>) => {
      calls.bundle += 1;
      return real.buildExportBundle(...args);
    },
  };
});

const rect = (id: string, extra: Partial<Node> = {}): Node => ({
  id: parseId(id),
  kind: "rect",
  name: id,
  parent_id: null,
  children: [],
  visible: true,
  locked: false,
  geometry: { x: 10, y: 20, width: 120, height: 80, rotation: 0 },
  layout: { kind: "none" },
  size_mode: ["fixed", "fixed"],
  min: [0, 0],
  max: [1000, 1000],
  paint: { kind: "solid", r: 45, g: 120, b: 240, a: 255 },
  asset_ref: null,
  component_ref: null,
  overrides: {},
  semantic_role: null,
  ...extra,
});

async function projectWithPrivateLayer() {
  const env = new MockIndexedDbEnvironment();
  const repo = createCheckpointRepository({ indexedDB: env.factory, dbName: "bytes", tabId: "tab", broadcastChannelFactory: createMockBroadcastChannelBus() });
  const created = await repo.createProject({ title: "Whole" });
  if (!created.ok) throw new Error(created.error.message);
  const session = createProjectSession({ repository: repo, projectId: created.value.projectId, initialProject: created.value, autosaveDebounceMs: null });
  const store = new DocumentStore({ document: created.value.document, defaultActor: createOwnerActor("local-owner") });
  const added = store.applyBatch({ expected_revision: store.getRevision(), operations: [
    { kind: "CreateNode", node: rect("seen") },
    { kind: "CreateNode", node: rect("kept-private", { privacy: "private" }) },
  ] });
  if (!added.ok) throw new Error(added.error.message);
  // A PNG of one pixel.
  const photo = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpVLQAAAABJRU5ErkJggg==", "base64"));
  const put = await session.putAsset({ bytes: photo, sha256: await sha256Hex(photo), mimeType: "image/png", width: 1, height: 1 });
  if (!put.ok) throw new Error(put.error.message);
  return { store, session, photo };
}

beforeEach(() => {
  calls.bundle = 0;
});

describe("the bytes of the project file", () => {
  it("are packed without building the Deliver bundle, which holds the editor for seconds", async () => {
    const { store, session } = await projectWithPrivateLayer();
    expect(await buildLhprojBytes({ commands: store, session })).not.toBeNull();
    expect(calls.bundle).toBe(0);
  });

  it("are the same as the .lhproj of the Deliver bundle", async () => {
    const { store, session } = await projectWithPrivateLayer();
    const built = await buildLhprojBytes({ commands: store, session });
    const bundle = await buildExportBundle(store.getSnapshot() as never, session);
    if (!bundle.ok) throw new Error(bundle.error);
    const file = bundle.value.files.find((entry) => entry.kind === "lhproj")!;
    expect(built!.fileName).toBe(file.path);
    expect(await sha256Hex(built!.bytes)).toBe(await sha256Hex(file.bytes!));
  });

  it("hold the whole project: private layers and pictures too", async () => {
    const { store, session, photo } = await projectWithPrivateLayer();
    const built = await buildLhprojBytes({ commands: store, session });
    const unpacked = await unpackArchiveBytes(built!.bytes);
    expect(unpacked.errors).toEqual([]);
    const names = (unpacked.archive!.document as { manifest: { pages: Array<{ nodes: Node[] }> } }).manifest.pages.flatMap((page) => page.nodes.map((node) => node.name));
    expect(names).toEqual(["seen", "kept-private"]);
    expect([...unpacked.archive!.assets[await sha256Hex(photo)]!]).toEqual([...photo]);
  });
});
