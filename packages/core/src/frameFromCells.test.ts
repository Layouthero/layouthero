// `frameFromCells`: one batch that frames a rectangle of cells of a grid, moves the layers that lie
// wholly inside it into the new frame, and keeps every layer where it was. No format change: the frame
// is a `grid` child with a `grid_cell` and a `grid_span`, and its own grid of the sliced tracks.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  frameFromCells,
  placeItems,
  placeAsk,
  parseId,
  toJson,
  type Document,
  type GridCell,
  type LayoutGrid,
  type Node,
} from "./index";

const padding = { top: 0, right: 0, bottom: 0, left: 0 };
const gridLayout: LayoutGrid = { kind: "grid", columns: 3, gap: 8, row_gap: 6, padding, align: "start" };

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

function makeDoc(children: Node[], gridOver: Partial<Node> = {}): Document {
  const grid = node("grid", null, children.map((child) => child.id.value), { layout: gridLayout, ...gridOver });
  return {
    manifest: {
      format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
      created_at: "2026-12-21T00:00:00Z", updated_at: "2026-12-21T00:00:00Z",
      pages: [{ id: parseId("pg"), name: "P", nodes: [grid, ...children], ordered_root_ids: [parseId("grid")] }],
      active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  } as unknown as Document;
}

const child = (id: string, over: Partial<Node> = {}) => node(id, "grid", [], over);
const layerOf = (document: Document, id: string) => document.manifest.pages[0]!.nodes.find((item) => item.id.value === id)!;
const areasOf = (document: Document, parentId: string) => {
  const parent = layerOf(document, parentId);
  const kids = parent.children.map((id) => layerOf(document, id.value));
  return placeItems(kids.map(placeAsk), (parent.layout as LayoutGrid).columns);
};

function build(children: Node[], over: Partial<Node> = {}) {
  const document = makeDoc(children, over);
  const store = new DocumentStore({ document });
  const built = frameFromCells({ document, pageId: "pg", gridId: "grid", rectangle: { column: 2, row: 1, columns: 2, rows: 1 }, name: "Frame 1", makeId: () => "fr" });
  return { store, built };
}

function applyBuilt(store: DocumentStore, built: ReturnType<typeof frameFromCells>) {
  expect(built.ok, JSON.stringify(built)).toBe(true);
  if (!built.ok) return null;
  const result = store.applyBatch(built.batch);
  expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
  return built;
}

describe("frameFromCells", () => {
  it("one undo restores everything, and a redo keeps the frame's name", () => {
    const { store, built } = build([
      child("a", { grid_cell: { column: 1, row: 1 } }),
      child("b", { grid_cell: { column: 2, row: 1 } }),
      child("c", { grid_cell: { column: 3, row: 1 } }),
    ]);
    const before = store.getDocument();
    applyBuilt(store, built)!;
    const framedName = layerOf(store.getDocument(), "fr").name;
    expect(store.undo()).toMatchObject({ ok: true });
    expect(store.getDocument().manifest.pages[0]!.nodes).toEqual(before.manifest.pages[0]!.nodes);
    expect(store.redo()).toMatchObject({ ok: true });
    expect(layerOf(store.getDocument(), "fr").name).toBe(framedName);
    expect(layerOf(store.getDocument(), "b").parent_id).toEqual({ value: "fr" });
  });
  it("frames a rectangle and moves the layers wholly inside it, in order, to the same cells", () => {
    const { store, built } = build([
      child("a", { grid_cell: { column: 1, row: 1 } }),
      child("b", { grid_cell: { column: 2, row: 1 } }),
      child("c", { grid_cell: { column: 3, row: 1 } }),
      child("e", { grid_cell: { column: 2, row: 2 } }),
    ]);
    const applied = applyBuilt(store, built)!;
    const after = store.getDocument();
    expect(layerOf(after, "fr")).toMatchObject({
      kind: "frame", parent_id: { value: "grid" }, children: [parseId("b"), parseId("c")],
      layout: { kind: "grid", columns: 2, gap: 8, row_gap: 6, padding, align: "start" },
      grid_span: { columns: 2 }, grid_cell: { column: 2, row: 1, justify: "stretch", align: "stretch" },
    });
    expect(layerOf(after, "b").grid_cell).toEqual({ column: 1, row: 1 });
    expect(layerOf(after, "c").grid_cell).toEqual({ column: 2, row: 1 });
    // The frame stands where the rectangle stood, and the layers inside keep their cells.
    expect(areasOf(after, "grid").map((area) => [area.column, area.row, area.columns, area.rows])).toEqual([
      [0, 0, 1, 1], [1, 0, 2, 1], [1, 1, 1, 1],
    ]);
    expect(areasOf(after, "fr").map((area) => [area.column, area.row, area.columns, area.rows])).toEqual([
      [0, 0, 1, 1], [1, 0, 1, 1],
    ]);
    expect(applied.moved.map((item) => item.id)).toEqual(["b", "c"]);
    // a and e lie wholly outside the rectangle, so they are not named as stayed.
    expect(applied.stayed).toEqual([]);
  });

  it("names only a layer that reaches into the rectangle and out of it", () => {
    const { built } = build([
      child("a", { grid_cell: { column: 1, row: 1 } }),
      child("b", { grid_cell: { column: 2, row: 1 }, grid_span: { columns: 2 } }),
    ]);
    // Frame only column 2: b spans columns 2 and 3, so it reaches into the rectangle and out of it.
    const single = frameFromCells({
      document: makeDoc([
        child("a", { grid_cell: { column: 1, row: 1 } }),
        child("b", { grid_cell: { column: 2, row: 1 }, grid_span: { columns: 2 } }),
      ]),
      pageId: "pg", gridId: "grid", rectangle: { column: 2, row: 1, columns: 1, rows: 1 }, name: "F", makeId: () => "fr",
    });
    expect(single.ok).toBe(true);
    if (single.ok) expect(single.stayed.map((item) => item.id)).toEqual(["b"]);
    expect(built.ok).toBe(true);
  });

  it("keeps a flowing layer in place when the frame takes its cells", () => {
    const { store, built } = build([child("a"), child("b"), child("c"), child("e")]);
    applyBuilt(store, built);
    const after = store.getDocument();
    // a flows into the first cell, b and c into the framed rectangle, e into the next row.
    expect(layerOf(after, "fr").children).toEqual([parseId("b"), parseId("c")]);
    expect(areasOf(after, "grid").map((area) => [area.column, area.row])).toEqual([[0, 0], [1, 0], [0, 1]]);
  });

  it("slices the tracks and gaps of the range into the new grid", () => {
    const tracked: LayoutGrid = {
      ...gridLayout,
      column_tracks: [{ kind: "px", value: 90 }, { kind: "fr", value: 2 }, { kind: "auto" }],
      row_tracks: [{ kind: "px", value: 40 }, { kind: "hug" }],
    };
    const { store, built } = build([child("a", { grid_cell: { column: 3, row: 2 } })], { layout: tracked });
    applyBuilt(store, built);
    expect(layerOf(store.getDocument(), "fr").layout).toEqual({
      kind: "grid", columns: 2, gap: 8, row_gap: 6, padding, align: "start",
      column_tracks: [{ kind: "fr", value: 2 }, { kind: "auto" }], row_tracks: [{ kind: "px", value: 40 }],
    });
  });

  it("slices a hug row as stored without a fix, and sets no minimum on the frame", () => {
    const hug: LayoutGrid = { ...gridLayout, row_tracks: [{ kind: "hug" }, { kind: "hug" }] };
    const document = makeDoc([
      child("tall", { grid_cell: { column: 1, row: 1 }, geometry: { x: 0, y: 0, width: 20, height: 200, rotation: 0 } }),
      child("s1", { grid_cell: { column: 2, row: 1 }, geometry: { x: 0, y: 0, width: 20, height: 40, rotation: 0 } }),
      child("s2", { grid_cell: { column: 2, row: 2 }, geometry: { x: 0, y: 0, width: 20, height: 40, rotation: 0 } }),
    ], { layout: hug });
    const built = frameFromCells({
      document, pageId: "pg", gridId: "grid", rectangle: { column: 2, row: 1, columns: 1, rows: 2 }, name: "F", makeId: () => "fr",
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.fixedTracks).toEqual([]);
    expect(built.fixedParentTracks).toEqual([]);
    const store = new DocumentStore({ document });
    applyBuilt(store, built);
    const frame = layerOf(store.getDocument(), "fr");
    expect(frame.layout).toMatchObject({ row_tracks: [{ kind: "hug" }, { kind: "hug" }] });
    expect(frame.min).toEqual([0, 0]);
  });

  it("moves a hidden layer with its own cell inside the rectangle, and keeps it hidden", () => {
    const { store, built } = build([
      child("a", { grid_cell: { column: 1, row: 1 } }),
      child("ghost", { grid_cell: { column: 2, row: 1 }, visible: false }),
      child("c", { grid_cell: { column: 3, row: 1 } }),
    ]);
    const applied = applyBuilt(store, built)!;
    const after = store.getDocument();
    expect(layerOf(after, "fr").children).toEqual([parseId("ghost"), parseId("c")]);
    expect(layerOf(after, "ghost")).toMatchObject({ visible: false, parent_id: { value: "fr" }, grid_cell: { column: 1, row: 1 } });
    expect(applied.moved.map((item) => item.id)).toEqual(["ghost", "c"]);
  });

  it("allows an empty rectangle and one of a single cell", () => {
    const { store, built } = build([child("a", { grid_cell: { column: 1, row: 1 } })]);
    applyBuilt(store, built);
    expect(layerOf(store.getDocument(), "fr").children).toEqual([]);
    const single = frameFromCells({
      document: makeDoc([child("a", { grid_cell: { column: 2, row: 1 } })]),
      pageId: "pg", gridId: "grid", rectangle: { column: 2, row: 1, columns: 1, rows: 1 },
      name: "One", makeId: () => "one",
    });
    expect(single.ok).toBe(true);
    if (single.ok) expect(single.moved.map((item) => item.id)).toEqual(["a"]);
  });

  it("refuses a locked grid, a locked layer inside, and a rectangle past the grid", () => {
    expect(frameFromCells({
      document: makeDoc([child("a")], { locked: true }), pageId: "pg", gridId: "grid",
      rectangle: { column: 1, row: 1, columns: 1, rows: 1 }, name: "F", makeId: () => "f",
    })).toMatchObject({ ok: false, refusal: { kind: "locked" } });
    expect(frameFromCells({
      document: makeDoc([child("a", { grid_cell: { column: 2, row: 1 }, locked: true })]),
      pageId: "pg", gridId: "grid", rectangle: { column: 2, row: 1, columns: 1, rows: 1 }, name: "F", makeId: () => "f",
    })).toMatchObject({ ok: false, refusal: { kind: "lockedLayer", name: "a" } });
    expect(frameFromCells({
      document: makeDoc([child("a")]), pageId: "pg", gridId: "grid",
      rectangle: { column: 3, row: 1, columns: 2, rows: 1 }, name: "F", makeId: () => "f",
    })).toMatchObject({ ok: false, refusal: { kind: "rectangle" } });
  });

  it("refuses a grid inside an instance and a grid from a component", () => {
    const inInstance = makeDoc([child("a")]);
    const host = inInstance.manifest.pages[0]!.nodes[0]!;
    host.parent_id = parseId("inst");
    inInstance.manifest.pages[0]!.nodes.unshift(
      node("inst", null, ["grid"], { kind: "instance", component_ref: parseId("k") }),
    );
    expect(frameFromCells({
      document: inInstance, pageId: "pg", gridId: "grid",
      rectangle: { column: 1, row: 1, columns: 1, rows: 1 }, name: "F", makeId: () => "f",
    })).toMatchObject({ ok: false, refusal: { kind: "insideInstance" } });

    const fromComponent = makeDoc([child("a")]);
    fromComponent.components = [{
      id: parseId("k"), name: "K", root_node_id: parseId("grid"),
      nodes: fromComponent.manifest.pages[0]!.nodes,
      variants: [], properties: [],
    } as unknown as Document["components"][number]];
    fromComponent.manifest.pages[0]!.nodes = [];
    fromComponent.manifest.pages[0]!.ordered_root_ids = [];
    expect(frameFromCells({
      document: fromComponent, pageId: "pg", gridId: "grid",
      rectangle: { column: 1, row: 1, columns: 1, rows: 1 }, name: "F", makeId: () => "f",
    })).toMatchObject({ ok: false, refusal: { kind: "fromComponent" } });
  });

  it("undoes to the same bytes", () => {
    const { store, built } = build([child("a"), child("b"), child("c")]);
    const before = toJson(store.getDocument());
    applyBuilt(store, built);
    store.undo();
    const [now, then] = [JSON.parse(toJson(store.getDocument())), JSON.parse(before)];
    expect({ ...now, manifest: { ...now.manifest, revision: 0, updated_at: 0 } })
      .toEqual({ ...then, manifest: { ...then.manifest, revision: 0, updated_at: 0 } });
  });

  it("keeps the picture at every width, and refuses a width the rectangle does not fit", () => {
    const document = makeDoc([child("a"), child("b"), child("c"), child("d")]);
    document.manifest.breakpoints = [
      { id: parseId("phone"), name: "Phone", min_width: 0, max_width: 500 },
      { id: parseId("wide"), name: "Wide", min_width: 500, max_width: null },
    ];
    const grid = document.manifest.pages[0]!.nodes[0]!;
    grid.width_overrides = [{ range_ids: [parseId("phone")], set: { layout: { ...gridLayout, columns: 2 } } }];
    const built = frameFromCells({
      document, pageId: "pg", gridId: "grid",
      rectangle: { column: 2, row: 1, columns: 2, rows: 1 }, name: "F", makeId: () => "fr",
    });
    // The rectangle runs past the two columns of the phone width.
    expect(built).toMatchObject({ ok: false, refusal: { kind: "width", rangeId: "phone", reason: "tooWide" } });
  });

  it("carries a narrower width along when the rectangle fits there", () => {
    const document = makeDoc([
      child("a", { grid_cell: { column: 1, row: 1 } }),
      child("b", { grid_cell: { column: 2, row: 1 } }),
      child("c", { grid_cell: { column: 3, row: 1 } }),
    ]);
    document.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 500 }];
    const grid = document.manifest.pages[0]!.nodes[0]!;
    grid.width_overrides = [{ range_ids: [parseId("phone")], set: { layout: { ...gridLayout, columns: 3, gap: 4 } } }];
    const store = new DocumentStore({ document });
    applyBuilt(store, frameFromCells({
      document, pageId: "pg", gridId: "grid",
      rectangle: { column: 2, row: 1, columns: 2, rows: 1 }, name: "F", makeId: () => "fr",
    }));
    expect(layerOf(store.getDocument(), "fr").width_overrides).toEqual([
      { range_ids: [parseId("phone")], set: { layout: { kind: "grid", columns: 2, gap: 4, row_gap: 6, padding, align: "start" } } },
    ]);
  });

  it("gives the seeded grids the same places before and after, and undoes to the same bytes", () => {
    let seed = 20261227;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
    const kinds = ["fr", "px", "auto", "hug"] as const;
    for (let trial = 0; trial < 200; trial += 1) {
      const columns = 1 + Math.floor(next() * 4);
      const rows = 1 + Math.floor(next() * 3);
      const layout: LayoutGrid = {
        kind: "grid", columns, gap: pick([0, 4, 8]), row_gap: pick([0, 6]),
        padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start",
        ...(next() < 0.5
          ? { column_tracks: Array.from({ length: columns }, () => {
              const kind = pick(kinds);
              return kind === "px" ? { kind, value: 40 + Math.floor(next() * 40) } : { kind };
            }) }
          : {}),
      };
      const children: Node[] = [];
      const count = Math.floor(next() * 7);
      for (let index = 0; index < count; index += 1) {
        const cell: GridCell | undefined = next() < 0.6
          ? { column: 1 + Math.floor(next() * columns), row: 1 + Math.floor(next() * rows), ...(next() < 0.3 ? { rows: 1 + Math.floor(next() * 2) } : {}) }
          : undefined;
        children.push(child(`c${index}`, {
          ...(cell ? { grid_cell: cell } : {}),
          ...(next() < 0.3 ? { grid_span: { columns: 1 + Math.floor(next() * 2) } } : {}),
        }));
      }
      const fromColumn = 1 + Math.floor(next() * columns);
      const rectangle = {
        column: fromColumn,
        row: 1 + Math.floor(next() * rows),
        columns: 1 + Math.floor(next() * (columns - fromColumn + 1)),
        rows: 1,
      };
      const document = makeDoc(children, { layout });
      const beforeAreas = areasOf(document, "grid");
      const built = frameFromCells({ document, pageId: "pg", gridId: "grid", rectangle, name: "F", makeId: () => "fr" });
      expect(built.ok, `trial ${trial}`).toBe(true);
      if (!built.ok) continue;
      const store = new DocumentStore({ document });
      const beforeJson = toJson(store.getDocument());
      applyBuilt(store, built);
      const after = store.getDocument();
      const frame = layerOf(after, "fr");
      const frameAreas = areasOf(after, "fr");
      const gridAreas = areasOf(after, "grid");
      const gridKids = layerOf(after, "grid").children.map((id) => id.value);
      const frameKids = frame.children.map((id) => id.value);
      const composed = (childId: string) => {
        if (frameKids.includes(childId)) {
          const rel = frameAreas[frameKids.indexOf(childId)]!;
          const at = gridAreas[gridKids.indexOf("fr")]!;
          return { column: at.column + rel.column, row: at.row + rel.row, columns: rel.columns, rows: rel.rows };
        }
        const area = gridAreas[gridKids.indexOf(childId)]!;
        return { column: area.column, row: area.row, columns: area.columns, rows: area.rows };
      };
      children.forEach((item, index) => {
        const before = beforeAreas[index]!;
        expect(composed(item.id.value), `trial ${trial} ${item.id.value}`).toEqual({
          column: before.column, row: before.row, columns: before.columns, rows: before.rows,
        });
      });
      // Movers keep their order in the frame.
      expect(frameKids).toEqual(children.filter((item) => composed(item.id.value) !== undefined && built.ok && (built as Extract<typeof built, { ok: true }>).moved.some((m) => m.id === item.id.value)).map((item) => item.id.value));
      store.undo();
      const [now, then] = [JSON.parse(toJson(store.getDocument())), JSON.parse(beforeJson)];
      expect({ ...now, manifest: { ...now.manifest, revision: 0, updated_at: 0 } }, `trial ${trial}`)
        .toEqual({ ...then, manifest: { ...then.manifest, revision: 0, updated_at: 0 } });
    }
  });
  it("frames the whole grid with no fix: tracks as stored, no minimum, nothing fixed", () => {
    const document = makeDoc([
      child("a", { grid_cell: { column: 1, row: 1 }, geometry: { x: 0, y: 0, width: 20, height: 88, rotation: 0 } }),
      child("b", { grid_cell: { column: 2, row: 1 } }),
      child("c", { grid_cell: { column: 3, row: 1 } }),
      child("g", { grid_cell: { column: 1, row: 2 } }),
      child("h", { grid_cell: { column: 2, row: 2 } }),
      child("i", { grid_cell: { column: 3, row: 2 } }),
    ]);
    const built = frameFromCells({ document, pageId: "pg", gridId: "grid", rectangle: { column: 1, row: 1, columns: 3, rows: 2 }, name: "F", makeId: () => "fr" });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.fixedTracks).toEqual([]);
    expect(built.fixedParentTracks).toEqual([]);
    const store = new DocumentStore({ document });
    applyBuilt(store, built);
    const frame = layerOf(store.getDocument(), "fr");
    expect(frame.min).toEqual([0, 0]);
    expect(frame.layout).toEqual({ kind: "grid", columns: 3, gap: 8, row_gap: 6, padding, align: "start" });
  });

  it("keeps fr tracks fr and sets no minimum for fill cards", () => {
    const document = makeDoc([
      child("f1", { grid_cell: { column: 1, row: 1 }, size_mode: ["fill", "fill"] }),
      child("f2", { grid_cell: { column: 2, row: 1 }, size_mode: ["fill", "fill"] }),
    ]);
    const built = frameFromCells({ document, pageId: "pg", gridId: "grid", rectangle: { column: 1, row: 1, columns: 2, rows: 1 }, name: "F", makeId: () => "fr" });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.fixedTracks).toEqual([]);
    const store = new DocumentStore({ document });
    applyBuilt(store, built);
    const frame = layerOf(store.getDocument(), "fr");
    expect(frame.min).toEqual([0, 0]);
    expect((frame.layout as LayoutGrid).column_tracks).toBeUndefined();
    expect((frame.layout as LayoutGrid).row_tracks).toBeUndefined();
  });

  it("writes exactly the tracks the fix names, in the frame and in the grid around it", () => {
    const hug: LayoutGrid = { ...gridLayout, row_tracks: [{ kind: "hug" }, { kind: "hug" }] };
    const document = makeDoc([
      child("tall", { grid_cell: { column: 1, row: 1 }, geometry: { x: 0, y: 0, width: 20, height: 200, rotation: 0 } }),
      child("s1", { grid_cell: { column: 2, row: 1 } }),
      child("s2", { grid_cell: { column: 2, row: 2 } }),
    ], { layout: hug });
    const built = frameFromCells({
      document, pageId: "pg", gridId: "grid", rectangle: { column: 2, row: 1, columns: 1, rows: 2 }, name: "F", makeId: () => "fr",
      fix: {
        frame: [{ rangeId: null, axis: "row", index: 0, size: 200 }],
        parent: [{ rangeId: null, axis: "column", index: 0, size: 60 }],
      },
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.fixedTracks).toEqual([{ axis: "row", index: 0, size: 200 }]);
    expect(built.fixedParentTracks).toEqual([{ axis: "column", index: 0, size: 60 }]);
    const store = new DocumentStore({ document });
    applyBuilt(store, built);
    const after = store.getDocument();
    expect(layerOf(after, "fr").layout).toMatchObject({ row_tracks: [{ kind: "px", value: 200 }, { kind: "hug" }] });
    expect(layerOf(after, "grid").layout).toMatchObject({ column_tracks: [{ kind: "px", value: 60 }, { kind: "fr" }, { kind: "fr" }] });
    expect(layerOf(after, "fr").min).toEqual([0, 0]);
  });

  it("writes a fix of a range into that range only, never into the base values", () => {
    const document = makeDoc([
      child("a", { grid_cell: { column: 1, row: 1 } }),
      child("b", { grid_cell: { column: 2, row: 1 } }),
    ]);
    document.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 500 }];
    const grid = document.manifest.pages[0]!.nodes[0]!;
    grid.width_overrides = [{ range_ids: [parseId("phone")], set: { layout: { ...gridLayout, columns: 2, gap: 4 } } }];
    const built = frameFromCells({
      document, pageId: "pg", gridId: "grid", rectangle: { column: 1, row: 1, columns: 2, rows: 1 }, name: "F", makeId: () => "fr",
      fix: {
        frame: [{ rangeId: "phone", axis: "row", index: 0, size: 40 }],
        parent: [{ rangeId: "phone", axis: "column", index: 1, size: 90 }],
      },
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.fixedTracks).toEqual([{ axis: "row", index: 0, size: 40, width: "Phone" }]);
    expect(built.fixedParentTracks).toEqual([{ axis: "column", index: 1, size: 90, width: "Phone" }]);
    const store = new DocumentStore({ document });
    applyBuilt(store, built);
    const after = store.getDocument();
    const frame = layerOf(after, "fr");
    // The base values of the frame and of the grid hold no fix.
    expect((frame.layout as LayoutGrid).row_tracks).toBeUndefined();
    expect((layerOf(after, "grid").layout as LayoutGrid).column_tracks).toBeUndefined();
    expect(frame.width_overrides).toEqual([
      { range_ids: [parseId("phone")], set: { layout: { kind: "grid", columns: 2, gap: 4, row_gap: 6, padding, align: "start", column_tracks: [{ kind: "fr" }, { kind: "px", value: 90 }], row_tracks: [{ kind: "px", value: 40 }] } } },
    ]);
    expect(layerOf(after, "grid").width_overrides).toEqual([
      { range_ids: [parseId("phone")], set: { layout: { kind: "grid", columns: 2, gap: 4, row_gap: 6, padding, align: "start", column_tracks: [{ kind: "fr" }, { kind: "px", value: 90 }] } } },
    ]);
  });
});
