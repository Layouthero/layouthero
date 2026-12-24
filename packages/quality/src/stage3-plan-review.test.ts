// Stage 3 — Plan/Review wiring (M6-03.01, M6-03.02): state coverage derived from the real
// document, and per-scope invalidation of review results.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  FORMAT_VERSION,
  addScreenForRequirement,
  addStateException,
  addRequirement,
  createEmptyBrief,
  createOwnerActor,
  linkScreenFrame,
  parseId,
  type BriefDocument,
  type Document,
  type Node,
} from "@layouthero/core";
import {
  createScopedReview,
  evaluateDocumentStateCoverage,
  isScopedReviewCurrent,
  listScopes,
  rerunScope,
  scopedReviewReport,
} from "./index";

function node(partial: Partial<Node> & Pick<Node, "id" | "kind" | "name" | "geometry">): Node {
  return {
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...partial,
  };
}

/** A frame with one near-white text child (always a contrast finding) and optional extra child layers. */
function frameWithText(id: string, x: number, extra: Array<{ id: string; name: string }> = []): Node[] {
  const childIds = [`${id}-text`, ...extra.map((layer) => layer.id)];
  const frame = node({
    id: parseId(id),
    kind: "frame",
    name: `Frame ${id}`,
    geometry: { x, y: 0, width: 300, height: 200, rotation: 0 },
    children: childIds.map((child) => parseId(child)),
  });
  const text = node({
    id: parseId(`${id}-text`),
    kind: "text",
    name: `Text ${id}`,
    parent_id: parseId(id),
    geometry: { x: 10, y: 10, width: 120, height: 30, rotation: 0 },
    paint: { kind: "solid", r: 250, g: 250, b: 250, a: 255 },
    text: { characters: "Faint", font_size: 14, font_id: "inter-regular-4.0" },
  });
  const extras = extra.map((layer, index) =>
    node({
      id: parseId(layer.id),
      kind: "rect",
      name: layer.name,
      parent_id: parseId(id),
      geometry: { x: 10, y: 60 + index * 40, width: 40, height: 30, rotation: 0 },
    }),
  );
  return [frame, text, ...extras];
}

