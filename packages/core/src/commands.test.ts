import { describe, it, expect } from "vitest";
import {
  DocumentStore,
  ERROR_CODES,
  createAiAgentActor,
  createEditorActor,
  createOwnerActor,
  createViewerActor,
  operationsDigest,
  toJson,
  fromJson,
  PINNED_FONT_ID,
  MAX_NODE_DEPTH,
  validateStrict,
  setLayoutBatch,
  updateNodeSizingBatch,
  analyzeNodeLayoutDiagnostics,
  type Batch,
  type Document,
  type Node,
  type Operation,
  type Page,
  parseId,
  FORMAT_VERSION,
} from "./index";

function makeRect(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? `rect-${idValue}`,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: overrides.visible ?? true,
    locked: overrides.locked ?? false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: overrides.min ?? [0, 0],
    max: overrides.max ?? [100, 100],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: overrides.asset_ref ?? null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    ...(overrides.text !== undefined ? { text: overrides.text } : {}),
  };
}

function makePage(idValue: string, nodes: Node[], orderedRootIds: string[]): Page {
  return {
    id: parseId(idValue),
    name: `page-${idValue}`,
    nodes,
    ordered_root_ids: orderedRootIds.map((v) => parseId(v)),
  };
}

function makeDocument(pages: Page[]): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "Test",
      created_at: "2026-12-17T00:00:00Z",
      updated_at: "2026-12-17T00:00:00Z",
      pages,
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function makeStore(pages: Page[]): DocumentStore {
  return new DocumentStore({ document: makeDocument(pages) });
}

