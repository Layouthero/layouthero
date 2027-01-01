// A simple SVG as editable layers: a frame of the drawing's size with groups, rectangles, ellipses and paths.
// Only what the document model draws the same way is taken over. Anything else (text, gradients, masks, holes …)
// refuses the whole file with a reason, so that it stays one picture instead of losing a part without a word.
// Input is SVG text that has passed `sanitizeSvg`; nothing here loads, runs or evaluates anything.
import { createId, MAX_COORDINATE, type Id, type Node, type Paint } from "./index";
import type { CubicCurve, NodeSurface, Rgba, StrokeCap, StrokeJoin, StrokeLayer, Vec2 } from "./surface";
import { svgLength, svgSize } from "./svgSize";

/** Why a file stays a picture. */
export type SvgPictureReason = "text" | "picture" | "styles" | "paint" | "effects" | "holes" | "stroke" | "motion" | "many" | "empty" | "other";

export type SvgLayers =
  /** `nodes`: the frame first, every parent before its children. */
  | { ok: true; nodes: Node[]; shapes: number }
  | { ok: false; reason: SvgPictureReason; detail: string };

export interface SvgLayerNames {
  root: string;
  group: string;
  rect: string;
  ellipse: string;
  path: string;
}

export const MAX_SVG_SHAPES = 500;
const MAX_CURVES = 20_000;

class Refused extends Error {
  readonly reason: SvgPictureReason;
  constructor(reason: SvgPictureReason, detail: string) {
    super(detail);
    this.reason = reason;
  }
}

// ---- markup ----

interface Element {
  name: string;
  attributes: Map<string, string>;
  children: Element[];
  text: string;
}

const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<![^>]*>|<\/\s*([^\s>]+)\s*>|<([^\s/>]+)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+)/g;
const ATTRIBUTE = /([^\s=/"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

const decode = (text: string): string =>
  text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (whole, hex, dec, name) => {
    if (name) return ENTITIES[name as string] ?? whole;
    const code = hex ? parseInt(hex as string, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });

function parse(svg: string): Element {
  const top: Element = { name: "", attributes: new Map(), children: [], text: "" };
  const open = [top];
  let end = 0;
  for (const match of svg.matchAll(TOKEN)) {
    if (match.index !== end) break;
    end += match[0].length;
    const current = open[open.length - 1]!;
    const [, cdata, closing, name, rest, text] = match;
    if (cdata !== undefined || text !== undefined) current.text += cdata ?? decode(text!);
    else if (closing !== undefined) {
      if (open.length < 2 || current.name !== closing) throw new Refused("other", `unexpected </${closing}>`);
      open.pop();
    } else if (name !== undefined) {
      const element: Element = { name, attributes: new Map(), children: [], text: "" };
      for (const [, key, double, single] of rest!.matchAll(ATTRIBUTE)) element.attributes.set(key!, decode(double ?? single ?? ""));
      current.children.push(element);
      if (!rest!.trimEnd().endsWith("/")) open.push(element);
    }
  }
  const roots = top.children;
  if (end !== svg.length || open.length !== 1 || roots.length !== 1 || roots[0]!.name !== "svg") throw new Refused("other", "the markup is not one <svg> element");
  return roots[0]!;
}

// ---- geometry ----

/** a c e / b d f, as in SVG. */
type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m: Matrix, p: Vec2): Vec2 => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });

const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;

/** Numbers in a list separated by spaces and commas; null when something else is in it. */
function numbers(text: string): number[] | null {
  const out: number[] = [];
  let at = 0;
  while (at < text.length) {
    if (/[\s,]/.test(text[at]!)) {
      at += 1;
      continue;
    }
    NUMBER.lastIndex = at;
    const match = NUMBER.exec(text);
    if (!match) return null;
    out.push(Number(match[0]));
    at = NUMBER.lastIndex;
  }
  return out;
}