function makeDocument(nodes: Node[]): Document {
  const iso = "2026-12-21T12:00:00.000Z";
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-stage3"),
      project_id: parseId("proj-stage3"),
      title: "Stage 3",
      created_at: iso,
      updated_at: iso,
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes,
          ordered_root_ids: nodes.filter((entry) => entry.parent_id === null).map((entry) => entry.id),
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function briefWithScreen(frameId: string | null): BriefDocument {
  let brief = addRequirement(createEmptyBrief("P"), { title: "Cart", acceptance: "Shows items" });
  brief = addScreenForRequirement(brief, brief.requirements[0]!.id, {
    states: [
      { key: "default", name: "Default", critical: true, required: true },
      { key: "empty", name: "Empty", critical: false, required: true },
      { key: "loading", name: "Loading", critical: false, required: true },
      { key: "error", name: "Error", critical: false, required: false },
    ],
  });
  return linkScreenFrame(brief, brief.screens[0]!.id, frameId);
}

describe("evaluateDocumentStateCoverage (M6-03.01)", () => {
  it("covers nothing for a screen without a frame and reports the missing required states", () => {
    const result = evaluateDocumentStateCoverage(briefWithScreen(null), makeDocument(frameWithText("fa", 0)));
    expect(result.implementedStateIds).toEqual([]);
    expect(result.frames[0]).toMatchObject({ frameExists: false, requiredTotal: 3, requiredCovered: 0 });
    const codes = result.report.issues.map((issue) => `${issue.code}:${issue.entityId}`);
    expect(codes).toContain("MISSING_CRITICAL_STATE:screen-1:default");
    expect(codes).toContain("MISSING_REQUIRED_STATE:screen-1:empty");
  });

  it("a dangling frame link is not coverage", () => {
    const result = evaluateDocumentStateCoverage(briefWithScreen("gone"), makeDocument(frameWithText("fa", 0)));
    expect(result.frames[0]).toMatchObject({ frameId: "gone", frameExists: false, requiredCovered: 0 });
  });

  it("an existing frame covers the default state; a named layer inside it covers that state", () => {
    const doc = makeDocument(frameWithText("fa", 0, [{ id: "l-empty", name: "Pusto / empty cart" }]));
    const result = evaluateDocumentStateCoverage(briefWithScreen("fa"), doc);
    const byId = Object.fromEntries(result.frames[0]!.states.map((state) => [state.stateId, state]));
    expect(byId["screen-1:default"]!.evidence).toMatchObject({ kind: "frame", nodeId: "fa" });
    expect(byId["screen-1:empty"]!.evidence).toMatchObject({ kind: "layer", nodeId: "l-empty" });
    expect(byId["screen-1:loading"]!.covered).toBe(false);
    expect(result.frames[0]).toMatchObject({ requiredTotal: 3, requiredCovered: 2 });
    expect(result.report.states.requiredCovered).toBe(2);
    expect(result.report.issues.some((issue) => issue.code === "MISSING_REQUIRED_STATE" && issue.entityId === "screen-1:loading")).toBe(true);
  });

  it("a declared exception is attached to the state but never covers it or changes totals", () => {
    const base = briefWithScreen("fa");
    const doc = makeDocument(frameWithText("fa", 0));
    const before = evaluateDocumentStateCoverage(base, doc);
    const withException = evaluateDocumentStateCoverage(
      addStateException(base, { stateId: "screen-1:empty", reason: "Never empty", author: "owner" }),
      doc,
    );
    const empty = withException.frames[0]!.states.find((state) => state.stateId === "screen-1:empty")!;
    expect(empty.covered).toBe(false);
    expect(empty.exception).toMatchObject({ reason: "Never empty", author: "owner" });
    expect(withException.implementedStateIds).toEqual(before.implementedStateIds);
    expect(withException.report.states).toEqual(before.report.states);
    expect(withException.frames[0]!.requiredCovered).toBe(before.frames[0]!.requiredCovered);
    expect(withException.report.issues.some((issue) => issue.code === "MISSING_REQUIRED_STATE" && issue.entityId === "screen-1:empty")).toBe(true);
    expect(withException.exceptions).toHaveLength(1);
    expect(before.exceptions).toEqual([]);
    expect(before.frames[0]!.states.every((state) => state.exception === null)).toBe(true);
  });

  it("matches by layer text, does not match another language, and never reads another frame's layers", () => {
    const doc = makeDocument([
      ...frameWithText("fa", 0, [{ id: "l-load", name: "Ladowanie spinner" }]),
      ...frameWithText("fb", 400),
    ]);
    const brief = briefWithScreen("fa");
    // "Loading" state: the layer is named in Polish without diacritics, the state key is English -> no match.
    const miss = evaluateDocumentStateCoverage(brief, doc);
    expect(miss.frames[0]!.states.find((state) => state.stateId === "screen-1:loading")!.covered).toBe(false);
    // A layer whose text says "Loading..." matches the key; the text of a sibling frame does not leak in.
    const textDoc = makeDocument([
      ...frameWithText("fa", 0),
      ...frameWithText("fb", 400),
    ]);
    textDoc.manifest.pages[0]!.nodes.find((entry) => entry.id.value === "fb-text")!.text!.characters = "Loading";
    expect(evaluateDocumentStateCoverage(brief, textDoc).frames[0]!.states.find((state) => state.stateId === "screen-1:loading")!.covered).toBe(false);
    textDoc.manifest.pages[0]!.nodes.find((entry) => entry.id.value === "fa-text")!.text!.characters = "Loading…";
    const hit = evaluateDocumentStateCoverage(brief, textDoc).frames[0]!.states.find((state) => state.stateId === "screen-1:loading")!;
    expect(hit.evidence).toMatchObject({ kind: "layer", nodeId: "fa-text" });
  });

  it("a sibling top-level frame named after the screen's frame and the state covers that state", () => {
    const doc = makeDocument([
      ...frameWithText("fa", 0),
      ...frameWithText("fb", 400),
      ...frameWithText("fc", 800),
    ]);
    const nodes = doc.manifest.pages[0]!.nodes;
    nodes.find((entry) => entry.id.value === "fa")!.name = "Cart";
    nodes.find((entry) => entry.id.value === "fb")!.name = "Cart - Empty";
    nodes.find((entry) => entry.id.value === "fc")!.name = "Checkout - Loading";
    const states = evaluateDocumentStateCoverage(briefWithScreen("fa"), doc).frames[0]!.states;
    const byId = Object.fromEntries(states.map((state) => [state.stateId, state]));
    expect(byId["screen-1:empty"]!.evidence).toEqual({ kind: "frame", nodeId: "fb", name: "Cart - Empty" });
    // "Checkout - Loading" does not belong to the "Cart" screen.
    expect(byId["screen-1:loading"]!.covered).toBe(false);
  });

  it("matches the state name ignoring case and diacritics", () => {
    let brief = addRequirement(createEmptyBrief("P"), { title: "Lista", acceptance: "x" });
    brief = addScreenForRequirement(brief, "req-1", {
      states: [{ key: "x1", name: "Błąd sieci", critical: false, required: true }],
    });
    brief = linkScreenFrame(brief, "screen-1", "fa");
    const doc = makeDocument(frameWithText("fa", 0, [{ id: "l-err", name: "BLAD SIECI - komunikat" }]));
    const entry = evaluateDocumentStateCoverage(brief, doc).frames[0]!.states[0]!;
    expect(entry.evidence).toMatchObject({ kind: "layer", nodeId: "l-err" });
  });

  it("is deterministic for the same input", () => {
    const doc = makeDocument(frameWithText("fa", 0, [{ id: "l-empty", name: "Empty" }]));
    const brief = briefWithScreen("fa");
    expect(JSON.stringify(evaluateDocumentStateCoverage(brief, doc))).toBe(
      JSON.stringify(evaluateDocumentStateCoverage(brief, doc)),
    );
  });
});

describe("scoped review invalidation (M6-03.02)", () => {
  function setup() {
    const store = new DocumentStore({
      document: makeDocument([...frameWithText("fa", 0), ...frameWithText("fb", 400)]),
      defaultActor: createOwnerActor("owner-1"),
    });
    const doc = () => store.getSnapshot() as unknown as Document;
    return { store, doc };
  }
  const rename = (store: DocumentStore, id: string, name: string) =>
    store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "UpdateNode", id: parseId(id), patch: { name } }],
      actor: createOwnerActor("owner-1"),
    });

  it("keeps a finding per frame and starts fully fresh", () => {
    const { store } = setup();
    const document = store.getSnapshot() as unknown as Document;
    const state = createScopedReview(document);
    const frameKeys = state.entries.map((entry) => entry.scope_key).filter((key) => key.startsWith("frame:"));
    expect(new Set(frameKeys)).toEqual(new Set(["frame:fa", "frame:fb"]));
    expect(isScopedReviewCurrent(state, document)).toBe(true);
    expect(listScopes(state, document).filter((scope) => scope.kind === "frame").map((scope) => scope.status)).toEqual(["fresh", "fresh"]);
  });

  it("editing a layer of one frame makes only that frame's scope stale; the other keeps its result", () => {
    const { store } = setup();
    const state = createScopedReview(store.getSnapshot() as unknown as Document);
    const before = state.entries.filter((entry) => entry.scope_key === "frame:fb");
    expect(rename(store, "fa-text", "Renamed").ok).toBe(true);
    const document = store.getSnapshot() as unknown as Document;
    const status = Object.fromEntries(listScopes(state, document).map((scope) => [scope.key, scope.status]));
    expect(status["frame:fa"]).toBe("stale");
    expect(status["frame:fb"]).toBe("fresh");
    expect(isScopedReviewCurrent(state, document)).toBe(false);
    expect(state.entries.filter((entry) => entry.scope_key === "frame:fb")).toEqual(before);
  });

  it("re-running the stale scope replaces only its findings and leaves the other frame untouched", () => {
    const { store } = setup();
    const state = createScopedReview(store.getSnapshot() as unknown as Document);
    rename(store, "fa-text", "Renamed");
    // Edit frame B as well, so after re-running A the report is still not fully current.
    rename(store, "fb-text", "Renamed B");
    const document = store.getSnapshot() as unknown as Document;
    const next = rerunScope(state, document, "frame:fa");
    const status = Object.fromEntries(listScopes(next, document).map((scope) => [scope.key, scope.status]));
    expect(status["frame:fa"]).toBe("fresh");
    expect(status["frame:fb"]).toBe("stale");
    expect(next.revision).toBe(state.revision);
    // New finding of A carries the current revision; B's finding keeps the old one.
    const a = next.entries.filter((entry) => entry.scope_key === "frame:fa");
    expect(a.length).toBeGreaterThan(0);
    expect(a.every((entry) => entry.issue.evidence.revision === document.manifest.revision)).toBe(true);
    expect(next.entries.filter((entry) => entry.scope_key === "frame:fb").every((entry) => entry.issue.evidence.revision === 1)).toBe(true);
    const done = rerunScope(next, document, "frame:fb");
    expect(isScopedReviewCurrent(done, document)).toBe(true);
    expect(done.revision).toBe(document.manifest.revision);
    expect(scopedReviewReport(done, document).revision).toBe(document.manifest.revision);
  });

  it("a new frame is unreviewed, a deleted frame is removed, and rerun resolves both", () => {
    const { store } = setup();
    const state = createScopedReview(store.getSnapshot() as unknown as Document);
    const added = frameWithText("fc", 800);
    store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [
        { kind: "CreateNode", node: { ...added[0]!, children: [] }, page_id: parseId("page-1") },
      ],
      actor: createOwnerActor("owner-1"),
    });
    store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "DeleteNode", id: parseId("fb") } as never],
      actor: createOwnerActor("owner-1"),
    });
    const document = store.getSnapshot() as unknown as Document;
    const status = Object.fromEntries(listScopes(state, document).map((scope) => [scope.key, scope.status]));
    expect(status["frame:fc"]).toBe("unreviewed");
    expect(status["frame:fb"]).toBe("removed");
    let next = rerunScope(state, document, "frame:fc");
    next = rerunScope(next, document, "frame:fb");
    expect(next.entries.some((entry) => entry.scope_key === "frame:fb")).toBe(false);
    expect(listScopes(next, document).find((scope) => scope.key === "frame:fb")).toBeUndefined();
  });

  it("a scoped re-run of every stale scope equals a full audit of the findings", () => {
    const { store } = setup();
    const state = createScopedReview(store.getSnapshot() as unknown as Document);
    rename(store, "fa-text", "Renamed");
    const document = store.getSnapshot() as unknown as Document;
    const incremental = rerunScope(state, document, "frame:fa");
    const full = createScopedReview(document);
    const key = (entries: typeof full.entries) => entries.map((entry) => `${entry.scope_key}|${entry.issue.ruleId}|${entry.issue.message}`).sort();
    expect(key(incremental.entries)).toEqual(key(full.entries));
  });
});