describe("DocumentStore commands (M1-03)", () => {
  it("applyBatch increments revision", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const store = makeStore([page]);
    const rev = store.getRevision();
    const result = store.applyBatch({
      expected_revision: rev,
      operations: [
        {
          kind: "SetStyle",
          id: root.id,
          paint: { kind: "solid", r: 1, g: 2, b: 3, a: 4 },
        },
      ],
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.revision).toBe(rev + 1);
      expect(store.getRevision()).toBe(rev + 1);
    }
  });

  it("refuses a command it does not know, and writes nothing of its batch", () => {
    const root = makeRect("root");
    const store = makeStore([makePage("page-1", [root], ["root"])]);
    const rev = store.getRevision();
    const result = store.applyBatch({
      expected_revision: rev,
      operations: [
        { kind: "SetStyle", id: root.id, paint: { kind: "solid", r: 1, g: 2, b: 3, a: 4 } },
        { kind: "PublishLibrary", version: "v1" } as unknown as Operation,
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatchObject({ code: "VALIDATION", message: "Unknown command 'PublishLibrary'" });
    expect(store.getRevision()).toBe(rev);
  });

  it("stale expected_revision conflicts", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const store = makeStore([page]);
    const rev = store.getRevision();
    store.applyBatch({
      expected_revision: rev,
      operations: [
        {
          kind: "SetStyle",
          id: root.id,
          paint: { kind: "solid", r: 1, g: 2, b: 3, a: 4 },
        },
      ],
    });
    const res = store.applyBatch({
      expected_revision: rev,
      operations: [
        {
          kind: "SetStyle",
          id: root.id,
          paint: { kind: "solid", r: 9, g: 9, b: 9, a: 9 },
        },
      ],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe(ERROR_CODES.REVISION_CONFLICT);
  });

  it("idempotent replay returns cached result and rejects payload mismatch", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const store = makeStore([page]);
    const rev = store.getRevision();
    const key = "key-1";
    const first = store.applyBatch({
      expected_revision: rev,
      idempotency_key: key,
      operations: [
        {
          kind: "SetStyle",
          id: root.id,
          paint: { kind: "solid", r: 1, g: 2, b: 3, a: 4 },
        },
      ],
    });
    expect(first.ok).toBe(true);
    const firstRev = first.ok ? first.value.revision : -1;
    const replayed = store.applyBatch({
      expected_revision: rev,
      idempotency_key: key,
      operations: [
        {
          kind: "SetStyle",
          id: root.id,
          paint: { kind: "solid", r: 1, g: 2, b: 3, a: 4 },
        },
      ],
    });
    expect(replayed.ok).toBe(true);
    if (replayed.ok) {
      expect(replayed.value.revision).toBe(firstRev);
      expect(store.getRevision()).toBe(firstRev);
    }

    // Same key + same expected_revision + different payload -> IDEMPOTENCY_MISMATCH
    const mismatch = store.applyBatch({
      expected_revision: rev,
      idempotency_key: key,
      operations: [
        {
          kind: "SetStyle",
          id: root.id,
          paint: { kind: "solid", r: 9, g: 9, b: 9, a: 9 },
        },
      ],
    });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.error.code).toBe(ERROR_CODES.IDEMPOTENCY_MISMATCH);

    // Reused key at current revision -> IDEMPOTENCY_MISMATCH
    const reused = store.applyBatch({
      expected_revision: firstRev,
      idempotency_key: key,
      operations: [
        {
          kind: "SetStyle",
          id: root.id,
          paint: { kind: "solid", r: 1, g: 2, b: 3, a: 4 },
        },
      ],
    });
    expect(reused.ok).toBe(false);
    if (!reused.ok) expect(reused.error.code).toBe(ERROR_CODES.IDEMPOTENCY_MISMATCH);
  });

  it("undo and redo publish new monotonic revisions and detect conflicts", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const store = makeStore([page]);
    const rev = store.getRevision();
    const res1 = store.applyBatch({
      expected_revision: rev,
      operations: [
        {
          kind: "SetStyle",
          id: root.id,
          paint: { kind: "solid", r: 1, g: 2, b: 3, a: 4 },
        },
      ],
    });
    expect(res1.ok).toBe(true);
    expect(store.getRevision()).toBe(rev + 1);

    const undone = store.undo();
    expect(undone.ok).toBe(true);
    if (undone.ok) {
      expect(undone.value.revision).toBe(rev + 2);
      expect(undone.value.undo_ref).toBe(rev);
      expect(store.getRevision()).toBe(rev + 2);
      expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint.kind).toBe("none");
    }

    const redone = store.redo();
    expect(redone.ok).toBe(true);
    if (redone.ok) {
      expect(redone.value.revision).toBe(rev + 3);
      expect(store.getRevision()).toBe(rev + 3);
      expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint.kind).toBe("solid");
    }

    // Stale undo_ref conflict when another edit happened
    const res2 = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "UpdateNode", id: root.id, patch: { name: "after" } }],
    });
    expect(res2.ok).toBe(true);
    const conflict = store.undo({
      expected_revision: store.getRevision(),
      undo_ref: res1.ok ? res1.value.undo_ref : null,
    });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error.code).toBe(ERROR_CODES.REVISION_CONFLICT);
  });

  it("nothing to undo on empty store", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const store = makeStore([page]);
    const err = store.undo();
    expect(err.ok).toBe(false);
    if (!err.ok) expect(err.error.code).toBe(ERROR_CODES.NOTHING_TO_UNDO);
  });

  it("restores an older snapshot as one revision and one undo returns the later edits", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const store = makeStore([page]);
    const rename = (name: string) => {
      const result = store.applyBatch({
        expected_revision: store.getRevision(),
        operations: [{ kind: "UpdateNode", id: root.id, patch: { name } }],
      });
      expect(result.ok).toBe(true);
    };
    rename("a");
    rename("b");
    rename("c");
    expect(store.getRevision()).toBe(4);
    const nodeName = () => store.getDocument().manifest.pages[0]!.nodes[0]!.name;

    const stale = store.restore({ expected_revision: 1, target_revision: 1 });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.code).toBe(ERROR_CODES.REVISION_CONFLICT);
    expect(store.getRevision()).toBe(4);
    expect(nodeName()).toBe("c");

    const missing = store.restore({ expected_revision: 4, target_revision: 99 });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe(ERROR_CODES.NOTHING_TO_UNDO);
    expect(nodeName()).toBe("c");

    const denied = store.restore({
      expected_revision: 4,
      target_revision: 1,
      actor: createViewerActor("viewer"),
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.error.code).toBe(ERROR_CODES.FORBIDDEN);
    expect(store.getRevision()).toBe(4);

    const restored = store.restore({ expected_revision: 4, target_revision: 1 });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.value.revision).toBe(5);
    expect(restored.value.undo_ref).toBe(1);
    expect(nodeName()).toBe("rect-root");
    expect(store.getDocument().manifest.format_version).toBe(FORMAT_VERSION);

    const undone = store.undo({ expected_revision: 5 });
    expect(undone.ok).toBe(true);
    expect(store.getRevision()).toBe(6);
    expect(nodeName()).toBe("c");

    const older = store.undo({ expected_revision: 6 });
    expect(older.ok).toBe(true);
    expect(store.getRevision()).toBe(7);
    expect(nodeName()).toBe("b");

    const redone = store.redo({ expected_revision: 7 });
    expect(redone.ok).toBe(true);
    expect(nodeName()).toBe("c");
  });

  it("nothing to redo on empty store", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const store = makeStore([page]);
    const err = store.redo();
    expect(err.ok).toBe(false);
    if (!err.ok) expect(err.error.code).toBe(ERROR_CODES.NOTHING_TO_REDO);
  });

  it("exports bounded history and hydrates undo/redo across stores", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const store = new DocumentStore({ document: makeDocument([page]), maxHistoryEntries: 2 });
    for (const name of ["a", "b", "c"]) {
      const result = store.applyBatch({
        expected_revision: store.getRevision(),
        operations: [{ kind: "UpdateNode", id: root.id, patch: { name } }],
      });
      expect(result.ok).toBe(true);
    }
    expect(store.getRevision()).toBe(4);
    const snapshot = store.exportHistory();
    expect(snapshot.past.map((entry) => entry.target_revision)).toEqual([2, 3]);
    expect(snapshot.future).toEqual([]);

    const hydrated = new DocumentStore({
      document: store.getDocument(),
      history: snapshot,
      maxHistoryEntries: 2,
    });
    const undone1 = hydrated.undo();
    expect(undone1.ok).toBe(true);
    expect(hydrated.getDocument().manifest.pages[0]!.nodes[0]!.name).toBe("b");
    const undone2 = hydrated.undo();
    expect(undone2.ok).toBe(true);
    expect(hydrated.getDocument().manifest.pages[0]!.nodes[0]!.name).toBe("a");
    const tooFar = hydrated.undo();
    expect(tooFar.ok).toBe(false);
    if (!tooFar.ok) expect(tooFar.error.code).toBe(ERROR_CODES.NOTHING_TO_UNDO);
    const redone = hydrated.redo();
    expect(redone.ok).toBe(true);
    expect(hydrated.getDocument().manifest.pages[0]!.nodes[0]!.name).toBe("b");
    expect(hydrated.getRevision()).toBe(7);
    expect(hydrated.exportHistory().future).toHaveLength(1);
  });

  it("ignores invalid hydrated history entries and enforces bounded history options", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const store = makeStore([page]);
    expect(
      store.applyBatch({
        expected_revision: 1,
        operations: [{ kind: "UpdateNode", id: root.id, patch: { name: "a" } }],
      }).ok,
    ).toBe(true);
    const snapshot = store.exportHistory();
    snapshot.past.push({ ...snapshot.past[0]!, target_revision: 999 });
    snapshot.future.push({ ...snapshot.past[0]!, target_revision: 999 });

    const hydrated = new DocumentStore({
      document: store.getDocument(),
      history: snapshot,
    });
    expect(hydrated.exportHistory().past).toHaveLength(1);
    expect(hydrated.exportHistory().future).toHaveLength(0);
    expect(hydrated.undo().ok).toBe(true);

    const noHistory = new DocumentStore({
      document: makeDocument([page]),
      maxHistoryEntries: 0,
    });
    expect(
      noHistory.applyBatch({
        expected_revision: 1,
        operations: [{ kind: "UpdateNode", id: root.id, patch: { name: "x" } }],
      }).ok,
    ).toBe(true);
    expect(noHistory.exportHistory()).toEqual({ past: [], future: [] });
    expect(noHistory.undo().ok).toBe(false);

    expect(
      () => new DocumentStore({ document: makeDocument([page]), maxHistoryEntries: -1 }),
    ).toThrow(/maxHistoryEntries/);
  });

  it("updateNode changes node fields", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const store = makeStore([page]);
    const rev = store.getRevision();
    const result = store.applyBatch({
      expected_revision: rev,
      operations: [
        {
          kind: "UpdateNode",
          id: root.id,
          patch: { name: "renamed", visible: false },
        },
      ],
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      const node = store.getDocument().manifest.pages[0]!.nodes[0]!;
      expect(node.name).toBe("renamed");
      expect(node.visible).toBe(false);
    }
  });

  it("setLayout changes node layout", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const store = makeStore([page]);
    const rev = store.getRevision();
    const result = store.applyBatch({
      expected_revision: rev,
      operations: [
        {
          kind: "SetLayout",
          id: root.id,
          layout: {
            kind: "row",
            gap: 8,
            padding: { top: 4, right: 4, bottom: 4, left: 4 },
            align: "start",
          },
        },
      ],
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      const node = store.getDocument().manifest.pages[0]!.nodes[0]!;
      expect(node.layout.kind).toBe("row");
    }
  });

  it("createNode and moveNode keep symmetric strict graph", () => {
    const root = makeRect("root");
    const child = makeRect("child", { parent_id: root.id });
    root.children = [child.id];
    const page = makePage("page-1", [root, child], ["root"]);
    const store = makeStore([page]);

    const newParent = makeRect("new-parent", { kind: "frame" });
    const createRes = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "CreateNode", node: newParent }],
    });
    expect(createRes.ok).toBe(true);
    expect(validateStrict(store.getDocument()).ok).toBe(true);

    const moveRes = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "MoveNode",
          id: child.id,
          parent_id: newParent.id,
          index: 0,
        },
      ],
    });
    expect(moveRes.ok).toBe(true);
    expect(validateStrict(store.getDocument()).ok).toBe(true);

    const doc = store.getDocument();
    const rootAfter = doc.manifest.pages[0]!.nodes.find((n) => n.id.value === root.id.value)!;
    const newParentAfter = doc.manifest.pages[0]!.nodes.find(
      (n) => n.id.value === newParent.id.value
    )!;
    const childAfter = doc.manifest.pages[0]!.nodes.find((n) => n.id.value === child.id.value)!;
    expect(rootAfter.children).toEqual([]);
    expect(newParentAfter.children.map((c) => c.value)).toEqual([child.id.value]);
    expect(childAfter.parent_id?.value).toBe(newParent.id.value);

    // Cycle move must fail atomically without mutating document
    const cycleRes = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "MoveNode", id: newParent.id, parent_id: child.id }],
    });
    expect(cycleRes.ok).toBe(false);
    if (!cycleRes.ok) expect(cycleRes.error.code).toBe(ERROR_CODES.VALIDATION);
  });

  it("deleteNode removes subtree symmetrically, blocks ID reallocation, and undo restores", () => {
    const root = makeRect("root");
    const child = makeRect("child", { parent_id: root.id });
    const grandchild = makeRect("grandchild", { parent_id: child.id });
    child.children = [grandchild.id];
    root.children = [child.id];
    const page = makePage("page-1", [root, child, grandchild], ["root"]);
    const store = makeStore([page]);

    const delRes = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "DeleteNode", id: child.id }],
    });
    expect(delRes.ok).toBe(true);
    expect(validateStrict(store.getDocument()).ok).toBe(true);
    const doc = store.getDocument();
    expect(doc.manifest.pages[0]!.nodes.map((n) => n.id.value)).toEqual(["root"]);
    expect(doc.manifest.pages[0]!.nodes[0]!.children).toEqual([]);

    // Deleted ID cannot be silently reallocated via CreateNode
    const realloc = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "CreateNode", node: makeRect("grandchild") }],
    });
    expect(realloc.ok).toBe(false);
    if (!realloc.ok) expect(realloc.error.code).toBe(ERROR_CODES.VALIDATION);

    // Undo restores the deleted subtree with original IDs at a new revision
    const undone = store.undo();
    expect(undone.ok).toBe(true);
    expect(validateStrict(store.getDocument()).ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.length).toBe(3);
  });

  it("previewBatch returns diff without mutating document", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const store = makeStore([page]);
    const rev = store.getRevision();
    const added = makeRect("added", { parent_id: root.id });
    const preview = store.previewBatch({
      expected_revision: rev,
      operations: [
        { kind: "CreateNode", node: added },
        {
          kind: "SetStyle",
          id: root.id,
          paint: { kind: "solid", r: 9, g: 9, b: 9, a: 9 },
        },
      ],
    });
    expect(preview.ok).toBe(true);
    if (preview.ok) {
      expect(preview.value.base_revision).toBe(rev);
      expect(preview.value.revision).toBe(rev + 1);
      expect(preview.value.diff.added_ids.map((i) => i.value)).toEqual(["added"]);
      expect(preview.value.diff.modified_ids.map((i) => i.value)).toEqual(["root"]);
      expect(preview.value.diff.removed_ids).toEqual([]);
      expect(store.getRevision()).toBe(rev);
      expect(store.getDocument().manifest.pages[0]!.nodes.length).toBe(1);
    }
  });

  it("enforces actor/permission hook, single-use approvals, and locked ancestors", () => {
    const root = makeRect("root");
    const child = makeRect("child", { parent_id: root.id });
    root.children = [child.id];
    const store = makeStore([makePage("page-1", [root, child], ["root"])]);

    const viewer = createViewerActor("v1");
    const ops = [
      {
        kind: "SetStyle" as const,
        id: child.id,
        paint: { kind: "solid" as const, r: 1, g: 2, b: 3, a: 255 },
      },
    ];
    const previewViewer = store.previewBatch({ expected_revision: store.getRevision(), operations: ops }, viewer);
    expect(previewViewer.ok).toBe(true);

    const deniedApply = store.applyBatch({ expected_revision: store.getRevision(), operations: ops }, viewer);
    expect(deniedApply.ok).toBe(false);
    if (!deniedApply.ok) expect(deniedApply.error.code).toBe(ERROR_CODES.FORBIDDEN);

    const ai = createAiAgentActor("ai-1");
    const deniedAi = store.applyBatch({ expected_revision: store.getRevision(), operations: ops }, ai);
    expect(deniedAi.ok).toBe(false);
    if (!deniedAi.ok) expect(deniedAi.error.code).toBe(ERROR_CODES.FORBIDDEN);

    const approval = {
      id: "appr-1",
      actor_id: ai.id,
      expected_revision: store.getRevision(),
      operations_digest: operationsDigest(ops),
      single_use: true,
    };
    const approvedAi = store.applyBatch(
      { expected_revision: store.getRevision(), operations: ops },
      ai,
      approval
    );
    expect(approvedAi.ok).toBe(true);

    // Reusing single-use approval fails
    const reuseApproval = store.applyBatch(
      { expected_revision: store.getRevision(), operations: ops },
      ai,
      approval
    );
    expect(reuseApproval.ok).toBe(false);
    if (!reuseApproval.ok) expect(reuseApproval.error.code).toBe(ERROR_CODES.FORBIDDEN);

    // Lock root -> mutating child fails with LOCKED, unlock-only on root succeeds
    const owner = createOwnerActor("owner");
    const lockedRes = store.applyBatch(
      {
        expected_revision: store.getRevision(),
        operations: [{ kind: "UpdateNode", id: root.id, patch: { locked: true } }],
      },
      owner
    );
    expect(lockedRes.ok).toBe(true);

    const mutateChild = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: ops,
    });
    expect(mutateChild.ok).toBe(false);
    if (!mutateChild.ok) expect(mutateChild.error.code).toBe(ERROR_CODES.LOCKED);

    const unlockRoot = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "UpdateNode", id: root.id, patch: { locked: false } }],
    });
    expect(unlockRoot.ok).toBe(true);
  });

  it("rejects invalid batch via validation", () => {
    const root = makeRect("root");
    const page = makePage("page-1", [root], ["root"]);
    const store = makeStore([page]);
    const rev = store.getRevision();
    const result = store.applyBatch({
      expected_revision: rev,
      operations: [
        {
          kind: "UpdateNode",
          id: root.id,
          patch: { geometry: { x: 0, y: 0, width: -5, height: 10, rotation: 0 } },
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe(ERROR_CODES.VALIDATION);
    expect(store.getRevision()).toBe(rev);
  });

  it("fuzzes valid randomized batch sequences while maintaining strict invariants", () => {
    function makeRng(seed: number) {
      let s = seed >>> 0;
      return {
        next(): number {
          s ^= s << 13;
          s ^= s >>> 17;
          s ^= s << 5;
          return s >>> 0;
        },
        range(max: number): number {
          return this.next() % max;
        },
      };
    }

    const nodeDepth = (doc: Document, idVal: string): number => {
      let depth = 0;
      let cur: string | null = idVal;
      while (cur !== null) {
        const parent = doc.manifest.pages[0]!.nodes.find((n) => n.id.value === cur)?.parent_id?.value ?? null;
        if (parent !== null) depth += 1;
        cur = parent;
      }
      return depth;
    };

    const isDescendant = (doc: Document, ancestorVal: string, candVal: string): boolean => {
      let cur: string | null = candVal;
      while (cur !== null) {
        if (cur === ancestorVal) return true;
        cur = doc.manifest.pages[0]!.nodes.find((n) => n.id.value === cur)?.parent_id?.value ?? null;
      }
      return false;
    };

    const subtreeMaxDepth = (doc: Document, idVal: string): number => {
      const node = doc.manifest.pages[0]!.nodes.find((n) => n.id.value === idVal);
      if (!node) return 0;
      let maxChild = 0;
      for (const c of node.children) {
        maxChild = Math.max(maxChild, 1 + subtreeMaxDepth(doc, c.value));
      }
      return maxChild;
    };

    for (const seed of [0xa11ce, 0xbeefcafe, 0xdead1234]) {
      const rng = makeRng(seed);
      const store = makeStore([makePage("page-1", [makeRect("root")], ["root"])]);
      let seq = 0;
      let lastRev = store.getRevision();
      const cachedBatches: Batch[] = [];

      for (let step = 0; step < 120; step++) {
        const nodes = store.getDocument().manifest.pages[0]!.nodes;
        const choice = rng.range(10);

        if (choice === 0 && step > 5) {
          let undoneCount = 0;
          const target = 1 + rng.range(3);
          for (let u = 0; u < target; u++) {
            const snapBefore = toJson(store.getDocument());
            const undoRes = store.undo();
            if (undoRes.ok) {
              expect(undoRes.value.revision).toBe(lastRev + 1);
              lastRev = undoRes.value.revision;
              expect(validateStrict(store.getDocument()).ok).toBe(true);
              undoneCount += 1;
            } else {
              expect(undoRes.error.code).toBe(ERROR_CODES.NOTHING_TO_UNDO);
              expect(toJson(store.getDocument())).toBe(snapBefore);
              break;
            }
          }
          for (let r = 0; r < undoneCount; r++) {
            const redoRes = store.redo();
            expect(redoRes.ok).toBe(true);
            if (redoRes.ok) {
              expect(redoRes.value.revision).toBe(lastRev + 1);
              lastRev = redoRes.value.revision;
              expect(validateStrict(store.getDocument()).ok).toBe(true);
            }
          }
          continue;
        }

        if (choice === 1 && cachedBatches.length > 0) {
          const batch = cachedBatches[rng.range(cachedBatches.length)]!;
          const snapBefore = toJson(store.getDocument());
          const replayed = store.applyBatch(batch);
          expect(replayed.ok).toBe(true);
          expect(store.getRevision()).toBe(lastRev);
          expect(toJson(store.getDocument())).toBe(snapBefore);
          if (replayed.ok) {
            expect(replayed.value.revision).toBe(batch.expected_revision + 1);
          }
          continue;
        }

        const ops: Operation[] = [];
        const opCount = 1 + rng.range(3);
        for (let k = 0; k < opCount; k++) {
          const opKind = rng.range(6);
          if (opKind === 0 || opKind === 1) {
            seq += 1;
            const id = parseId(`fz-${seed}-${seq}`);
            let parentId = null;
            if (nodes.length > 0 && rng.range(4) !== 0) {
              const p = nodes[rng.range(nodes.length)]!;
              if (
                nodeDepth(store.getDocument(), p.id.value) + 1 < MAX_NODE_DEPTH &&
                !ops.some((o) => o.kind === "DeleteNode")
              ) {
                parentId = p.id;
              }
            }
            ops.push({
              kind: "CreateNode",
              node: makeRect(id.value, {
                kind: "frame",
                parent_id: parentId,
                geometry: { x: 0, y: 0, width: 10 + rng.range(200), height: 10 + rng.range(200), rotation: 0 },
              }),
            });
          } else if (opKind === 2 && nodes.length > 0) {
            const target = nodes[rng.range(nodes.length)]!;
            ops.push({
              kind: "UpdateNode",
              id: target.id,
              patch: {
                name: `n-${step}-${rng.range(100)}`,
                visible: rng.range(2) === 0,
                geometry: {
                  x: rng.range(500) - 100,
                  y: rng.range(500) - 100,
                  width: 1 + rng.range(300),
                  height: 1 + rng.range(300),
                  rotation: 0,
                },
              },
            });
          } else if (opKind === 3 && nodes.length > 0) {
            const target = nodes[rng.range(nodes.length)]!;
            ops.push({
              kind: "SetStyle",
              id: target.id,
              paint: {
                kind: "solid",
                r: rng.range(256),
                g: rng.range(256),
                b: rng.range(256),
                a: 255,
              },
            });
          } else if (opKind === 4 && ops.length === 0 && nodes.length >= 2) {
            const target = nodes[rng.range(nodes.length)]!;
            let newParent = null;
            if (rng.range(3) !== 0) {
              const cand = nodes[rng.range(nodes.length)]!;
              const depthOk =
                nodeDepth(store.getDocument(), cand.id.value) +
                  1 +
                  subtreeMaxDepth(store.getDocument(), target.id.value) <=
                MAX_NODE_DEPTH;
              if (!isDescendant(store.getDocument(), target.id.value, cand.id.value) && depthOk) {
                newParent = cand.id;
              }
            }
            ops.push({
              kind: "MoveNode",
              id: target.id,
              parent_id: newParent,
              index: rng.range(nodes.length + 2),
            });
          } else if (opKind === 5 && ops.length === 0 && nodes.length > 2) {
            const target = nodes[rng.range(nodes.length)]!;
            ops.push({ kind: "DeleteNode", id: target.id });
            break;
          } else if (nodes.length > 0) {
            const target = nodes[rng.range(nodes.length)]!;
            ops.push({
              kind: "SetLayout",
              id: target.id,
              layout: {
                kind: "row",
                gap: rng.range(20),
                padding: { top: 0, right: 0, bottom: 0, left: 0 },
                align: "start",
              },
            });
          }
        }

        if (ops.length === 0) continue;
        const key = rng.range(3) === 0 ? `idem-${seed}-${step}` : undefined;
        const batch: Batch = {
          expected_revision: store.getRevision(),
          idempotency_key: key,
          operations: ops,
        };

        const preview = store.previewBatch(batch);
        expect(preview.ok).toBe(true);
        if (!preview.ok) continue;
        expect(preview.value.base_revision).toBe(lastRev);
        expect(preview.value.revision).toBe(lastRev + 1);
        expect(store.getRevision()).toBe(lastRev);

        const applied = store.applyBatch(batch);
        expect(applied.ok).toBe(true);
        if (!applied.ok) continue;
        expect(applied.value.revision).toBe(preview.value.revision);
        expect(applied.value.changed_ids).toEqual(preview.value.changed_ids);
        lastRev = applied.value.revision;

        expect(validateStrict(store.getDocument()).ok).toBe(true);
        const back = fromJson(toJson(store.getDocument()));
        expect(validateStrict(back).ok).toBe(true);

        if (key !== undefined) {
          cachedBatches.push(batch);
        }
      }
    }
  }, 30_000); // CPU-bound fuzz: ~1 s alone, >5 s under parallel workspace runs

  it("fuzzes invalid randomized batches and verifies zero partial mutation rollback", () => {
    function makeRng(seed: number) {
      let s = seed >>> 0;
      return {
        next(): number {
          s ^= s << 13;
          s ^= s >>> 17;
          s ^= s << 5;
          return s >>> 0;
        },
        range(max: number): number {
          return this.next() % max;
        },
      };
    }

    for (const seed of [0x11112222, 0x33334444, 0x55556666]) {
      const rng = makeRng(seed);
      const root = makeRect("root");
      const frame = makeRect("fz-frame", { kind: "frame" });
      const child = makeRect("fz-child", { parent_id: frame.id });
      frame.children = [child.id];
      const locked = makeRect("fz-locked", { kind: "frame", locked: true });
      const lockedChild = makeRect("fz-locked-child", { parent_id: locked.id });
      locked.children = [lockedChild.id];
      const toDelete = makeRect("fz-deleted", { parent_id: frame.id });
      frame.children.push(toDelete.id);

      const store = makeStore([
        makePage("page-1", [root, frame, child, toDelete, locked, lockedChild], [
          "root",
          "fz-frame",
          "fz-locked",
        ]),
      ]);
      const initRes = store.applyBatch({
        expected_revision: store.getRevision(),
        idempotency_key: "seed-init",
        operations: [{ kind: "DeleteNode", id: toDelete.id }],
      });
      expect(initRes.ok).toBe(true);

      const baselineJson = toJson(store.getDocument());
      const baselineRev = store.getRevision();

      for (let trial = 0; trial < 120; trial++) {
        const validPrefix: Operation = {
          kind: "SetStyle",
          id: root.id,
          paint: { kind: "solid", r: trial % 250, g: 10, b: 20, a: 255 },
        };
        let expectedRev = baselineRev;
        let key: string | undefined = undefined;
        let actor = createOwnerActor("local-owner");
        let invalidOp: Operation = validPrefix;

        switch (rng.range(11)) {
          case 0:
            expectedRev = baselineRev - 1;
            break;
          case 1:
            key = "seed-init";
            break;
          case 2:
            invalidOp = { kind: "CreateNode", node: makeRect("fz-child") };
            break;
          case 3:
            invalidOp = { kind: "CreateNode", node: makeRect("fz-deleted") };
            break;
          case 4:
            invalidOp = {
              kind: "CreateNode",
              node: makeRect("missing-p-child", { parent_id: parseId("does-not-exist") }),
            };
            break;
          case 5:
            invalidOp = { kind: "MoveNode", id: frame.id, parent_id: child.id };
            break;
          case 6:
            invalidOp = {
              kind: "CreateNode",
              node: makeRect(`bad-geom-${trial}`, {
                geometry:
                  rng.range(2) === 0
                    ? { x: 0, y: 0, width: -5, height: 10, rotation: 0 }
                    : { x: Number.NaN, y: 0, width: 10, height: 10, rotation: 0 },
              }),
            };
            break;
          case 7:
            invalidOp = {
              kind: "SetLayout",
              id: frame.id,
              layout: {
                kind: "row",
                gap: -1001,
                padding: { top: 0, right: 0, bottom: 0, left: 0 },
                align: "start",
              },
            };
            break;
          case 8:
            invalidOp = { kind: "DeleteNode", id: parseId("non-existent-node") };
            break;
          case 9:
            invalidOp = { kind: "SetStyle", id: lockedChild.id, paint: { kind: "none" } };
            break;
          default:
            actor = rng.range(2) === 0 ? createViewerActor("v") : createAiAgentActor("ai");
            break;
        }

        const res = store.applyBatch(
          {
            expected_revision: expectedRev,
            idempotency_key: key,
            operations: [validPrefix, invalidOp],
          },
          actor
        );
        expect(res.ok).toBe(false);
        expect(store.getRevision()).toBe(baselineRev);
        expect(toJson(store.getDocument())).toBe(baselineJson);
        expect(validateStrict(store.getDocument()).ok).toBe(true);
      }
    }
  });

  it("rejects replay of undone operation without re-execution or approval renewal, and restores retry on redo", () => {
    const root = makeRect("root");
    const store = makeStore([makePage("page-1", [root], ["root"])]);
    const ai = createAiAgentActor("ai-1");
    const owner = createOwnerActor("owner-1");

    const aiOps: Operation[] = [
      {
        kind: "SetStyle",
        id: root.id,
        paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 },
      },
    ];
    const rev1 = store.getRevision();
    const approval = {
      id: "appr-single-1",
      actor_id: ai.id,
      expected_revision: rev1,
      operations_digest: operationsDigest(aiOps),
      single_use: true,
    };
    const aiBatch: Batch = {
      expected_revision: rev1,
      idempotency_key: "k-ai-1",
      operations: aiOps,
    };

    const rAi = store.applyBatch(aiBatch, ai, approval);
    expect(rAi.ok).toBe(true);
    if (!rAi.ok) return;
    expect(rAi.value.revision).toBe(rev1 + 1);

    // Ordinary retry before undo returns cached result.
    const rAiRetry = store.applyBatch(aiBatch, ai, approval);
    expect(rAiRetry.ok).toBe(true);
    if (rAiRetry.ok) expect(rAiRetry.value).toEqual(rAi.value);

    // Owner applies second batch.
    const ownerBatch: Batch = {
      expected_revision: rAi.value.revision,
      idempotency_key: "k-owner-2",
      operations: [{ kind: "UpdateNode", id: root.id, patch: { name: "edited" } }],
    };
    const rOwner = store.applyBatch(ownerBatch, owner);
    expect(rOwner.ok).toBe(true);
    if (!rOwner.ok) return;

    // Undo owner's batch -> aiBatch remains active, ownerBatch is undone.
    const u1 = store.undo({ actor: owner });
    expect(u1.ok).toBe(true);
    if (!u1.ok) return;
    expect(u1.value.revision).toBe(rev1 + 3);

    // Active aiBatch still retries cleanly.
    const aiStillActive = store.applyBatch(aiBatch, ai, approval);
    expect(aiStillActive.ok).toBe(true);
    if (aiStillActive.ok) expect(aiStillActive.value).toEqual(rAi.value);

    // Undone ownerBatch replay must be rejected without mutating document or revision.
    const revBeforeReplay = store.getRevision();
    const snapBeforeReplay = toJson(store.getDocument());
    const ownerReplay = store.applyBatch(ownerBatch, owner);
    expect(ownerReplay.ok).toBe(false);
    if (!ownerReplay.ok) expect(ownerReplay.error.code).toBe(ERROR_CODES.REVISION_CONFLICT);
    expect(store.getRevision()).toBe(revBeforeReplay);
    expect(toJson(store.getDocument())).toBe(snapBeforeReplay);

    // Payload mismatch on undone key still returns IDEMPOTENCY_MISMATCH.
    const mismatchUndone = store.applyBatch(
      {
        expected_revision: ownerBatch.expected_revision,
        idempotency_key: "k-owner-2",
        operations: [{ kind: "SetStyle", id: root.id, paint: { kind: "none" } }],
      },
      owner
    );
    expect(mismatchUndone.ok).toBe(false);
    if (!mismatchUndone.ok) expect(mismatchUndone.error.code).toBe(ERROR_CODES.IDEMPOTENCY_MISMATCH);

    // Reusing undone key at current revision returns IDEMPOTENCY_MISMATCH.
    const reuseUndoneKey = store.applyBatch(
      {
        expected_revision: store.getRevision(),
        idempotency_key: "k-owner-2",
        operations: ownerBatch.operations,
      },
      owner
    );
    expect(reuseUndoneKey.ok).toBe(false);
    if (!reuseUndoneKey.ok) expect(reuseUndoneKey.error.code).toBe(ERROR_CODES.IDEMPOTENCY_MISMATCH);

    // Undo aiBatch as well.
    const u2 = store.undo({ actor: owner });
    expect(u2.ok).toBe(true);
    if (!u2.ok) return;
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint.kind).toBe("none");

    // Replaying undone aiBatch must be rejected and must not re-apply or renew approval.
    const errAiReplay = store.applyBatch(aiBatch, ai, approval);
    expect(errAiReplay.ok).toBe(false);
    if (!errAiReplay.ok) expect(errAiReplay.error.code).toBe(ERROR_CODES.REVISION_CONFLICT);
    expect(store.getRevision()).toBe(u2.value.revision);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint.kind).toBe("none");

    // Single-use approval stays consumed even with a fresh idempotency key.
    const errReusedApproval = store.applyBatch(
      {
        expected_revision: store.getRevision(),
        idempotency_key: "k-ai-fresh",
        operations: aiOps,
      },
      ai,
      approval
    );
    expect(errReusedApproval.ok).toBe(false);
    if (!errReusedApproval.ok) expect(errReusedApproval.error.code).toBe(ERROR_CODES.FORBIDDEN);

    // Redoing aiBatch restores active lineage at a new monotonic revision.
    const redoneAi = store.redo({ actor: owner });
    expect(redoneAi.ok).toBe(true);
    if (!redoneAi.ok) return;
    expect(redoneAi.value.revision).toBe(u2.value.revision + 1);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint.kind).toBe("solid");

    const aiAfterRedo = store.applyBatch(aiBatch, ai, approval);
    expect(aiAfterRedo.ok).toBe(true);
    if (aiAfterRedo.ok) expect(aiAfterRedo.value).toEqual(rAi.value);
    expect(store.getRevision()).toBe(redoneAi.value.revision);

    // Single-use approval remains consumed after redo.
    const errApprovalAfterRedo = store.applyBatch(
      {
        expected_revision: store.getRevision(),
        idempotency_key: "k-ai-fresh-2",
        operations: aiOps,
      },
      ai,
      approval
    );
    expect(errApprovalAfterRedo.ok).toBe(false);
    if (!errApprovalAfterRedo.ok) expect(errApprovalAfterRedo.error.code).toBe(ERROR_CODES.FORBIDDEN);

    // Undo again and overwrite future with a new edit -> permanently undone.
    const u3 = store.undo({ actor: owner });
    expect(u3.ok).toBe(true);
    if (!u3.ok) return;
    const overwrite = store.applyBatch(
      {
        expected_revision: u3.value.revision,
        idempotency_key: "k-owner-new",
        operations: [
          { kind: "SetStyle", id: root.id, paint: { kind: "solid", r: 1, g: 1, b: 1, a: 255 } },
        ],
      },
      owner
    );
    expect(overwrite.ok).toBe(true);

    const permUndone = store.applyBatch(aiBatch, ai, approval);
    expect(permUndone.ok).toBe(false);
    if (!permUndone.ok) expect(permUndone.error.code).toBe(ERROR_CODES.REVISION_CONFLICT);
  });

  it("isolates idempotency undo state across actors and failed batches", () => {
    const root = makeRect("root");
    const store = makeStore([makePage("page-1", [root], ["root"])]);
    const actorA = createEditorActor("editor-a");
    const actorB = createEditorActor("editor-b");
    const actorC = createEditorActor("editor-c");

    const batchA: Batch = {
      expected_revision: store.getRevision(),
      idempotency_key: "shared-key",
      operations: [
        { kind: "SetStyle", id: root.id, paint: { kind: "solid", r: 1, g: 2, b: 3, a: 255 } },
      ],
    };
    const resA = store.applyBatch(batchA, actorA);
    expect(resA.ok).toBe(true);
    if (!resA.ok) return;

    const batchB: Batch = {
      expected_revision: store.getRevision(),
      idempotency_key: "shared-key",
      operations: [
        { kind: "SetStyle", id: root.id, paint: { kind: "solid", r: 4, g: 5, b: 6, a: 255 } },
      ],
    };
    const resB = store.applyBatch(batchB, actorB);
    expect(resB.ok).toBe(true);
    if (!resB.ok) return;

    // actorA undoes actorB's batch -> only actorB's entry is undone.
    const undone = store.undo({ actor: actorA });
    expect(undone.ok).toBe(true);

    const replayB = store.applyBatch(batchB, actorB);
    expect(replayB.ok).toBe(false);
    if (!replayB.ok) expect(replayB.error.code).toBe(ERROR_CODES.REVISION_CONFLICT);

    const retryA = store.applyBatch(batchA, actorA);
    expect(retryA.ok).toBe(true);
    if (retryA.ok) expect(retryA.value).toEqual(resA.value);

    // actorC can still use the same key in its own actor namespace.
    const resC = store.applyBatch(
      {
        expected_revision: store.getRevision(),
        idempotency_key: "shared-key",
        operations: [{ kind: "SetStyle", id: root.id, paint: { kind: "none" } }],
      },
      actorC
    );
    expect(resC.ok).toBe(true);

    // Failed batch must not record idempotency key or consume single-use approval.
    const revBeforeFail = store.getRevision();
    const failRes = store.applyBatch(
      {
        expected_revision: revBeforeFail,
        idempotency_key: "fail-then-succeed",
        operations: [{ kind: "DeleteNode", id: parseId("missing-node") }],
      },
      actorA
    );
    expect(failRes.ok).toBe(false);
    if (!failRes.ok) expect(failRes.error.code).toBe(ERROR_CODES.NODE_NOT_FOUND);
    expect(store.getRevision()).toBe(revBeforeFail);

    const okAfterFail = store.applyBatch(
      {
        expected_revision: revBeforeFail,
        idempotency_key: "fail-then-succeed",
        operations: [
          { kind: "SetStyle", id: root.id, paint: { kind: "solid", r: 7, g: 8, b: 9, a: 255 } },
        ],
      },
      actorA
    );
    expect(okAfterFail.ok).toBe(true);

    // Failed AI batch on locked node must not consume single-use approval.
    const ai = createAiAgentActor("ai-locked");
    const lockedNode = makeRect("locked-n", { locked: true });
    store.applyBatch(
      {
        expected_revision: store.getRevision(),
        operations: [{ kind: "CreateNode", node: lockedNode }],
      },
      actorA
    );
    const lockedOps: Operation[] = [
      { kind: "SetStyle", id: lockedNode.id, paint: { kind: "none" } },
    ];
    const lockedApproval = {
      id: "appr-locked-fail",
      actor_id: ai.id,
      expected_revision: store.getRevision(),
      operations_digest: operationsDigest(lockedOps),
      single_use: true,
    };
    const lockedBatch: Batch = {
      expected_revision: store.getRevision(),
      idempotency_key: "k-ai-locked",
      operations: lockedOps,
    };
    const lockFail1 = store.applyBatch(lockedBatch, ai, lockedApproval);
    expect(lockFail1.ok).toBe(false);
    if (!lockFail1.ok) expect(lockFail1.error.code).toBe(ERROR_CODES.LOCKED);

    const lockFail2 = store.applyBatch(lockedBatch, ai, lockedApproval);
    expect(lockFail2.ok).toBe(false);
    if (!lockFail2.ok) expect(lockFail2.error.code).toBe(ERROR_CODES.LOCKED);
  });

  it("isolates snapshots, current getter, history, inputs, and result cache from external mutation", () => {
    const root = makeRect("root", { name: "initial-name" });
    const initialDoc = makeDocument([makePage("page-1", [root], ["root"])]);
    const store = new DocumentStore({ document: initialDoc });

    // Mutate input document after store construction -> store must stay isolated.
    initialDoc.manifest.revision = 999;
    initialDoc.manifest.pages[0]!.nodes[0]!.name = "mutated-input";
    initialDoc.manifest.pages[0]!.nodes.push(makeRect("ghost"));
    expect(store.getRevision()).toBe(1);
    expect(store.getDocument().manifest.revision).toBe(1);
    expect(store.getDocument().manifest.pages[0]!.nodes.length).toBe(1);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.name).toBe("initial-name");

    // Hold old references from getDocument() and store.current, mutate them, and verify isolation.
    const heldRev1 = store.getDocument();
    const heldCurrent1 = store.current;
    heldRev1.manifest.revision = 777;
    heldRev1.manifest.pages[0]!.nodes[0]!.name = "tampered-rev1";
    heldCurrent1.manifest.pages[0]!.nodes.pop();
    expect(() => {
      (store as unknown as { current: Document }).current = heldRev1;
    }).toThrow();

    expect(store.getRevision()).toBe(1);
    expect(store.current.manifest.revision).toBe(1);
    expect(store.current.manifest.pages[0]!.nodes[0]!.name).toBe("initial-name");
    expect(store.getDocument().manifest.pages[0]!.nodes.length).toBe(1);

    // Apply batch with mutable input objects, then mutate inputs and returned ApplyResult.
    const patchObj = {
      name: "rev2-name",
      paint: { kind: "solid" as const, r: 10, g: 20, b: 30, a: 255 },
      geometry: { x: 5, y: 6, width: 50, height: 60, rotation: 0 },
    };
    const targetId = parseId("root");
    const keyedBatch: Batch = {
      expected_revision: 1,
      idempotency_key: "cache-iso-1",
      operations: [{ kind: "UpdateNode", id: targetId, patch: patchObj }],
    };
    const res1 = store.applyBatch(keyedBatch);
    expect(res1.ok).toBe(true);
    if (!res1.ok) return;

    // Mutate input objects after applyBatch.
    patchObj.name = "mutated-after-apply";
    patchObj.paint.r = 255;
    patchObj.geometry.x = 9999;
    targetId.value = "corrupted-target-id";

    // Mutate returned ApplyResult (cache & history isolation).
    res1.value.revision = 999;
    res1.value.undo_ref = 888;
    res1.value.changed_ids[0]!.value = "tampered-changed-id";
    res1.value.changed_ids.push(parseId("extra-changed-id"));

    const docRev2 = store.getDocument();
    expect(docRev2.manifest.revision).toBe(2);
    expect(docRev2.manifest.pages[0]!.nodes[0]!.id.value).toBe("root");
    expect(docRev2.manifest.pages[0]!.nodes[0]!.name).toBe("rev2-name");
    expect(docRev2.manifest.pages[0]!.nodes[0]!.paint).toEqual({
      kind: "solid",
      r: 10,
      g: 20,
      b: 30,
      a: 255,
    });
    expect(docRev2.manifest.pages[0]!.nodes[0]!.geometry.x).toBe(5);

    // Hold rev2 snapshot and mutate it before undo/redo.
    const heldRev2 = store.getDocument();
    heldRev2.manifest.revision = 555;
    heldRev2.manifest.pages[0]!.nodes[0]!.name = "tampered-rev2";

    // Idempotent replay must return uncorrupted cached result (with clean changed_ids and revision).
    const replayClean = store.applyBatch({
      expected_revision: 1,
      idempotency_key: "cache-iso-1",
      operations: [
        {
          kind: "UpdateNode",
          id: parseId("root"),
          patch: {
            name: "rev2-name",
            paint: { kind: "solid", r: 10, g: 20, b: 30, a: 255 },
            geometry: { x: 5, y: 6, width: 50, height: 60, rotation: 0 },
          },
        },
      ],
    });
    expect(replayClean.ok).toBe(true);
    if (replayClean.ok) {
      expect(replayClean.value.revision).toBe(2);
      expect(replayClean.value.undo_ref).toBe(1);
      expect(replayClean.value.changed_ids.map((id) => id.value)).toEqual(["root"]);
    }

    // Preview result mutation must not leak into current document.
    const child = makeRect("child", { parent_id: parseId("root") });
    store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "CreateNode", node: child }],
    });
    const prevDel = store.previewBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "DeleteNode", id: parseId("child") }],
    });
    expect(prevDel.ok).toBe(true);
    if (prevDel.ok) {
      prevDel.value.diff.removed_ids[0]!.value = "mutated-preview-id";
      prevDel.value.changed_ids[0]!.value = "mutated-preview-id";
    }
    expect(store.getDocument().manifest.pages[0]!.nodes.some((n) => n.id.value === "child")).toBe(
      true
    );

    // Undo twice back to rev 1 state -> must restore uncorrupted initial state at monotonic revisions.
    const undoChild = store.undo();
    expect(undoChild.ok).toBe(true);
    const undoUpdate = store.undo();
    expect(undoUpdate.ok).toBe(true);
    if (undoUpdate.ok) {
      expect(undoUpdate.value.changed_ids.map((id) => id.value)).toEqual(["root"]);
      expect(undoUpdate.value.revision).toBe(5);
      expect(store.getRevision()).toBe(5);
      expect(store.getDocument().manifest.revision).toBe(5);
      expect(store.getDocument().manifest.pages[0]!.nodes[0]!.name).toBe("initial-name");
      expect(store.getDocument().manifest.pages[0]!.nodes[0]!.paint.kind).toBe("none");
    }

    // Redo restores uncorrupted rev2 state (unaffected by heldRev2 mutation) at monotonic revision 6.
    const redone = store.redo();
    expect(redone.ok).toBe(true);
    if (redone.ok) {
      expect(redone.value.revision).toBe(6);
      expect(redone.value.changed_ids.map((id) => id.value)).toEqual(["root"]);
      expect(store.getDocument().manifest.revision).toBe(6);
      expect(store.getDocument().manifest.pages[0]!.nodes[0]!.name).toBe("rev2-name");
    }
  });

  it("supports CreateNode and UpdateNode for text body with validation, permissions, lock, preview, undo/redo, and roundtrip", () => {
    const root = makeRect("root", { kind: "frame", name: "Canvas" });
    const store = makeStore([makePage("page-1", [root], ["root"])]);
    const textNode = makeRect("text-1", {
      kind: "text",
      name: "Hero Title",
      parent_id: root.id,
      text: { characters: "Hello", font_size: 24, font_id: PINNED_FONT_ID },
    });

    const createBatch: Batch = {
      expected_revision: store.getRevision(),
      operations: [{ kind: "CreateNode", node: textNode }],
    };
    const previewCreate = store.previewBatch(createBatch);
    expect(previewCreate.ok).toBe(true);
    if (previewCreate.ok) {
      expect(previewCreate.value.diff.added_ids.map((i) => i.value)).toEqual(["text-1"]);
    }
    expect(store.getRevision()).toBe(1);

    const createRes = store.applyBatch(createBatch);
    expect(createRes.ok).toBe(true);
    expect(store.getRevision()).toBe(2);

    // UpdateNode updates text without touching name.
    const updateBatch: Batch = {
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "UpdateNode",
          id: textNode.id,
          patch: { text: { characters: "Updated", font_size: 32, font_id: PINNED_FONT_ID } },
        },
      ],
    };
    const previewUpdate = store.previewBatch(updateBatch);
    expect(previewUpdate.ok).toBe(true);
    if (previewUpdate.ok) {
      expect(previewUpdate.value.diff.modified_ids.map((i) => i.value)).toEqual(["text-1"]);
    }
    expect(store.applyBatch(updateBatch).ok).toBe(true);

    let saved = fromJson(toJson(store.getDocument()));
    let storedNode = saved.manifest.pages[0]!.nodes.find((n) => n.id.value === "text-1")!;
    expect(storedNode.name).toBe("Hero Title");
    expect(storedNode.text).toEqual({ characters: "Updated", font_size: 32, font_id: PINNED_FONT_ID });

    // Updating name leaves text intact.
    expect(
      store.applyBatch({
        expected_revision: store.getRevision(),
        operations: [{ kind: "UpdateNode", id: textNode.id, patch: { name: "Renamed Layer" } }],
      }).ok
    ).toBe(true);
    saved = fromJson(toJson(store.getDocument()));
    storedNode = saved.manifest.pages[0]!.nodes.find((n) => n.id.value === "text-1")!;
    expect(storedNode.name).toBe("Renamed Layer");
    expect(storedNode.text?.characters).toBe("Updated");

    // Validation rejects invalid text payloads in CreateNode and UpdateNode.
    const revBeforeInvalid = store.getRevision();
    const badCreate = store.applyBatch({
      expected_revision: revBeforeInvalid,
      operations: [
        {
          kind: "CreateNode",
          node: makeRect("text-bad", {
            kind: "text",
            parent_id: root.id,
            text: { characters: "Bad", font_size: -4, font_id: PINNED_FONT_ID },
          }),
        },
      ],
    });
    expect(badCreate.ok).toBe(false);
    if (!badCreate.ok) expect(badCreate.error.code).toBe(ERROR_CODES.VALIDATION);

    const badUpdate = store.applyBatch({
      expected_revision: revBeforeInvalid,
      operations: [
        {
          kind: "UpdateNode",
          id: textNode.id,
          patch: { text: { characters: "Bad", font_size: 16, font_id: "" } },
        },
      ],
    });
    expect(badUpdate.ok).toBe(false);
    if (!badUpdate.ok) expect(badUpdate.error.code).toBe(ERROR_CODES.VALIDATION);
    expect(store.getRevision()).toBe(revBeforeInvalid);

    // Permission hook denies viewer and unapproved AI, allows approved AI.
    const viewer = createViewerActor("viewer-1");
    const aiBatchOps: Operation[] = [
      {
        kind: "UpdateNode",
        id: textNode.id,
        patch: { text: { characters: "AI Text", font_size: 18, font_id: PINNED_FONT_ID } },
      },
    ];
    const viewerAttempt = store.applyBatch(
      { expected_revision: store.getRevision(), operations: aiBatchOps },
      viewer
    );
    expect(viewerAttempt.ok).toBe(false);
    if (!viewerAttempt.ok) expect(viewerAttempt.error.code).toBe(ERROR_CODES.FORBIDDEN);

    const ai = createAiAgentActor("ai-text");
    const unapprovedAi = store.applyBatch(
      { expected_revision: store.getRevision(), operations: aiBatchOps },
      ai
    );
    expect(unapprovedAi.ok).toBe(false);
    if (!unapprovedAi.ok) expect(unapprovedAi.error.code).toBe(ERROR_CODES.FORBIDDEN);

    const approvedAi = store.applyBatch(
      { expected_revision: store.getRevision(), operations: aiBatchOps },
      ai,
      {
        id: "appr-ts-text",
        actor_id: ai.id,
        expected_revision: store.getRevision(),
        operations_digest: operationsDigest(aiBatchOps),
        single_use: true,
      }
    );
    expect(approvedAi.ok).toBe(true);

    // Locked node rejects text updates, including unlock+text in the same patch.
    expect(
      store.applyBatch({
        expected_revision: store.getRevision(),
        operations: [{ kind: "UpdateNode", id: textNode.id, patch: { locked: true } }],
      }).ok
    ).toBe(true);
    const lockedAttempt = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "UpdateNode",
          id: textNode.id,
          patch: { locked: false, text: null },
        },
      ],
    });
    expect(lockedAttempt.ok).toBe(false);
    if (!lockedAttempt.ok) expect(lockedAttempt.error.code).toBe(ERROR_CODES.LOCKED);
    expect(
      store.applyBatch({
        expected_revision: store.getRevision(),
        operations: [{ kind: "UpdateNode", id: textNode.id, patch: { locked: false } }],
      }).ok
    ).toBe(true);

    // Clear text via patch, roundtrip, then undo & redo.
    const clearRes = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "UpdateNode", id: textNode.id, patch: { text: null } }],
    });
    expect(clearRes.ok).toBe(true);
    expect(
      fromJson(toJson(store.getDocument())).manifest.pages[0]!.nodes.find(
        (n) => n.id.value === "text-1"
      )?.text
    ).toBeNull();

    const undoRes = store.undo();
    expect(undoRes.ok).toBe(true);
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "text-1")?.text
        ?.characters
    ).toBe("AI Text");

    const redoRes = store.redo();
    expect(redoRes.ok).toBe(true);
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "text-1")?.text
    ).toBeNull();
  });

  it("applies SetLayout and UpdateNode sizing/min/max atomically with validation and undo/redo (M2-01)", () => {
    const store = new DocumentStore({ document: makeDocument([makePage("p1", [], [])]) });
    const rowId = parseId("row-1");
    const childId = parseId("child-1");

    const createRes = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        {
          kind: "CreateNode",
          node: makeRect("row-1", {
            kind: "frame",
            name: "AutoRow",
            geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
            layout: { kind: "none" },
          }),
        },
        {
          kind: "CreateNode",
          node: makeRect("child-1", {
            parent_id: rowId,
            name: "Item",
            geometry: { x: 0, y: 0, width: 120, height: 40, rotation: 0 },
          }),
        },
      ],
    });
    expect(createRes.ok).toBe(true);

    // 1. Apply SetLayout (row with gap, padding, justify) via setLayoutBatch
    const rowBatch = setLayoutBatch(store.getDocument(), rowId, {
      kind: "row",
      gap: 12,
      padding: { top: 8, right: 16, bottom: 8, left: 16 },
      align: "justify",
    });
    expect(store.applyBatch(rowBatch).ok).toBe(true);
    const afterRow = store
      .getDocument()
      .manifest.pages[0]!.nodes.find((n) => n.id.value === "row-1")!;
    expect(afterRow.layout).toEqual({
      kind: "row",
      gap: 12,
      padding: { top: 8, right: 16, bottom: 8, left: 16 },
      align: "justify",
    });

    // 2. Apply UpdateNode size_mode + min/max via updateNodeSizingBatch
    const sizingBatch = updateNodeSizingBatch(store.getDocument(), childId, {
      size_mode: ["fill", "hug"],
      min: [40, 24],
      max: [320, 120],
    });
    expect(store.applyBatch(sizingBatch).ok).toBe(true);
    const afterChild = store
      .getDocument()
      .manifest.pages[0]!.nodes.find((n) => n.id.value === "child-1")!;
    expect(afterChild.size_mode).toEqual(["fill", "hug"]);
    expect(afterChild.min).toEqual([40, 24]);
    expect(afterChild.max).toEqual([320, 120]);

    // 3. A negative gap on a row, column or wrap is valid (layout.space.1); a grid refuses it,
    // and min > max is refused, without mutating revision.
    const negGap = store.applyBatch(
      setLayoutBatch(store.getDocument(), rowId, {
        kind: "column",
        gap: -4,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        align: "start",
      })
    );
    expect(negGap.ok).toBe(true);
    const negGridGap = store.applyBatch(
      setLayoutBatch(store.getDocument(), rowId, {
        kind: "grid",
        columns: 2,
        gap: -4,
        row_gap: 0,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        align: "start",
      })
    );
    expect(negGridGap.ok).toBe(true); // switching to a grid sets the negative gap to 0
    expect(store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === rowId.value)!.layout).toEqual({
      kind: "grid", columns: 2, gap: 0, row_gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start",
    });
    expect(store.undo().ok).toBe(true);
    expect(store.undo().ok).toBe(true); // back to the row layout of section 1
    const revBeforeInvalid = store.getRevision();

    const impossibleMinMax = store.applyBatch(
      updateNodeSizingBatch(store.getDocument(), childId, {
        min: [400, 10],
        max: [200, 100],
      })
    );
    expect(impossibleMinMax.ok).toBe(false);
    expect(store.getRevision()).toBe(revBeforeInvalid);

    // 4. Diagnostics detect overflow when child width exceeds container inner width
    const diags = analyzeNodeLayoutDiagnostics(
      store.getDocument(),
      store.getDocument().manifest.pages[0]!.id.value,
      "row-1",
      [
        { id: "row-1", x: 0, y: 0, width: 100, height: 80 },
        { id: "child-1", x: 16, y: 8, width: 120, height: 40 },
      ]
    );
    expect(diags.some((d) => d.code === "OVERFLOW_HORIZONTAL")).toBe(true);

    // 5. Undo restores prior sizing and layout cleanly, redo reapplies
    expect(store.undo().ok).toBe(true);
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "child-1")?.size_mode
    ).toEqual(["fixed", "fixed"]);
    expect(store.undo().ok).toBe(true);
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "row-1")?.layout
    ).toEqual({ kind: "none" });
    expect(store.redo().ok).toBe(true);
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "row-1")?.layout.kind
    ).toBe("row");

    // 6. SetLayout with wrap and grid + diagnostics + invalid columns rejection + undo/redo
    const wrapLayout = {
      kind: "wrap" as const,
      gap: 10,
      row_gap: 6,
      padding: { top: 4, right: 4, bottom: 4, left: 4 },
      align: "center" as const,
    };
    expect(store.applyBatch(setLayoutBatch(store.getDocument(), rowId, wrapLayout)).ok).toBe(true);
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "row-1")?.layout
    ).toEqual(wrapLayout);

    const gridLayout = {
      kind: "grid" as const,
      columns: 3,
      gap: 12,
      row_gap: 8,
      padding: { top: 4, right: 4, bottom: 4, left: 4 },
      align: "justify" as const,
    };
    expect(store.applyBatch(setLayoutBatch(store.getDocument(), rowId, gridLayout)).ok).toBe(true);
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "row-1")?.layout
    ).toEqual(gridLayout);

    const revBeforeBadGrid = store.getRevision();
    const badGridRes = store.applyBatch(
      setLayoutBatch(store.getDocument(), rowId, {
        kind: "grid",
        columns: 15,
        gap: 8,
        row_gap: 4,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        align: "start",
      })
    );
    expect(badGridRes.ok).toBe(false);
    expect(store.getRevision()).toBe(revBeforeBadGrid);

    const gridOverflow = analyzeNodeLayoutDiagnostics(
      store.getDocument(),
      store.getDocument().manifest.pages[0]!.id.value,
      "row-1",
      [
        { id: "row-1", x: 0, y: 0, width: 100, height: 30 },
        { id: "child-1", x: 4, y: 4, width: 120, height: 40 },
      ]
    );
    expect(gridOverflow.some((d) => d.code === "OVERFLOW_BOTH")).toBe(true);

    expect(store.undo().ok).toBe(true);
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "row-1")?.layout
    ).toEqual(wrapLayout);
    expect(store.undo().ok).toBe(true);
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "row-1")?.layout.kind
    ).toBe("row");
    expect(store.redo().ok).toBe(true);
    expect(
      store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "row-1")?.layout
    ).toEqual(wrapLayout);
  });

  it("creates and renames pages through validated commands with preview, undo and redo", () => {
    const root = makeRect("root");
    const store = makeStore([makePage("page-1", [root], ["root"])]);
    const pageId = parseId("page-2");

    const preview = store.previewBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "CreatePage", id: pageId, name: "  Landing  " }],
    });
    expect(preview.ok).toBe(true);
    if (preview.ok) {
      expect(preview.value.diff.added_ids.map((id) => id.value)).toContain("page-2");
      expect(preview.value.changed_ids.map((id) => id.value)).toEqual(["page-2"]);
    }
    expect(store.getDocument().manifest.pages).toHaveLength(1);

    const created = store.applyBatch({
      expected_revision: store.getRevision(),
      idempotency_key: "create-page-2",
      operations: [{ kind: "CreatePage", id: pageId, name: "  Landing  " }],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.value.changed_ids.map((id) => id.value)).toEqual(["page-2"]);
    expect(
      store.getDocument().manifest.pages.map((page) => ({
        id: page.id.value,
        name: page.name,
        nodes: page.nodes.length,
        roots: page.ordered_root_ids.length,
      }))
    ).toEqual([
      { id: "page-1", name: "page-page-1", nodes: 1, roots: 1 },
      { id: "page-2", name: "Landing", nodes: 0, roots: 0 },
    ]);
    expect(validateStrict(store.getDocument()).ok).toBe(true);

    const renamePreview = store.previewBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "RenamePage", id: pageId, name: "  Home  " }],
    });
    expect(renamePreview.ok).toBe(true);
    if (renamePreview.ok) {
      expect(renamePreview.value.diff.modified_ids.map((id) => id.value)).toContain("page-2");
    }

    const renamed = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "RenamePage", id: pageId, name: "  Home  " }],
    });
    expect(renamed.ok).toBe(true);
    expect(store.getDocument().manifest.pages[1]!.name).toBe("Home");

    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[1]!.name).toBe("Landing");
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages).toHaveLength(1);
    expect(store.redo().ok).toBe(true);
    expect(store.getDocument().manifest.pages).toHaveLength(2);
    expect(store.redo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[1]!.name).toBe("Home");
  });

  it("rejects invalid page commands atomically", () => {
    const store = makeStore([makePage("page-1", [], [])]);
    const before = toJson(store.getDocument());
    const rev = store.getRevision();
    const cases: Operation[] = [
      { kind: "CreatePage", id: parseId("page-1"), name: "Duplicate" },
      { kind: "CreatePage", id: parseId("page-2"), name: "   " },
      { kind: "CreatePage", id: parseId("page-2"), name: "x".repeat(81) },
      { kind: "RenamePage", id: parseId("page-missing"), name: "Home" },
      { kind: "RenamePage", id: parseId("page-1"), name: "" },
    ];
    for (const op of cases) {
      const res = store.applyBatch({ expected_revision: rev, operations: [op] });
      expect(res.ok).toBe(false);
      expect(store.getRevision()).toBe(rev);
      expect(toJson(store.getDocument())).toBe(before);
    }
  });

  it("targets a requested page for root CreateNode and rejects a missing page", () => {
    const store = makeStore([makePage("page-1", [], []), makePage("page-2", [], [])]);
    const res = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        { kind: "CreateNode", node: makeRect("second-root"), page_id: parseId("page-2") },
      ],
    });
    expect(res.ok).toBe(true);
    const doc = store.getDocument();
    expect(doc.manifest.pages[0]!.nodes).toHaveLength(0);
    expect(doc.manifest.pages[1]!.nodes.map((node) => node.id.value)).toEqual(["second-root"]);
    expect(doc.manifest.pages[1]!.ordered_root_ids.map((id) => id.value)).toEqual(["second-root"]);

    const defaultRes = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "CreateNode", node: makeRect("first-root") }],
    });
    expect(defaultRes.ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.map((node) => node.id.value)).toEqual([
      "first-root",
    ]);

    const before = toJson(store.getDocument());
    const rev = store.getRevision();
    const missing = store.applyBatch({
      expected_revision: rev,
      operations: [
        { kind: "CreateNode", node: makeRect("lost-root"), page_id: parseId("page-missing") },
      ],
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe("NODE_NOT_FOUND");
    expect(store.getRevision()).toBe(rev);
    expect(toJson(store.getDocument())).toBe(before);
  });
});

