// ED30: pure topology edits of a vector network. Works on the stored model only (vertices, straight
// edges, regions with an `open` flag). A closed region is painted with the layer's fills, an open one
// is not: that flag is the only per-region fill state the format has. No React, no format change.

import { deleteNetworkEdge, type CubicCurve, type Node, type NodeSurface, type Vec2, type VectorEdge, type VectorNetwork, type VectorRegion } from "@layouthero/core";
import { regionLoop } from "@layouthero/export/src/networkSvg.ts";
import { JOIN_EPSILON } from "./penPath.ts";
import { nextSurfaceId } from "./surfaceEdit.ts";

export { regionLoop };

/** Where a pen segment joins a network. */
export type NetworkTarget = { kind: "vertex"; id: string; point: Vec2 } | { kind: "edge"; id: string; point: Vec2 };

/** A handle this close to its straight segment does not bend it (stored values are rounded to 0.001). */
const STRAIGHT_TOLERANCE = 2e-3;

const round = (value: number): number => Math.round(value * 1000) / 1000;
const near = (a: Vec2, b: Vec2): boolean => Math.abs(a.x - b.x) <= JOIN_EPSILON && Math.abs(a.y - b.y) <= JOIN_EPSILON;
const setKey = (ids: readonly string[]): string => [...ids].sort().join("\n");

export function hasNetwork(node: Node): boolean {
  return (node.surface?.network?.edges.length ?? 0) > 0;
}

export function vertexById(network: VectorNetwork, id: string): Vec2 | null {
  return network.vertices.find((vertex) => vertex.id === id) ?? null;
}

export function shiftNetwork(network: VectorNetwork, dx: number, dy: number): VectorNetwork {
  return { ...network, vertices: network.vertices.map((v) => ({ ...v, x: round(v.x + dx), y: round(v.y + dy) })) };
}

function projectOnSegment(p: Vec2, a: Vec2, b: Vec2): { point: Vec2; distance: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  const point = { x: a.x + t * dx, y: a.y + t * dy };
  return { point, distance: Math.hypot(p.x - point.x, p.y - point.y) };
}

export function hitVertex(network: VectorNetwork, point: Vec2, radius: number): string | null {
  let best: string | null = null;
  let bestDistance = radius;
  for (const vertex of network.vertices) {
    const distance = Math.hypot(point.x - vertex.x, point.y - vertex.y);
    if (distance <= bestDistance) {
      best = vertex.id;
      bestDistance = distance;
    }
  }
  return best;
}

export function hitEdge(network: VectorNetwork, point: Vec2, tolerance: number): { id: string; point: Vec2; distance: number } | null {
  let best: { id: string; point: Vec2; distance: number } | null = null;
  for (const edge of network.edges) {
    const a = vertexById(network, edge.a);
    const b = vertexById(network, edge.b);
    if (!a || !b) continue;
    const hit = projectOnSegment(point, a, b);
    if (hit.distance <= tolerance && (!best || hit.distance < best.distance)) best = { id: edge.id, ...hit };
  }
  return best;
}

/** The vertex, or else the edge, under `point`: what the pen connects to. */
export function hitTarget(network: VectorNetwork, point: Vec2, vertexRadius: number, edgeTolerance: number): NetworkTarget | null {
  const vertex = hitVertex(network, point, vertexRadius);
  if (vertex) {
    const at = vertexById(network, vertex)!;
    return { kind: "vertex", id: vertex, point: { x: at.x, y: at.y } };
  }
  const edge = hitEdge(network, point, edgeTolerance);
  return edge ? { kind: "edge", id: edge.id, point: edge.point } : null;
}

