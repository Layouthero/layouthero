// AI07 — proposal dependency graph and selection: unchecking a token makes
// dependent component/instance operations unavailable while independent text
// remains approvable; cycle or missing ID blocks the selected set.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  createOwnerActor,
  parseId,
  type Component,
  type Document,
  type Node,
  type Operation,
  type Page,
  type Token,
} from "@layouthero/core";
import type { TaskContext } from "@layouthero/task-composer";
import {
  ProposalEngine,
  buildProposalDependencyGraph,
  collectExistingIds,
  evaluateProposalSelection,
} from "./index";

function makeNode(idValue: string, overrides: Partial<Node> = {}): Node {
  return {
    id: parseId(idValue),
    kind: overrides.kind ?? "rect",
    name: overrides.name ?? idValue,
    parent_id: overrides.parent_id ?? null,
    children: overrides.children ?? [],
    visible: true,
    locked: false,
    geometry: overrides.geometry ?? { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    layout: overrides.layout ?? { kind: "none" },
    size_mode: overrides.size_mode ?? ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: overrides.paint ?? { kind: "none" },
    asset_ref: null,
    component_ref: overrides.component_ref ?? null,
    overrides: overrides.overrides ?? {},
    semantic_role: overrides.semantic_role ?? null,
    ...(overrides.text !== undefined ? { text: overrides.text } : {}),
    ...(overrides.token_bindings !== undefined ? { token_bindings: overrides.token_bindings } : {}),
  };
}

function makeDocument(): Document {
  const frame = makeNode("frame-main", {
    kind: "frame",
    name: "Main frame",
    geometry: { x: 0, y: 0, width: 390, height: 600, rotation: 0 },
    children: [parseId("headline")],
  });
  const headline = makeNode("headline", {
    kind: "text",
    name: "Headline",
    parent_id: parseId("frame-main"),
    geometry: { x: 16, y: 16, width: 320, height: 48, rotation: 0 },
    text: {
      characters: "Original public headline",
      font_size: 24,
      font_id: "inter-regular-4.0",
    },
  });
  const page: Page = {
    id: parseId("page-1"),
    name: "Page 1",
    nodes: [frame, headline],
    ordered_root_ids: [parseId("frame-main")],
  };
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-1"),
      project_id: parseId("proj-1"),
      title: "AI07 fixture",
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      pages: [page],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function makeOperations(): Operation[] {
  const token: Token = {
    id: parseId("token-brand"),
    name: "Brand color",
    kind: { kind: "color" },
    value: { r: 16, g: 185, b: 129, a: 1 },
    alias: null,
  };
  const componentNode = makeNode("comp-card-root", {
    kind: "rect",
    name: "Card root",
    token_bindings: { fill: parseId("token-brand") },
  });
  const component: Component = {
    id: parseId("comp-card"),
    name: "Card",
    root_node_id: parseId("comp-card-root"),
    nodes: [componentNode],
    overrides_whitelist: [],
    group: null,
    variant_axes: null,
    variants: null,
  };
  return [
    { kind: "CreateToken", token },
    { kind: "CreateComponent", component },
    {
      kind: "CreateInstance",
      id: parseId("inst-card-1"),
      component_id: parseId("comp-card"),
      parent_id: parseId("frame-main"),
      page_id: parseId("page-1"),
      name: "Card instance",
      geometry: { x: 16, y: 100, width: 320, height: 120, rotation: 0 },
    },
    {
      kind: "UpdateNode",
      id: parseId("headline"),
      patch: {
        text: {
          characters: "Approved public headline",
          font_size: 24,
          font_id: "inter-regular-4.0",
        },
      },
    },
  ];
}

const taskContext: TaskContext = {
  brief: "AI07: approve independent text",
  selectedFrameIds: ["frame-main"],
  selectedTokenIds: [],
  assetIds: [],
  revision: "1",
  previewSizeEstimate: 40,
};

describe("AI07 — dependency graph of token, component and instance", () => {
  it("builds edges and makes dependent operations unavailable when the token is unchecked", () => {
    const doc = makeDocument();
    const operations = makeOperations();
    const built = buildProposalDependencyGraph(operations, collectExistingIds(doc));

    expect(built.ok).toBe(true);
    if (!built.ok) throw new Error(built.error.message);
    const graph = built.graph;
    expect(graph.schema).toBe("layouthero.proposal-dependency-graph.v1");
    expect(graph.nodes.map((node) => node.id)).toEqual(["cmd-0", "cmd-1", "cmd-2", "cmd-3"]);

    // token <- component <- instance chain.
    expect(graph.nodes[0]).toMatchObject({
      kind: "CreateToken",
      creates: { kind: "token", id: "token-brand" },
      depends_on: [],
    });
    expect(graph.nodes[1]?.depends_on).toEqual(["cmd-0"]);
    expect(graph.nodes[1]?.requires).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "token", id: "token-brand", node_id: "cmd-0" }),
      ]),
    );
    expect(graph.nodes[2]?.depends_on).toEqual(["cmd-1"]);
    expect(graph.nodes[2]?.requires).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "component", id: "comp-card", node_id: "cmd-1" }),
        expect.objectContaining({ kind: "node", id: "frame-main", existing: true }),
      ]),
    );
    // Independent text update depends only on existing document IDs.
    expect(graph.nodes[3]).toMatchObject({ kind: "UpdateNode", depends_on: [] });
    expect(graph.nodes[3]?.requires).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "node", id: "headline", existing: true }),
      ]),
    );
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ from: "cmd-1", to: "cmd-0", object_kind: "token" }),
        expect.objectContaining({ from: "cmd-2", to: "cmd-1", object_kind: "component" }),
      ]),
    );

    // All selected -> everything available.
    const allSelected = evaluateProposalSelection(graph, operations, ["cmd-0", "cmd-1", "cmd-2", "cmd-3"]);
    expect(allSelected.available).toEqual(["cmd-0", "cmd-1", "cmd-2", "cmd-3"]);
    expect(allSelected.unavailable).toEqual([]);
    expect(allSelected.operations).toHaveLength(4);
    expect(allSelected.can_approve).toBe(true);

    // Uncheck the token (cmd-0).
    const withoutToken = evaluateProposalSelection(graph, operations, ["cmd-1", "cmd-2", "cmd-3"]);
    expect(withoutToken.available).toEqual(["cmd-3"]);
    expect(withoutToken.unselected).toEqual(["cmd-0"]);
    expect(withoutToken.unavailable).toHaveLength(2);

    const componentUnavailable = withoutToken.unavailable.find((u) => u.node_id === "cmd-1");
    expect(componentUnavailable).toMatchObject({
      index: 1,
      kind: "CreateComponent",
      target_id: "comp-card",
      reason: "DEPENDS_ON_UNSELECTED",
    });
    expect(componentUnavailable?.blocked_by).toEqual([
      { node_id: "cmd-0", index: 0, kind: "CreateToken", target_id: "token-brand" },
    ]);

    const instanceUnavailable = withoutToken.unavailable.find((u) => u.node_id === "cmd-2");
    expect(instanceUnavailable).toMatchObject({
      index: 2,
      kind: "CreateInstance",
      target_id: "inst-card-1",
      reason: "DEPENDS_ON_UNSELECTED",
    });
    expect(instanceUnavailable?.blocked_by[0]).toMatchObject({
      node_id: "cmd-1",
      kind: "CreateComponent",
    });

    // Only the independent text update remains approvable.
    expect(withoutToken.operations).toHaveLength(1);
    expect(withoutToken.operations[0]?.kind).toBe("UpdateNode");
    expect(withoutToken.can_approve).toBe(true);
  });

  it("approves the independent text through ProposalEngine and undoes cleanly", () => {
    const doc = makeDocument();
    const operations = makeOperations();
    const built = buildProposalDependencyGraph(operations, collectExistingIds(doc));
    if (!built.ok) throw new Error(built.error.message);
    const selection = evaluateProposalSelection(built.graph, operations, ["cmd-1", "cmd-2", "cmd-3"]);
    expect(selection.available).toEqual(["cmd-3"]);

    const store = new DocumentStore({
      document: structuredClone(doc),
      defaultActor: createOwnerActor("owner-1"),
    });
    const engine = new ProposalEngine();
    const created = engine.createProposal(store.getDocument(), selection.operations, taskContext, "prop-ai07");
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.error.message);

    const applied = engine.applyProposal(store, "prop-ai07", "owner-1");
    expect(applied.ok).toBe(true);
    if (applied.ok) expect(applied.value.revision).toBe(2);

    const afterApply = store.getDocument();
    const headline = afterApply.manifest.pages[0]!.nodes.find((n) => n.id.value === "headline");
    expect(headline?.text?.characters).toBe("Approved public headline");
    expect(afterApply.tokens).toHaveLength(0);
    expect(afterApply.components).toHaveLength(0);
    expect(
      afterApply.manifest.pages[0]!.nodes.some((n) => n.id.value === "inst-card-1"),
    ).toBe(false);
    // Stable IDs preserved.
    expect(afterApply.manifest.pages[0]!.nodes.map((n) => n.id.value)).toEqual([
      "frame-main",
      "headline",
    ]);

    const undone = engine.undoProposal(store, "prop-ai07");
    expect(undone.ok).toBe(true);
    if (undone.ok) expect(undone.value.revision).toBe(3);
    expect(engine.getProposal("prop-ai07")?.status).toBe("superseded");
    const restored = store.getDocument();
    expect(
      restored.manifest.pages[0]!.nodes.find((n) => n.id.value === "headline")?.text?.characters,
    ).toBe("Original public headline");
    expect(restored.manifest.revision).toBe(3);
  });
});

