// ED30: pure topology of vector networks.
import { describe, expect, it } from "vitest";
import type { CubicCurve, VectorNetwork } from "@layouthero/core";
import {
  addBranch,
  fillFace,
  hitTarget,
  networkFaces,
  networkFromCurves,
  removeEdge,
  removeVertex,
  setRegionFilled,
  splitEdge,
  surfaceAsNetwork,
  unlistedFaces,
} from "./networkEdit.ts";

/** Square a(0,0) b(100,0) c(100,100) d(0,100), one filled region. */
const square = (): VectorNetwork => ({
  vertices: [
    { id: "a", x: 0, y: 0 },
    { id: "b", x: 100, y: 0 },
    { id: "c", x: 100, y: 100 },
    { id: "d", x: 0, y: 100 },
  ],
  edges: [
    { id: "ab", a: "a", b: "b" },
    { id: "bc", a: "b", b: "c" },
    { id: "cd", a: "c", b: "d" },
    { id: "da", a: "d", b: "a" },
  ],
  regions: [{ id: "r", edge_ids: ["ab", "bc", "cd", "da"], open: false }],
});
const at = (net: VectorNetwork, id: string) => net.vertices.find((v) => v.id === id)!;
const vertex = (net: VectorNetwork, id: string) => ({ kind: "vertex" as const, id, point: at(net, id) });
const sets = (net: VectorNetwork) => net.regions.map((r) => ({ id: r.id, open: r.open, edges: [...r.edge_ids].sort().join(" ") }));
const branch = (...args: Parameters<typeof addBranch>): VectorNetwork => {
  const out = addBranch(...args);
  if (!out.ok) throw new Error(out.reason);
  return out.network;
};
const line = (id: string, x0: number, y0: number, x1: number, y1: number): CubicCurve => ({
  id, p0: { x: x0, y: y0 }, c1: { x: x0, y: y0 }, c2: { x: x1, y: y1 }, p1: { x: x1, y: y1 },
});

