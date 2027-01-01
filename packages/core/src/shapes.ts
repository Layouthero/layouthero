// V5-F07 `shapes.1`: polygons, stars, arcs and stroke heads. The outline of a shape is computed from the layer
// box and a few values, and then drawn, hit and exported as any path. Mirrors `benchmarks/native/core/src/shapes.rs`;
// the cases in `__fixtures__/shape-geometry-cases.json` hold both to the same numbers.
import type { Node, NodeKind } from "./index";
import type { CubicCurve, NodeSurface, StrokeLayer, Vec2, VectorNetwork } from "./surface";

export const SHAPES_FEATURE = "shapes.1";

export interface PolygonShape {
  kind: "polygon";
  /** 3 to 60. */
  sides: number;
  /** Every corner is rounded by this many px; omitted: sharp. */
  radius?: number;
}

export interface StarShape {
  kind: "star";
  /** 3 to 60. */
  points: number;
  /** Radius of the inner corners as a share of the outer ones, 0.01 to 1. */
  ratio: number;
  /** Every corner is rounded by this many px, the inner ones too; omitted: sharp. */
  radius?: number;
}

export interface ArcShape {
  kind: "arc";
  /** Degrees clockwise from 3 o'clock, -360 to 360. */
  start: number;
  /** Above 0 to 360 degrees. */
  sweep: number;
  /** The hole as a share of the radius, 0 to 0.99. 0 is a pie slice. */
  inner: number;
}

export type LayerShape = PolygonShape | StarShape | ArcShape;

export const STROKE_HEADS = ["arrow", "triangle", "circle", "diamond", "bar"] as const;
export type StrokeHead = (typeof STROKE_HEADS)[number];

export const MIN_SHAPE_CORNERS = 3;
export const MAX_SHAPE_CORNERS = 60;
export const MAX_SHAPE_RADIUS = 10_000;
export const MIN_STAR_RATIO = 0.01;
export const MAX_ARC_INNER = 0.99;

/** Curve ends closer than this are one point, as in the engine. */
const JOIN_EPSILON = 1e-3;
/** Chords a curve is measured with. */
const LENGTH_STEPS = 256;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const corners = (value: unknown): boolean => finite(value) && Number.isInteger(value) && value >= MIN_SHAPE_CORNERS && value <= MAX_SHAPE_CORNERS;
const within = (value: unknown, low: number, high: number): boolean => finite(value) && value >= low && value <= high;

const FIELDS: Record<LayerShape["kind"], readonly string[]> = {
  polygon: ["kind", "sides", "radius"],
  star: ["kind", "points", "ratio", "radius"],
  arc: ["kind", "start", "sweep", "inner"],
};

/** What is wrong with a shape record by itself, or null. The same words come from the Rust core. */
export function shapeRecordError(shape: unknown): string | null {
  if (!isRecord(shape)) return "shape must be an object";
  const kind = shape.kind;
  if (kind !== "polygon" && kind !== "star" && kind !== "arc") return "shape.kind must be polygon, star or arc";
  const unknown = Object.keys(shape).sort().find((key) => !FIELDS[kind].includes(key));
  if (unknown !== undefined) return `shape has an unknown field "${unknown}"`;
  if (kind === "arc") {
    if (!within(shape.start, -360, 360)) return "shape.start must be from -360 to 360";
    if (!finite(shape.sweep) || shape.sweep <= 0 || shape.sweep > 360) return "shape.sweep must be above 0 and at most 360";
    if (!within(shape.inner, 0, MAX_ARC_INNER)) return "shape.inner must be from 0 to 0.99";
    return null;
  }
  if (kind === "polygon" && !corners(shape.sides)) return "shape.sides must be a whole number from 3 to 60";
  if (kind === "star" && !corners(shape.points)) return "shape.points must be a whole number from 3 to 60";
  if (kind === "star" && !within(shape.ratio, MIN_STAR_RATIO, 1)) return "shape.ratio must be from 0.01 to 1";
  if (shape.radius !== undefined && !within(shape.radius, 0, MAX_SHAPE_RADIUS)) return "shape.radius must be from 0 to 10000";
  return null;
}