function transformOf(text: string): Matrix {
  let out = IDENTITY;
  const rest = text.replace(/([a-zA-Z]+)\s*\(([^)]*)\)[\s,]*/g, (_whole, name: string, list: string) => {
    const v = numbers(list);
    const turn = (degrees: number): Matrix => {
      const t = (degrees * Math.PI) / 180;
      return [Math.cos(t), Math.sin(t), -Math.sin(t), Math.cos(t), 0, 0];
    };
    let step: Matrix | null = null;
    if (v && name === "matrix" && v.length === 6) step = v as unknown as Matrix;
    else if (v && name === "translate" && (v.length === 1 || v.length === 2)) step = [1, 0, 0, 1, v[0]!, v[1] ?? 0];
    else if (v && name === "scale" && (v.length === 1 || v.length === 2)) step = [v[0]!, 0, 0, v[1] ?? v[0]!, 0, 0];
    else if (v && name === "rotate" && v.length === 1) step = turn(v[0]!);
    else if (v && name === "rotate" && v.length === 3) step = times(times([1, 0, 0, 1, v[1]!, v[2]!], turn(v[0]!)), [1, 0, 0, 1, -v[1]!, -v[2]!]);
    else if (v && name === "skewX" && v.length === 1) step = [1, 0, Math.tan((v[0]! * Math.PI) / 180), 1, 0, 0];
    else if (v && name === "skewY" && v.length === 1) step = [1, Math.tan((v[0]! * Math.PI) / 180), 0, 1, 0, 0];
    if (!step) throw new Refused("other", `transform "${name}"`);
    out = times(out, step);
    return "";
  });
  if (rest.trim() !== "" && rest.trim() !== "none") throw new Refused("other", "a transform that cannot be read");
  return out;
}

type Curve = Omit<CubicCurve, "id">;
interface Subpath {
  curves: Curve[];
  closed: boolean;
}

const line = (from: Vec2, to: Vec2): Curve => ({
  p0: from,
  c1: { x: from.x + (to.x - from.x) / 3, y: from.y + (to.y - from.y) / 3 },
  c2: { x: from.x + ((to.x - from.x) * 2) / 3, y: from.y + ((to.y - from.y) * 2) / 3 },
  p1: to,
});
// Relative steps add up with float error: a side drawn back to the start ends a hair beside it.
const same = (a: Vec2, b: Vec2): boolean => Math.abs(a.x - b.x) <= 1e-9 && Math.abs(a.y - b.y) <= 1e-9;

/** An elliptical arc as cubic curves (SVG 2, appendix B.2.4). */
function arc(from: Vec2, rxIn: number, ryIn: number, degrees: number, large: boolean, sweep: boolean, to: Vec2): Curve[] {
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (same(from, to)) return [];
  if (rx === 0 || ry === 0) return [line(from, to)];
  const phi = (degrees * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (from.x - to.x) / 2;
  const dy = (from.y - to.y) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  const over = (x1 / rx) ** 2 + (y1 / ry) ** 2;
  if (over > 1) {
    rx *= Math.sqrt(over);
    ry *= Math.sqrt(over);
  }
  const den = (rx * y1) ** 2 + (ry * x1) ** 2;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, ((rx * ry) ** 2 - den) / den));
  const cx1 = (k * rx * y1) / ry;
  const cy1 = (-k * ry * x1) / rx;
  const start = Math.atan2((y1 - cy1) / ry, (x1 - cx1) / rx);
  let turn = Math.atan2((-y1 - cy1) / ry, (-x1 - cx1) / rx) - start;
  if (sweep && turn < 0) turn += 2 * Math.PI;
  if (!sweep && turn > 0) turn -= 2 * Math.PI;
  const place: Matrix = [cos * rx, sin * rx, -sin * ry, cos * ry, cos * cx1 - sin * cy1 + (from.x + to.x) / 2, sin * cx1 + cos * cy1 + (from.y + to.y) / 2];
  const steps = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-9));
  const step = turn / steps;
  const reach = (4 / 3) * Math.tan(step / 4);
  const out: Curve[] = [];
  let p0 = from;
  for (let i = 0; i < steps; i += 1) {
    const a = start + i * step;
    const b = a + step;
    const p1 = i === steps - 1 ? to : apply(place, { x: Math.cos(b), y: Math.sin(b) });
    out.push({
      p0,
      c1: apply(place, { x: Math.cos(a) - reach * Math.sin(a), y: Math.sin(a) + reach * Math.cos(a) }),
      c2: apply(place, { x: Math.cos(b) + reach * Math.sin(b), y: Math.sin(b) - reach * Math.cos(b) }),
      p1,
    });
    p0 = p1;
  }
  return out;
}

const ARGUMENTS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

