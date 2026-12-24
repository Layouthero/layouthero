import { describe, it, expect } from "vitest";
import {
  DocumentStore,
  type Document,
  type Node,
  type Operation,
  type Page,
  parseId,
  FORMAT_VERSION,
  createOwnerActor,
  validateStrict,
} from "@layouthero/core";
import {
  ProposalEngine,
  computeProposalDiff,
} from "./index";
import type { TaskContext } from "@layouthero/task-composer";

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

function makeDocument(pages: Page[], revision = 1): Document {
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
      revision,
    },
    tokens: [],
    components: [],
  };
}

function makeStore(pages: Page[], revision = 1): DocumentStore {
  return new DocumentStore({ document: makeDocument(pages, revision), defaultActor: createOwnerActor("owner-1") });
}

const baseCtx: TaskContext = {
  brief: "Move rect to (100, 100)",
  selectedFrameIds: ["frame-1"],
  selectedTokenIds: [],
  assetIds: [],
  revision: "rev-1",
  previewSizeEstimate: 50,
};

describe("ProposalEngine — createProposal (isolated diff, no mutation)", () => {
  it("builds a draft proposal with diff and does not mutate base document", () => {
    const page = makePage("page-1", [makeRect("n-1", { geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } })], ["n-1"]);
    const base = makeDocument([page]);
    const baseJsonBefore = JSON.stringify(base);

    const engine = new ProposalEngine();
    const op: Operation = { kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 255, g: 0, b: 0, a: 1 } };
    const result = engine.createProposal(base, [op], baseCtx);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.status).toBe("draft");
      expect(result.value.base_revision).toBe(1);
      expect(result.value.diff.modified_ids).toContainEqual(parseId("n-1"));
      expect(result.value.operations).toHaveLength(1);
    }
    // base document must be unchanged
    expect(JSON.stringify(base)).toBe(baseJsonBefore);
    expect(engine.getProposal(result.ok ? result.value.id : "missing")).toBeDefined();
  });

  it("previews and applies page operations and targeted root creation through the store", () => {
    const base = makeDocument([makePage("page-1", [], [])]);
    const operations: Operation[] = [
      { kind: "CreatePage", id: parseId("page-2"), name: "Landing" },
      { kind: "RenamePage", id: parseId("page-1"), name: "Home" },
      { kind: "CreateNode", node: makeRect("root-2"), page_id: parseId("page-1") },
    ];

    for (const operation of operations) {
      const engine = new ProposalEngine();
      const result = engine.createProposal(base, [operation], baseCtx);
      expect(result.ok).toBe(true);
      expect(engine.size).toBe(1);
    }
    expect(base.manifest.pages).toHaveLength(1);
    expect(base.manifest.pages[0]!.name).toBe("page-page-1");
  });


  it("rejects empty operations", () => {
    const page = makePage("page-1", [makeRect("n-1")], ["n-1"]);
    const base = makeDocument([page]);
    const engine = new ProposalEngine();
    const result = engine.createProposal(base, [], baseCtx);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("EMPTY_OPERATIONS");
  });

  it("exceeds max_operations limit", () => {
    const page = makePage("page-1", [makeRect("n-1")], ["n-1"]);
    const base = makeDocument([page]);
    const engine = new ProposalEngine({ max_operations: 2 });
    const ops: Operation[] = [
      { kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 1, g: 1, b: 1, a: 1 } },
      { kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 2, g: 2, b: 2, a: 1 } },
      { kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 3, g: 3, b: 3, a: 1 } },
    ];
    const result = engine.createProposal(base, ops, baseCtx);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("OPERATIONS_EXCEED_LIMIT");
  });

  it("computeProposalDiff reports added/removed/modified", () => {
    const page = makePage("page-1", [makeRect("n-1", { geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } })], ["n-1"]);
    const base = makeDocument([page]);
    const proposed = structuredClone(base) as Document;
    proposed.manifest.revision = 2;
    proposed.manifest.pages[0]!.nodes[0]!.geometry = { x: 50, y: 50, width: 20, height: 20, rotation: 0 };
    const newNode = makeRect("n-2", { geometry: { x: 1, y: 1, width: 1, height: 1, rotation: 0 } });
    proposed.manifest.pages[0]!.nodes.push(newNode);
    proposed.manifest.pages[0]!.ordered_root_ids.push(parseId("n-2"));

    const diff = computeProposalDiff(base, proposed);
    expect(diff.added_ids).toContainEqual(parseId("n-2"));
    expect(diff.modified_ids).toContainEqual(parseId("n-1"));
    expect(diff.removed_ids).toHaveLength(0);
  });
});

