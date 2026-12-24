import { describe, expect, it } from "vitest";
import {
  analyzeNodeLayoutDiagnostics,
  computeRequiredFeatures,
  DocumentStore,
  fromJson,
  inspectRawDocumentForNewerFormat,
  parseDocumentJson,
  parseId,
  semanticSnapshotJson,
  setGridSpanBatch,
  toJson,
  type Document,
  type Node,
} from "./index";

function node(id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: children.length || !parent ? "frame" : "rect", name: id,
    parent_id: parent ? parseId(parent) : null, children: children.map(parseId),
    visible: true, locked: false, geometry: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000],
    paint: { kind: "none" }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as Node;
}

function makeDoc(): Document {
  const grid = node("grid", null, ["a"], {
    layout: { kind: "grid", columns: 2, gap: 8, row_gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
  });
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes: [grid, node("a", "grid", [])], ordered_root_ids: [parseId("grid")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const child = (doc: Document) => doc.manifest.pages[0]!.nodes.find((n) => n.id.value === "a")!;

describe("layout.grid-span.1", () => {
  it("sets and clears the span as one undoable revision each; unused documents keep their bytes", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const before = toJson(store.getDocument());
    expect(before).not.toContain("grid_span");
    expect(before).not.toContain("required_features");

    expect(store.applyBatch(setGridSpanBatch(store.getDocument(), parseId("a"), 2)).ok).toBe(true);
    const spanned = store.getDocument();
    expect(spanned.manifest.revision).toBe(2);
    expect(child(spanned).grid_span).toEqual({ columns: 2 });
    expect(computeRequiredFeatures(spanned)).toContain("layout.grid-span.1");

    const json = toJson(spanned);
    expect(JSON.parse(json).manifest.required_features).toEqual(["layout.grid-span.1"]);
    expect(semanticSnapshotJson(spanned)).not.toContain("required_features");
    expect(inspectRawDocumentForNewerFormat(JSON.parse(json)).newerFormat).toBeUndefined();
    expect(parseDocumentJson(json).ok).toBe(true);
    expect(toJson(fromJson(json))).toBe(json);

    expect(store.undo()).toBeTruthy();
    expect(child(store.getDocument()).grid_span).toBeUndefined();
    store.redo();
    expect(store.applyBatch(setGridSpanBatch(store.getDocument(), parseId("a"), 1)).ok).toBe(true);
    expect(child(store.getDocument()).grid_span).toBeUndefined();
    expect(toJson(store.getDocument())).not.toContain("required_features");
  });

  it("rejects a span outside 1..12 in commands and on load", () => {
    const store = new DocumentStore({ document: makeDoc() });
    for (const columns of [0, 13, 1.5]) {
      expect(store.applyBatch(setGridSpanBatch(store.getDocument(), parseId("a"), columns)).ok).toBe(false);
      const wire = JSON.parse(toJson(store.getDocument()));
      wire.manifest.pages[0].nodes[1].grid_span = { columns };
      expect(parseDocumentJson(JSON.stringify(wire)).ok).toBe(false);
    }
    expect(store.getDocument().manifest.revision).toBe(1);
  });

  it("accepts a span above the column count and reports it; reports a span outside a grid", () => {
    const doc = makeDoc();
    child(doc).grid_span = { columns: 5 };
    expect(parseDocumentJson(toJson(doc)).ok).toBe(true);
    const codes = (d: Document) => analyzeNodeLayoutDiagnostics(d, "pg", "a").map((item) => item.code);
    expect(codes(doc)).toContain("GRID_SPAN_CLAMPED");
    doc.manifest.pages[0]!.nodes[0]!.layout = { kind: "none" };
    expect(codes(doc)).toContain("GRID_SPAN_IGNORED");
  });

  it("rejects an instance override of the span with a clear message", () => {
    const doc = makeDoc();
    const store = new DocumentStore({ document: doc });
    const template = node("card", null, [], { kind: "frame" });
    const created = store.applyBatch({
      expected_revision: store.getDocument().manifest.revision,
      operations: [
        {
          kind: "CreateComponent",
          component: {
            id: parseId("comp"), name: "Card", root_node_id: parseId("card"), nodes: [template],
            overrides_whitelist: ["paint"],
          },
        },
        {
          kind: "CreateInstance", id: parseId("inst"), component_id: parseId("comp"),
          page_id: parseId("pg"), parent_id: parseId("grid"),
        },
      ],
    });
    expect(created.ok ? "ok" : created.error.message).toBe("ok");
    const rejected = store.applyBatch({
      expected_revision: store.getDocument().manifest.revision,
      operations: [{ kind: "SetOverride", instance_id: parseId("inst"), key: "grid_span", value: { columns: 2 } }],
    });
    expect(rejected.ok ? "ok" : rejected.error.message).toContain("grid_span cannot be overridden");
  });
});