function pathOf(d: string): Subpath[] {
  const out: Subpath[] = [];
  let current: Subpath = { curves: [], closed: false };
  let start: Vec2 = { x: 0, y: 0 };
  let at: Vec2 = start;
  let cubic: Vec2 | null = null;
  let quadratic: Vec2 | null = null;
  let index = 0;
  const broken = () => new Refused("other", "path data that cannot be read");
  const skip = () => {
    while (index < d.length && /[\s,]/.test(d[index]!)) index += 1;
  };
  const read = (flag: boolean): number => {
    skip();
    if (flag) {
      const value = d[index];
      if (value !== "0" && value !== "1") throw broken();
      index += 1;
      return Number(value);
    }
    NUMBER.lastIndex = index;
    const match = NUMBER.exec(d);
    if (!match) throw broken();
    index = NUMBER.lastIndex;
    return Number(match[0]);
  };
  const flush = () => {
    if (current.curves.length > 0) out.push(current);
    current = { curves: [], closed: false };
  };
  let letter = "";
  let begun = false;
  for (skip(); index < d.length; skip()) {
    const next = d[index]!;
    if (/[a-zA-Z]/.test(next)) {
      letter = next;
      index += 1;
    } else if (letter === "" || letter.toUpperCase() === "Z") throw broken();
    else if (letter === "M") letter = "L";
    else if (letter === "m") letter = "l";
    const kind = letter.toUpperCase();
    const count = ARGUMENTS[kind];
    if (count === undefined || (!begun && kind !== "M")) throw broken();
    begun = true;
    const v = Array.from({ length: count }, (_, i) => read(kind === "A" && (i === 3 || i === 4)));
    const relative = letter !== kind;
    const point = (i: number): Vec2 => (relative ? { x: at.x + v[i]!, y: at.y + v[i + 1]! } : { x: v[i]!, y: v[i + 1]! });
    const add = (curve: Curve) => {
      current.curves.push(curve);
      at = curve.p1;
    };
    const quad = (control: Vec2, to: Vec2) => {
      const from = at;
      add({
        p0: from,
        c1: { x: from.x + ((control.x - from.x) * 2) / 3, y: from.y + ((control.y - from.y) * 2) / 3 },
        c2: { x: to.x + ((control.x - to.x) * 2) / 3, y: to.y + ((control.y - to.y) * 2) / 3 },
        p1: to,
      });
      quadratic = control;
    };
    const mirrored = (control: Vec2 | null): Vec2 => (control ? { x: 2 * at.x - control.x, y: 2 * at.y - control.y } : at);
    const lastCubic: Vec2 | null = cubic;
    const lastQuadratic: Vec2 | null = quadratic;
    cubic = null;
    quadratic = null;
    if (kind === "M") {
      flush();
      at = point(0);
      start = at;
    } else if (kind === "Z") {
      if (current.curves.length > 0) {
        if (!same(at, start)) add(line(at, start));
        current.closed = true;
        flush();
      }
      at = start;
    } else if (kind === "L") add(line(at, point(0)));
    else if (kind === "H") add(line(at, { x: relative ? at.x + v[0]! : v[0]!, y: at.y }));
    else if (kind === "V") add(line(at, { x: at.x, y: relative ? at.y + v[0]! : v[0]! }));
    else if (kind === "C" || kind === "S") {
      const c1 = kind === "C" ? point(0) : mirrored(lastCubic);
      const c2 = point(kind === "C" ? 2 : 0);
      add({ p0: at, c1, c2, p1: point(kind === "C" ? 4 : 2) });
      cubic = c2;
    } else if (kind === "Q") quad(point(0), point(2));
    else if (kind === "T") quad(mirrored(lastQuadratic), point(0));
    else {
      const to = point(5);
      for (const piece of arc(at, v[0]!, v[1]!, v[2]!, v[3] === 1, v[4] === 1, to)) add(piece);
    }
  }
  flush();
  return out;
}

/** Path data as cubic curves, one list per outline; throws for data that cannot be read. */
export function svgPathCurves(d: string): Array<{ curves: Array<Omit<CubicCurve, "id">>; closed: boolean }> {
  return pathOf(d);
}

// ---- paint ----

const NAMED =
  "aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32".split(" ");