/** What is wrong with the `shape` of a layer of this kind with this surface, or null. */
export function shapeError(shape: unknown, kind: NodeKind | string, surface: unknown): string | null {
  if (shape === undefined || shape === null) return null;
  const record = shapeRecordError(shape);
  if (record) return record;
  const arc = (shape as LayerShape).kind === "arc";
  if (arc && kind !== "ellipse") return "shape of kind arc is only for an ellipse layer";
  if (!arc && kind !== "rect") return `shape of kind ${(shape as LayerShape).kind} is only for a rect layer`;
  const drawn = isRecord(surface) ? surface : {};
  if ((Array.isArray(drawn.curves) && drawn.curves.length > 0) || (drawn.network !== undefined && drawn.network !== null)) {
    return "shape cannot be used with curves or a network";
  }
  return null;
}

/** The record as it is stored: a default is not written, and an arc that is the whole ellipse is no shape. */
export function normalizedShape(shape: LayerShape | null | undefined): LayerShape | undefined {
  if (!shape) return undefined;
  if (shape.kind === "arc") return shape.sweep === 360 && shape.inner === 0 ? undefined : shape;
  if (shape.radius !== 0) return shape;
  const { radius: _radius, ...rest } = shape;
  return rest;
}

// ---------------------------------------------------------------- the outline

