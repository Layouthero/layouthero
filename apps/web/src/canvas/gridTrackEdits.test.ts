// V5-W02, B086 to B088: what the lists and the canvas do to the columns and rows of a grid.
import { describe, expect, it } from "vitest";
import { columnTracksOf, DocumentStore, parseId, rowTracksOf, type Document, type LayoutGrid, type Node } from "@layouthero/core";
import { addTrack, gridEditOperations, movedLayers, moveTrack, removeTrack, setTrack, setTrackCount, trackList, trackMovedLayers, type GridTrack, type TrackChange } from "./gridTrackEdits.ts";

function node(id: string, parent: string | null, children: string[], over: Partial<Node> = {}): Node {
  return {
    id: parseId(id), kind: parent ? "rect" : "frame", name: id, parent_id: parent ? parseId(parent) : null,
    children: children.map(parseId), visible: true, locked: false,
    geometry: { x: 0, y: 0, width: 400, height: 400, rotation: 0 }, layout: { kind: "none" },
    size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: { kind: "none" }, asset_ref: null,
    component_ref: null, overrides: {}, semantic_role: null,
    ...over,
  } as unknown as Node;
}

const grid = (over: Partial<LayoutGrid> = {}): LayoutGrid => ({
  kind: "grid", columns: 3, gap: 0, row_gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start", ...over,
});

const cells = (count: number): Node[] => Array.from({ length: count }, (_, index) => node(`c${index}`, "grid", []));

function makeStore(layout: LayoutGrid, children: Node[]): DocumentStore {
  const parent = node("grid", null, children.map((child) => child.id.value), { layout });
  return new DocumentStore({
    document: {
      manifest: {
        format_version: 1, document_id: parseId("d"), project_id: parseId("p"), title: "T",
        created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z",
        pages: [{ id: parseId("pg"), name: "S", nodes: [parent, ...children], ordered_root_ids: [parseId("grid")] }],
        active_branch: null, revision: 1,
      },
      tokens: [], components: [],
    } as unknown as Document,
  });
}

/** Applies an edit as the screens do and returns the grid as it is stored. */
function edit(store: DocumentStore, next: LayoutGrid | null, shrinkSpans = false): LayoutGrid {
  const nodes = () => store.getDocument().manifest.pages[0]!.nodes;
  expect(next).not.toBeNull();
  const operations = gridEditOperations(nodes()[0]!, next!, nodes().slice(1), shrinkSpans);
  const applied = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations });
  expect(applied.ok).toBe(true);
  return nodes()[0]!.layout as LayoutGrid;
}

/** Applies a track change with its layer moves in one batch, as the screens do. */
function editChange(store: DocumentStore, next: LayoutGrid | null, change: TrackChange): LayoutGrid {
  const nodes = () => store.getDocument().manifest.pages[0]!.nodes;
  expect(next).not.toBeNull();
  const operations = gridEditOperations(nodes()[0]!, next!, nodes().slice(1), false, change);
  const applied = store.applyBatch({ expected_revision: store.getDocument().manifest.revision, operations });
  expect(applied.ok).toBe(true);
  return nodes()[0]!.layout as LayoutGrid;
}