describe("AI07 — cycle or missing ID blocks the selected set", () => {
  it("blocks a missing component ID", () => {
    const doc = makeDocument();
    const operations: Operation[] = [
      {
        kind: "CreateInstance",
        id: parseId("inst-card-missing"),
        component_id: parseId("comp-missing"),
        parent_id: parseId("frame-main"),
        page_id: parseId("page-1"),
      },
    ];
    const built = buildProposalDependencyGraph(operations, collectExistingIds(doc));
    expect(built.ok).toBe(false);
    if (built.ok) throw new Error("expected missing dependency");
    expect(built.error.code).toBe("MISSING_DEPENDENCY");
    expect(built.error.missing).toEqual([
      { node_id: "cmd-0", index: 0, kind: "component", missing_id: "comp-missing" },
    ]);
    expect(built.error.message).toContain("comp-missing");

    // No proposal is created, the document store stays unchanged.
    const store = new DocumentStore({
      document: structuredClone(doc),
      defaultActor: createOwnerActor("owner-1"),
    });
    expect(store.getRevision()).toBe(1);
    expect(store.getDocument().manifest.pages[0]!.nodes.map((n) => n.id.value)).toEqual([
      "frame-main",
      "headline",
    ]);
  });

  it("blocks a dependency cycle between aliased tokens", () => {
    const doc = makeDocument();
    const tokenA: Token = {
      id: parseId("token-a"),
      name: "Token A",
      kind: { kind: "color" },
      value: { r: 1, g: 2, b: 3, a: 1 },
      alias: parseId("token-b"),
    };
    const tokenB: Token = {
      id: parseId("token-b"),
      name: "Token B",
      kind: { kind: "color" },
      value: { r: 4, g: 5, b: 6, a: 1 },
      alias: parseId("token-a"),
    };
    const operations: Operation[] = [
      { kind: "CreateToken", token: tokenA },
      { kind: "CreateToken", token: tokenB },
    ];
    const built = buildProposalDependencyGraph(operations, collectExistingIds(doc));
    expect(built.ok).toBe(false);
    if (built.ok) throw new Error("expected cycle");
    expect(built.error.code).toBe("CYCLE_DETECTED");
    expect(built.error.cycle).toBeDefined();
    expect(built.error.cycle).toContain("cmd-0");
    expect(built.error.cycle).toContain("cmd-1");
    expect(built.error.cycle?.[0]).toBe(built.error.cycle?.[built.error.cycle.length - 1]);
    expect(built.error.message).toContain("cycle");
  });
});