describe("a batch applied to the step before it (a key held down)", () => {
  const two = () => {
    const [a, b] = [makeRect("a"), makeRect("b")];
    return { a, b, document: makeDocument([makePage("page-1", [a, b], ["a", "b"])]) };
  };
  const rename = (store: DocumentStore, id: Node["id"], name: string) => ({
    expected_revision: store.getRevision(),
    operations: [{ kind: "UpdateNode" as const, id, patch: { name } }],
  });
  const names = (store: DocumentStore) => store.getDocument().manifest.pages[0]!.nodes.map((node) => node.name);

  it("is undone and redone with it, and the history keeps the shape it is stored in", () => {
    const { a, b, document } = two();
    const store = new DocumentStore({ document });
    const first = store.applyBatch(rename(store, a.id, "one"));
    const rest = store.applyToStep(rename(store, b.id, "two"), 1);
    expect(first.ok && rest.ok && rest.value).toMatchObject({ revision: 3, undo_ref: 1 });

    const { past } = store.exportHistory();
    expect(past.map((entry) => Object.keys(entry).sort())).toEqual([["changed_ids", "document", "idempotency_key", "target_revision"]]);
    expect(past[0]!.changed_ids).toEqual([a.id, b.id]);

    const reopened = new DocumentStore({ document: store.getDocument(), history: store.exportHistory() });
    expect(reopened.undo().ok).toBe(true);
    expect(names(reopened)).toEqual(["rect-a", "rect-b"]);
    expect(reopened.redo().ok).toBe(true);
    expect(names(reopened)).toEqual(["one", "two"]);
  });

  it("is a step of its own where the last step is another one", () => {
    const { a, b, document } = two();
    const store = new DocumentStore({ document });
    store.applyBatch(rename(store, a.id, "one"));
    store.applyBatch(rename(store, a.id, "between"));
    expect(store.applyToStep(rename(store, b.id, "two"), 1).ok).toBe(true);
    expect(store.getHistorySnapshot().past.map((entry) => entry.target_revision)).toEqual([1, 2, 3]);
  });

  it("changes nothing where the batch is refused, and keeps an entry the full history has no room for", () => {
    const { a, b, document } = two();
    const store = new DocumentStore({ document, maxHistoryEntries: 2 });
    store.applyBatch(rename(store, a.id, "zero"));
    store.applyBatch(rename(store, a.id, "one"));
    const stale = store.applyToStep({ ...rename(store, b.id, "two"), expected_revision: 1 }, 2);
    expect(stale.ok).toBe(false);
    expect(store.applyToStep(rename(store, b.id, "two"), 2).ok).toBe(true);
    expect(store.getHistorySnapshot().past.map((entry) => entry.target_revision)).toEqual([1, 2]);
  });
});
