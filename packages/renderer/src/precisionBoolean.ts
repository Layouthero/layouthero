// C6-06 / M6-10 — boolean operations with explicit supported/unsupported scope.
// Supported: union, subtract, intersect, exclude on closed polygonal paths
// (straight segments). Curves, open paths, self-intersecting or degenerate
// polygons are rejected with explicit diagnostics; nothing is dropped silently.

import {
  validatePath,
  type PrecisionDiagnostic,
  type Vec2,
  type VectorPath,
} from "./precision.ts";

export type BooleanOp = "union" | "subtract" | "intersect" | "exclude";

export const BOOLEAN_CAPABILITIES = {
  ops: { union: true, subtract: true, intersect: true, exclude: true },
  geometry: "closed polygonal paths with straight segments",
  curves: false,
  selfIntersection: false,
  openPaths: false,
  unsupportedDiagnostics: [
    "BOOLEAN_UNSUPPORTED_OP",
    "BOOLEAN_UNSUPPORTED_CURVE",
    "BOOLEAN_UNSUPPORTED_OPEN_PATH",
    "BOOLEAN_UNSUPPORTED_SELF_INTERSECTION",
    "BOOLEAN_UNSUPPORTED_DEGENERATE",
  ],
  informationalDiagnostics: ["BOOLEAN_EMPTY_RESULT"],
} as const;

export interface BooleanResult {
  ok: boolean;
  supported: boolean;
  op: BooleanOp;
  paths: VectorPath[];
  diagnostics: PrecisionDiagnostic[];
}

function diag(
  code: string,
  message: string,
  pathId: string | null,
  anchorId: string | null = null,
): PrecisionDiagnostic {
  return { code, message, pathId, anchorId };
}

const QUANT = 1e7;
const EPS = 1e-9;