describe("AI07 × DS08 — SwapInstance in the dependency graph", () => {
  it("makes a swap depend on the instance it targets and the component it swaps to", () => {
    const doc = makeDocument();
    const operations: Operation[] = [
      ...makeOperations(),
      { kind: "SwapInstance", instance_id: parseId("inst-card-1"), target_component_id: parseId("comp-card") },
    ];
    const built = buildProposalDependencyGraph(operations, collectExistingIds(doc));

    expect(built.ok).toBe(true);
    if (!built.ok) throw new Error(built.error.message);
    const swap = built.graph.nodes.at(-1);
    expect(swap?.kind).toBe("SwapInstance");
    expect(swap?.depends_on).toEqual(expect.arrayContaining(["cmd-1", "cmd-2"]));
  });
});

describe("AI07 — several edits of one existing object", () => {
  const paint = { kind: "solid" as const, r: 10, g: 20, b: 30, a: 255 };

  it("accepts them as independent operations and applies both as one revision", () => {
    const doc = makeDocument();
    const nodeId = doc.manifest.pages[0]!.nodes[0]!.id;
    const operations: Operation[] = [
      { kind: "SetStyle", id: nodeId, paint },
      { kind: "UpdateNode", id: nodeId, patch: { name: "Renamed" } },
    ];
    const built = buildProposalDependencyGraph(operations, collectExistingIds(doc));
    if (!built.ok) throw new Error(built.error.message);
    expect(built.graph.nodes.map((node) => node.depends_on)).toEqual([[], []]);
    expect(evaluateProposalSelection(built.graph, operations, ["cmd-1"]).available).toEqual(["cmd-1"]);

    const store = new DocumentStore({ document: doc });
    const before = store.getRevision();
    const engine = new ProposalEngine();
    const created = engine.createProposal(store.getDocument(), operations, taskContext);
    if (!created.ok) throw new Error(created.error.message);
    const applied = engine.applyProposal(store, created.value.id, "owner-1");
    if (!applied.ok) throw new Error(applied.error.message);
    expect(store.getRevision()).toBe(before + 1);
    const node = store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === nodeId.value)!;
    expect(node.name).toBe("Renamed");
    expect(node.paint).toMatchObject(paint);
  });

  it("negative: two edits of an unknown layer are missing, not satisfied by each other", () => {
    const id = parseId("not-in-document");
    const built = buildProposalDependencyGraph(
      [
        { kind: "SetStyle", id, paint },
        { kind: "UpdateNode", id, patch: { name: "x" } },
      ],
      collectExistingIds(makeDocument()),
    );
    expect(built.ok ? null : built.error.code).toBe("MISSING_DEPENDENCY");
  });
});