export function insidePolygon(points: readonly Vec2[], p: Vec2): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[i]!;
    const b = points[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Topmost closed region under `point`. */
export function hitRegion(network: VectorNetwork, point: Vec2): string | null {
  for (const region of [...network.regions].reverse()) {
    const loop = loopOf(network, region.edge_ids);
    if (loop && insidePolygon(loop, point)) return region.id;
  }
  return null;
}

/** Outline of a set of edges when they close, whether or not the region is filled. */
export function loopOf(network: VectorNetwork, edgeIds: readonly string[]): Vec2[] | null {
  return regionLoop(network, { id: "", edge_ids: [...edgeIds], open: false })?.points ?? null;
}

// ---- faces: the smallest closed outlines the edges make ----

export interface NetworkFace {
  edge_ids: string[];
  points: Vec2[];
}

/**
 * The smallest areas enclosed by edges, found by walking the straight-line graph. Two edges that
 * cross without a shared vertex are not joined there, so neither of them bounds an area.
 */
export function networkFaces(network: VectorNetwork): NetworkFace[] {
  const at = new Map(network.vertices.map((v) => [v.id, v]));
  const known = network.edges.filter((e) => e.a !== e.b && at.has(e.a) && at.has(e.b));
  const side = (a: Vec2, b: Vec2, p: Vec2) => Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
  const crossed = new Set<string>();
  known.forEach((e, i) => {
    const [a, b] = [at.get(e.a)!, at.get(e.b)!];
    for (const f of known.slice(i + 1)) {
      if (f.a === e.a || f.a === e.b || f.b === e.a || f.b === e.b) continue;
      const [c, d] = [at.get(f.a)!, at.get(f.b)!];
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) crossed.add(e.id).add(f.id);
    }
  });
  let edges = known.filter((e) => !crossed.has(e.id));
  // Loose ends enclose nothing.
  for (;;) {
    const degree = new Map<string, number>();
    for (const e of edges) for (const id of [e.a, e.b]) degree.set(id, (degree.get(id) ?? 0) + 1);
    const kept = edges.filter((e) => degree.get(e.a)! > 1 && degree.get(e.b)! > 1);
    if (kept.length === edges.length) break;
    edges = kept;
  }
  interface Half {
    edge: string;
    from: string;
    to: string;
  }
  const out = new Map<string, Half[]>();
  const add = (half: Half) => out.set(half.from, [...(out.get(half.from) ?? []), half]);
  for (const e of edges) {
    add({ edge: e.id, from: e.a, to: e.b });
    add({ edge: e.id, from: e.b, to: e.a });
  }
  const angle = (half: Half) => {
    const a = at.get(half.from)!;
    const b = at.get(half.to)!;
    return Math.atan2(b.y - a.y, b.x - a.x);
  };
  for (const list of out.values()) list.sort((a, b) => angle(a) - angle(b));
  const next = (half: Half): Half => {
    const list = out.get(half.to)!;
    const back = list.findIndex((item) => item.edge === half.edge);
    return list[(back - 1 + list.length) % list.length]!;
  };

  const faces: NetworkFace[] = [];
  const seen = new Set<string>();
  const id = (half: Half) => `${half.edge}\n${half.from}`;
  const keep = (loop: Half[]) => {
    if (loop.length < 3) return;
    const points = loop.map((half) => {
      const v = at.get(half.from)!;
      return { x: v.x, y: v.y };
    });
    let area = 0;
    points.forEach((p, i) => {
      const q = points[(i + 1) % points.length]!;
      area += p.x * q.y - q.x * p.y;
    });
    if (area > 1e-6) faces.push({ edge_ids: loop.map((half) => half.edge), points }); // the outside walks the other way
  };
  for (const list of out.values()) {
    for (const first of list) {
      if (seen.has(id(first))) continue;
      const stack: Half[] = [];
      let half = first;
      do {
        seen.add(id(half));
        stack.push(half);
        // Back at a vertex this walk already left: everything since then is a loop of its own.
        const start = stack.findIndex((item) => item.from === half.to);
        if (start >= 0) keep(stack.splice(start));
        half = next(half);
      } while (!seen.has(id(half)));
    }
  }
  return faces;
}

