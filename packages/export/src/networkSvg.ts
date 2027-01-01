// ED30: a vector network or an ordinary path as inline SVG, following the engine's rules
// (benchmarks/native/render/src/surface_path.rs): the closed regions are filled as one shape, a stroke
// layer covers its runs once, edges of closed regions form one joined run, every other edge is a run
// of its own with its own caps, inner/outer alignment applies to closed runs only. Whatever SVG
// cannot repeat is reported, never dropped without a word. A shape (`shapes.1`) is the path of its
// outline; the heads of a stroke are filled marks, in one coat with their line.
import {
  blurDraws,
  collapseGradientToSolid,
  drawingBoxOf,
  drawingScale,
  fitDrawing,
  hasHeads,
  hasOpenRun,
  headGeometry,
  isKnownBlend,
  sampleGradient,
  stretchedNode,
  withShapeOutline,
  type CubicCurve,
  type FillLayer,
  type Gradient,
  type HeadMark,
  type Node,
  type NodeSurface,
  type Rgba,
  type ShadowEffect,
  type StrokeAlign,
  type StrokeLayer,
  type Vec2,
  type VectorNetwork,
  type VectorRegion,
} from "@layouthero/core";
import { boxFollowsAtSomeWidth } from "./boxFollows";
import type { ExportDiagnostic, RasterFillRef } from "./types";

/** Same constants as the engine. */
const JOIN_EPSILON = 1e-3;
const MITER_LIMIT = 4;
const MAX_DASH_PIECES = 20_000;
/** How far a blurred shadow reaches, in parts of its blur: three standard deviations of half the blur. */
const BLUR_REACH = 1.5;

/**
 * The editor blends multiply and screen without regard to how opaque the backdrop is, and draws
 * nothing where there is none; CSS follows the W3C order. The other modes follow that order in the
 * editor too (`lay_fill`), so they come out the same over anything.
 */
export const blendsUnlikeCss = (mode: string): boolean => mode === "multiply" || mode === "screen";

/** Asset an image layer shows, stretched over its box; null for every other layer. */
export function imageLayerAsset(node: Node): string | null {
  return node.kind === "image" && node.asset_ref ? node.asset_ref : null;
}

/**
 * True when the engine draws the node along a path instead of its box: a shape, a curve or a network
 * edge (its `has_path_geometry`). Text keeps its glyphs (and its loss report).
 */
export function isNetworkNode(node: Node): boolean {
  // An image layer paints its picture in its box, whatever path it carries.
  if (node.kind === "text" || imageLayerAsset(node)) return false;
  if (node.shape) return true;
  return (node.surface?.curves?.length ?? 0) > 0 || (node.surface?.network?.edges.length ?? 0) > 0;
}

/** A shape whose box follows its parent, its content or the width of the page: its drawing follows the box too. */
const stretches = (node: Node): boolean => Boolean(node.shape || node.surface?.path_box) && boxFollowsAtSomeWidth(node);

/** The size attributes of the `<svg>` that holds a drawing: px of the box, or all of a box that stretches. */
export function drawingFrame(node: Node): Record<string, string | number> {
  const { width, height } = node.geometry;
  const grid = drawingBoxOf(node.surface);
  if (grid && boxFollowsAtSomeWidth(node)) {
    // The part of the box the grid is fitted to. A browser fits it into the box it has as the editor does.
    const scale = drawingScale(grid, width, height);
    const [across, down] = [grid.width * scale, grid.height * scale];
    return { width: "100%", height: "100%", viewBox: `${num((width - across) / 2)} ${num((height - down) / 2)} ${num(across)} ${num(down)}` };
  }
  return stretches(node) ? { width: "100%", height: "100%", viewBox: `0 0 ${num(width)} ${num(height)}`, preserveAspectRatio: "none" } : { width, height };
}

/** The surface without everything the network SVG draws, so CSS does not paint the box as well. */
export function surfaceWithoutNetwork(surface: NodeSurface): NodeSurface {
  return { ...surface, fills: null, strokes: null, shadows: null, corners: null, curves: null, network: null, path_open: null, drawing_box: null, fill_rule: null, path_box: null };
}

/**
 * Chain a region's edges into one closed loop, exactly like the engine's `region_loop`.
 * `null` when the region is open, an edge is missing, or the edges do not close.
 */
export function regionLoop(network: VectorNetwork, region: VectorRegion): { vertexIds: string[]; points: Vec2[] } | null {
  if (region.open || region.edge_ids.length === 0) return null;
  const remaining: Array<[string, string]> = [];
  for (const id of region.edge_ids) {
    const edge = network.edges.find((item) => item.id === id);
    if (!edge) return null;
    remaining.push([edge.a, edge.b]);
  }
  const [start, second] = remaining.shift()!;
  let current = second;
  const ids = [start];
  while (remaining.length > 0) {
    const index = remaining.findIndex(([a, b]) => a === current || b === current);
    if (index < 0) return null;
    const [a, b] = remaining.splice(index, 1)[0]!;
    ids.push(current);
    current = a === current ? b : a;
  }
  if (current !== start || ids.length < 3) return null;
  const byId = new Map(network.vertices.map((vertex) => [vertex.id, vertex]));
  const points: Vec2[] = [];
  for (const id of ids) {
    const vertex = byId.get(id);
    if (!vertex) return null;
    points.push({ x: vertex.x, y: vertex.y });
  }
  return { vertexIds: ids, points };
}