function quantize(value: number): number {
  const rounded = Math.round(value * QUANT) / QUANT;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function pointKey(point: Vec2): string {
  return `${quantize(point.x)},${quantize(point.y)}`;
}

function keyToPoint(key: string): Vec2 {
  const [x, y] = key.split(",").map(Number);
  return { x, y };
}

interface Segment {
  poly: 0 | 1;
  p: Vec2;
  q: Vec2;
  splits: number[];
}

function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

function dot(ax: number, ay: number, bx: number, by: number): number {
  return ax * bx + ay * by;
}

function polygonArea(points: Vec2[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

function segmentsIntersect(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): boolean {
  const rx = a2.x - a1.x;
  const ry = a2.y - a1.y;
  const sx = b2.x - b1.x;
  const sy = b2.y - b1.y;
  const rxs = cross(rx, ry, sx, sy);
  const qpx = b1.x - a1.x;
  const qpy = b1.y - a1.y;
  const eps = 1e-9;
  if (Math.abs(rxs) > eps) {
    const t = cross(qpx, qpy, sx, sy) / rxs;
    const u = cross(qpx, qpy, rx, ry) / rxs;
    return t >= -eps && t <= 1 + eps && u >= -eps && u <= 1 + eps;
  }
  const collinear = Math.abs(cross(qpx, qpy, rx, ry)) <= eps * Math.max(1, Math.hypot(rx, ry));
  if (!collinear) {
    return false;
  }
  // Collinear: check overlap of projections.
  const rr = dot(rx, ry, rx, ry);
  if (rr <= eps) {
    return false;
  }
  const t0 = dot(b1.x - a1.x, b1.y - a1.y, rx, ry) / rr;
  const t1 = dot(b2.x - a1.x, b2.y - a1.y, rx, ry) / rr;
  const lo = Math.min(t0, t1);
  const hi = Math.max(t0, t1);
  return hi >= -eps && lo <= 1 + eps;
}

function hasSelfIntersection(points: Vec2[]): boolean {
  const n = points.length;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      if (j === i + 1 || (i === 0 && j === n - 1)) {
        continue;
      }
      if (segmentsIntersect(points[i], points[(i + 1) % n], points[j], points[(j + 1) % n])) {
        return true;
      }
    }
  }
  return false;
}

function extractPolygon(path: VectorPath): { points: Vec2[]; diagnostics: PrecisionDiagnostic[] } {
  const diagnostics: PrecisionDiagnostic[] = [];
  for (const error of validatePath(path)) {
    diagnostics.push(error);
  }
  if (diagnostics.length > 0) {
    return { points: [], diagnostics };
  }
  if (!path.closed) {
    diagnostics.push(
      diag("BOOLEAN_UNSUPPORTED_OPEN_PATH", "boolean operations require closed paths", path.id),
    );
    return { points: [], diagnostics };
  }
  if (path.anchors.length < 3) {
    diagnostics.push(
      diag("BOOLEAN_UNSUPPORTED_DEGENERATE", "polygon must have at least 3 anchors", path.id),
    );
    return { points: [], diagnostics };
  }
  for (const anchor of path.anchors) {
    if (anchor.inHandle !== null || anchor.outHandle !== null) {
      diagnostics.push(
        diag(
          "BOOLEAN_UNSUPPORTED_CURVE",
          `anchor "${anchor.id}" has a Bezier handle; boolean ops support straight segments only`,
          path.id,
          anchor.id,
        ),
      );
    }
  }
  if (diagnostics.length > 0) {
    return { points: [], diagnostics };
  }
  const points: Vec2[] = path.anchors.map((anchor) => ({
    x: quantize(anchor.x),
    y: quantize(anchor.y),
  }));
  for (let i = 0; i < points.length; i += 1) {
    if (pointKey(points[i]) === pointKey(points[(i + 1) % points.length])) {
      diagnostics.push(
        diag("BOOLEAN_UNSUPPORTED_DEGENERATE", "polygon has duplicate consecutive vertices", path.id),
      );
      return { points: [], diagnostics };
    }
  }
  if (hasSelfIntersection(points)) {
    diagnostics.push(
      diag("BOOLEAN_UNSUPPORTED_SELF_INTERSECTION", "polygon is self-intersecting", path.id),
    );
    return { points: [], diagnostics };
  }
  if (Math.abs(polygonArea(points)) <= 1e-9) {
    diagnostics.push(
      diag("BOOLEAN_UNSUPPORTED_DEGENERATE", "polygon has zero area", path.id),
    );
    return { points: [], diagnostics };
  }
  return { points, diagnostics };
}

function pointInPolygon(point: Vec2, polygon: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];
    const intersects =
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

function booleanValue(op: BooleanOp, a: boolean, b: boolean): boolean {
  switch (op) {
    case "union":
      return a || b;
    case "intersect":
      return a && b;
    case "subtract":
      return a && !b;
    case "exclude":
      return a !== b;
  }
}

function pointOnSegment(segment: Segment, t: number): Vec2 {
  return {
    x: segment.p.x + (segment.q.x - segment.p.x) * t,
    y: segment.p.y + (segment.q.y - segment.p.y) * t,
  };
}

function addIntersections(a: Segment, b: Segment): void {
  const rx = a.q.x - a.p.x;
  const ry = a.q.y - a.p.y;
  const sx = b.q.x - b.p.x;
  const sy = b.q.y - b.p.y;
  const rxs = cross(rx, ry, sx, sy);
  const qpx = b.p.x - a.p.x;
  const qpy = b.p.y - a.p.y;
  if (Math.abs(rxs) > 1e-12) {
    const t = cross(qpx, qpy, sx, sy) / rxs;
    const u = cross(qpx, qpy, rx, ry) / rxs;
    if (t >= -EPS && t <= 1 + EPS && u >= -EPS && u <= 1 + EPS) {
      a.splits.push(Math.min(1, Math.max(0, t)));
      b.splits.push(Math.min(1, Math.max(0, u)));
    }
    return;
  }
  const collinear = Math.abs(cross(qpx, qpy, rx, ry)) <= 1e-9 * Math.max(1, Math.hypot(rx, ry));
  if (!collinear) {
    return;
  }
  const rr = dot(rx, ry, rx, ry);
  const ss = dot(sx, sy, sx, sy);
  if (rr <= 1e-18 || ss <= 1e-18) {
    return;
  }
  const t0 = dot(b.p.x - a.p.x, b.p.y - a.p.y, rx, ry) / rr;
  const t1 = dot(b.q.x - a.p.x, b.q.y - a.p.y, rx, ry) / rr;
  for (const t of [t0, t1]) {
    if (t >= -EPS && t <= 1 + EPS) {
      a.splits.push(Math.min(1, Math.max(0, t)));
    }
  }
  const u0 = dot(a.p.x - b.p.x, a.p.y - b.p.y, sx, sy) / ss;
  const u1 = dot(a.q.x - b.p.x, a.q.y - b.p.y, sx, sy) / ss;
  for (const u of [u0, u1]) {
    if (u >= -EPS && u <= 1 + EPS) {
      b.splits.push(Math.min(1, Math.max(0, u)));
    }
  }
}

function buildSegments(points: Vec2[], poly: 0 | 1): Segment[] {
  const segments: Segment[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    segments.push({ poly, p, q, splits: [0, 1] });
  }
  return segments;
}

function subSegments(segment: Segment): Array<{ p: Vec2; q: Vec2 }> {
  const sorted = [...segment.splits].sort((left, right) => left - right);
  const unique: number[] = [];
  for (const t of sorted) {
    if (unique.length === 0 || Math.abs(t - unique[unique.length - 1]) > 1e-9) {
      unique.push(t);
    }
  }
  const out: Array<{ p: Vec2; q: Vec2 }> = [];
  for (let i = 0; i + 1 < unique.length; i += 1) {
    const p = pointOnSegment(segment, unique[i]);
    const q = pointOnSegment(segment, unique[i + 1]);
    if (pointKey(p) === pointKey(q)) {
      continue;
    }
    out.push({ p, q });
  }
  return out;
}

interface DirectedEdge {
  from: string;
  to: string;
  fromPoint: Vec2;
  toPoint: Vec2;
}

function clockwiseDistance(fromAngle: number, toAngle: number): number {
  const twoPi = Math.PI * 2;
  let value = (fromAngle - toAngle) % twoPi;
  if (value <= 1e-12) {
    value += twoPi;
  }
  return value;
}

function simplifyLoop(points: Vec2[]): Vec2[] {
  let loop = points.map((point) => ({ x: quantize(point.x), y: quantize(point.y) }));
  let changed = true;
  while (changed && loop.length > 3) {
    changed = false;
    for (let i = 0; i < loop.length; i += 1) {
      const prev = loop[(i - 1 + loop.length) % loop.length];
      const cur = loop[i];
      const next = loop[(i + 1) % loop.length];
      const ax = cur.x - prev.x;
      const ay = cur.y - prev.y;
      const bx = next.x - cur.x;
      const by = next.y - cur.y;
      const lengthA = Math.hypot(ax, ay);
      const lengthB = Math.hypot(bx, by);
      if (lengthA <= 1e-12 || lengthB <= 1e-12) {
        loop = loop.filter((_, index) => index !== i);
        changed = true;
        break;
      }
      const perpendicular = Math.abs(cross(ax, ay, bx, by)) / lengthB;
      const forward = dot(ax, ay, bx, by);
      if (perpendicular <= 1e-7 && forward >= 0) {
        loop = loop.filter((_, index) => index !== i);
        changed = true;
        break;
      }
    }
  }
  return loop;
}

function canonicalizeLoop(loop: Vec2[]): Vec2[] {
  let bestIndex = 0;
  for (let i = 1; i < loop.length; i += 1) {
    const a = loop[i];
    const b = loop[bestIndex];
    if (a.x < b.x || (a.x === b.x && a.y < b.y)) {
      bestIndex = i;
    }
  }
  return [...loop.slice(bestIndex), ...loop.slice(0, bestIndex)];
}

function loopToPath(id: string, loop: Vec2[]): VectorPath {
  return {
    id,
    closed: true,
    anchors: loop.map((point, index) => ({
      id: `${id}-a${index}`,
      x: point.x,
      y: point.y,
      inHandle: null,
      outHandle: null,
      type: "corner",
    })),
  };
}

export function booleanOp(
  op: BooleanOp,
  left: VectorPath,
  right: VectorPath,
  options: { resultId?: string } = {},
): BooleanResult {
  if (!Object.prototype.hasOwnProperty.call(BOOLEAN_CAPABILITIES.ops, op)) {
    return {
      ok: false,
      supported: false,
      op,
      paths: [],
      diagnostics: [
        diag("BOOLEAN_UNSUPPORTED_OP", `boolean op "${String(op)}" is not supported`, null),
      ],
    };
  }
  const leftExtract = extractPolygon(left);
  const rightExtract = extractPolygon(right);
  const diagnostics = [...leftExtract.diagnostics, ...rightExtract.diagnostics];
  if (diagnostics.length > 0) {
    return { ok: false, supported: false, op, paths: [], diagnostics };
  }
  const polyA = leftExtract.points;
  const polyB = rightExtract.points;

  const segmentsA = buildSegments(polyA, 0);
  const segmentsB = buildSegments(polyB, 1);
  for (const a of segmentsA) {
    for (const b of segmentsB) {
      addIntersections(a, b);
    }
  }

  const vertices = new Map<string, Vec2>();
  const subEdges = new Map<string, { pKey: string; qKey: string }>();
  for (const segment of [...segmentsA, ...segmentsB]) {
    for (const sub of subSegments(segment)) {
      const pKey = pointKey(sub.p);
      const qKey = pointKey(sub.q);
      vertices.set(pKey, keyToPoint(pKey));
      vertices.set(qKey, keyToPoint(qKey));
      const key = pKey < qKey ? `${pKey}|${qKey}` : `${qKey}|${pKey}`;
      if (!subEdges.has(key)) {
        subEdges.set(key, { pKey: pKey < qKey ? pKey : qKey, qKey: pKey < qKey ? qKey : pKey });
      }
    }
  }

  const sortedSubEdges = [...subEdges.entries()].sort((left, right) =>
    left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0,
  );
  const directed: DirectedEdge[] = [];
  for (const entry of sortedSubEdges) {
    const { pKey, qKey } = entry[1];
    const p1 = vertices.get(pKey);
    const p2 = vertices.get(qKey);
    if (!p1 || !p2) {
      continue;
    }
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const length = Math.hypot(dx, dy);
    if (length <= 1e-12) {
      continue;
    }
    const probe = Math.min(1e-4, length * 0.25);
    const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    const leftProbe = { x: mid.x + (-dy / length) * probe, y: mid.y + (dx / length) * probe };
    const rightProbe = { x: mid.x - (-dy / length) * probe, y: mid.y - (dx / length) * probe };
    const fLeft = booleanValue(
      op,
      pointInPolygon(leftProbe, polyA),
      pointInPolygon(leftProbe, polyB),
    );
    const fRight = booleanValue(
      op,
      pointInPolygon(rightProbe, polyA),
      pointInPolygon(rightProbe, polyB),
    );
    if (fLeft === fRight) {
      continue;
    }
    if (fLeft) {
      directed.push({ from: pKey, to: qKey, fromPoint: p1, toPoint: p2 });
    } else {
      directed.push({ from: qKey, to: pKey, fromPoint: p2, toPoint: p1 });
    }
  }

  directed.sort((left, right) => {
    if (left.from !== right.from) return left.from < right.from ? -1 : 1;
    if (left.to !== right.to) return left.to < right.to ? -1 : 1;
    return 0;
  });

  const outgoing = new Map<string, number[]>();
  directed.forEach((edge, index) => {
    const list = outgoing.get(edge.from) ?? [];
    list.push(index);
    outgoing.set(edge.from, list);
  });
  const used = new Array<boolean>(directed.length).fill(false);
  const loops: Vec2[][] = [];
  let topologyBroken = false;

  for (let startIndex = 0; startIndex < directed.length; startIndex += 1) {
    if (used[startIndex]) {
      continue;
    }
    const startEdge = directed[startIndex];
    used[startIndex] = true;
    const keys: string[] = [startEdge.from];
    let currentEdge = startEdge;
    let guard = 0;
    let closedLoop = false;
    while (guard <= directed.length + 2) {
      guard += 1;
      if (currentEdge.to === startEdge.from) {
        closedLoop = true;
        break;
      }
      keys.push(currentEdge.to);
      const candidates = (outgoing.get(currentEdge.to) ?? []).filter((index) => !used[index]);
      if (candidates.length === 0) {
        break;
      }
      let chosen = candidates[0];
      if (candidates.length > 1) {
        const incomingAngle = Math.atan2(
          currentEdge.toPoint.y - currentEdge.fromPoint.y,
          currentEdge.toPoint.x - currentEdge.fromPoint.x,
        );
        const twinAngle = incomingAngle + Math.PI;
        let bestDistance = Number.POSITIVE_INFINITY;
        for (const candidateIndex of candidates) {
          const candidate = directed[candidateIndex];
          const angle = Math.atan2(
            candidate.toPoint.y - candidate.fromPoint.y,
            candidate.toPoint.x - candidate.fromPoint.x,
          );
          const distance = clockwiseDistance(twinAngle, angle);
          if (
            distance < bestDistance - 1e-12 ||
            (Math.abs(distance - bestDistance) <= 1e-12 && candidate.to < directed[chosen].to)
          ) {
            bestDistance = distance;
            chosen = candidateIndex;
          }
        }
      }
      used[chosen] = true;
      currentEdge = directed[chosen];
    }
    if (!closedLoop) {
      topologyBroken = true;
      continue;
    }
    const rawPoints: Vec2[] = [];
    for (const key of keys) {
      const point = vertices.get(key);
      if (point) {
        rawPoints.push(point);
      }
    }
    const simplified = simplifyLoop(rawPoints);
    if (simplified.length >= 3) {
      loops.push(canonicalizeLoop(simplified));
    }
  }

  const unclosed = used.filter((flag) => !flag).length;
  if (topologyBroken || unclosed > 0) {
    return {
      ok: false,
      supported: true,
      op,
      paths: [],
      diagnostics: [
        diag(
          "BOOLEAN_TOPOLOGY_INCOMPLETE",
          `boundary edges did not form closed loops (${unclosed} unused)`,
          null,
        ),
      ],
    };
  }

  loops.sort((left, right) => {
    if (left[0].x !== right[0].x) return left[0].x - right[0].x;
    if (left[0].y !== right[0].y) return left[0].y - right[0].y;
    return left.length - right.length;
  });

  const resultId = options.resultId ?? `${left.id}_${op}_${right.id}`;
  const paths = loops.map((loop, index) => loopToPath(`${resultId}-${index}`, loop));
  const resultDiagnostics: PrecisionDiagnostic[] = [];
  if (paths.length === 0) {
    resultDiagnostics.push(
      diag("BOOLEAN_EMPTY_RESULT", `boolean ${op} produced an empty result`, resultId),
    );
  }
  return { ok: true, supported: true, op, paths, diagnostics: resultDiagnostics };
}