const COLORS = new Map(Array.from({ length: NAMED.length / 2 }, (_, i) => [NAMED[i * 2]!, NAMED[i * 2 + 1]!]));

/** A colour with its alpha as 0..1; null for no paint. */
function colorOf(raw: string, current: string): { r: number; g: number; b: number; alpha: number } | null {
  const value = raw.trim().toLowerCase();
  if (value === "none" || value === "transparent") return null;
  if (value === "currentcolor") return colorOf(current.trim().toLowerCase() === "currentcolor" ? "black" : current, "black");
  const hex = COLORS.get(value) ?? /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(value)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join("") : hex;
    const [r, g, b, a = 255] = full.match(/../g)!.map((pair) => parseInt(pair, 16));
    return { r: r!, g: g!, b: b!, alpha: a / 255 };
  }
  const list = /^rgba?\(([^()]*)\)$/.exec(value)?.[1]?.trim().split(/\s*[,/]\s*|\s+/);
  if (list && (list.length === 3 || list.length === 4)) {
    const part = (text: string, whole: number) => (/^[+-]?[\d.]+%$/.test(text) ? (Number(text.slice(0, -1)) / 100) * whole : text === "" ? NaN : Number(text));
    const [r, g, b] = list.slice(0, 3).map((text) => Math.round(Math.min(255, Math.max(0, part(text, 255)))));
    const alpha = list[3] === undefined ? 1 : Math.min(1, Math.max(0, part(list[3], 1)));
    if ([r, g, b, alpha].every(Number.isFinite)) return { r: r!, g: g!, b: b!, alpha };
  }
  throw new Refused("paint", `the paint "${raw.trim().slice(0, 40)}"`);
}

/** Properties a shape takes from the elements around it, with their first values. */
const INHERITED: Record<string, string> = {
  color: "black", fill: "black", "fill-opacity": "1", "fill-rule": "nonzero", stroke: "none", "stroke-opacity": "1", "stroke-width": "1",
  "stroke-linecap": "butt", "stroke-linejoin": "miter", "stroke-miterlimit": "4", "stroke-dasharray": "none", "stroke-dashoffset": "0", visibility: "visible",
};
/** Properties that change the picture in a way the model cannot follow, unless they have this value. */
const HARMLESS: Record<string, readonly string[]> = {
  "clip-path": ["none"], mask: ["none"], filter: ["none"], "mix-blend-mode": ["normal"], "marker-start": ["none"], "marker-mid": ["none"], "marker-end": ["none"],
  marker: ["none"], "paint-order": ["normal"], "vector-effect": ["none"], "transform-origin": [], "transform-box": [], "backdrop-filter": ["none"], clip: ["auto"],
};
/** Elements that draw nothing themselves. */
const SILENT = new Set(["title", "desc", "metadata", "defs", "linearGradient", "radialGradient", "pattern", "clipPath", "mask", "filter", "marker", "symbol"]);
const REASONS: Record<string, SvgPictureReason> = {
  text: "text", foreignObject: "text", image: "picture", animate: "motion", animateMotion: "motion", animateTransform: "motion", set: "motion",
};

type Style = Readonly<Record<string, string>>;