interface Run {
  d: string;
  /** Closed runs only: the same outline drawn clockwise. */
  clockwise: string;
  /** Same outline without the closing join: the engine cuts a dashed loop open at its first point. */
  cut: string;
  /** Control points, for bounds. */
  points: Vec2[];
  aligned: boolean;
  length: number;
}

const num = (value: number): string => String(Number(value.toFixed(4)));
const at = (p: Vec2): string => `${num(p.x)} ${num(p.y)}`;
const rgb = (c: Rgba): string => `rgb(${c.r},${c.g},${c.b})`;
const near = (a: Vec2, b: Vec2): boolean => Math.abs(a.x - b.x) <= JOIN_EPSILON && Math.abs(a.y - b.y) <= JOIN_EPSILON;

function polyLength(points: readonly Vec2[], closed: boolean): number {
  let sum = 0;
  for (let i = 0; i < (closed ? points.length : points.length - 1); i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    sum += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return sum;
}

/** Twice the area inside a closed outline of points and curves; negative when it runs anticlockwise. */
function turnOf(points: readonly Vec2[], curved: boolean): number {
  const cross = (a: Vec2, b: Vec2) => a.x * b.y - b.x * a.y;
  let sum = 0;
  if (!curved) {
    points.forEach((a, i) => (sum += cross(a, points[(i + 1) % points.length]!)));
    return sum;
  }
  for (let i = 0; i + 3 < points.length; i += 3) {
    const [a, b, c, d] = [points[i]!, points[i + 1]!, points[i + 2]!, points[i + 3]!];
    sum += (6 * cross(a, b) + 3 * cross(a, c) + cross(a, d) + 3 * cross(b, c) + 3 * cross(b, d) + 6 * cross(c, d)) / 10;
  }
  return sum + cross(points[points.length - 1]!, points[0]!);
}

interface Geometry {
  runs: Run[];
  regions: Run[];
  /** Edges with a closed region on both sides. */
  shared: string[];
  /** The edges of the regions that no other region lies along. */
  rim: string[];
}

function geometryOf(surface: NodeSurface): Geometry {
  const runs: Run[] = [];
  const regions: Run[] = [];
  const pathOpen = surface.path_open === true;
  const flush = (run: CubicCurve[]) => {
    if (run.length === 0) return;
    const closed = !pathOpen && near(run[0]!.p0, run[run.length - 1]!.p1);
    const points = [run[0]!.p0, ...run.flatMap((curve) => [curve.c1, curve.c2, curve.p1])];
    const cut = `M${at(run[0]!.p0)}${run.map((c) => `C${at(c.c1)} ${at(c.c2)} ${at(c.p1)}`).join("")}`;
    const d = closed ? `${cut}Z` : cut;
    let clockwise = d;
    if (closed && turnOf(points, true) < 0) {
      const back = [...points].reverse();
      clockwise = `M${at(back[0]!)}${run.map((_, i) => `C${at(back[i * 3 + 1]!)} ${at(back[i * 3 + 2]!)} ${at(back[i * 3 + 3]!)}`).join("")}Z`;
    }
    const out: Run = { d, clockwise, cut, points, aligned: closed, length: polyLength(points, closed) };
    if (closed) regions.push(out);
    runs.push(out);
  };
  let run: CubicCurve[] = [];
  for (const curve of surface.curves ?? []) {
    if (run.length > 0 && !near(run[run.length - 1]!.p1, curve.p0)) {
      flush(run);
      run = [];
    }
    run.push(curve);
  }
  flush(run);

  const network = surface.network;
  const rim = regions.map((region) => region.d);
  if (!network) return { runs, regions, shared: [], rim };
  const byId = new Map(network.vertices.map((vertex) => [vertex.id, vertex]));
  const inLoop = new Set<string>();
  const twice = new Set<string>();
  const loops: Run[] = [];
  for (const region of network.regions) {
    const loop = regionLoop(network, region);
    if (!loop) continue;
    region.edge_ids.forEach((id) => (inLoop.has(id) ? twice : inLoop).add(id));
    const d = `M${loop.points.map(at).join("L")}`;
    const clockwise = turnOf(loop.points, false) < 0 ? `M${[...loop.points].reverse().map(at).join("L")}` : d;
    const out: Run = { d: `${d}Z`, clockwise: `${clockwise}Z`, cut: `${d}L${at(loop.points[0]!)}`, points: loop.points, aligned: !pathOpen, length: polyLength(loop.points, true) };
    regions.push(out);
    loops.push(out);
  }
  const shared: string[] = [];
  for (const edge of network.edges) {
    const a = byId.get(edge.a);
    const b = byId.get(edge.b);
    if (!a || !b) continue;
    const d = `M${at(a)}L${at(b)}`;
    if (twice.has(edge.id)) shared.push(d);
    else if (inLoop.has(edge.id)) rim.push(d);
    if (!inLoop.has(edge.id)) runs.push({ d, clockwise: d, cut: d, points: [a, b], aligned: false, length: Math.hypot(b.x - a.x, b.y - a.y) });
  }
  // Without a shared edge the loops stay whole, so that their corners do too.
  if (shared.length === 0) rim.splice(regions.length - loops.length, rim.length, ...loops.map((loop) => loop.d));
  runs.push(...loops);
  return { runs, regions, shared, rim };
}

/** SVG `stroke-dasharray`, or null where the engine draws a solid line (unusable or far too dense pattern). */
function dashArray(dash: readonly number[], length: number): string | null {
  if (dash.length === 0 || dash.some((value) => !Number.isFinite(value) || value < 0)) return null;
  const pattern = dash.length % 2 === 1 ? [...dash, ...dash] : [...dash];
  const cycle = pattern.reduce((sum, value) => sum + value, 0);
  if (cycle <= 0 || (length / cycle) * (pattern.length / 2) > MAX_DASH_PIECES) return null;
  return pattern.map(num).join(" ");
}

function headMarkup(mark: HeadMark, color: string, spread: number): string {
  const edge = spread > 0 ? ` stroke="${color}" stroke-width="${num(spread * 2)}" stroke-linejoin="round"` : "";
  if (mark.kind === "circle") return `<circle cx="${num(mark.center.x)}" cy="${num(mark.center.y)}" r="${num(mark.radius)}" fill="${color}"${edge}/>`;
  return `<path d="M${mark.points.map(at).join("L")}Z" fill="${color}"${edge}/>`;
}

export interface NetworkSvg {
  /** Markup inside the `<svg>` element, in node-local px. */
  inner: string;
  /** Everything drawn, in node-local px (never smaller than the node box). */
  bounds: { x: number; y: number; width: number; height: number };
  diagnostics: ExportDiagnostic[];
  assetRefs: string[];
}

/**
 * Draw a network or path node. Coordinates are node-local: (0,0) is the top-left corner of the node box.
 * `ink` writes the color of the node paint as this value instead, so that a style sheet can set it.
 */
export function networkSvg(authored: Node, imageUrl: (assetRef: string) => string, rasters?: Record<string, RasterFillRef>, ink?: string, framed = true): NetworkSvg {
  const { width: w, height: h, rotation } = authored.geometry;
  // A drawing on a grid (an icon) is fitted to the box first, as the engine does; a shape is its outline.
  const fitted = fitDrawing(authored.surface, authored.paint, w, h);
  // Points written for another size are drawn times box/path_box (`paint.path-box.1`).
  const node: Node = fitted ? { ...authored, ...fitted } : stretchedNode(withShapeOutline(authored));
  // In a box that stretches, lines keep their width. A file of its own is not stretched.
  // The line of an icon grows with its grid, unless it is said to keep its width.
  const kept = stretches(authored) || (boxFollowsAtSomeWidth(authored) && drawingBoxOf(authored.surface)?.line_fixed === true);
  const unscaled = framed && kept ? ' vector-effect="non-scaling-stroke"' : "";
  const surface = node.surface ?? {};
  // Outlines that cut holes into each other stay one shape; others never do.
  const together = surface.fill_rule === "nonzero";
  const { runs, regions, shared, rim } = geometryOf(surface);
  // One path for all regions: two paths that meet on an edge let the page show through between them.
  // All of them run the same way round, so none cuts a hole into another, unless the surface asks for holes.
  const area = regions.map((region) => (together ? region.d : region.clockwise)).join("");
  const prefix = `lh-net-${node.id.value.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
  const diagnostics: ExportDiagnostic[] = [];
  const assetRefs: string[] = [];
  const defs: string[] = [];
  const noun = (surface.network?.edges.length ?? 0) > 0 ? "network" : "path";
  const body: string[] = [];
  const report = (severity: "warning" | "info", ruleId: string, message: string, suggestion?: string) =>
    diagnostics.push({ ruleId, severity, nodeId: node.id, message, ...(suggestion ? { suggestion } : {}) });

  const visible = (surface.strokes ?? []).filter((s) => s.visible && s.thickness > 0);
  // A painted stroke has the ink of its paint, whatever its color says (`paint.strokes.2`).
  const broken = (s: StrokeLayer) => s.paint?.kind === "image" && s.paint.status === "broken";
  for (const s of visible.filter(broken)) {
    report("warning", "SURFACE_FILL_IMAGE_BROKEN", `The image of stroke ${s.id} on ${node.id.value} points to a broken asset, so the stroke is left out of the export.`, "Repair or replace the image in Design, then export again.");
  }
  const strokes = visible.filter((s) => (s.paint ? !broken(s) : s.color.a > 0));
  const shadows = (surface.shadows ?? []).filter((s) => s.visible && s.color.a > 0);
  if (strokes.some(hasHeads) && hasOpenRun(surface) && boxFollowsAtSomeWidth(node)) {
    report("warning", "SURFACE_NETWORK_HEAD_SIZE", `The line ${node.id.value} has heads and a size that changes; it is exported for the ${num(w)}x${num(h)} box.`, "Give the line a fixed size.");
  }

  // Bounds first: masks need a user-space box that holds everything they may cover.
  const points = runs.flatMap((run) => run.points);
  const reach = Math.max(0, ...strokes.map((s) => s.thickness)) * MITER_LIMIT;
  const shadowReach = Math.max(0, ...shadows.map((s) => Math.hypot(s.offset_x, s.offset_y) + Math.max(0, s.spread) * (1 + 2 * MITER_LIMIT) + Math.max(0, s.blur) * BLUR_REACH));
  const grow = reach + shadowReach;
  const x0 = Math.floor(Math.min(0, ...points.map((p) => p.x - grow)));
  const y0 = Math.floor(Math.min(0, ...points.map((p) => p.y - grow)));
  const bounds = {
    x: x0,
    y: y0,
    width: Math.ceil(Math.max(w, ...points.map((p) => p.x + grow))) - x0,
    height: Math.ceil(Math.max(h, ...points.map((p) => p.y + grow))) - y0,
  };
  const maskBox = `maskUnits="userSpaceOnUse" x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}"`;
  const maskBase = `<rect x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}" fill="#fff"/>`;

  const used = new Set<string>();
  const define = (id: string, markup: string): string => {
    if (!used.has(id)) defs.push(markup);
    used.add(id);
    return `url(#${id})`;
  };
  const clipTo = (index: number) =>
    define(`${prefix}-clip-${index}`, `<clipPath id="${prefix}-clip-${index}"><path d="${regions[index]!.d}"/></clipPath>`);
  const maskOut = (index: number) =>
    define(`${prefix}-out-${index}`, `<mask id="${prefix}-out-${index}" ${maskBox}>${maskBase}<path d="${regions[index]!.d}" fill="#000"/></mask>`);
  const clipToArea = () => define(`${prefix}-clip`, `<clipPath id="${prefix}-clip"><path d="${area}"/></clipPath>`);
  const maskOutArea = () => define(`${prefix}-out`, `<mask id="${prefix}-out" ${maskBox}>${maskBase}<path d="${area}" fill="#000"/></mask>`);
  const group = (alpha: number, content: string): string => (alpha >= 255 ? content : `<g opacity="${num(alpha / 255)}">${content}</g>`);

  /**
   * One stroke layer in an opaque colour: overlapping runs merge, the caller applies the alpha once.
   * `whole` leaves an outer stroke uncut, for a place where the inside of the shape is covered anyway.
   */
  const strokeMarkup = (stroke: StrokeLayer, thickness: number, color: string, whole = false, only: readonly Run[] = runs, aligned?: true): string => {
    const styled = (d: string, width: number, dash: string | null, extra = "") =>
      `<path d="${d}" fill="none" stroke="${color}" stroke-width="${num(width)}" stroke-linecap="${stroke.cap}" stroke-linejoin="${stroke.join}" stroke-miterlimit="${MITER_LIMIT}"${dash ? ` stroke-dasharray="${dash}"` : ""}${unscaled}${extra}/>`;
    // A stroke with heads runs along a path that stops inside each of them.
    const headed = hasHeads(stroke) ? headGeometry(surface, stroke.thickness, stroke.start_head, stroke.end_head) : null;
    const line = headed ? geometryOf({ ...surface, ...headed.surface }) : { runs, regions, shared };
    // A part of the shape is asked for by itself: its closed runs have no heads, its open runs are the shortened ones.
    const closedOnly = only !== runs && only.every((run) => regions.includes(run));
    const drawnRuns = !headed || closedOnly ? only : only === runs ? line.runs : line.runs.filter((run) => !line.regions.includes(run));
    const centered = new Map<string, string[]>();
    let out = "";
    let oneSided = false;
    for (const run of drawnRuns) {
      if (run.length === 0 && stroke.cap !== "round") continue; // the engine draws no dot for butt/square caps
      const dash = dashArray(stroke.dash, run.length);
      const d = dash ? run.cut : run.d;
      const align: StrokeAlign = (aligned ?? run.aligned) ? stroke.align : "center";
      if (align === "center") {
        centered.set(dash ?? "", [...(centered.get(dash ?? "") ?? []), d]);
        continue;
      }
      const index = (drawnRuns === only ? regions : line.regions).indexOf(run);
      oneSided ||= !dash;
      const inner = () => (together ? clipToArea() : clipTo(index));
      const outer = () => (together ? maskOutArea() : maskOut(index));
      out += styled(d, thickness * 2, dash, align === "inner" ? ` clip-path="${inner()}"` : whole ? "" : ` mask="${outer()}"`);
    }
    // Two one-sided strokes meet on a shared edge; without this line anti-aliasing leaves a pale seam.
    if (oneSided && line.shared.length > 0) out += styled(line.shared.join(""), Math.min(2, thickness * 2), null);
    for (const [dash, list] of centered) out += styled(list.join(""), thickness, dash || null);
    // Heads keep the size of their stroke; the spread of a shadow grows their edge.
    const spread = (thickness - stroke.thickness) / 2;
    for (const mark of (closedOnly ? undefined : headed?.marks) ?? []) out += headMarkup(mark, color, spread);
    return out;
  };

  /** A linear or radial gradient definition; the engine samples them in normalised box space, so `transform` is exact. */
  const gradientRef = (id: string, gradient: Extract<Gradient, { kind: "linear" | "radial" }>, transform: string): string => {
    const stops = [...gradient.stops]
      .sort((a, b) => a.offset - b.offset)
      .map((s) => `<stop offset="${num(s.offset)}" stop-color="${rgb(s.color)}"${s.color.a < 255 ? ` stop-opacity="${num(s.color.a / 255)}"` : ""}/>`)
      .join("");
    const space = `id="${id}" gradientUnits="userSpaceOnUse" gradientTransform="${transform}"`;
    return define(
      id,
      gradient.kind === "linear"
        ? `<linearGradient ${space} x1="${num(gradient.x0)}" y1="${num(gradient.y0)}" x2="${num(gradient.x1)}" y2="${num(gradient.y1)}">${stops}</linearGradient>`
        : `<radialGradient ${space} cx="${num(gradient.cx)}" cy="${num(gradient.cy)}" r="${num(gradient.r)}">${stops}</radialGradient>`,
    );
  };

  // ---- fills: the node paint first, then the fill layers bottom to top ----
  interface Layer {
    draw: () => string;
    opaque: boolean;
    blend: string;
  }
  const layers: Layer[] = [];
  let boxDependent = false;
  const solid = (color: Rgba, opacity: number, blend: string, own?: string): Layer => {
    const alpha = Math.min(1, (color.a / 255) * opacity);
    return {
      opaque: alpha >= 1,
      blend,
      // A value from a style sheet brings its own transparency.
      draw: () => `<path d="${area}" fill="${own ?? rgb(color)}"${!own && alpha < 1 ? ` fill-opacity="${num(alpha)}"` : ""}/>`,
    };
  };
  const image = (href: string, opacity: number, aspect: string, blend: string): Layer => ({
    opaque: false,
    blend,
    draw: () =>
      `<image href="${href}" x="0" y="0" width="${num(w)}" height="${num(h)}" preserveAspectRatio="${aspect}"${opacity < 1 ? ` opacity="${num(opacity)}"` : ""} clip-path="${clipToArea()}"/>`,
  });
  const layerOf = (fill: FillLayer): Layer | null => {
    const paint = fill.paint;
    if (paint.kind === "solid") return solid(paint.color, fill.opacity, fill.blend);
    if (paint.kind === "image") {
      if (paint.status === "broken") {
        report("warning", "SURFACE_FILL_IMAGE_BROKEN", `Image fill ${fill.id} on ${node.id.value} points to a broken asset (${paint.asset_ref}) and is left out of the export.`, "Repair or replace the image in Design, then export again.");
        return null;
      }
      assetRefs.push(paint.asset_ref);
      boxDependent = true;
      const mode = paint.scale_mode ?? "fill";
      if (mode === "crop" || mode === "tile") {
        report("warning", "SURFACE_NETWORK_IMAGE_SCALE", `Image fill ${fill.id} on ${noun} ${node.id.value} uses the scale mode "${mode}", which needs the natural image size; it is exported covering the box instead.`, "Use the Fill or Fit scale mode.");
      }
      return image(imageUrl(paint.asset_ref), fill.opacity, mode === "fit" ? "xMidYMid meet" : "xMidYMid slice", fill.blend);
    }
    const gradient = paint.gradient;
    boxDependent = true;
    if (gradient.kind === "angular") {
      const raster = rasters?.[`${node.id.value}:${fill.id}`];
      if (raster) return image(raster.path, 1, "none", fill.blend); // the PNG already carries the fill opacity
      report("warning", "SURFACE_NETWORK_ANGULAR", `Angular gradient ${fill.id} on ${noun} ${node.id.value} has no SVG counterpart; it is exported as its first stop color.`, "Use a linear or radial gradient, or export the object as an image.");
      return solid(collapseGradientToSolid(gradient).color, fill.opacity, fill.blend);
    }
    const stops = [...gradient.stops].sort((a, b) => a.offset - b.offset);
    const flat = gradient.kind === "linear" ? gradient.x0 === gradient.x1 && gradient.y0 === gradient.y1 : gradient.r <= 0;
    if (stops.length < 2 || flat) return solid(sampleGradient(gradient, 0, 0), fill.opacity, fill.blend);
    const id = `${prefix}-fill-${fill.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
    const ref = gradientRef(id, gradient, `scale(${num(w || 1)} ${num(h || 1)})`);
    return {
      opaque: fill.opacity >= 1 && stops.every((s) => s.color.a === 255),
      blend: fill.blend,
      draw: () => `<path d="${area}" fill="${ref}"${fill.opacity < 1 ? ` fill-opacity="${num(fill.opacity)}"` : ""}/>`,
    };
  };

  if (regions.length > 0) {
    const paint = node.paint;
    if (paint.kind === "solid" && paint.a > 0) layers.push(solid(paint, 1, "normal", ink));
    for (const fill of surface.fills ?? []) {
      if (!fill.visible || fill.opacity <= 0) continue;
      if (fill.blend !== "normal" && !isKnownBlend(fill.blend)) {
        report("warning", "SURFACE_BLEND_UNKNOWN", `Unknown blend mode "${fill.blend}" (fill ${fill.id} on ${node.id.value}); the layer is left out of the export as in the editor.`);
        continue;
      }
      // With nothing below, multiply and screen draw nothing on the canvas; the newer modes draw their own color.
      if (blendsUnlikeCss(fill.blend) && layers.length === 0) {
        report("info", "SURFACE_NETWORK_BLEND_EMPTY", `Fill ${fill.id} on ${node.id.value} blends with a layer below it, but there is none; it is left out of the export as in the editor.`);
        continue;
      }
      const below = layers.some((layer) => layer.opaque);
      const layer = layerOf(fill);
      if (!layer) continue;
      if (!below && blendsUnlikeCss(layer.blend)) {
        report("warning", "SURFACE_FILL_BLEND_ALPHA", `Fill ${fill.id} on ${node.id.value} uses blend "${fill.blend}" without an opaque color or layer below it; SVG draws it differently from the editor there.`, "Put an opaque color or fill under it.");
      }
      layers.push(layer);
    }
    if (boxDependent && rotation !== 0) {
      report("warning", "SURFACE_NETWORK_FILL_ROTATED", `${noun === "network" ? "Network" : "Path"} ${node.id.value} is rotated and has a gradient or image fill. The editor keeps the fill upright; the export rotates it with the shape.`, "Set the rotation to 0, or use a solid fill.");
    }
    if (boxDependent && boxFollowsAtSomeWidth(node)) {
      report("warning", "SURFACE_NETWORK_FILL_SIZE", `${noun === "network" ? "Network" : "Path"} ${node.id.value} has a size that changes; its gradient or image fill is exported for the ${num(w)}x${num(h)} box.`, "Give the object a fixed size.");
    }
  }

  // ---- shadows: the fills and strokes as one shape, in one color ----
  const filled = layers.length > 0;
  /** The inside of the shape, narrowed by `by` along its edge. */
  const narrowed = (by: number, color: string): string => {
    const inside = `<path d="${area}" fill="${color}"/>`;
    if (by <= 0) return inside;
    const id = `${prefix}-less-${num(by).replace(".", "_")}`;
    const less = define(id, `<mask id="${id}" ${maskBox}>${maskBase}<path d="${rim.join("")}" fill="none" stroke="#000" stroke-width="${num(by * 2)}" stroke-linecap="round" stroke-linejoin="round"/></mask>`);
    return `<g mask="${less}">${inside}</g>`;
  };
  /** The silhouette of the shape, wider by `spread` or narrower when that is negative, as the engine takes it. */
  const silhouette = (spread: number, color: string): string => {
    if (!filled || spread >= 0) {
      const edge = spread > 0 ? ` stroke="${color}" stroke-width="${num(spread * 2)}" stroke-linejoin="round"` : "";
      const lines = strokes.map((stroke) => {
        const thickness = stroke.thickness + 2 * spread;
        // An inner or outer stroke is clipped by its own region, which moves with the shadow.
        return thickness > 0 ? strokeMarkup(stroke, thickness, color, filled) : "";
      });
      return `${filled ? `<path d="${area}" fill="${color}"${edge}/>` : ""}${lines.join("")}`;
    }
    // Narrower: a fill and the lines around it are one shape, which gives way at its outer edge.
    const beyond = (s: StrokeLayer) => (surface.path_open === true || s.align === "center" ? s.thickness / 2 : s.align === "outer" ? s.thickness : 0);
    const widest = strokes.filter((s) => s.dash.length === 0).reduce<StrokeLayer | null>((best, s) => (beyond(s) > (best ? beyond(best) : 0) ? s : best), null);
    const edge = (widest ? beyond(widest) : 0) + spread;
    let out = narrowed(-edge, color);
    const closed = runs.filter((run) => regions.includes(run));
    const open = runs.filter((run) => !regions.includes(run));
    if (widest && edge > 0) out += strokeMarkup({ ...widest, align: "center" }, edge * 2, color, true, closed);
    for (const stroke of strokes) {
      const thickness = stroke.thickness + 2 * spread;
      if (thickness > 0) out += strokeMarkup(stroke, thickness, color, true, open);
      if (stroke.dash.length === 0 || beyond(stroke) <= 0) continue;
      // Along a dash the fill gives way by that much less, or the dash still stands out.
      const rest = beyond(stroke) + spread;
      const under = strokeMarkup({ ...stroke, align: "inner" }, -spread, color, true, closed, true);
      if (rest >= 0) out += under;
      else {
        const by = num(-rest).replace(".", "_");
        narrowed(-rest, color); // defines the mask
        out += `<g mask="url(#${prefix}-less-${by})">${under}</g>`;
      }
      if (rest > 0) out += strokeMarkup({ ...stroke, align: "outer" }, rest, color, true, closed, true);
    }
    return out;
  };
  const angle = (rotation * Math.PI) / 180;
  /** The silhouette where the shadow has it, blurred as CSS does it: a Gaussian of half the blur. */
  const cast = (shadow: ShadowEffect, spread: number, color: string): string => {
    const shape = silhouette(spread, color);
    if (!shape) return "";
    // The offset follows the page axes, so undo the node rotation.
    const dx = shadow.offset_x * Math.cos(angle) + shadow.offset_y * Math.sin(angle);
    const dy = -shadow.offset_x * Math.sin(angle) + shadow.offset_y * Math.cos(angle);
    const moved = `<g transform="translate(${num(dx)} ${num(dy)})">${shape}</g>`;
    if (shadow.blur <= 0) return moved;
    const id = `${prefix}-soft-${num(shadow.blur).replace(".", "_")}`;
    const soft = define(id, `<filter id="${id}" filterUnits="userSpaceOnUse" x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${num(shadow.blur / 2)}"/></filter>`);
    return `<g filter="${soft}">${moved}</g>`;
  };
  // Drop shadows lie under everything, never under the node's own fill.
  for (const shadow of shadows) {
    if (shadow.kind !== "outer") continue;
    let content = cast(shadow, shadow.spread, rgb(shadow.color));
    if (!content) continue;
    // Under an opaque fill the shadow needs no cut, and without one no light line is left between them.
    if (filled && !layers.some((layer) => layer.opaque)) {
      const own = define(
        `${prefix}-own`,
        `<mask id="${prefix}-own" ${maskBox}>${maskBase}<path d="${area}" fill="#000"/></mask>`,
      );
      content = `<g mask="${own}">${content}</g>`;
    }
    body.push(group(shadow.color.a, content));
  }

  // The `stroke` value of a layer and the opacity its group takes. A paint spans the box grown by
  // the part of the stroke outside it, as in the editor.
  const inkOf = (stroke: StrokeLayer): { value: string; alpha: number } => {
    const paint = stroke.paint;
    if (!paint) return { value: rgb(stroke.color), alpha: stroke.color.a };
    const out = stroke.align === "outer" ? stroke.thickness : stroke.align === "center" ? stroke.thickness / 2 : 0;
    const [ax, ay, aw, ah] = [-out, -out, w + 2 * out, h + 2 * out];
    const id = `${prefix}-stroke-${stroke.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
    if (paint.kind === "image") {
      assetRefs.push(paint.asset_ref);
      const mode = paint.scale_mode ?? "fill";
      if (mode === "crop" || mode === "tile") {
        report("warning", "SURFACE_NETWORK_IMAGE_SCALE", `The image of stroke ${stroke.id} on ${noun} ${node.id.value} uses the scale mode "${mode}", which needs the natural image size; it is exported covering the box instead.`, "Use the Fill or Fit scale mode.");
      }
      const picture = `<image href="${imageUrl(paint.asset_ref)}" x="0" y="0" width="${num(aw)}" height="${num(ah)}" preserveAspectRatio="${mode === "fit" ? "xMidYMid meet" : "xMidYMid slice"}"/>`;
      return { value: define(id, `<pattern id="${id}" patternUnits="userSpaceOnUse" x="${num(ax)}" y="${num(ay)}" width="${num(aw)}" height="${num(ah)}">${picture}</pattern>`), alpha: 255 };
    }
    const gradient = paint.gradient;
    if (gradient.kind === "angular") {
      report("warning", "SURFACE_NETWORK_ANGULAR", `The angular gradient of stroke ${stroke.id} on ${noun} ${node.id.value} has no SVG counterpart; it is exported as its first stop color.`, "Use a linear or radial gradient, or export the object as an image.");
      const color = collapseGradientToSolid(gradient).color;
      return { value: rgb(color), alpha: color.a };
    }
    const flat = gradient.kind === "linear" ? gradient.x0 === gradient.x1 && gradient.y0 === gradient.y1 : gradient.r <= 0;
    if (gradient.stops.length < 2 || flat) {
      const color = sampleGradient(gradient, 0, 0);
      return { value: rgb(color), alpha: color.a };
    }
    return { value: gradientRef(id, gradient, `translate(${num(ax)} ${num(ay)}) scale(${num(aw || 1)} ${num(ah || 1)})`), alpha: 255 };
  };

  // An outer stroke lies under an opaque fill, uncut: cut along the same edge as the fill, it would let
  // the page show through between the two. Only for one shape, where nothing else is covered by it.
  const under: StrokeLayer[] = [];
  if (regions.length === 1 && runs.length === 1 && layers.some((layer) => layer.opaque)) {
    while (strokes[under.length]?.align === "outer") under.push(strokes[under.length]!);
  }
  const inked = (stroke: StrokeLayer, whole: boolean) => {
    const ink = inkOf(stroke);
    return group(ink.alpha, strokeMarkup(stroke, stroke.thickness, ink.value, whole));
  };
  const inks: string[] = [];
  for (const stroke of under) inks.push(inked(stroke, true));

  const blends = layers.some((layer) => layer.blend !== "normal");
  const content = layers.map((layer) => (layer.blend === "normal" ? layer.draw() : `<g style="mix-blend-mode:${layer.blend}">${layer.draw()}</g>`)).join("");
  if (content) inks.push(blends ? `<g style="isolation:isolate">${content}</g>` : content);
  for (const stroke of strokes.slice(under.length)) {
    // The line of an icon has the color of the node paint.
    const own = stroke.id === "icon-line" ? ink : undefined;
    inks.push(own ? group(255, strokeMarkup(stroke, stroke.thickness, own)) : inked(stroke, false));
  }

  // An inner shadow is what the silhouette, moved and narrowed, leaves free of the ink, whose see-through part stays.
  let drawn = inks.join("");
  const solidInk =
    (!filled || layers.some((layer) => layer.opaque)) && strokes.every((s) => (s.paint ? s.paint.kind === "gradient" && s.paint.gradient.stops.every((stop) => stop.color.a === 255) : s.color.a === 255));
  const everywhere = (color: string, extra = "") => `<rect x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}" fill="${color}"${extra}/>`;
  shadows.filter((shadow) => shadow.kind === "inner" && drawn).forEach((shadow, index) => {
    const id = `${prefix}-in-${index}`;
    const color = rgb(shadow.color);
    const part = num(shadow.color.a / 255);
    const opacity = shadow.color.a < 255 ? ` opacity="${part}"` : "";
    if (solidInk) {
      const free = define(id, `<mask id="${id}" ${maskBox}>${silhouette(0, "#fff")}${cast(shadow, -shadow.spread, "#000")}</mask>`);
      drawn += everywhere(color, `${opacity} mask="${free}"`);
      return;
    }
    // Ink one can see through gives up what the shadow takes, and the two add up to what it was.
    const ink = define(`${id}-ink`, `<mask id="${id}-ink" ${maskBox} style="mask-type:alpha">${drawn}</mask>`);
    const free = define(id, `<mask id="${id}" ${maskBox}>${maskBase}${cast(shadow, -shadow.spread, "#000")}</mask>`);
    const left = define(`${id}-left`, `<mask id="${id}-left" ${maskBox}>${maskBase}<g${opacity}>${everywhere("#000")}${cast(shadow, -shadow.spread, "#fff")}</g></mask>`);
    drawn = `<g style="isolation:isolate"><g mask="${left}">${drawn}</g><g style="mix-blend-mode:plus-lighter" mask="${ink}">${everywhere(color, `${opacity} mask="${free}"`)}</g></g>`;
  });
  if (drawn) body.push(drawn);

  return { inner: `${defs.length > 0 ? `<defs>${defs.join("")}</defs>` : ""}${body.join("")}`, bounds, diagnostics, assetRefs };
}