/** A point just inside a face (faces walk with their inside on the left). */
function insidePoint(face: NetworkFace): Vec2 {
  const a = face.points[0]!;
  const b = face.points[1]!;
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const step = Math.min(0.01, len * 0.01);
  return { x: (a.x + b.x) / 2 - ((b.y - a.y) / len) * step, y: (a.y + b.y) / 2 + ((b.x - a.x) / len) * step };
}

/**
 * Regions after new edges were added. An area cut in two becomes two regions that keep its fill
 * state; a newly enclosed area becomes a filled region; everything else is untouched.
 */
function regionsAfterAdding(before: VectorNetwork, after: VectorNetwork): VectorRegion[] {
  const oldFaces = networkFaces(before);
  const oldKeys = new Set(oldFaces.map((face) => setKey(face.edge_ids)));
  const newFaces = networkFaces(after);
  const newKeys = new Set(newFaces.map((face) => setKey(face.edge_ids)));
  const cut = oldFaces.filter((face) => !newKeys.has(setKey(face.edge_ids)));
  const regions = after.regions.map((region) => ({ ...region, edge_ids: [...region.edge_ids] }));
  const replaced = new Set<string>();
  for (const face of newFaces) {
    if (oldKeys.has(setKey(face.edge_ids))) continue;
    const inside = insidePoint(face);
    const parent = cut.find((item) => insidePolygon(item.points, inside));
    const parentRegion = parent ? before.regions.find((region) => setKey(region.edge_ids) === setKey(parent.edge_ids)) : undefined;
    const freshId = () => nextSurfaceId("region", regions.map((region) => region.id));
    if (parentRegion) {
      const target = regions.find((region) => region.id === parentRegion.id)!;
      if (replaced.has(parentRegion.id)) regions.push({ id: freshId(), edge_ids: face.edge_ids, open: parentRegion.open });
      else target.edge_ids = face.edge_ids;
      replaced.add(parentRegion.id);
    } else if (!parent) {
      setFaceFilled(after, regions, face.edge_ids);
    }
  }
  return regions;
}

/** Fill a closed outline: reuse the opened region it completes, else add one. Mutates `regions`. */
function setFaceFilled(network: VectorNetwork, regions: VectorRegion[], edgeIds: readonly string[]): void {
  const wanted = new Set(edgeIds);
  const stale = regions.filter((r) => r.open && r.edge_ids.every((id) => wanted.has(id)) && !loopOf(network, r.edge_ids));
  const id = stale[0]?.id ?? nextSurfaceId("region", regions.map((region) => region.id));
  for (const region of stale) regions.splice(regions.indexOf(region), 1);
  regions.push({ id, edge_ids: [...edgeIds], open: false });
}

// ---- edits ----

/** Put a vertex on an edge. The edge keeps its id up to the new vertex; the rest gets a new id. */
export function splitEdge(network: VectorNetwork, edgeId: string, point: Vec2): { network: VectorNetwork; vertexId: string } | null {
  const edge = network.edges.find((item) => item.id === edgeId);
  if (!edge) return null;
  const vertexId = nextSurfaceId("vertex", network.vertices.map((v) => v.id));
  const restId = nextSurfaceId("edge", network.edges.map((e) => e.id));
  return {
    vertexId,
    network: {
      vertices: [...network.vertices, { id: vertexId, x: round(point.x), y: round(point.y) }],
      edges: network.edges.flatMap((e) => (e.id === edgeId ? [{ ...e, b: vertexId }, { id: restId, a: vertexId, b: e.b }] : [e])),
      regions: network.regions.map((r) => ({ ...r, edge_ids: r.edge_ids.flatMap((id) => (id === edgeId ? [id, restId] : [id])) })),
    },
  };
}