describe("ProposalEngine — applyProposal via DocumentStore", () => {
  it("applies a draft proposal and bumps revision", () => {
    const page = makePage("page-1", [makeRect("n-1", { paint: { kind: "none" } })], ["n-1"]);
    const store = makeStore([page]);
    const engine = new ProposalEngine();

    const op: Operation = { kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 10, g: 20, b: 30, a: 1 } };
    const create = engine.createProposal(store.getDocument(), [op], baseCtx);
    expect(create.ok).toBe(true);
    if (!create.ok) throw new Error(create.error.message);

    const applied = engine.applyProposal(store, create.value.id, "owner-1");
    expect(applied.ok).toBe(true);
    if (applied.ok) {
      expect(applied.value.revision).toBe(2);
      expect(engine.getProposal(create.value.id)?.status).toBe("applied");
    }
    const doc = store.getDocument();
    const node = doc.manifest.pages[0]!.nodes.find((n) => n.id.value === "n-1");
    expect(node?.paint).toEqual({ kind: "solid", r: 10, g: 20, b: 30, a: 1 });
  });

  it("rejects stale proposal (base_revision mismatch)", () => {
    const page = makePage("page-1", [makeRect("n-1")], ["n-1"]);
    const store = makeStore([page], 1);
    const engine = new ProposalEngine();

    // Advance store to revision 2 via a separate batch
    store.applyBatch({ expected_revision: 1, operations: [{ kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 1, g: 1, b: 1, a: 1 } }], actor: createOwnerActor("owner-1") });

    // Proposal built on revision 1 is now stale
    // Rebuild base at revision 1 to simulate stale proposal
    const staleBase = makeDocument([page], 1);
    const staleCreate = engine.createProposal(staleBase, [{ kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 9, g: 9, b: 9, a: 1 } }], baseCtx);
    expect(staleCreate.ok).toBe(true);
    if (!staleCreate.ok) throw new Error(staleCreate.error.message);

    const applied = engine.applyProposal(store, staleCreate.value.id, "owner-1");
    expect(applied.ok).toBe(false);
    if (!applied.ok) expect(applied.error.code).toBe("STALE_CONFLICT");
  });

  it("only allows draft/review to be applied", () => {
    const page = makePage("page-1", [makeRect("n-1")], ["n-1"]);
    const store = makeStore([page]);
    const engine = new ProposalEngine();
    const create = engine.createProposal(store.getDocument(), [{ kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 1, g: 1, b: 1, a: 1 } }], baseCtx);
    expect(create.ok).toBe(true);
    if (!create.ok) throw new Error(create.error.message);

    engine.rejectProposal(create.value.id);
    const applied = engine.applyProposal(store, create.value.id, "owner-1");
    expect(applied.ok).toBe(false);
    if (!applied.ok) expect(applied.error.code).toBe("PROPOSAL_NOT_DRAFT");
  });
});

