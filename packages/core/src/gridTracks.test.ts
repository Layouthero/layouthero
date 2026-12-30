// `layout.grid-tracks.1`: own sizes of the columns and rows of a grid. The cases of
// __fixtures__/grid-tracks-cases.json are also run by the engine's core (benchmarks/native/core).
import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/grid-tracks-cases.json";
import {
  analyzeNodeLayoutDiagnostics,
  computeRequiredFeatures,
  DocumentStore,
  fromJson,
  gridRowsUsed,
  gridTracksError,
  inspectRawDocumentForNewerFormat,
  parseDocumentJson,
  parseId,
  resolveInstance,
  resolveNodeLayout,
  semanticSnapshotJson,
  setLayoutBatch,
  storedGridLayout,
  toJson,
  validateLayoutInput,
  widthOverrideSetError,
  type Document,
  type Layout,
  type LayoutGrid,
  type Node,
  type Operation,
} from "./index";

const padding = { top: 0, right: 0, bottom: 0, left: 0 };
const equal: LayoutGrid = { kind: "grid", columns: 2, gap: 8, row_gap: 8, padding, align: "start" };
const tracked: LayoutGrid = { ...equal, column_tracks: [{ kind: "px", value: 90 }, { kind: "fr" }], row_tracks: [{ kind: "px", value: 40 }] };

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
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes: [node("grid", null, ["a"], { layout: equal }), node("a", "grid", [])], ordered_root_ids: [parseId("grid")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const gridOf = (document: Document) => document.manifest.pages[0]!.nodes.find((n) => n.id.value === "grid")!;

function apply(store: DocumentStore, ...operations: Operation[]) {
  const result = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations } as never);
  expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
}

describe("track lists: the shared cases", () => {
  it.each(cases.valid)("takes $name", ({ layout }) => {
    expect(gridTracksError(layout, "layout")).toBeNull();
    expect(validateLayoutInput(layout as Layout)).toBeNull();
  });

  it.each(cases.invalid)("refuses $name and names the field", ({ layout, names }) => {
    expect(gridTracksError(layout, "layout")).toContain(`layout.${names}`);
    expect(validateLayoutInput(layout as Layout)).toContain(names);
    const store = new DocumentStore({ document: makeDoc() });
    expect(store.applyBatch(setLayoutBatch(store.getDocument(), parseId("grid"), layout as Layout)).ok).toBe(false);
  });

  it.each(cases.stored)("$name", ({ layers, layout, stored }) => {
    const children = layers.map(([shown, anchored, span, keeps, role]) => ({
      visible: shown as boolean,
      ...(anchored ? { placement: { x: { kind: "start" as const, offset: 0 }, y: { kind: "start" as const, offset: 0 } } } : {}),
      ...((span as number) > 1 ? { grid_span: { columns: span as number } } : {}),
      ...(keeps ? { keeps_space: true } : {}),
      ...(role ? { semantic_role: role as string } : {}),
    }));
    const rows = gridRowsUsed(children, (layout as { columns?: number }).columns ?? 1);
    expect(storedGridLayout(layout as Layout, rows)).toStrictEqual(stored);
  });
});