/** Three places after the point; never -0, which the two cores would write differently. */
function round3(value: number): number {
  const rounded = Math.round(value * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}
const point = (x: number, y: number): Vec2 => ({ x: round3(x), y: round3(y) });
const distance = (a: Vec2, b: Vec2): number => Math.hypot(b.x - a.x, b.y - a.y);
const near = (a: Vec2, b: Vec2): boolean => Math.abs(a.x - b.x) <= JOIN_EPSILON && Math.abs(a.y - b.y) <= JOIN_EPSILON;

interface Segment {
  p0: Vec2;
  c1: Vec2;
  c2: Vec2;
  p1: Vec2;
}

/** A straight side, with its handles at the thirds: that is how both painters know it for a line. */
function straight(p0: Vec2, p1: Vec2): Segment {
  const third = (part: number): Vec2 => point(p0.x + (p1.x - p0.x) * part / 3, p0.y + (p1.y - p0.y) * part / 3);
  return { p0, c1: third(1), c2: third(2), p1 };
}

function unit(from: Vec2, to: Vec2): Vec2 | null {
  const length = distance(from, to);
  return length > JOIN_EPSILON ? { x: (to.x - from.x) / length, y: (to.y - from.y) / length } : null;
}

/** A closed outline through `vertices`, every corner rounded by `radius` px. */
function outlineOf(vertices: readonly Vec2[], radius: number): Segment[] {
  const count = vertices.length;
  // The arc that rounds each corner; a corner that is not rounded is the vertex itself.
  const rounded = vertices.map((vertex, i) => {
    const before = vertices[(i + count - 1) % count]!;
    const after = vertices[(i + 1) % count]!;
    const u = unit(vertex, before);
    const v = unit(vertex, after);
    if (radius <= 0 || !u || !v) return { from: vertex, to: vertex, arc: null };
    const angle = Math.acos(Math.min(1, Math.max(-1, u.x * v.x + u.y * v.y)));
    const half = Math.tan(angle / 2);
    // How far along each side the arc begins; never past the middle of a side.
    const along = Math.min(radius / half, distance(vertex, before) / 2, distance(vertex, after) / 2);
    if (!(along > JOIN_EPSILON)) return { from: vertex, to: vertex, arc: null };
    const from = point(vertex.x + u.x * along, vertex.y + u.y * along);
    const to = point(vertex.x + v.x * along, vertex.y + v.y * along);
    const handle = (4 / 3) * Math.tan((Math.PI - angle) / 4) * along * half;
    const arc: Segment = { p0: from, c1: point(from.x - u.x * handle, from.y - u.y * handle), c2: point(to.x - v.x * handle, to.y - v.y * handle), p1: to };
    return { from, to, arc };
  });
  const out: Segment[] = [];
  rounded.forEach((corner, i) => {
    if (corner.arc) out.push(corner.arc);
    const next = rounded[(i + 1) % count]!;
    if (distance(corner.to, next.from) > JOIN_EPSILON) out.push(straight(corner.to, next.from));
  });
  return out;
}

const radians = (degrees: number): number => (degrees * Math.PI) / 180;

/** The arc of an ellipse from `start` over `sweep` degrees (negative: anticlockwise), a quarter at most per curve. */
function arcCurves(cx: number, cy: number, rx: number, ry: number, start: number, sweep: number): Segment[] {
  const pieces = Math.max(1, Math.ceil(Math.abs(sweep) / 90 - 1e-9));
  const step = radians(sweep) / pieces;
  const k = (4 / 3) * Math.tan(step / 4);
  return Array.from({ length: pieces }, (_, i) => {
    const a = radians(start) + step * i;
    const b = radians(start) + step * (i + 1);
    const [cosA, sinA, cosB, sinB] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
    return {
      p0: point(cx + rx * cosA, cy + ry * sinA),
      c1: point(cx + rx * (cosA - k * sinA), cy + ry * (sinA + k * cosA)),
      c2: point(cx + rx * (cosB + k * sinB), cy + ry * (sinB - k * cosB)),
      p1: point(cx + rx * cosB, cy + ry * sinB),
    };
  });
}

/** Ends the run where it began, to the last digit. */
function closed(run: Segment[]): Segment[] {
  if (run.length > 0) run[run.length - 1]!.p1 = run[0]!.p0;
  return run;
}

function arcOutline(shape: ArcShape, width: number, height: number): Segment[] {
  const [cx, cy, rx, ry] = [width / 2, height / 2, width / 2, height / 2];
  const whole = shape.sweep === 360;
  const outer = arcCurves(cx, cy, rx, ry, shape.start, shape.sweep);
  if (shape.inner === 0) {
    if (whole) return closed(outer);
    const centre = point(cx, cy);
    return [straight(centre, outer[0]!.p0), ...outer, straight(outer[outer.length - 1]!.p1, centre)];
  }
  // The hole, and the way back of a part of a ring, run the other way round: fills are nonzero.
  const inner = arcCurves(cx, cy, rx * shape.inner, ry * shape.inner, shape.start + shape.sweep, -shape.sweep);
  if (whole) return [...closed(outer), ...closed(inner)];
  return [...outer, straight(outer[outer.length - 1]!.p1, inner[0]!.p0), ...inner, straight(inner[inner.length - 1]!.p1, outer[0]!.p0)];
}

/**
 * The outline of a shape in a box of this size, clockwise, in px of the box, rounded to 0.001. The points of
 * a polygon and a star lie on the ellipse of the box, the first one at the top. A box without an area has none.
 */
export function shapeOutline(shape: LayerShape, width: number, height: number): CubicCurve[] {
  if (!(width > 0 && height > 0)) return [];
  let segments: Segment[];
  if (shape.kind === "arc") segments = arcOutline(shape, width, height);
  else {
    const star = shape.kind === "star";
    const count = star ? shape.points * 2 : shape.sides;
    const vertices = Array.from({ length: count }, (_, i) => {
      const angle = radians(-90 + (360 * i) / count);
      const reach = star && i % 2 === 1 ? shape.ratio : 1;
      return point(width / 2 + (width / 2) * reach * Math.cos(angle), height / 2 + (height / 2) * reach * Math.sin(angle));
    });
    segments = outlineOf(vertices, shape.radius ?? 0);
  }
  return segments.map((segment, i) => ({ id: `shape-${i}`, ...segment }));
}

/**
 * What a layer with a shape draws: its own surface with the outline as curves. The corners of the box and
 * anything about an open path mean nothing to a shape.
 */
export function shapeSurface(shape: LayerShape, surface: NodeSurface | null | undefined, width: number, height: number): NodeSurface {
  const { corners: _corners, curves: _curves, network: _network, path_open: _open, path_box: _box, ...rest } = surface ?? {};
  return { ...rest, curves: shapeOutline(shape, width, height), fill_rule: "nonzero" };
}

/** The layer as it is drawn: with its outline, or itself when it has no shape. */
export function withShapeOutline<T extends Pick<Node, "shape" | "surface" | "geometry">>(node: T): T {
  if (!node.shape) return node;
  return { ...node, surface: shapeSurface(node.shape, node.surface, node.geometry.width, node.geometry.height) };
}

// ---------------------------------------------------------------- heads

/** A head in units of the stroke width: how far behind the tip and how far beside the line each point is. */
const HEAD_POINTS: Record<Exclude<StrokeHead, "circle">, ReadonlyArray<readonly [number, number]>> = {
  arrow: [[0, 0], [4, 2], [3, 0], [4, -2]],
  triangle: [[0, 0], [4, 2], [4, -2]],
  diamond: [[0, 0], [2, 2], [4, 0], [2, -2]],
  bar: [[-0.5, 2], [0.5, 2], [0.5, -2], [-0.5, -2]],
};
const CIRCLE_RADIUS = 1.75;
/** How much of the line the head takes the place of, in units of the stroke width. */
const HEAD_CUT: Record<StrokeHead, number> = { arrow: 2.75, triangle: 3, circle: CIRCLE_RADIUS, diamond: 2, bar: 0 };
/** How far a head stands out from the line it ends, in units of the stroke width. */
const HEAD_REACH: Record<StrokeHead, number> = { arrow: 2, triangle: 2, circle: CIRCLE_RADIUS, diamond: 2, bar: 2 };

export type HeadMark = { kind: "polygon"; points: Vec2[] } | { kind: "circle"; center: Vec2; radius: number };

export interface HeadedStroke {
  /** The curves and network the line is stroked along: each open end stops inside its head. */
  surface: Pick<NodeSurface, "curves" | "network">;
  marks: HeadMark[];
}

/** The head at `tip`, pointing the way of the unit vector `way`. */
function mark(head: StrokeHead, tip: Vec2, way: Vec2, thickness: number): HeadMark {
  const at = (back: number, side: number): Vec2 => point(tip.x - way.x * back * thickness - way.y * side * thickness, tip.y - way.y * back * thickness + way.x * side * thickness);
  if (head === "circle") return { kind: "circle", center: at(CIRCLE_RADIUS, 0), radius: round3(CIRCLE_RADIUS * thickness) };
  return { kind: "polygon", points: HEAD_POINTS[head].map(([back, side]) => at(back, side)) };
}

/** The way out of the line at `curve.p0`: away from the first of the other points that is not it. */
function wayOut(curve: Segment): Vec2 | null {
  return unit(curve.c1, curve.p0) && !near(curve.c1, curve.p0) ? unit(curve.c1, curve.p0) : !near(curve.c2, curve.p0) ? unit(curve.c2, curve.p0) : unit(curve.p1, curve.p0);
}

const reversed = (curve: CubicCurve): CubicCurve => ({ id: curve.id, p0: curve.p1, c1: curve.c2, c2: curve.c1, p1: curve.p0 });

function cubicPoint(c: Segment, t: number): Vec2 {
  const m = 1 - t;
  const [a, b, d, e] = [m * m * m, 3 * m * m * t, 3 * m * t * t, t * t * t];
  return { x: a * c.p0.x + b * c.c1.x + d * c.c2.x + e * c.p1.x, y: a * c.p0.y + b * c.c1.y + d * c.c2.y + e * c.p1.y };
}

/** The part of `curve` from `t` to its end. */
function after(curve: CubicCurve, t: number): CubicCurve {
  const mix = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const [p01, p12, p23] = [mix(curve.p0, curve.c1), mix(curve.c1, curve.c2), mix(curve.c2, curve.p1)];
  const [p012, p123] = [mix(p01, p12), mix(p12, p23)];
  const start = mix(p012, p123);
  return { id: curve.id, p0: start, c1: p123, c2: p23, p1: curve.p1 };
}

/** A curve that was cut, rounded once, after both its ends were. */
const rounded = (curve: CubicCurve): CubicCurve => {
  const place = (p: Vec2): Vec2 => point(p.x, p.y);
  return { id: curve.id, p0: place(curve.p0), c1: place(curve.c1), c2: place(curve.c2), p1: place(curve.p1) };
};

/** A run without its first `length` px. */
function trimStart(run: readonly CubicCurve[], length: number): CubicCurve[] {
  let left = length;
  for (let i = 0; i < run.length; i += 1) {
    const curve = run[i]!;
    let last = curve.p0;
    let sum = 0;
    for (let step = 1; step <= LENGTH_STEPS; step += 1) {
      const next = cubicPoint(curve, step / LENGTH_STEPS);
      const chord = distance(last, next);
      if (chord > 0 && sum + chord >= left) {
        const t = (step - 1 + (left - sum) / chord) / LENGTH_STEPS;
        const rest = after(curve, t);
        return distance(rest.p0, rest.p1) <= JOIN_EPSILON && distance(rest.p0, rest.c1) <= JOIN_EPSILON ? run.slice(i + 1) : [rest, ...run.slice(i + 1)];
      }
      sum += chord;
      last = next;
    }
    left -= sum;
  }
  return [];
}

const trimEnd = (run: readonly CubicCurve[], length: number): CubicCurve[] => trimStart(run.map(reversed).reverse(), length).reverse().map(reversed);

/** The runs of the curves, as the painters join them. */
function runsOf(curves: readonly CubicCurve[]): CubicCurve[][] {
  const runs: CubicCurve[][] = [];
  for (const curve of curves) {
    const run = runs[runs.length - 1];
    if (run && near(run[run.length - 1]!.p1, curve.p0)) run.push(curve);
    else runs.push([curve]);
  }
  return runs;
}

const isOpenRun = (run: readonly CubicCurve[], pathOpen: boolean): boolean => pathOpen || !near(run[0]!.p0, run[run.length - 1]!.p1);

/** The edges of closed regions; every other edge is an open run of its own. */
function loopEdges(network: VectorNetwork): Set<string> {
  const edges = new Map(network.edges.map((edge) => [edge.id, edge]));
  const vertices = new Set(network.vertices.map((vertex) => vertex.id));
  const out = new Set<string>();
  for (const region of network.regions) {
    if (region.open || region.edge_ids.length === 0) continue;
    const remaining = region.edge_ids.map((id) => edges.get(id));
    if (remaining.some((edge) => !edge)) continue;
    const [first, ...rest] = remaining as NonNullable<(typeof remaining)[number]>[];
    let current = first!.b;
    const ids = [first!.a];
    while (rest.length > 0) {
      const index = rest.findIndex((edge) => edge.a === current || edge.b === current);
      if (index < 0) break;
      const [edge] = rest.splice(index, 1);
      ids.push(current);
      current = edge!.a === current ? edge!.b : edge!.a;
    }
    if (rest.length === 0 && current === first!.a && ids.length >= 3 && ids.every((id) => vertices.has(id))) region.edge_ids.forEach((id) => out.add(id));
  }
  return out;
}

/**
 * The line and the heads of one stroke of this width with these heads. Heads are on open runs only; in a
 * network, at the ends of edges that meet no other edge. A run shorter than what its heads take is not stroked.
 */
export function headGeometry(surface: NodeSurface, thickness: number, start: StrokeHead | null | undefined, end: StrokeHead | null | undefined): HeadedStroke {
  const marks: HeadMark[] = [];
  const out: HeadedStroke = { surface: { curves: surface.curves ?? null, network: surface.network ?? null }, marks };
  if ((!start && !end) || !(thickness > 0)) return out;
  if (surface.curves) {
    out.surface.curves = runsOf(surface.curves).flatMap((run) => {
      if (!isOpenRun(run, surface.path_open === true)) return run;
      const head = start ? wayOut(run[0]!) : null;
      const tail = end ? wayOut(reversed(run[run.length - 1]!)) : null;
      if (head) marks.push(mark(start!, point(run[0]!.p0.x, run[0]!.p0.y), head, thickness));
      if (tail) marks.push(mark(end!, point(run[run.length - 1]!.p1.x, run[run.length - 1]!.p1.y), tail, thickness));
      let left = run;
      if (head && HEAD_CUT[start!] > 0) left = trimStart(left, HEAD_CUT[start!] * thickness);
      if (tail && HEAD_CUT[end!] > 0) left = trimEnd(left, HEAD_CUT[end!] * thickness);
      return left === run ? run : left.map(rounded);
    });
  }
  const network = surface.network;
  if (network) {
    const inLoop = loopEdges(network);
    const degree = new Map<string, number>();
    for (const edge of network.edges) for (const id of [edge.a, edge.b]) degree.set(id, (degree.get(id) ?? 0) + 1);
    const vertices = new Map(network.vertices.map((vertex) => [vertex.id, { ...vertex }]));
    const gone = new Set<string>();
    for (const edge of network.edges) {
      const a = vertices.get(edge.a);
      const b = vertices.get(edge.b);
      const way = a && b && !inLoop.has(edge.id) ? unit(b, a) : null;
      if (!a || !b || !way) continue;
      const back = { x: -way.x, y: -way.y };
      const head = start && degree.get(edge.a) === 1 ? start : null;
      const tail = end && degree.get(edge.b) === 1 ? end : null;
      if (head) marks.push(mark(head, point(a.x, a.y), way, thickness));
      if (tail) marks.push(mark(tail, point(b.x, b.y), back, thickness));
      const from = head ? HEAD_CUT[head] * thickness : 0;
      const to = tail ? HEAD_CUT[tail] * thickness : 0;
      if (from + to >= distance(a, b)) gone.add(edge.id);
      else {
        if (from > 0) Object.assign(a, point(a.x + back.x * from, a.y + back.y * from));
        if (to > 0) Object.assign(b, point(b.x + way.x * to, b.y + way.y * to));
      }
    }
    out.surface.network = {
      vertices: network.vertices.map((vertex) => vertices.get(vertex.id)!),
      edges: network.edges.filter((edge) => !gone.has(edge.id)),
      regions: network.regions,
    };
  }
  return out;
}

/** Whether a stroke has a head at either end. */
export const hasHeads = (stroke: Pick<StrokeLayer, "start_head" | "end_head">): boolean => Boolean(stroke.start_head || stroke.end_head);

/** Whether the path of a surface has a run that heads can stand on. */
export function hasOpenRun(surface: NodeSurface | null | undefined): boolean {
  if (!surface) return false;
  if (surface.curves && runsOf(surface.curves).some((run) => isOpenRun(run, surface.path_open === true))) return true;
  const network = surface.network;
  if (!network) return false;
  const inLoop = loopEdges(network);
  return network.edges.some((edge) => !inLoop.has(edge.id));
}

/** How far the visible strokes and their heads stand out from the path, in px. */
export function drawnReach(surface: NodeSurface | null | undefined): number {
  let reach = 0;
  const open = hasOpenRun(surface);
  for (const stroke of surface?.strokes ?? []) {
    if (!stroke.visible || !(stroke.thickness > 0)) continue;
    const outside = stroke.align === "outer" ? stroke.thickness : stroke.align === "center" ? stroke.thickness / 2 : 0;
    const heads = open ? Math.max(0, ...[stroke.start_head, stroke.end_head].map((head) => (head ? HEAD_REACH[head] * stroke.thickness : 0))) : 0;
    reach = Math.max(reach, outside, heads);
  }
  return reach;
}

/** The box around the heads of the visible strokes, in px of the layer box; null without heads. */
export function headBounds(surface: NodeSurface | null | undefined): { x: number; y: number; width: number; height: number } | null {
  const points: Vec2[] = [];
  for (const stroke of surface?.strokes ?? []) {
    if (!stroke.visible || !hasHeads(stroke)) continue;
    for (const head of headGeometry(surface!, stroke.thickness, stroke.start_head, stroke.end_head).marks) {
      if (head.kind === "polygon") points.push(...head.points);
      else points.push({ x: head.center.x - head.radius, y: head.center.y - head.radius }, { x: head.center.x + head.radius, y: head.center.y + head.radius });
    }
  }
  if (points.length === 0) return null;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

// ---------------------------------------------------------------- the required feature

/** Whether a raw list of strokes holds a head. */
export function strokesUseHeads(strokes: unknown): boolean {
  return Array.isArray(strokes) && strokes.some((stroke) => isRecord(stroke) && (stroke.start_head !== undefined || stroke.end_head !== undefined));
}

/** Whether a raw layer needs `shapes.1`: a shape, or a head on a stroke, its own or one an instance changes. */
export function nodeUsesShapes(node: Record<string, unknown>): boolean {
  if (node.shape !== undefined && node.shape !== null) return true;
  if (strokesUseHeads(isRecord(node.surface) ? node.surface.strokes : null)) return true;
  return isRecord(node.overrides) && Object.entries(node.overrides).some(([key, value]) => key.endsWith("surface.strokes") && strokesUseHeads(value));
}