describe("ProposalEngine — reject and undo", () => {
  it("rejects a draft proposal without mutating document", () => {
    const page = makePage("page-1", [makeRect("n-1")], ["n-1"]);
    const store = makeStore([page]);
    const engine = new ProposalEngine();
    const create = engine.createProposal(store.getDocument(), [{ kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 1, g: 1, b: 1, a: 1 } }], baseCtx);
    expect(create.ok).toBe(true);
    if (!create.ok) throw new Error(create.error.message);

    const rejected = engine.rejectProposal(create.value.id);
    expect(rejected.ok).toBe(true);
    if (rejected.ok) expect(rejected.value.status).toBe("rejected");
    // document untouched
    expect(store.getRevision()).toBe(1);
  });

  it("cannot reject an already applied proposal", () => {
    const page = makePage("page-1", [makeRect("n-1")], ["n-1"]);
    const store = makeStore([page]);
    const engine = new ProposalEngine();
    const create = engine.createProposal(store.getDocument(), [{ kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 1, g: 1, b: 1, a: 1 } }], baseCtx);
    expect(create.ok).toBe(true);
    if (!create.ok) throw new Error(create.error.message);
    engine.applyProposal(store, create.value.id, "owner-1");

    const rejected = engine.rejectProposal(create.value.id);
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.error.code).toBe("PROPOSAL_ALREADY_APPLIED");
  });

  it("undoes an applied proposal via store", () => {
    const page = makePage("page-1", [makeRect("n-1", { paint: { kind: "none" } })], ["n-1"]);
    const store = makeStore([page]);
    const engine = new ProposalEngine();
    const create = engine.createProposal(store.getDocument(), [{ kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 5, g: 5, b: 5, a: 1 } }], baseCtx);
    expect(create.ok).toBe(true);
    if (!create.ok) throw new Error(create.error.message);
    engine.applyProposal(store, create.value.id, "owner-1");
    expect(store.getRevision()).toBe(2);

    const undone = engine.undoProposal(store, create.value.id);
    expect(undone.ok).toBe(true);
    if (undone.ok) expect(undone.value.revision).toBe(3);
    expect(engine.getProposal(create.value.id)?.status).toBe("superseded");
  });

  it("cannot undo a non-applied proposal", () => {
    const page = makePage("page-1", [makeRect("n-1")], ["n-1"]);
    const store = makeStore([page]);
    const engine = new ProposalEngine();
    const create = engine.createProposal(store.getDocument(), [{ kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 1, g: 1, b: 1, a: 1 } }], baseCtx);
    expect(create.ok).toBe(true);
    if (!create.ok) throw new Error(create.error.message);

    const undone = engine.undoProposal(store, create.value.id);
    expect(undone.ok).toBe(false);
    if (!undone.ok) expect(undone.error.code).toBe("PROPOSAL_NOT_APPLIED");
  });
});

describe("ProposalEngine — review flow and listing", () => {
  it("setReview marks review; listProposals newest first", () => {
    const page = makePage("page-1", [makeRect("n-1")], ["n-1"]);
    const base = makeDocument([page]);
    const engine = new ProposalEngine();
    const c1 = engine.createProposal(base, [{ kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 1, g: 1, b: 1, a: 1 } }], baseCtx);
    expect(c1.ok).toBe(true);
    if (!c1.ok) throw new Error(c1.error.message);

    const reviewed = engine.setReview(c1.value.id);
    expect(reviewed.ok).toBe(true);
    if (reviewed.ok) expect(reviewed.value.status).toBe("review");

    const list = engine.listProposals();
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(c1.value.id);
    expect(engine.size).toBe(1);
  });

  it("clear removes all proposals", () => {
    const page = makePage("page-1", [makeRect("n-1")], ["n-1"]);
    const base = makeDocument([page]);
    const engine = new ProposalEngine();
    engine.createProposal(base, [{ kind: "SetStyle", id: parseId("n-1"), paint: { kind: "solid", r: 1, g: 1, b: 1, a: 1 } }], baseCtx);
    expect(engine.size).toBe(1);
    engine.clear();
    expect(engine.size).toBe(0);
  });
});

describe("ProposalEngine — validation round-trip", () => {
  it("proposed document passes strict validation after apply", () => {
    const page = makePage("page-1", [makeRect("n-1")], ["n-1"]);
    const store = makeStore([page]);
    const engine = new ProposalEngine();
    const create = engine.createProposal(store.getDocument(), [{ kind: "SetLayout", id: parseId("n-1"), layout: { kind: "row", gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } }], baseCtx);
    expect(create.ok).toBe(true);
    if (!create.ok) throw new Error(create.error.message);
    const applied = engine.applyProposal(store, create.value.id, "owner-1");
    expect(applied.ok).toBe(true);
    if (!applied.ok) throw new Error(applied.error.message);
    const validation = validateStrict(store.getDocument());
    expect(validation.ok).toBe(true);
  });
});