describe("layout.grid-tracks.1", () => {
  it("names the feature only when used, and taking the tracks away gives back the bytes of before", () => {
    const store = new DocumentStore({ document: makeDoc() });
    const before = toJson(store.getDocument());
    expect(before).not.toContain("_tracks");
    expect(before).not.toContain("required_features");

    apply(store, { kind: "SetLayout", id: parseId("grid"), layout: tracked });
    const document = store.getDocument();
    expect((gridOf(document).layout as LayoutGrid).column_tracks).toEqual(tracked.column_tracks);
    expect(computeRequiredFeatures(document)).toContain("layout.grid-tracks.1");
    const json = toJson(document);
    expect(JSON.parse(json).manifest.required_features).toEqual(["layout.grid-tracks.1"]);
    expect(semanticSnapshotJson(document)).not.toContain("required_features");
    expect(inspectRawDocumentForNewerFormat(JSON.parse(json)).newerFormat).toBeUndefined();
    expect(parseDocumentJson(json).ok).toBe(true);
    expect(toJson(fromJson(json))).toBe(json);

    expect(store.undo()).toBeTruthy();
    expect(gridOf(store.getDocument()).layout).toStrictEqual(equal);
    expect(toJson(store.getDocument())).not.toContain("required_features");
    store.redo();
    apply(store, { kind: "SetLayout", id: parseId("grid"), layout: { ...equal, column_tracks: [{ kind: "fr" }, { kind: "fr", value: 1 }], row_tracks: [{ kind: "hug" }] } });
    expect(gridOf(store.getDocument()).layout).toStrictEqual(equal);
    expect(toJson(store.getDocument())).not.toContain("required_features");
  });

  it("is stored the same way by a patch of the layer and by a new layer", () => {
    const store = new DocumentStore({ document: makeDoc() });
    apply(store, { kind: "UpdateNode", id: parseId("grid"), patch: { layout: { ...tracked, row_tracks: [{ kind: "hug" }] } } });
    expect(gridOf(store.getDocument()).layout).toStrictEqual({ ...equal, column_tracks: tracked.column_tracks });
    apply(store, { kind: "CreateNode", node: node("g2", null, [], { kind: "frame", layout: { ...equal, column_tracks: [{ kind: "fr" }, { kind: "fr" }] } }), page_id: parseId("pg") } as Operation);
    expect(store.getDocument().manifest.pages[0]!.nodes.find((n) => n.id.value === "g2")!.layout).toStrictEqual(equal);
  });

  it("keeps added rows after the layers fill them, through a change of something else", () => {
    const hug = { kind: "hug" } as const;
    const rows: LayoutGrid = { ...equal, row_tracks: [hug, hug, hug] };
    const store = new DocumentStore({ document: makeDoc() });
    const stored = () => gridOf(store.getDocument()).layout as LayoutGrid;
    apply(store, { kind: "DefineBreakpoint", breakpoint: { id: parseId("narrow"), name: "Phone", min_width: 0, max_width: 600 } });
    apply(store, { kind: "SetLayout", id: parseId("grid"), layout: rows });
    for (const id of ["l1", "l2", "l3", "l4", "l5"]) apply(store, { kind: "CreateNode", node: node(id, "grid", []), page_id: parseId("pg") } as Operation);
    apply(store, { kind: "SetLayout", id: parseId("grid"), layout: { ...stored(), gap: 12 } });
    expect(stored().row_tracks).toEqual(rows.row_tracks);
    apply(store, { kind: "UpdateNode", id: parseId("grid"), patch: { layout: { ...stored(), gap: 4 } } });
    expect(stored().row_tracks).toEqual(rows.row_tracks);
    apply(store, { kind: "SetWidthOverride", id: parseId("grid"), range_ids: [parseId("narrow")], set: { layout: { ...stored(), gap: 2 } } });
    expect((gridOf(store.getDocument()).width_overrides![0]!.set.layout as LayoutGrid).row_tracks).toEqual(rows.row_tracks);
    // Taking a row away is a new list: it says nothing now that the layers fill what is left.
    apply(store, { kind: "SetLayout", id: parseId("grid"), layout: { ...stored(), row_tracks: [hug, hug] } });
    expect(stored()).not.toHaveProperty("row_tracks");
  });

  it("is kept and checked in the values of a width range", () => {
    expect(widthOverrideSetError({ layout: { ...equal, column_tracks: [{ kind: "fr" }] } }, "set")).toContain("set.layout.column_tracks");
    const store = new DocumentStore({ document: makeDoc() });
    apply(store, { kind: "DefineBreakpoint", breakpoint: { id: parseId("narrow"), name: "Phone", min_width: 0, max_width: 600 } });
    apply(store, { kind: "SetWidthOverride", id: parseId("grid"), range_ids: [parseId("narrow")], set: { layout: tracked } });
    const stored = gridOf(store.getDocument()).width_overrides![0]!.set.layout;
    expect(stored).toStrictEqual(tracked);
    expect(computeRequiredFeatures(store.getDocument())).toContain("layout.grid-tracks.1");
  });

  it("lives in a component, and an override of the layout of an instance keeps it", () => {
    const store = new DocumentStore({ document: makeDoc() });
    apply(store, {
      kind: "CreateComponent",
      component: {
        id: parseId("comp"), name: "Card", root_node_id: parseId("root"), overrides_whitelist: ["layout"],
        nodes: [node("root", null, ["cell"], { layout: tracked }), node("cell", "root", [])],
      },
    } as unknown as Operation);
    expect(computeRequiredFeatures(store.getDocument())).toContain("layout.grid-tracks.1");
    apply(store, { kind: "CreateInstance", id: parseId("inst"), component_id: parseId("comp"), page_id: parseId("pg") });
    const layoutOfInstance = () => {
      const document = store.getDocument();
      const instance = document.manifest.pages[0]!.nodes.find((n) => n.id.value === "inst")!;
      return resolveInstance(document, instance, "light").resolved_nodes.find((n) => n.template_node_id.value === "root")!.effective_layout;
    };
    expect(layoutOfInstance()).toStrictEqual(tracked);
    const other = { ...tracked, column_tracks: [{ kind: "auto" }, { kind: "hug" }] };
    apply(store, { kind: "SetOverride", instance_id: parseId("inst"), key: "layout", value: other });
    expect(layoutOfInstance()).toStrictEqual(other);
    expect(parseDocumentJson(toJson(store.getDocument())).ok).toBe(true);
  });

  it("keeps the tracks when a variable gives the gap", () => {
    const store = new DocumentStore({ document: makeDoc() });
    apply(store, { kind: "SetLayout", id: parseId("grid"), layout: tracked });
    apply(
      store,
      { kind: "CreateToken", token: { id: parseId("s"), name: "space", kind: { kind: "spacing" }, value: 4, alias: null } } as unknown as Operation,
      { kind: "BindToken", node_id: parseId("grid"), property: "gap", token_id: parseId("s") },
    );
    const document = store.getDocument();
    expect(resolveNodeLayout(document, gridOf(document), "light")).toStrictEqual({ ...tracked, gap: 4 });
  });
});

describe("track lists: diagnostics without the boxes of the engine", () => {
  it("guesses no overflow for a grid whose tracks are not equal", () => {
    // The second layer is 80 px wide: it sticks out of the second of two equal columns of 50 px.
    const wide = node("b", "grid", [], { geometry: { x: 0, y: 0, width: 80, height: 20, rotation: 0 } });
    const codes = (layout: LayoutGrid) => {
      const document = makeDoc();
      document.manifest.pages[0]!.nodes = [node("grid", null, ["a", "b"], { layout, geometry: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } }), node("a", "grid", []), wide];
      return analyzeNodeLayoutDiagnostics(document, "pg", "grid").map((d) => d.code);
    };
    expect(codes({ ...equal, gap: 0 })).toEqual(["OVERFLOW_HORIZONTAL"]);
    expect(codes({ ...equal, gap: 0, column_tracks: [{ kind: "px", value: 20 }, { kind: "px", value: 80 }] })).toEqual([]);
  });
});
