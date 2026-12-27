import { readFileSync } from "node:fs";
import {
  DocumentStore,
  followingStoreClass,
  createOwnerActor,
  parseId,
  type Document,
  type Node,
  type Operation,
} from "@layouthero/core";
import { describe, expect, it, vi } from "vitest";
import { installFlushOnHide } from "./flushOnHide.ts";
import { createCheckpointRepository, createProjectSession, type LoadedProject } from "./index.ts";
import {
  RECOVERY_KEY_PREFIX,
  RECOVERY_SCHEMA,
  clearRecoveryCopies,
  inspectRecovery,
  writeRecoveryCopy,
  type RecoveryStorage,
} from "./recoveryCopy.ts";
import { MockIndexedDbEnvironment, createMockBroadcastChannelBus } from "./__tests__/mockIndexedDb.ts";

/** In-memory Storage with a character quota like localStorage (keys + values count). */
class FakeStorage implements RecoveryStorage {
  readonly map = new Map<string, string>();
  readonly touched: string[] = [];
  constructor(private readonly quota = Number.POSITIVE_INFINITY) {}
  get length() {
    return this.map.size;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  getItem(key: string) {
    this.touched.push(key);
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.touched.push(key);
    let used = 0;
    for (const [k, v] of this.map) if (k !== key) used += k.length + v.length;
    if (used + key.length + value.length > this.quota) {
      throw new DOMException("quota", "QuotaExceededError");
    }
    this.map.set(key, value);
  }
  removeItem(key: string) {
    this.touched.push(key);
    this.map.delete(key);
  }
}

const rect = (id: string, name: string): Node => ({
  id: parseId(id),
  kind: "rect",
  name,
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
});

async function openProject(projectId: string, tabId = "tab-a") {
  const idb = new MockIndexedDbEnvironment();
  const repo = createCheckpointRepository({
    dbName: "layouthero-recovery-test",
    tabId,
    indexedDB: idb.factory,
    broadcastChannelFactory: createMockBroadcastChannelBus(),
  });
  const created = await repo.createProject({ projectId, documentId: `doc-${projectId}`, title: "Fake" });
  if (!created.ok) throw new Error(created.error.message);
  return { repo, project: created.value };
}

function edit(project: LoadedProject, name: string, id = "frame-1") {
  const store = new DocumentStore({ document: project.document, defaultActor: createOwnerActor("local-owner") });
  const base = store.getRevision();
  const operations: Operation[] = [{ kind: "CreateNode", node: rect(id, name) }];
  const applied = store.applyBatch({ expected_revision: base, operations });
  if (!applied.ok) throw new Error(applied.error.message);
  return {
    store,
    document: store.getDocument(),
    journal: { baseRevision: base, operations, updatedAt: store.getDocument().manifest.updated_at },
  };
}

const OPTS = (storage: RecoveryStorage, extra: object = {}) => ({
  storage,
  sessionId: "tab-a",
  appVersion: "test-1",
  now: () => new Date("2026-12-21T10:00:00.000Z"),
  ...extra,
});

function snapshotOf(project: LoadedProject, document: Document, ops: ReturnType<typeof edit>["journal"][] | null) {
  return {
    projectId: project.projectId,
    baseRevision: project.revision,
    baseDocumentRevision: project.documentRevision,
    document,
    ops,
  };
}

const durable = (project: LoadedProject) => ({
  projectId: project.projectId,
  revision: project.revision,
  document: project.document,
  history: project.history,
});

describe("close-time recovery copy (lh-recovery-v1)", () => {
  it("writes a synchronous copy on pagehide and hidden visibilitychange only when the project is dirty", async () => {
    vi.useFakeTimers();
    try {
      const { repo, project } = await openProject("proj-hide");
      const storage = new FakeStorage();
      const session = createProjectSession({
        repository: repo,
        projectId: "proj-hide",
        initialProject: project,
        autosaveDebounceMs: 500,
      });
      const uninstall = installFlushOnHide(() => session, window, document, {
        storage,
        sessionId: "tab-a",
        appVersion: "test-1",
      });

      // Clean project: nothing is written.
      window.dispatchEvent(new Event("pagehide"));
      expect(storage.map.size).toBe(0);

      const edited = edit(project, "Unsaved frame");
      session.markDirty(edited.document, edited.store.exportHistory(), [], edited.journal);
      await vi.advanceTimersByTimeAsync(100); // inside the debounce window

      // Visible does not write; hidden does, synchronously (before any await).
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
      document.dispatchEvent(new Event("visibilitychange"));
      expect(storage.map.size).toBe(0);
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      Reflect.deleteProperty(document, "visibilityState");

      expect([...storage.map.keys()]).toEqual([`${RECOVERY_KEY_PREFIX}proj-hide:tab-a`]);
      const record = JSON.parse([...storage.map.values()][0] as string);
      expect(record).toMatchObject({
        schema: RECOVERY_SCHEMA,
        projectId: "proj-hide",
        sessionId: "tab-a",
        baseRevision: project.revision,
        baseDocumentRevision: project.documentRevision,
        kind: "document",
        appVersion: "test-1",
      });
      expect(Date.parse(record.writtenAt)).not.toBeNaN();
      expect(record.documentJson).toContain("Unsaved frame");

      uninstall();
      session.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("never throws out of the unload handler, even when storage itself throws", async () => {
    const { repo, project } = await openProject("proj-throw");
    const broken: RecoveryStorage = {
      length: 0,
      key: () => null,
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    const session = createProjectSession({
      repository: repo,
      projectId: "proj-throw",
      initialProject: project,
      autosaveDebounceMs: null,
    });
    const uninstall = installFlushOnHide(() => session, window, document, {
      storage: broken,
      sessionId: "tab-a",
      appVersion: "test-1",
    });
    const edited = edit(project, "x");
    session.markDirty(edited.document, edited.store.exportHistory(), [], edited.journal);
    expect(() => window.dispatchEvent(new Event("pagehide"))).not.toThrow();
    uninstall();
    session.dispose();
  });

  it("is cleared after the durable save, and the stale copy is not offered on the next open", async () => {
    const { repo, project } = await openProject("proj-clear");
    const storage = new FakeStorage();
    const session = createProjectSession({
      repository: repo,
      projectId: "proj-clear",
      initialProject: project,
      autosaveDebounceMs: null,
      onDurableSave: () => clearRecoveryCopies(storage, "proj-clear", "tab-a"),
    });
    const edited = edit(project, "Saved later");
    session.markDirty(edited.document, edited.store.exportHistory(), [], edited.journal);
    writeRecoveryCopy(session.getRecoverySnapshot()!, OPTS(storage));
    expect(storage.map.size).toBe(1);

    const saved = await session.save();
    expect(saved.ok).toBe(true);
    expect(storage.map.size).toBe(0);
    expect(session.getRecoverySnapshot()).toBeNull(); // clean again: nothing to copy
    session.dispose();
  });

  it("falls back to the op log when the full document does not fit, with measured sizes", async () => {
    const { project } = await openProject("proj-quota");
    const edited = edit(project, "Quota frame");
    const snapshot = snapshotOf(project, edited.document, [edited.journal]);

    const roomy = new FakeStorage();
    const full = writeRecoveryCopy(snapshot, OPTS(roomy));
    expect(full.kind).toBe("document");
    const fullChars = full.kind === "document" ? full.chars : 0;

    // Same copy against a store whose quota only fits the op log.
    const opsRoomy = new FakeStorage();
    const ops = writeRecoveryCopy(snapshot, OPTS(opsRoomy, { fullMaxChars: 10 }));
    expect(ops.kind).toBe("ops");
    const opsChars = ops.kind === "ops" ? ops.chars : 0;
    expect(opsChars).toBeGreaterThan(0);
    expect(opsChars).toBeLessThan(fullChars);
    const record = JSON.parse([...opsRoomy.map.values()][0] as string);
    expect(record.kind).toBe("ops");
    expect(record.documentJson).toBeUndefined();

    // A browser quota error on the full copy also degrades to the op log.
    const small = new FakeStorage(opsChars + 200);
    const degraded = writeRecoveryCopy(snapshot, OPTS(small));
    expect(degraded.kind).toBe("ops");
    expect(fullChars).toBeGreaterThan(opsChars + 200);

    // The op log restores through the command path onto the durable document.
    const inspected = inspectRecovery(opsRoomy, durable(project));
    expect(inspected.status).toBe("offer");
    if (inspected.status !== "offer") return;
    const store = inspected.buildStore();
    expect(store.getRevision()).toBe(project.documentRevision + 1);
    expect(store.getDocument().manifest.pages[0]?.nodes.map((n) => n.name)).toContain("Quota frame");
    expect(store.exportHistory().past.length).toBeGreaterThan(0);
    expect(inspected.changedLayers).toBe(1);

    console.info(`recovery sizes: full=${fullChars} chars, ops=${opsChars} chars`);
  });

  it("builds a FollowingStore from a recovered copy: an edit to a source follows in the same step", async () => {
    const { project } = await openProject("proj-recovered-follow");
    const rootId = "tpl-card-root";
    const layer = (id: string, kind: Node["kind"], parent: string | null, children: string[] = [], extra: Partial<Node> = {}): Node => ({
      id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: children.map((c) => parseId(c)),
      visible: true, locked: false, geometry: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
      layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
      paint: { kind: "solid", r: 20, g: 40, b: 200, a: 255 }, asset_ref: null, component_ref: null,
      overrides: {}, semantic_role: null, ...extra,
    });
    const document: Document = {
      manifest: {
        format_version: 1, document_id: parseId("doc-recovered"), project_id: parseId("proj-recovered-follow"), title: "T",
        created_at: "0", updated_at: "0", active_branch: null, revision: 1,
        pages: [{ id: parseId("page"), name: "Page", ordered_root_ids: [parseId(`src-${rootId}`)], nodes: [
          layer(`src-${rootId}`, "frame", null, ["src-tpl-card-l0"], { name: rootId }),
          layer("src-tpl-card-l0", "rect", `src-${rootId}`, [], { name: "tpl-card-l0" }),
        ] }],
      },
      tokens: [],
      components: [{
        id: parseId("card"), name: "card", root_node_id: parseId(rootId),
        nodes: [layer(rootId, "frame", null, ["tpl-card-l0"]), layer("tpl-card-l0", "rect", rootId)],
        overrides_whitelist: [],
      }],
    };
    const storage = new FakeStorage();
    const written = writeRecoveryCopy(
      { projectId: "proj-recovered-follow", baseRevision: project.revision, baseDocumentRevision: 1, document, ops: null },
      OPTS(storage),
    );
    expect(written.kind).toBe("document");
    const inspected = inspectRecovery(storage, durable(project));
    expect(inspected.status).toBe("offer");
    if (inspected.status !== "offer") return;
    const store = inspected.buildStore();
    expect(store).toBeInstanceOf(followingStoreClass());
    const applied = store.applyBatch({
      expected_revision: 1,
      operations: [{ kind: "UpdateNode", id: parseId("src-tpl-card-l0"), patch: { geometry: { x: 12, y: 0, width: 40, height: 40, rotation: 0 } } }],
    });
    expect(applied.ok).toBe(true);
    expect(store.getDocument().components[0]!.nodes.find((n) => n.id.value === "tpl-card-l0")?.geometry.x).toBe(12);
  });

  it("stores nothing and sets a flag when even the op log does not fit; the next start reports it", async () => {
    const { project } = await openProject("proj-flag");
    const edited = edit(project, "Too big");
    const storage = new FakeStorage(300); // room for the flag only
    const outcome = writeRecoveryCopy(snapshotOf(project, edited.document, [edited.journal]), OPTS(storage));
    expect(outcome).toMatchObject({ kind: "skipped" });
    expect([...storage.map.keys()].filter((k) => k.startsWith(RECOVERY_KEY_PREFIX))).toEqual([]);
    expect([...storage.map.keys()]).toHaveLength(1); // the small flag

    const next = inspectRecovery(storage, durable(project));
    expect(next).toMatchObject({ status: "skipped" });
    // Reported once.
    expect(inspectRecovery(storage, durable(project))).toEqual({ status: "none" });

    // Without a usable op log (undo/redo broke the chain) the same happens.
    const noOps = new FakeStorage();
    const res = writeRecoveryCopy(snapshotOf(project, edited.document, null), OPTS(noOps, { fullMaxChars: 10 }));
    expect(res).toMatchObject({ kind: "skipped", reason: "too-large" });
  });

  it("does not claim loss when the durable revision moved past the skipped copy", async () => {
    const { project } = await openProject("proj-flag-saved");
    const edited = edit(project, "Landed anyway");
    const storage = new FakeStorage(300);
    writeRecoveryCopy(snapshotOf(project, edited.document, null), OPTS(storage));
    const moved = { ...durable(project), revision: project.revision + 1 };
    expect(inspectRecovery(storage, moved)).toEqual({ status: "none" });
  });

  it("rejects corrupt copies, keeps the durable version and removes the bad copy", async () => {
    const { project } = await openProject("proj-corrupt");
    const edited = edit(project, "Fine");
    const good = new FakeStorage();
    writeRecoveryCopy(snapshotOf(project, edited.document, [edited.journal]), OPTS(good));
    const goodRecord = JSON.parse([...good.map.values()][0] as string);
    const key = [...good.map.keys()][0] as string;

    const variants: Record<string, string> = {
      "not json": "{oops",
      "wrong schema": JSON.stringify({ ...goodRecord, schema: "lh-recovery-v9" }),
      "other project": JSON.stringify({ ...goodRecord, projectId: "someone-else" }),
      "invalid document": JSON.stringify({ ...goodRecord, documentJson: '{"manifest":{}}' }),
      "bad revision": JSON.stringify({ ...goodRecord, baseRevision: -3 }),
      "ops that do not apply": JSON.stringify({
        ...goodRecord,
        kind: "ops",
        documentJson: undefined,
        ops: [{ baseRevision: 99, operations: [], updatedAt: "2026-12-21T10:00:00.000Z" }],
      }),
    };
    for (const [label, text] of Object.entries(variants)) {
      const storage = new FakeStorage();
      storage.map.set(key, text);
      const result = inspectRecovery(storage, durable(project));
      expect(result.status, label).toBe("corrupt");
      expect(storage.map.size, label).toBe(0);
    }
    expect(project.document.manifest.pages[0]?.nodes).toHaveLength(0); // durable data untouched
  });

  it("discards a copy older than the durable revision silently; with several tabs the newest valid copy wins", async () => {
    const { project } = await openProject("proj-multi");
    const edited = edit(project, "Tab edit");
    const storage = new FakeStorage();
    const snap = snapshotOf(project, edited.document, [edited.journal]);

    writeRecoveryCopy(snap, OPTS(storage, { sessionId: "tab-old", now: () => new Date("2026-12-21T09:00:00.000Z") }));
    writeRecoveryCopy(snap, OPTS(storage, { sessionId: "tab-new", now: () => new Date("2026-12-21T10:00:00.000Z") }));
    expect(storage.map.size).toBe(2);

    const offer = inspectRecovery(storage, durable(project));
    expect(offer.status).toBe("offer");
    if (offer.status === "offer") expect(offer.record.sessionId).toBe("tab-new");
    expect([...storage.map.keys()]).toEqual([`${RECOVERY_KEY_PREFIX}proj-multi:tab-new`]);

    // Durable revision moved on (the other save landed): stale, no prompt.
    const stale = inspectRecovery(storage, { ...durable(project), revision: project.revision + 1 });
    expect(stale).toEqual({ status: "none" });
    expect(storage.map.size).toBe(0);

    // Copies of another project are never touched.
    writeRecoveryCopy({ ...snap, projectId: "proj-other" }, OPTS(storage));
    expect(inspectRecovery(storage, durable(project))).toEqual({ status: "none" });
    expect(storage.map.size).toBe(1);
  });

  it("never touches anything but its own keys, never stores credential-like data, and does not use the vault", async () => {
    const { project } = await openProject("proj-secret");
    const storage = new FakeStorage();
    storage.map.set("layouthero:vault", "do-not-touch");
    storage.touched.length = 0;

    const edited = edit(project, "Plain");
    writeRecoveryCopy(snapshotOf(project, edited.document, [edited.journal]), OPTS(storage));
    inspectRecovery(storage, durable(project));
    clearRecoveryCopies(storage, "proj-secret");
    expect(storage.touched.every((k) => k.startsWith("lh-recovery-"))).toBe(true);
    expect(storage.map.get("layouthero:vault")).toBe("do-not-touch");

    const leaky = edit(project, "sk-ABCDEFGHIJKLMNOPQRSTUV");
    const refused = new FakeStorage();
    const outcome = writeRecoveryCopy(snapshotOf(project, leaky.document, [leaky.journal]), OPTS(refused));
    expect(outcome.kind).toBe("skipped");
    expect([...refused.map.values()].join("")).not.toContain("sk-ABCDEF");

    const source = readFileSync("src/storage/recoveryCopy.ts", "utf8");
    expect(source).not.toMatch(/from "[^"]*(secrets|vault)[^"]*"/i);
  });
});