function resolveTarget(network: VectorNetwork, target: NetworkTarget): { network: VectorNetwork; vertexId: string } | null {
  if (target.kind === "vertex") return vertexById(network, target.id) ? { network, vertexId: target.id } : null;
  const existing = hitVertex(network, target.point, 2 * JOIN_EPSILON);
  if (existing) return { network, vertexId: existing };
  const edge = network.edges.find((item) => item.id === target.id);
  const a = edge && vertexById(network, edge.a);
  const b = edge && vertexById(network, edge.b);
  if (!a || !b) return null;
  // The other end of the same branch may have split this edge already: take the piece under the point.
  const id = projectOnSegment(target.point, a, b).distance <= 0.01 ? target.id : hitEdge(network, target.point, 0.01)?.id;
  return id ? splitEdge(network, id, target.point) : null;
}

export type BranchResult = { ok: true; network: VectorNetwork } | { ok: false; reason: "gone" | "duplicate" };

/** Add a chain of straight edges: `start` target, the free points in between, `end` target. */
export function addBranch(network: VectorNetwork, start: NetworkTarget | null, points: readonly Vec2[], end: NetworkTarget | null): BranchResult {
  let base = network;
  const chain: string[] = [];
  let endId: string | null = null;
  if (start) {
    const hit = resolveTarget(base, start);
    if (!hit) return { ok: false, reason: "gone" };
    base = hit.network;
    chain.push(hit.vertexId);
  }
  if (end) {
    const hit = resolveTarget(base, end);
    if (!hit) return { ok: false, reason: "gone" };
    base = hit.network;
    endId = hit.vertexId;
  }
  const vertices = [...base.vertices];
  for (const point of points) {
    const id = nextSurfaceId("vertex", vertices.map((v) => v.id));
    vertices.push({ id, x: round(point.x), y: round(point.y) });
    chain.push(id);
  }
  if (endId) chain.push(endId);
  const edges: VectorEdge[] = [...base.edges];
  for (let i = 1; i < chain.length; i += 1) {
    const [a, b] = [chain[i - 1]!, chain[i]!];
    if (a === b || edges.some((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a))) return { ok: false, reason: "duplicate" };
    edges.push({ id: nextSurfaceId("edge", edges.map((e) => e.id)), a, b });
  }
  if (edges.length === base.edges.length) return { ok: false, reason: "duplicate" };
  const after = { ...base, vertices, edges };
  return { ok: true, network: { ...after, regions: regionsAfterAdding(base, after) } };
}

/** Drop regions without edges and the listed vertices when no edge uses them any more. */
function tidy(network: VectorNetwork, vertexIds: readonly string[]): VectorNetwork {
  const used = new Set(network.edges.flatMap((e) => [e.a, e.b]));
  return {
    ...network,
    vertices: network.vertices.filter((v) => used.has(v.id) || !vertexIds.includes(v.id)),
    regions: network.regions.filter((r) => r.edge_ids.length > 0),
  };
}

/**
 * Delete an edge: its regions open, every other region stays as it is. `null` for an unknown edge and
 * for the last one (without edges the engine would paint the layer's whole box instead).
 */
export function removeEdge(network: VectorNetwork, edgeId: string): VectorNetwork | null {
  const edge = network.edges.find((item) => item.id === edgeId);
  if (!edge || network.edges.length < 2) return null;
  return tidy(deleteNetworkEdge(network, edgeId), [edge.a, edge.b]);
}

/**
 * Delete a vertex. Between exactly two edges it leaves one straight edge, so the outline stays
 * closed; otherwise its edges go too and their regions open. `null` when no edge would be left.
 */
export function removeVertex(network: VectorNetwork, vertexId: string): VectorNetwork | null {
  if (!vertexById(network, vertexId)) return null;
  const touching = network.edges.filter((e) => e.a === vertexId || e.b === vertexId);
  const without = (net: VectorNetwork): VectorNetwork => ({ ...net, vertices: net.vertices.filter((v) => v.id !== vertexId) });
  if (touching.length === 0) return without(network);
  const other = (e: VectorEdge) => (e.a === vertexId ? e.b : e.a);
  if (touching.length === 2) {
    const [first, second] = touching as [VectorEdge, VectorEdge];
    const a = other(first);
    const b = other(second);
    const taken = network.edges.some((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a));
    if (a !== b && !taken) {
      return without({
        ...network,
        edges: network.edges.flatMap((e) => (e.id === first.id ? [{ ...e, a, b }] : e.id === second.id ? [] : [e])),
        regions: network.regions.map((r) => ({ ...r, edge_ids: r.edge_ids.filter((id) => id !== second.id) })),
      });
    }
  }
  if (network.edges.length <= touching.length) return null;
  const opened = touching.reduce((net, e) => deleteNetworkEdge(net, e.id), network);
  return tidy(without(opened), touching.map(other));
}