describe("ED30 network topology", () => {
  it("a diagonal cuts a filled region into two filled regions", () => {
    const net = square();
    const out = branch(net, vertex(net, "a"), [], vertex(net, "c"));
    expect(out.edges).toHaveLength(5);
    expect(out.regions).toHaveLength(2);
    expect(out.regions.every((r) => !r.open)).toBe(true);
    expect(sets(out).map((r) => r.edges).sort()).toEqual(["ab bc edge-1", "cd da edge-1"]);
    expect(out.regions[0]!.id).toBe("r"); // the region keeps its id
  });

  it("an unfilled region stays unfilled when it is cut", () => {
    const net = { ...square(), regions: [{ ...square().regions[0]!, open: true }] };
    const out = branch(net, vertex(net, "a"), [], vertex(net, "c"));
    expect(out.regions.map((r) => r.open)).toEqual([true, true]);
  });

  it("a closed area the document lists no region for is not filled when it is cut", () => {
    const net = { ...square(), regions: [] };
    expect(branch(net, vertex(net, "a"), [], vertex(net, "c")).regions).toEqual([]);
  });

  it("a branch outside encloses a new filled region and keeps the old one", () => {
    const net = square();
    const out = branch(net, vertex(net, "b"), [{ x: 200, y: 50 }], vertex(net, "c"));
    expect(sets(out)).toEqual([
      { id: "r", open: false, edges: "ab bc cd da" },
      { id: "region-1", open: false, edges: "bc edge-1 edge-2" },
    ]);
  });

  it("starting and ending on the same edge splits it twice", () => {
    const net = square();
    const out = branch(net, { kind: "edge", id: "ab", point: { x: 25, y: 0 } }, [{ x: 50, y: -40 }], { kind: "edge", id: "ab", point: { x: 75, y: 0 } });
    expect(out.vertices).toHaveLength(7);
    expect(out.edges).toHaveLength(8);
    expect(networkFaces(out)).toHaveLength(2);
    expect(out.regions).toHaveLength(2);
    expect(out.regions[0]!.edge_ids).toHaveLength(6);
  });

  it("a loose end adds no region; an existing edge is not doubled; a missing target is refused", () => {
    const net = square();
    expect(sets(branch(net, vertex(net, "b"), [{ x: 200, y: 50 }], null))).toEqual(sets(net));
    expect(addBranch(net, vertex(net, "a"), [], vertex(net, "b"))).toEqual({ ok: false, reason: "duplicate" });
    expect(addBranch(net, vertex(net, "a"), [], vertex(net, "a"))).toEqual({ ok: false, reason: "duplicate" });
    expect(addBranch(net, { kind: "vertex", id: "gone", point: { x: 0, y: 0 } }, [{ x: 5, y: 5 }], null)).toEqual({ ok: false, reason: "gone" });
  });

  it("splitting an edge keeps every region that uses it closed", () => {
    const out = splitEdge(square(), "bc", { x: 100, y: 40 })!;
    expect(out.network.regions[0]).toMatchObject({ open: false, edge_ids: ["ab", "bc", "edge-1", "cd", "da"] });
    expect(networkFaces(out.network)).toHaveLength(1);
  });

  it("deleting an edge opens its region only; the last edge is refused", () => {
    const net = branch(square(), vertex(square(), "b"), [{ x: 200, y: 50 }], vertex(square(), "c"));
    const out = removeEdge(net, "da")!;
    expect(sets(out)).toEqual([
      { id: "r", open: true, edges: "ab bc cd" },
      { id: "region-1", open: false, edges: "bc edge-1 edge-2" },
    ]);
    const single: VectorNetwork = { vertices: square().vertices.slice(0, 2), edges: [square().edges[0]!], regions: [] };
    expect(removeEdge(single, "ab")).toBeNull();
    expect(removeVertex(single, "a")).toBeNull();
  });

  it("deleting the edge between two regions leaves one closed area that can be filled again", () => {
    const cut = branch(square(), vertex(square(), "a"), [], vertex(square(), "c"));
    const out = removeEdge(cut, "edge-1")!;
    expect(out.regions.map((r) => r.open)).toEqual([true, true]);
    const [face, ...rest] = unlistedFaces(out);
    expect(rest).toEqual([]);
    const filled = fillFace(out, face!.edge_ids)!;
    expect(sets(filled)).toEqual([{ id: "r", open: false, edges: "ab bc cd da" }]);
  });

  it("deleting a vertex between two edges keeps the outline closed; a junction takes its edges along", () => {
    const out = removeVertex(square(), "b")!;
    expect(out.edges).toHaveLength(3);
    expect(out.regions[0]).toMatchObject({ open: false });
    expect(networkFaces(out)).toHaveLength(1);
    const cut = branch(square(), vertex(square(), "a"), [], vertex(square(), "c"));
    const junction = removeVertex(cut, "a")!;
    expect(junction.edges.map((e) => e.id)).toEqual(["bc", "cd"]);
    expect(junction.regions.every((r) => r.open)).toBe(true);
    // A triangle would collapse onto its third edge: it opens instead of doubling that edge.
    const triangle = removeVertex(square(), "b")!;
    const collapsed = removeVertex(triangle, "d")!;
    expect(collapsed.edges).toHaveLength(1);
    expect(collapsed.regions[0]!.open).toBe(true);
  });

  it("clearing and setting a fill flips only that region; an open outline cannot be filled", () => {
    const cleared = setRegionFilled(square(), "r", false)!;
    expect(cleared.regions[0]!.open).toBe(true);
    expect(cleared.regions[0]!.edge_ids).toHaveLength(4);
    expect(setRegionFilled(cleared, "r", true)).toEqual(square());
    expect(setRegionFilled(removeEdge(square(), "ab")!, "r", true)).toBeNull();
  });

  it("edges that cross without a shared vertex bound no area and leave the regions alone", () => {
    const net = branch(square(), vertex(square(), "a"), [{ x: 150, y: 50 }, { x: 150, y: 150 }], vertex(square(), "c"));
    expect(sets(net)).toEqual(sets(square()));
    expect(unlistedFaces(net)).toEqual([]);
  });

  it("the pen prefers a vertex to the edges that meet in it", () => {
    expect(hitTarget(square(), { x: 3, y: 2 }, 8, 6)).toMatchObject({ kind: "vertex", id: "a" });
    expect(hitTarget(square(), { x: 50, y: 4 }, 8, 6)).toEqual({ kind: "edge", id: "ab", point: { x: 50, y: 0 } });
    expect(hitTarget(square(), { x: 50, y: 50 }, 8, 6)).toBeNull();
  });

  it("straight paths become networks with shared points; curves, which a network cannot hold, do not", () => {
    const closed = [line("1", 0, 0, 10, 0), line("2", 10, 0, 10, 10), line("3", 10, 10, 0, 0)];
    expect(networkFromCurves({ curves: closed })).toMatchObject({ regions: [{ open: false, edge_ids: ["edge-1", "edge-2", "edge-3"] }] });
    const open = surfaceAsNetwork({ curves: closed.slice(0, 2), path_open: true, strokes: [] })!;
    expect(open.network!.vertices).toHaveLength(3);
    expect(open.network!.regions).toEqual([]);
    expect(open).not.toHaveProperty("curves");
    expect(open).not.toHaveProperty("path_open");
    expect(networkFromCurves({ curves: [{ ...closed[0]!, c1: { x: 5, y: 5 } }] })).toBeNull();
  });
});