describe("grid track edits", () => {
  it("lists every column and row of a grid without sizes", () => {
    expect(trackList(grid(), "column", cells(4))).toEqual([{ kind: "fr" }, { kind: "fr" }, { kind: "fr" }]);
    expect(trackList(grid(), "row", cells(4))).toEqual([{ kind: "hug" }, { kind: "hug" }]);
  });

  it("sets one size and gives the old bytes back when it is taken away", () => {
    const store = makeStore(grid(), cells(4));
    const sized = edit(store, setTrack(grid(), "column", cells(4), 1, { kind: "px", value: 120 }));
    expect(sized.column_tracks).toEqual([{ kind: "fr" }, { kind: "px", value: 120 }, { kind: "fr" }]);
    expect(edit(store, setTrack(sized, "column", cells(4), 1, { kind: "fr" }))).toStrictEqual(grid());
  });

  it("stores only the rows up to the one that got a size", () => {
    const store = makeStore(grid(), cells(9));
    const sized = edit(store, setTrack(grid(), "row", cells(9), 0, { kind: "px", value: 40 }));
    expect(sized.row_tracks).toEqual([{ kind: "px", value: 40 }]);
  });

  it("adds a column at the end and an empty row", () => {
    const store = makeStore(grid(), cells(2));
    const wider = edit(store, addTrack(grid(), "column", cells(2)));
    expect(wider.columns).toBe(4);
    expect(wider.column_tracks).toBeUndefined();
    const taller = edit(store, addTrack(wider, "row", cells(2)));
    expect(taller.row_tracks).toEqual([{ kind: "hug" }, { kind: "hug" }]);
    expect(addTrack(grid({ columns: 12 }), "column", cells(2))).toBeNull();
  });

  it("removes a column with its size and narrows the spans that no longer fit", () => {
    const start = grid({ column_tracks: [{ kind: "px", value: 50 }, { kind: "fr" }, { kind: "auto" }] });
    const children = [node("c0", "grid", [], { grid_span: { columns: 3 } }), ...cells(3).slice(1)];
    const store = makeStore(start, children);
    const next = edit(store, removeTrack(start, "column", children, 0), true);
    expect(next.columns).toBe(2);
    expect(next.column_tracks).toEqual([{ kind: "fr" }, { kind: "auto" }]);
    expect(store.getDocument().manifest.pages[0]!.nodes[1]!.grid_span).toEqual({ columns: 2 });
    expect(removeTrack(grid({ columns: 1 }), "column", children, 0)).toBeNull();
  });

  it("leaves a locked layer as it is when a column goes", () => {
    const children = [node("c0", "grid", [], { grid_span: { columns: 3 }, locked: true })];
    const store = makeStore(grid(), children);
    expect(edit(store, removeTrack(grid(), "column", children, 2), true).columns).toBe(2);
    expect(store.getDocument().manifest.pages[0]!.nodes[1]!.grid_span).toEqual({ columns: 3 });
  });

  it("keeps spans when only the number of columns is typed", () => {
    const start = grid({ column_tracks: [{ kind: "px", value: 50 }, { kind: "fr" }, { kind: "auto" }] });
    const children = [node("c0", "grid", [], { grid_span: { columns: 3 } })];
    const store = makeStore(start, children);
    const next = edit(store, setTrackCount(start, "column", children, 2));
    expect(next.column_tracks).toEqual([{ kind: "px", value: 50 }, { kind: "fr" }]);
    expect(store.getDocument().manifest.pages[0]!.nodes[1]!.grid_span).toEqual({ columns: 3 });
    expect(edit(store, setTrackCount(next, "column", children, 4)).column_tracks).toEqual([
      { kind: "px", value: 50 }, { kind: "fr" }, { kind: "fr" }, { kind: "fr" },
    ]);
  });

  it("removes a row only where there is one to remove", () => {
    // Four layers in three columns make two rows: neither can go.
    expect(removeTrack(grid(), "row", cells(4), 1)).toBeNull();
    const empty = grid({ row_tracks: [{ kind: "hug" }, { kind: "hug" }, { kind: "hug" }] });
    expect(removeTrack(empty, "row", cells(4), 2)!.row_tracks).toEqual([{ kind: "hug" }, { kind: "hug" }]);
    // A row that the layers fill still has a size to lose.
    const sized = grid({ row_tracks: [{ kind: "px", value: 40 }] });
    const store = makeStore(sized, cells(4));
    expect(edit(store, removeTrack(sized, "row", cells(4), 0))).toStrictEqual(grid());
  });

  it("removes a kept row that the layers have since filled", () => {
    // Three rows were added while one layer stood in the grid; five layers in two columns now fill them.
    const kept = grid({ columns: 2, row_tracks: [{ kind: "hug" }, { kind: "hug" }, { kind: "hug" }] });
    const store = makeStore(kept, cells(5));
    const next = removeTrack(kept, "row", cells(5), 2);
    // Nothing says a row any more, so none comes back when the layers go.
    expect(edit(store, next)).toStrictEqual(grid({ columns: 2 }));
  });

  it("sets the number of rows, never below the rows the layers fill", () => {
    const store = makeStore(grid(), cells(4));
    const more = edit(store, setTrackCount(grid(), "row", cells(4), 5));
    expect(more.row_tracks).toHaveLength(5);
    expect(setTrackCount(more, "row", cells(4), 1)).toBeNull();
    expect(edit(store, setTrackCount(more, "row", cells(4), 2))).toStrictEqual(grid());
    expect(setTrackCount(grid(), "row", cells(4), 101)).toBeNull();
  });

  it("moves a size along its axis", () => {
    const start = grid({ column_tracks: [{ kind: "px", value: 50 }, { kind: "fr" }, { kind: "auto" }] });
    expect(moveTrack(start, "column", cells(2), 0, 2)!.column_tracks).toEqual([{ kind: "fr" }, { kind: "auto" }, { kind: "px", value: 50 }]);
    expect(moveTrack(grid({ row_tracks: [{ kind: "px", value: 9 }] }), "row", cells(9), 0, 1)!.row_tracks).toEqual([{ kind: "hug" }, { kind: "px", value: 9 }]);
    expect(moveTrack(start, "column", cells(2), 0, 3)).toBeNull();
    // Equal columns trade places without a change.
    expect(moveTrack(grid(), "column", cells(2), 0, 1)).toBeNull();
  });

  it("counts the layers that move when the number of columns changes", () => {
    expect(movedLayers(cells(2), 3, 2)).toBe(0);
    expect(movedLayers(cells(4), 3, 2)).toBe(2);
    expect(movedLayers([node("c0", "grid", [], { grid_span: { columns: 3 } })], 3, 2)).toBe(1);
    expect(movedLayers([...cells(3), node("h", "grid", [], { visible: false })], 3, 3)).toBe(0);
    // Two hidden layers that keep their space fill the first row, so the third layer changes its place.
    const kept = ["h1", "h2"].map((id) => node(id, "grid", [], { visible: false, keeps_space: true }));
    expect(movedLayers([...kept, node("c", "grid", [])], 3, 2)).toBe(1);
    expect(trackMovedLayers([...kept, node("c", "grid", [])], "column", 0, 3)).toBe(1);
    expect(setTrackCount(grid(), "row", [...kept, ...cells(2)], 1)).toBeNull();
  });

  describe("placed layers follow the tracks", () => {
    const placed = (id: string, cell: Node["grid_cell"], over: Partial<Node> = {}) => node(id, "grid", [], { grid_cell: cell, ...over });

    it("moves placed layers after a removed column one back and one in it to the track on its left", () => {
      const start = grid();
      const children = [placed("in", { column: 2, row: 1 }), placed("after", { column: 3, row: 1 }), placed("before", { column: 1, row: 1 })];
      const store = makeStore(start, children);
      editChange(store, removeTrack(start, "column", children, 1), { kind: "remove", axis: "column", index: 1 });
      const byId = new Map(store.getDocument().manifest.pages[0]!.nodes.map((item) => [item.id.value, item]));
      expect(byId.get("in")!.grid_cell).toEqual({ column: 1, row: 1 });
      expect(byId.get("after")!.grid_cell).toEqual({ column: 2, row: 1 });
      expect(byId.get("before")!.grid_cell).toEqual({ column: 1, row: 1 });
    });

    it("puts a layer in the first removed column into the track that takes its place", () => {
      const start = grid();
      const children = [placed("first", { column: 1, row: 1 }), placed("second", { column: 2, row: 1 })];
      const store = makeStore(start, children);
      editChange(store, removeTrack(start, "column", children, 0), { kind: "remove", axis: "column", index: 0 });
      const byId = new Map(store.getDocument().manifest.pages[0]!.nodes.map((item) => [item.id.value, item]));
      expect(byId.get("first")!.grid_cell).toEqual({ column: 1, row: 1 });
      expect(byId.get("second")!.grid_cell).toEqual({ column: 1, row: 1 });
    });

    it("shrinks a column span that crossed a removed column by one", () => {
      const start = grid();
      const children = [placed("wide", { column: 1, row: 1 }, { grid_span: { columns: 3 } })];
      const store = makeStore(start, children);
      editChange(store, removeTrack(start, "column", children, 1), { kind: "remove", axis: "column", index: 1 });
      const wide = store.getDocument().manifest.pages[0]!.nodes[1]!;
      expect(wide.grid_cell).toEqual({ column: 1, row: 1 });
      expect(wide.grid_span).toEqual({ columns: 2 });
    });

    it("shrinks a row span that crossed a removed row by one", () => {
      const start = grid({ row_tracks: [{ kind: "hug" }, { kind: "hug" }, { kind: "hug" }] });
      const children = [placed("tall", { column: 1, row: 1, rows: 3 })];
      const store = makeStore(start, children);
      editChange(store, removeTrack(start, "row", children, 1), { kind: "remove", axis: "row", index: 1 });
      expect(store.getDocument().manifest.pages[0]!.nodes[1]!.grid_cell).toEqual({ column: 1, row: 1, rows: 2 });
    });

    it("drops a row span that shrinks to one row instead of keeping its old value", () => {
      const start = grid({ row_tracks: [{ kind: "hug" }, { kind: "hug" }, { kind: "hug" }] });
      const children = [placed("tall", { column: 1, row: 1, rows: 2 })];
      const store = makeStore(start, children);
      editChange(store, removeTrack(start, "row", children, 1), { kind: "remove", axis: "row", index: 1 });
      expect(store.getDocument().manifest.pages[0]!.nodes[1]!.grid_cell).toEqual({ column: 1, row: 1 });
    });

    it("keeps the start of a span when its first track is removed, and shrinks it by one", () => {
      const start = grid();
      const children = [placed("wide", { column: 2, row: 1 }, { grid_span: { columns: 2 } })];
      const store = makeStore(start, children);
      editChange(store, removeTrack(start, "column", children, 1), { kind: "remove", axis: "column", index: 1 });
      const wide = store.getDocument().manifest.pages[0]!.nodes[1]!;
      expect(wide.grid_cell).toEqual({ column: 2, row: 1 });
      expect(wide.grid_span).toBeUndefined();
    });

    it("keeps the start of a row span when its first track is removed, and shrinks it by one", () => {
      const start = grid({ row_tracks: [{ kind: "hug" }, { kind: "hug" }, { kind: "hug" }] });
      const children = [placed("tall", { column: 1, row: 2, rows: 2 })];
      const store = makeStore(start, children);
      editChange(store, removeTrack(start, "row", children, 1), { kind: "remove", axis: "row", index: 1 });
      expect(store.getDocument().manifest.pages[0]!.nodes[1]!.grid_cell).toEqual({ column: 1, row: 2 });
    });

    it("clamps a cell past the format's limit when a track is added before it", () => {
      const start = grid();
      const children = [placed("far", { column: 12, row: 100, rows: 2 }, { grid_span: { columns: 2 } })];
      const store = makeStore(start, children);
      editChange(store, addTrack(start, "column", children, 0), { kind: "add", axis: "column", index: 0 });
      const far = store.getDocument().manifest.pages[0]!.nodes[1]!;
      expect(far.grid_cell).toEqual({ column: 12, row: 100, rows: 2 });
      expect(far.grid_span).toBeUndefined();
      const withRows = grid({ row_tracks: [{ kind: "hug" }, { kind: "hug" }] });
      const rowChildren = [placed("low", { column: 1, row: 100, rows: 2 }, { visible: false })];
      const rowStore = makeStore(withRows, rowChildren);
      editChange(rowStore, addTrack(withRows, "row", rowChildren, 0), { kind: "add", axis: "row", index: 0 });
      expect(rowStore.getDocument().manifest.pages[0]!.nodes[1]!.grid_cell).toEqual({ column: 1, row: 100 });
    });

    it("drops a row span that shrinks to one row when a move takes it past the last row", () => {
      const start = grid({ row_tracks: Array.from({ length: 100 }, () => ({ kind: "hug" as const })) });
      const children = [placed("low", { column: 1, row: 99, rows: 2 })];
      const store = makeStore(start, children);
      editChange(store, moveTrack(start, "row", children, 98, 99), { kind: "move", axis: "row", from: 98, to: 99 });
      expect(store.getDocument().manifest.pages[0]!.nodes[1]!.grid_cell).toEqual({ column: 1, row: 100 });
    });

    it("moves a placed layer with its track, and the layers between by one", () => {
      const start = grid();
      const children = [placed("moved", { column: 1, row: 1 }), placed("between", { column: 2, row: 1 }), placed("still", { column: 3, row: 1 })];
      const store = makeStore(start, children);
      editChange(store, moveTrack(start, "column", children, 0, 2), { kind: "move", axis: "column", from: 0, to: 2 });
      const byId = new Map(store.getDocument().manifest.pages[0]!.nodes.map((item) => [item.id.value, item]));
      expect(byId.get("moved")!.grid_cell).toEqual({ column: 3, row: 1 });
      expect(byId.get("between")!.grid_cell).toEqual({ column: 1, row: 1 });
      expect(byId.get("still")!.grid_cell).toEqual({ column: 2, row: 1 });
    });

    it("a span over several tracks follows its first track, keeps its length, and shrinks only past the last track", () => {
      const start = grid();
      const children = [placed("wide", { column: 1, row: 1 }, { grid_span: { columns: 2 } }), placed("other", { column: 3, row: 1 })];
      const store = makeStore(start, children);
      // The second track moves to the front: the span's first track steps one on, the last track stays put.
      editChange(store, moveTrack(start, "column", children, 1, 0), { kind: "move", axis: "column", from: 1, to: 0 });
      let byId = new Map(store.getDocument().manifest.pages[0]!.nodes.map((item) => [item.id.value, item]));
      expect(byId.get("wide")!.grid_cell).toEqual({ column: 2, row: 1 });
      expect(byId.get("wide")!.grid_span).toEqual({ columns: 2 });
      expect(byId.get("other")!.grid_cell).toEqual({ column: 3, row: 1 });
      // The span's first track moves to the last: the length no longer fits, so the span shrinks.
      const current = store.getDocument().manifest.pages[0]!.nodes[0]!.layout as LayoutGrid;
      editChange(store, moveTrack(current, "column", store.getDocument().manifest.pages[0]!.nodes.slice(1), 1, 2), { kind: "move", axis: "column", from: 1, to: 2 });
      byId = new Map(store.getDocument().manifest.pages[0]!.nodes.map((item) => [item.id.value, item]));
      expect(byId.get("wide")!.grid_cell).toEqual({ column: 3, row: 1 });
      expect(byId.get("wide")!.grid_span).toBeUndefined();
    });

    it("moves a placed layer one on when a track is added before it, and none when added after", () => {
      const start = grid();
      const children = [placed("first", { column: 1, row: 1 }), placed("third", { column: 3, row: 1 })];
      const store = makeStore(start, children);
      editChange(store, addTrack(start, "column", children, 1), { kind: "add", axis: "column", index: 1 });
      let byId = new Map(store.getDocument().manifest.pages[0]!.nodes.map((item) => [item.id.value, item]));
      expect(byId.get("first")!.grid_cell).toEqual({ column: 1, row: 1 });
      expect(byId.get("third")!.grid_cell).toEqual({ column: 4, row: 1 });
      editChange(store, addTrack(store.getDocument().manifest.pages[0]!.nodes[0]!.layout as LayoutGrid, "column", store.getDocument().manifest.pages[0]!.nodes.slice(1)), { kind: "add", axis: "column", index: 4 });
      byId = new Map(store.getDocument().manifest.pages[0]!.nodes.map((item) => [item.id.value, item]));
      expect(byId.get("third")!.grid_cell).toEqual({ column: 4, row: 1 });
    });

    it("never changes a locked placed layer, and counts it when its place would change", () => {
      const start = grid();
      const children = [placed("locked", { column: 3, row: 1 }, { locked: true }), placed("free", { column: 3, row: 1 })];
      expect(trackMovedLayers(children, "column", 0, 3)).toBe(2);
      const store = makeStore(start, children);
      editChange(store, removeTrack(start, "column", children, 0), { kind: "remove", axis: "column", index: 0 });
      const byId = new Map(store.getDocument().manifest.pages[0]!.nodes.map((item) => [item.id.value, item]));
      expect(byId.get("locked")!.grid_cell).toEqual({ column: 3, row: 1 });
      expect(byId.get("free")!.grid_cell).toEqual({ column: 2, row: 1 });
    });

    it("counts the placed layers after a removed row", () => {
      const children = [placed("top", { column: 1, row: 1 }), placed("below", { column: 1, row: 2 }), placed("flowing", undefined)];
      expect(trackMovedLayers(children, "row", 0, 2)).toBeGreaterThanOrEqual(1);
    });
  });

  describe("random grids keep their layers", () => {
    it("loses no layer and stores no cell past the limit after removals, additions and moves, and undoes to the same bytes", () => {
      const random = (seed: number) => {
        let state = seed >>> 0;
        return () => {
          state = (state + 0x6d2b79f5) >>> 0;
          let t = state;
          t = Math.imul(t ^ (t >>> 15), t | 1);
          t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
      };
      for (let seed = 1; seed <= 20; seed += 1) {
        const next = random(seed);
        const pick = <T,>(...items: T[]): T => items[Math.floor(next() * items.length)]!;
        const columns = pick(2, 3, 4, 5);
        const children: Node[] = Array.from({ length: 4 + Math.floor(next() * 5) }, (_, index) => {
          const over: Partial<Node> = {};
          const column = 1 + Math.floor(next() * columns);
          if (next() < 0.6) over.grid_cell = { column, row: 1 + Math.floor(next() * 3), rows: pick(1, 2) };
          // A placed span starts inside the grid, so it fits before any change.
          if (next() < 0.5) over.grid_span = { columns: 1 + Math.floor(next() * (columns - column + 1)) };
          if (next() < 0.15) over.locked = true;
          if (next() < 0.1) over.visible = false;
          if (next() < 0.1) over.placement = { x: { kind: "start", offset: 0 }, y: { kind: "start", offset: 0 } };
          return node(`c${index}`, "grid", [], over);
        });
        // Every track has a size of its own, so the tracks a layer stands on can be told apart.
        const start = grid({
          columns,
          column_tracks: Array.from({ length: columns }, (_, index) => ({ kind: "px" as const, value: (index + 1) * 10 })),
          ...(next() < 0.5 ? { row_tracks: [{ kind: "px" as const, value: 100 }, { kind: "px" as const, value: 200 }, { kind: "px" as const, value: 300 }] } : {}),
        });
        const store = makeStore(start, children);
        const before = JSON.stringify(store.getDocument());
        const ids = new Set(children.map((child) => child.id.value));
        const sizeKey = (track: GridTrack) => `${track.kind}:${track.value ?? ""}`;
        interface Stand { start: number; len: number; sizes: string[] }
        const stand = (layout: LayoutGrid, child: Node, axis: "column" | "row"): Stand => {
          const list = axis === "column" ? columnTracksOf(layout) : rowTracksOf(layout, 100);
          const first = (axis === "column" ? child.grid_cell!.column! : child.grid_cell!.row!) - 1;
          const len = axis === "column" ? child.grid_span?.columns ?? 1 : child.grid_cell!.rows ?? 1;
          return { start: first, len, sizes: list.slice(first, first + len).map(sizeKey) };
        };
        const movedFirst = (first: number, from: number, to: number) =>
          first === from ? to : from < to && first > from && first <= to ? first - 1 : from > to && first >= to && first < from ? first + 1 : first;
        let applied = 0;
        for (let step = 0; step < 6; step += 1) {
          const layout = store.getDocument().manifest.pages[0]!.nodes[0]!.layout as LayoutGrid;
          const current = store.getDocument().manifest.pages[0]!.nodes.slice(1);
          const axis = pick("column", "column", "row") as "column" | "row";
          const kind = pick("remove", "add", "move");
          const count = axis === "column" ? layout.columns : (layout.row_tracks?.length ?? 0);
          const beforeStands = new Map(current.filter((child) => !child.locked && child.grid_cell?.column && child.grid_cell.row).map((child) => [child.id.value, { column: stand(layout, child, "column"), row: stand(layout, child, "row") }]));
          let change: TrackChange | null = null;
          if (kind === "remove" && count > (axis === "column" ? 1 : 0)) {
            const index = Math.floor(next() * count);
            const nextLayout = removeTrack(layout, axis, current, index);
            if (nextLayout) { change = { kind: "remove", axis, index }; editChange(store, nextLayout, change); applied += 1; }
          } else if (kind === "add" && count < 12) {
            const index = Math.floor(next() * (count + 1));
            const nextLayout = addTrack(layout, axis, current, index);
            if (nextLayout) { change = { kind: "add", axis, index }; editChange(store, nextLayout, change); applied += 1; }
          } else if (count > 1) {
            const from = Math.floor(next() * count);
            const to = Math.floor(next() * count);
            const nextLayout = moveTrack(layout, axis, current, from, to);
            if (nextLayout) { change = { kind: "move", axis, from, to }; editChange(store, nextLayout, change); applied += 1; }
          }
          const nodes = store.getDocument().manifest.pages[0]!.nodes;
          const now = nodes[0]!.layout as LayoutGrid;
          // A layer whose tracks were not removed stands on the same tracks, by their sizes.
          if (change) {
            for (const item of nodes.slice(1)) {
              const was = beforeStands.get(item.id.value);
              if (!was || !item.grid_cell?.column || !item.grid_cell.row) continue;
              for (const side of ["column", "row"] as const) {
                const after = stand(now, item, side);
                const beforeStand = was[side];
                if (side !== change.axis) { expect(after).toEqual(beforeStand); continue; }
                const limit = side === "column" ? now.columns : 100;
                if (change.kind === "remove") {
                  const { index } = change;
                  if (index < beforeStand.start) expect(after).toEqual({ ...beforeStand, start: beforeStand.start - 1 });
                  else if (index >= beforeStand.start + beforeStand.len) expect(after).toEqual(beforeStand);
                  else if (beforeStand.len > 1) expect(after).toEqual({ start: beforeStand.start, len: beforeStand.len - 1, sizes: beforeStand.sizes.filter((_, at) => at !== index - beforeStand.start) });
                  else expect(after.start).toBe(index === 0 ? 0 : index - 1);
                } else if (change.kind === "add") {
                  const { index } = change;
                  if (index <= beforeStand.start) expect(after).toEqual({ ...beforeStand, start: beforeStand.start + 1 });
                  else if (index >= beforeStand.start + beforeStand.len) expect(after).toEqual(beforeStand);
                  else expect(after).toEqual({ start: beforeStand.start, len: beforeStand.len + 1, sizes: [...beforeStand.sizes.slice(0, index - beforeStand.start), side === "column" ? "fr:" : "hug:", ...beforeStand.sizes.slice(index - beforeStand.start)] });
                } else {
                  const start = movedFirst(beforeStand.start, change.from, change.to);
                  const len = Math.max(1, Math.min(beforeStand.len, limit - start));
                  expect(after.start).toBe(start);
                  expect(after.len).toBe(len);
                  expect(after.sizes[0]).toBe(beforeStand.sizes[0]);
                }
              }
            }
          }
          expect(new Set(nodes.slice(1).map((item) => item.id.value))).toEqual(ids);
          for (const item of nodes.slice(1)) {
            // A locked layer is never changed, so it may stand past a track that went away.
            if (item.locked) continue;
            const cell = item.grid_cell;
            if (!cell?.column || !cell.row) continue;
            expect(cell.column).toBeGreaterThanOrEqual(1);
            expect(cell.column).toBeLessThanOrEqual(now.columns);
            expect(cell.row).toBeGreaterThanOrEqual(1);
            expect(cell.row).toBeLessThanOrEqual(100);
            expect(cell.rows ?? 1).toBeLessThanOrEqual(100);
            expect(cell.row + (cell.rows ?? 1) - 1).toBeLessThanOrEqual(100);
            expect(cell.column + (item.grid_span?.columns ?? 1) - 1).toBeLessThanOrEqual(now.columns);
          }
        }
        for (let step = 0; step < applied; step += 1) expect(store.undo().ok).toBe(true);
        const [now, then] = [JSON.parse(JSON.stringify(store.getDocument())), JSON.parse(before)];
        expect({ ...now, manifest: { ...now.manifest, revision: 0, updated_at: 0 } }).toEqual({ ...then, manifest: { ...then.manifest, revision: 0, updated_at: 0 } });
      }
    });
  });
});
