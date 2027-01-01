// V5-F07 A018: two path layers joined into one.
import { describe, expect, it } from "vitest";
import { DocumentStore, parseId, readRuns, turnPoint, type CubicCurve, type Node, type NodeSurface } from "@layouthero/core";
import { pathJoinReason } from "./pathJoin.ts";
import { newStroke } from "./surfaceEdit.ts";
import { buildSelectionSurfaceCommand, selectionSurfaceAvailability } from "./selectionSurface.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";

const line = (id: string, x0: number, y0: number, x1: number, y1: number): CubicCurve => ({ id, p0: { x: x0, y: y0 }, c1: { x: x0, y: y0 }, c2: { x: x1, y: y1 }, p1: { x: x1, y: y1 } });
const stroke = (thickness: number) => ({ ...newStroke([]), thickness });

function layer(id: string, x: number, y: number, surface: NodeSurface, rotation = 0): Node {
  const node = makeSurfaceNode(id, { kind: "rect", surface });
  node.geometry = { x, y, width: 100, height: 100, rotation };
  return node;
}

/** The ends of every run of the joined layer, on the page. */
function onPage(node: Node) {
  const g = node.geometry;
  const at = (p: { x: number; y: number }) => {
    const world = turnPoint({ x: g.x + p.x, y: g.y + p.y }, { x: g.x + g.width / 2, y: g.y + g.height / 2 }, g.rotation);
    return [Math.round(world.x), Math.round(world.y)];
  };
  return readRuns(node.surface!.curves!).map((run) => ({ closed: run.closed, points: run.points.map(at) }));
}

function join(nodes: Node[]) {
  const store = new DocumentStore({ document: makeSurfaceDocument(nodes) });
  const built = buildSelectionSurfaceCommand(store.getDocument(), "page-1", nodes.map((node) => node.id.value), "path-join");
  if (!built.ok) throw new Error(built.message);
  const revision = store.getRevision();
  expect(store.applyBatch(built.batch).ok).toBe(true);
  expect(store.getRevision()).toBe(revision + 1);
  return { store, layers: store.getDocument().manifest.pages[0]!.nodes, selection: built.selection };
}

const open = (curves: CubicCurve[], thickness = 2): NodeSurface => ({ curves, path_open: true, strokes: [stroke(thickness)] });