/** A stand-alone `.svg` file of one network or path node, with everything it leaves out reported. */
export function networkSvgFile(node: Node, imageUrl: (assetRef: string) => string): { content: string; diagnostics: ExportDiagnostic[] } {
  const { inner, bounds, diagnostics, assetRefs } = networkSvg(node, imageUrl, undefined, undefined, false);
  const { width, height, rotation } = node.geometry;
  const warn = (ruleId: string, message: string) => diagnostics.push({ ruleId, severity: "warning", nodeId: node.id, message });
  for (const ref of new Set(assetRefs)) warn("ASSET_NOT_EMBEDDED", `Asset ${ref} is referenced but not embedded in this export.`);
  const surface = node.surface ?? {};
  const lost = [
    [surface.blur, ...(surface.more_blur ?? [])].some((blur) => blur && blurDraws(blur)) ? "blur" : null,
    surface.blend && surface.blend.mode !== "normal" ? "layer blend mode" : null,
    surface.mask ? "mask" : null,
    surface.boolean ? "boolean operation" : null,
    surface.image_adjust ? "image adjustments" : null,
    node.children.length > 0 ? "child layers" : null,
  ].filter((item) => item !== null);
  if (lost.length > 0) warn("SVG_FILE_NOT_EXPORTED", `Not part of the SVG file of ${node.id.value}: ${lost.join(", ")}.`);

  let box = bounds;
  let content = inner;
  if (rotation !== 0) {
    const angle = (rotation * Math.PI) / 180;
    const corners = [
      [box.x, box.y],
      [box.x + box.width, box.y],
      [box.x, box.y + box.height],
      [box.x + box.width, box.y + box.height],
    ].map(([x, y]) => {
      const dx = x! - width / 2;
      const dy = y! - height / 2;
      return { x: width / 2 + dx * Math.cos(angle) - dy * Math.sin(angle), y: height / 2 + dx * Math.sin(angle) + dy * Math.cos(angle) };
    });
    const x = Math.floor(Math.min(...corners.map((c) => c.x)));
    const y = Math.floor(Math.min(...corners.map((c) => c.y)));
    box = { x, y, width: Math.ceil(Math.max(...corners.map((c) => c.x))) - x, height: Math.ceil(Math.max(...corners.map((c) => c.y))) - y };
    content = `<g transform="rotate(${num(rotation)} ${num(width / 2)} ${num(height / 2)})">${inner}</g>`;
  }
  return {
    content: `<svg xmlns="http://www.w3.org/2000/svg" width="${box.width}" height="${box.height}" viewBox="${box.x} ${box.y} ${box.width} ${box.height}">${content}</svg>\n`,
    diagnostics,
  };
}

/** The shape of a network or path node, everything that has ink in it, as an SVG to be used as a mask over `bounds`. */
export function networkMask(node: Node): { url: string; bounds: NetworkSvg["bounds"] } {
  const { fills: _fills, shadows: _shadows, ...surface } = node.surface ?? {};
  const white = { r: 255, g: 255, b: 255, a: 255 };
  const shape: Node = {
    ...node,
    paint: { kind: "solid", ...white },
    surface: { ...surface, strokes: (surface.strokes ?? []).map(({ paint: _paint, ...stroke }) => ({ ...stroke, color: white })) },
  };
  const { inner, bounds } = networkSvg(shape, () => "");
  const file = `<svg xmlns="http://www.w3.org/2000/svg" width="${bounds.width}" height="${bounds.height}" viewBox="${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}">${inner}</svg>`;
  const written = encodeURIComponent(file).replace(/['()]/g, (sign) => `%${sign.charCodeAt(0).toString(16)}`);
  return { url: `url("data:image/svg+xml,${written}")`, bounds };
}