function propertiesOf(element: Element): Map<string, string> {
  const out = new Map(element.attributes);
  for (const declaration of (element.attributes.get("style") ?? "").replace(/\/\*[\s\S]*?\*\//g, "").split(";")) {
    const colon = declaration.indexOf(":");
    if (colon < 0) continue;
    const name = declaration.slice(0, colon).trim().toLowerCase();
    if (name === "transform") throw new Refused("styles", "a transform in a style attribute");
    out.set(name, declaration.slice(colon + 1).replace(/!\s*important\s*$/i, "").trim());
  }
  for (const [name, fine] of Object.entries(HARMLESS)) {
    const value = out.get(name)?.trim();
    if (value !== undefined && !fine.includes(value)) throw new Refused("effects", name);
  }
  return out;
}

const share = (raw: string | undefined): number => {
  const text = (raw ?? "1").trim();
  const value = text.endsWith("%") ? Number(text.slice(0, -1)) / 100 : Number(text);
  if (!Number.isFinite(value)) throw new Refused("other", `opacity "${text.slice(0, 20)}"`);
  return Math.min(1, Math.max(0, value));
};

// ---- layers ----

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** A layer with its place in the frame, not yet in its parent. */
interface Layer {
  kind: Node["kind"];
  name: string;
  box: Box;
  paint: Paint;
  surface: NodeSurface | null;
  children: Layer[];
}

const round = (value: number): number => Number(value.toFixed(4)) + 0;
const edge = (a: number, b: number): Pick<Box, "x" | "width"> => ({ x: a, width: Math.max(b - a, 1) });

/** The box of what a curve covers, not of its control points. */
function curveBox(curves: readonly Curve[]): Box {
  const reach = (axis: "x" | "y"): [number, number] => {
    let low = Infinity;
    let high = -Infinity;
    for (const { p0, c1, c2, p1 } of curves) {
      const [a, b, c, d] = [p0[axis], c1[axis], c2[axis], p1[axis]];
      const at = (t: number) => (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * d;
      const [q, r, s] = [-a + 3 * b - 3 * c + d, 2 * (a - 2 * b + c), b - a];
      const root = Math.sqrt(Math.max(0, r * r - 4 * q * s));
      const turns = Math.abs(q) < 1e-9 ? [-s / r] : r * r < 4 * q * s ? [] : [(-r + root) / (2 * q), (-r - root) / (2 * q)];
      for (const value of [a, d, ...turns.filter((t) => t > 0 && t < 1).map(at)]) {
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
    }
    return [low, high];
  };
  const x = edge(...reach("x"));
  const y = edge(...reach("y"));
  return { x: x.x, y: y.x, width: x.width, height: y.width };
}

export function svgToLayers(svg: string, names: SvgLayerNames, makeId: () => Id = createId): SvgLayers {
  let shapes = 0;
  let curveCount = 0;

  /** Whether a rect or ellipse stays one under this matrix. */
  const upright = (m: Matrix): boolean => m[1] === 0 && m[2] === 0 && m[0] > 0 && m[3] > 0;

  const shape = (element: Element, props: Map<string, string>, style: Style, matrix: Matrix): Layer[] => {
    const measure = (name: string): number => {
      const raw = props.get(name);
      const value = raw === undefined || raw.trim() === "auto" ? 0 : svgLength(raw);
      if (value === null) throw new Refused("other", `${name}="${raw!.slice(0, 20)}"`);
      return value;
    };
    let subpaths: Subpath[] = [];
    let box: { kind: "rect" | "ellipse"; from: Box; radius: number } | null = null;
    const { name } = element;
    if (name === "rect") {
      const from = { x: measure("x"), y: measure("y"), width: measure("width"), height: measure("height") };
      if (from.width <= 0 || from.height <= 0) return [];
      const given = (key: string) => (props.get(key) === undefined || props.get(key)!.trim() === "auto" ? null : measure(key));
      const rx = Math.min(from.width / 2, Math.max(0, given("rx") ?? given("ry") ?? 0));
      const ry = Math.min(from.height / 2, Math.max(0, given("ry") ?? given("rx") ?? 0));
      const { x, y, width: w, height: h } = from;
      const corner = rx > 0 && ry > 0;
      const a = (tx: number, ty: number) => `A${rx} ${ry} 0 0 1 ${tx} ${ty}`;
      subpaths = corner
        ? pathOf(`M${x + rx} ${y}H${x + w - rx}${a(x + w, y + ry)}V${y + h - ry}${a(x + w - rx, y + h)}H${x + rx}${a(x, y + h - ry)}V${y + ry}${a(x + rx, y)}Z`)
        : pathOf(`M${x} ${y}H${x + w}V${y + h}H${x}Z`);
      if (upright(matrix) && (!corner || Math.abs(rx * matrix[0] - ry * matrix[3]) < 1e-6)) box = { kind: "rect", from, radius: corner ? rx * matrix[0] : 0 };
    } else if (name === "circle" || name === "ellipse") {
      const rx = measure(name === "circle" ? "r" : "rx");
      const ry = measure(name === "circle" ? "r" : "ry");
      const [cx, cy] = [measure("cx"), measure("cy")];
      if (rx <= 0 || ry <= 0) return [];
      subpaths = pathOf(`M${cx + rx} ${cy}A${rx} ${ry} 0 0 1 ${cx} ${cy + ry}A${rx} ${ry} 0 0 1 ${cx - rx} ${cy}A${rx} ${ry} 0 0 1 ${cx} ${cy - ry}A${rx} ${ry} 0 0 1 ${cx + rx} ${cy}Z`);
      if (upright(matrix)) box = { kind: "ellipse", from: { x: cx - rx, y: cy - ry, width: 2 * rx, height: 2 * ry }, radius: 0 };
    } else if (name === "line") subpaths = pathOf(`M${measure("x1")} ${measure("y1")}L${measure("x2")} ${measure("y2")}`);
    else if (name === "path") subpaths = pathOf(props.get("d") ?? "");
    else {
      const list = numbers(props.get("points") ?? "");
      if (!list || list.length % 2 === 1) throw new Refused("other", "points that cannot be read");
      if (list.length >= 4) subpaths = pathOf(`M${list.join(" ")}${name === "polygon" ? "Z" : ""}`);
    }
    if (subpaths.length === 0 || style.visibility !== "visible") return [];
    if (subpaths.length > MAX_SVG_SHAPES) throw new Refused("many", `a path with more than ${MAX_SVG_SHAPES} outlines`);

    const faded = share(props.get("opacity"));
    const paint = (kind: "fill" | "stroke"): Rgba | null => {
      const color = name === "line" && kind === "fill" ? null : colorOf(style[kind]!, style.color!);
      const alpha = color ? Math.round(color.alpha * share(style[`${kind}-opacity`]) * faded * 255) : 0;
      return color && alpha > 0 ? { r: color.r, g: color.g, b: color.b, a: alpha } : null;
    };
    const fill = paint("fill");
    const width = svgLength(style["stroke-width"]);
    if (width === null) throw new Refused("stroke", "a stroke width that is not a length");
    const ink = width > 0 ? paint("stroke") : null;
    if (!fill && !ink) return [];
    if (fill && ink && faded < 1) throw new Refused("effects", "opacity of a shape with a fill and a stroke");

    let stroke: StrokeLayer | null = null;
    if (ink) {
      const [a, b, c, d] = matrix;
      const scale = Math.hypot(a, b);
      if (Math.abs(a * c + b * d) > 1e-6 * scale * scale || Math.abs(scale - Math.hypot(c, d)) > 1e-6 * scale) throw new Refused("stroke", "a stroke that is stretched");
      const cap = style["stroke-linecap"]!;
      const join = style["stroke-linejoin"]!;
      if (!["butt", "round", "square"].includes(cap) || !["miter", "round", "bevel"].includes(join)) throw new Refused("stroke", `${cap} caps, ${join} joins`);
      if (join === "miter" && Number(style["stroke-miterlimit"]) !== 4) throw new Refused("stroke", "a miter limit other than 4");
      const dash = style["stroke-dasharray"]!.trim() === "none" ? [] : (numbers(style["stroke-dasharray"]!.replaceAll("px", "")) ?? null);
      if (!dash || dash.some((value) => value < 0)) throw new Refused("stroke", "a dash pattern that is not in pixels");
      const dashed = dash.some((value) => value > 0) ? dash : [];
      if (dashed.length > 0 && (svgLength(style["stroke-dashoffset"]) ?? NaN) !== 0) throw new Refused("stroke", "dashes with an offset");
      stroke = {
        id: "s1", visible: true, thickness: round(width * scale), align: "center", cap: cap as StrokeCap, join: join as StrokeJoin,
        dash: dashed.map((value) => round(value * scale)), color: ink,
      };
    }

    const title = (props.get("id") ?? "").trim().slice(0, 120);
    const layerOf = (kind: Node["kind"], fallback: string, at: Box, color: Rgba | null, surface: NodeSurface): Layer => ({
      kind, name: title || fallback, box: at, paint: color ? { kind: "solid", ...color } : { kind: "none" }, surface: Object.keys(surface).length > 0 ? surface : null, children: [],
    });

    if (box && (!stroke || (stroke.dash.length === 0 && (stroke.join === "miter" || box.kind === "ellipse")))) {
      const from = apply(matrix, box.from);
      const at = { ...from, width: box.from.width * matrix[0], height: box.from.height * matrix[3] };
      if (at.width >= 1 && at.height >= 1) {
        const r = round(box.radius);
        return [
          layerOf(box.kind, box.kind === "rect" ? names.rect : names.ellipse, at, fill, {
            ...(r > 0 ? { corners: { radii: [r, r, r, r], smooth: 0, proportion_lock: true } } : {}),
            ...(stroke ? { strokes: [stroke] } : {}),
          }),
        ];
      }
    }

    const placed = subpaths.map((path): Subpath => ({
      closed: path.closed,
      curves: path.curves.map((curve) => ({ p0: apply(matrix, curve.p0), c1: apply(matrix, curve.c1), c2: apply(matrix, curve.c2), p1: apply(matrix, curve.p1) })),
    }));
    if (fill) {
      if (style["fill-rule"] !== "nonzero" && name === "path") throw new Refused("holes", "the even-odd fill rule");
      // The model fills every outline on its own, so an outline inside another one would not cut a hole.
      const boxes = placed.map((path) => curveBox(path.curves));
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const [a, b] = [boxes[i]!, boxes[j]!];
          if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) throw new Refused("holes", "a path with outlines over each other");
        }
      }
    }
    const pathLayer = (parts: Subpath[], color: Rgba | null, ring: StrokeLayer | null, open: boolean): Layer => {
      const at = curveBox(parts.flatMap((part) => part.curves));
      const local = (p: Vec2): Vec2 => ({ x: round(p.x - at.x), y: round(p.y - at.y) });
      const curves = parts.flatMap((part) => part.curves).map((curve, index): CubicCurve => ({
        id: `c${index + 1}`, p0: local(curve.p0), c1: local(curve.c1), c2: local(curve.c2), p1: local(curve.p1),
      }));
      curveCount += curves.length;
      if (curveCount > MAX_CURVES) throw new Refused("many", `more than ${MAX_CURVES} curves`);
      // The size the points are written for is the size the layer gets.
      const path_box = { width: round(at.width), height: round(at.height) };
      return layerOf("rect", names.path, at, color, { curves, path_box, ...(ring ? { strokes: [ring] } : {}), ...(open ? { path_open: true } : {}) });
    };
    const closed = placed.filter((path) => path.closed);
    const open = placed.filter((path) => !path.closed);
    /** Outlines that start where the one before ended would become one outline, so they go to layers of their own. */
    const apart = (parts: Subpath[], color: Rgba | null, ring: StrokeLayer | null): Layer[] => {
      const lists: Subpath[][] = [];
      for (const part of parts) {
        const before = lists[lists.length - 1]?.at(-1)?.curves.at(-1)?.p1;
        const first = part.curves[0]!.p0;
        if (before && Math.hypot(before.x - first.x, before.y - first.y) > 0.01) lists[lists.length - 1]!.push(part);
        else lists.push([part]);
      }
      return lists.map((list) => pathLayer(list, color, ring, false));
    };
    if (open.length === 0) return apart(closed, fill, stroke);
    // SVG fills an open line as if it were closed; the model does not, so its fill is a layer of its own.
    const out: Layer[] = [];
    if (fill) {
      const loops = placed.map((path) => {
        const first = path.curves[0]!.p0;
        const last = path.curves[path.curves.length - 1]!.p1;
        return { closed: true, curves: same(first, last) ? path.curves : [...path.curves, line(last, first)] };
      });
      out.push(...apart(loops, fill, null));
    }
    if (stroke) {
      out.push(...apart(closed, null, stroke));
      // One layer per line: lines that meet would become one line with a corner.
      for (const path of open) out.push(pathLayer([path], null, stroke, true));
    }
    return out;
  };

  const walk = (element: Element, inherited: Style, matrix: Matrix): Layer[] => {
    const { name } = element;
    if (name.includes(":") || SILENT.has(name)) return [];
    if (name === "style") return [];
    const drawn = ["rect", "circle", "ellipse", "line", "polyline", "polygon", "path"].includes(name);
    if (name !== "g" && !drawn) throw new Refused(REASONS[name] ?? "other", `<${name.slice(0, 40)}>`);
    const props = propertiesOf(element);
    if (props.get("display")?.trim() === "none") return [];
    const style = styled(inherited, props);
    const at = props.has("transform") ? times(matrix, transformOf(props.get("transform")!)) : matrix;
    if (drawn) {
      if (element.children.some((child) => REASONS[child.name] === "motion")) throw new Refused("motion", "an animation");
      const layers = shape(element, props, style, at);
      shapes += layers.length;
      if (shapes > MAX_SVG_SHAPES) throw new Refused("many", `more than ${MAX_SVG_SHAPES} shapes`);
      return layers;
    }
    if (share(props.get("opacity")) < 1) throw new Refused("effects", "opacity of a group");
    const children = element.children.flatMap((child) => walk(child, style, at));
    const title = (props.get("id") ?? "").trim().slice(0, 120);
    if (children.length === 0) return [];
    if (children.length === 1 && title === "") return children;
    const [x, y] = [Math.min(...children.map((child) => child.box.x)), Math.min(...children.map((child) => child.box.y))];
    const right = Math.max(...children.map((child) => child.box.x + child.box.width));
    const bottom = Math.max(...children.map((child) => child.box.y + child.box.height));
    return [{ kind: "group", name: title || names.group, box: { x, y, width: right - x, height: bottom - y }, paint: { kind: "none" }, surface: null, children }];
  };

  try {
    const root = parse(svg);
    const styles = (element: Element): boolean => (element.name === "style" && element.text.trim() !== "") || element.children.some(styles);
    if (styles(root)) throw new Refused("styles", "a style sheet");
    const size = svgSize(svg);
    const props = propertiesOf(root);
    if (share(props.get("opacity")) < 1) throw new Refused("effects", "opacity of the drawing");
    if (props.has("transform")) throw new Refused("other", "a transform on the drawing");
    const view = size.viewBox;
    let matrix: Matrix = IDENTITY;
    if (view) {
      const [align = "xMidYMid", fit = "meet"] = (props.get("preserveAspectRatio") ?? "").trim().split(/\s+/).filter(Boolean);
      const [sx, sy] = [size.width / view.width, size.height / view.height];
      const place = /^x(Min|Mid|Max)Y(Min|Mid|Max)$/.exec(align);
      if (align !== "none" && !place) throw new Refused("other", "preserveAspectRatio");
      const both = fit === "slice" ? Math.max(sx, sy) : Math.min(sx, sy);
      const [kx, ky] = place ? [both, both] : [sx, sy];
      const free = { Min: 0, Mid: 0.5, Max: 1 } as Record<string, number>;
      matrix = [
        kx, 0, 0, ky,
        -view.x * kx + (size.width - view.width * kx) * (place ? free[place[1]!]! : 0),
        -view.y * ky + (size.height - view.height * ky) * (place ? free[place[2]!]! : 0),
      ];
    }
    const style = styled(INHERITED, props);
    const children = root.children.flatMap((child) => walk(child, style, matrix));
    if (children.length === 0) throw new Refused("empty", "nothing to draw");

    const nodes: Node[] = [];
    const add = (layer: Layer, parent: { id: Id; box: Box } | null): void => {
      const id = makeId();
      nodes.push({
        id, kind: layer.kind, name: layer.name, parent_id: parent?.id ?? null, children: [], visible: true, locked: false,
        geometry: {
          x: round(layer.box.x - (parent?.box.x ?? 0)), y: round(layer.box.y - (parent?.box.y ?? 0)),
          width: round(layer.box.width), height: round(layer.box.height), rotation: 0,
        },
        layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [MAX_COORDINATE, MAX_COORDINATE], paint: layer.paint,
        asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...(layer.surface ? { surface: layer.surface } : {}),
      });
      for (const child of layer.children) add(child, { id, box: layer.box });
    };
    // Like the edge of a picture, the frame cuts off what lies outside it.
    add({ kind: "frame", name: names.root, box: { x: 0, y: 0, width: Math.max(1, size.width), height: Math.max(1, size.height) }, paint: { kind: "none" }, surface: null, children }, null);
    if (nodes.some((node) => Object.values(node.geometry).some((value) => !Number.isFinite(value)))) throw new Refused("other", "a size that is not a number");
    return { ok: true, nodes, shapes };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, reason: error.reason, detail: error.message };
    throw error;
  }
}

function styled(from: Style, props: ReadonlyMap<string, string>): Style {
  const out: Record<string, string> = { ...from };
  for (const name of Object.keys(INHERITED)) {
    const value = props.get(name)?.trim();
    if (value === undefined || value === "inherit" || value === "unset") continue;
    out[name] = value === "initial" ? INHERITED[name]! : value;
  }
  return out;
}