describe("join of two path layers", () => {
  // A layout places its layers itself: a box that grows to the other path would not move to where the drawing was.
  it("refuses to join into a path that an auto layout places when its box would have to grow", () => {
    const frame = layer("frame", 300, 100, {});
    frame.kind = "frame";
    frame.layout = { kind: "row", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" };
    frame.children = [parseId("in")];
    const inside = layer("in", 0, 0, open([line("curve-1", 10, 10, 50, 10)]));
    inside.parent_id = parseId("frame");
    const away = layer("away", 0, 300, open([line("curve-1", 10, 10, 50, 10)]));
    const document = makeSurfaceDocument([frame, inside, away]);
    document.manifest.pages[0]!.ordered_root_ids = [frame.id, away.id];
    const scene = [frame, away].map((node) => ({ ...node.geometry, id: node.id.value })).concat({ ...inside.geometry, x: 300, y: 100, id: "in" });
    const built = buildSelectionSurfaceCommand(document, "page-1", ["in", "away"], "path-join", scene as never);
    expect(built).toMatchObject({ ok: false, reasonKey: "surface.cmd.joinMoves" });
    // The other way round the path on the page takes the one in the frame, and both stay where they are.
    expect(buildSelectionSurfaceCommand(document, "page-1", ["away", "in"], "path-join", scene as never).ok).toBe(true);
    // Out of the flow its box is its own again.
    inside.placement = { x: { kind: "start", offset: 0 }, y: { kind: "start", offset: 0 } };
    expect(buildSelectionSurfaceCommand(document, "page-1", ["in", "away"], "path-join", scene as never).ok).toBe(true);
  });

  it("makes no path longer than the points that can be edited one by one", () => {
    const zigzag = (n: number) => Array.from({ length: n }, (_, i) => line(`curve-${i + 1}`, i, (i % 2) * 10, i + 1, ((i + 1) % 2) * 10));
    const reason = (first: number, second: number) => {
      const store = new DocumentStore({ document: makeSurfaceDocument([layer("one", 0, 0, open(zigzag(first))), layer("two", 200, 0, open(zigzag(second)))]) });
      return selectionSurfaceAvailability(store.getDocument(), "page-1", ["one", "two"])["path-join"];
    };
    // Runs of 1,000 and 1,000 points; one curve more is one point too many.
    expect(reason(999, 999)).toBeNull();
    expect(reason(999, 1000)).toBe("surface.cmd.joinTooLong");
  });

  it("joins the nearest ends, keeps the first layer's looks and drops the second, in one step", () => {
    const { store, layers, selection } = join([layer("one", 0, 0, open([line("curve-1", 10, 10, 50, 10)], 2)), layer("two", 200, 0, open([line("curve-1", 10, 10, 50, 10)], 9))]);
    expect(layers.map((node) => node.id.value)).toEqual(["one"]);
    expect(selection).toEqual(["one"]);
    expect(layers[0]!.surface!.strokes).toEqual([stroke(2)]);
    expect(layers[0]!.surface!.path_open).toBe(true);
    // (50,10) of the first and (210,10) of the second are the nearest: one straight segment between them
    expect(onPage(layers[0]!)).toEqual([{ closed: false, points: [[10, 10], [50, 10], [210, 10], [250, 10]] }]);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.map((node) => node.id.value)).toEqual(["one", "two"]);
  });

  it("keeps both drawings where they are when a layer is turned", () => {
    const turned = layer("two", 200, 0, open([line("curve-1", 10, 50, 90, 50)]), 90);
    const { layers } = join([layer("one", 0, 0, open([line("curve-1", 10, 10, 50, 10)])), turned]);
    // the second line stands upright at x = 250, from y = 10 to y = 90
    expect(onPage(layers[0]!)).toEqual([{ closed: false, points: [[10, 10], [50, 10], [250, 10], [250, 90]] }]);
  });

  it("two closed shapes stay two runs, and an open and a closed one are both kept", () => {
    const square = [line("a", 10, 10, 60, 10), line("b", 60, 10, 60, 60), line("c", 60, 60, 10, 10)];
    const both = join([layer("one", 0, 0, { curves: square }), layer("two", 200, 0, { curves: square })]).layers[0]!;
    expect(onPage(both).map((run) => run.closed)).toEqual([true, true]);
    expect(both.surface!.path_open).toBeUndefined();
    const mixed = join([layer("one", 0, 0, { curves: square }), layer("two", 200, 0, open([line("d", 0, 0, 40, 0)]))]).layers[0]!;
    expect(onPage(mixed).map((run) => run.closed)).toEqual([true, false]);
    expect(mixed.surface!.path_open).toBeUndefined();
  });

  it("opens in its points the closed run of a layer that said open", () => {
    const loop = [line("a", 10, 10, 60, 10), line("b", 60, 10, 60, 60), line("c", 60, 60, 10, 10)];
    const joined = join([layer("one", 0, 0, { curves: [line("d", 0, 80, 40, 80)] }), layer("two", 200, 0, open(loop))]).layers[0]!;
    expect(onPage(joined).every((run) => !run.closed)).toBe(true);
  });

  it("is offered for two shown path layers only", () => {
    const path = layer("one", 0, 0, open([line("curve-1", 0, 0, 10, 0)]));
    const box = layer("two", 0, 0, {});
    const hidden = { ...layer("three", 0, 0, open([line("curve-1", 0, 0, 10, 0)])), visible: false };
    expect(pathJoinReason([path])).toBe("surface.cmd.needTwoPaths");
    expect(pathJoinReason([path, box])).toBe("surface.cmd.needTwoPaths");
    expect(pathJoinReason([path, hidden])).toBe("surface.cmd.sourceHidden");
    expect(selectionSurfaceAvailability(makeSurfaceDocument([path, box]), "page-1", ["one", "two"])["path-join"]).toBe("surface.cmd.needTwoPaths");
  });
});