/** Set or clear the fill of a region. `null` when it is unknown or, for a fill, not closed. */
export function setRegionFilled(network: VectorNetwork, regionId: string, filled: boolean): VectorNetwork | null {
  const region = network.regions.find((item) => item.id === regionId);
  if (!region || (filled && !loopOf(network, region.edge_ids))) return null;
  return { ...network, regions: network.regions.map((r) => (r.id === regionId ? { ...r, open: !filled } : r)) };
}

/** Closed areas that no region describes yet, for example after the edge between two regions was deleted. */
export function unlistedFaces(network: VectorNetwork): NetworkFace[] {
  const listed = new Set(network.regions.map((region) => setKey(region.edge_ids)));
  return networkFaces(network).filter((face) => !listed.has(setKey(face.edge_ids)));
}

export function fillFace(network: VectorNetwork, edgeIds: readonly string[]): VectorNetwork | null {
  if (!loopOf(network, edgeIds)) return null;
  const regions = [...network.regions];
  setFaceFilled(network, regions, edgeIds);
  return { ...network, regions };
}

// ---- single paths ----

/** True when no handle bends any segment: only such a path can become a network (its edges are straight). */
export function isStraight(curves: readonly CubicCurve[]): boolean {
  return curves.every((c) => [c.c1, c.c2].every((handle) => projectOnSegment(handle, c.p0, c.p1).distance <= STRAIGHT_TOLERANCE));
}

/** The network with the same points, segments and fill as a straight path; `null` when it cannot be one. */
export function networkFromCurves(surface: NodeSurface): VectorNetwork | null {
  const curves = surface.curves ?? [];
  if (curves.length === 0 || !isStraight(curves)) return null;
  const network: VectorNetwork = { vertices: [], edges: [], regions: [] };
  const vertexAt = (p: Vec2): string => {
    const found = network.vertices.find((v) => near(v, p));
    if (found) return found.id;
    const id = `vertex-${network.vertices.length + 1}`;
    network.vertices.push({ id, x: p.x, y: p.y });
    return id;
  };
  let run: string[] = [];
  let runStart = "";
  let previousEnd: Vec2 | null = null;
  const closeRun = (): boolean => {
    const end = previousEnd ? vertexAt(previousEnd) : null;
    if (end !== null && end === runStart && run.length >= 3) {
      if (loopOf(network, run)?.length !== run.length) return false;
      network.regions.push({ id: `region-${network.regions.length + 1}`, edge_ids: run, open: surface.path_open === true });
    }
    return true;
  };
  for (const curve of curves) {
    if (previousEnd && !near(previousEnd, curve.p0)) {
      if (!closeRun()) return null;
      run = [];
    }
    const a = vertexAt(curve.p0);
    const b = vertexAt(curve.p1);
    if (a === b) return null;
    if (run.length === 0) runStart = a;
    const id = `edge-${network.edges.length + 1}`;
    network.edges.push({ id, a, b });
    run.push(id);
    previousEnd = curve.p1;
  }
  return closeRun() ? network : null;
}

/** The surface of a straight path turned into a network, looks unchanged. `null` when it cannot be one. */
export function surfaceAsNetwork(surface: NodeSurface): NodeSurface | null {
  const network = networkFromCurves(surface);
  if (!network) return null;
  const next: NodeSurface = { ...structuredClone(surface), network };
  delete next.curves;
  delete next.path_open; // regions carry their own open flag
  return next;
}
