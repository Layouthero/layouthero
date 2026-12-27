// V5-F09: icons (`icons.1`). An icon is one layer that carries its drawing and a record of where it is from.
// The drawing is in the file, so it looks the same without the set and after the set changes. Its curves are
// written on a grid and drawn to fit the layer's box. Design note: docs/production-plan/evidence/V5-F09/DESIGN.md.
// Mirrored by benchmarks/native/core/src/icons.rs.
import { MAX_COORDINATE, type Node, type Paint } from "./index";
import type { CubicCurve, NodeSurface, Rgba, StrokeLayer, Vec2 } from "./surface";

export const ICONS_FEATURE = "icons.1";

/** What a layer says about the icon it was made from. */
export interface IconRef {
  set: string;
  name: string;
  /** Version of the set the drawing was taken from. */
  version: string;
  /** SPDX expression of the drawing's license. */
  license: string;
  /** Variant of a set that has several drawings of one icon. */
  weight?: string;
  /** The accessible name. Without one the icon is decoration. */
  label?: string;
  /** The paths are no longer the set's: the record only says where they are from. */
  detached?: true;
}

/** The grid the curves of a layer are written on; they are drawn to fit the layer's box. */
export interface DrawingBox {
  width: number;
  height: number;
  /** A line drawing: the curves are stroked this wide, in grid units. Without it closed outlines are filled. */
  line_width?: number;
  /** `line_width` is in px and stays when the layer is resized. */
  line_fixed?: true;
}

/** Everything that draws an icon, as a swap carries it. */
export interface IconDrawing {
  icon: IconRef;
  drawing_box: DrawingBox;
  fill_rule?: "nonzero";
  curves: CubicCurve[];
}

export interface IconStyle {
  color?: Rgba;
  line_width?: number;
  line_fixed?: boolean;
  /** `null` or "" takes the label away. */
  label?: string | null;
}

export const MAX_ICON_CURVES = 2_000;
export const MAX_LINE_WIDTH = 1_000;
export const MAX_ICON_LABEL = 200;

const RECORD_LIMITS = { set: 40, name: 80, version: 40, license: 80, weight: 16, label: MAX_ICON_LABEL } as const;
const REQUIRED = ["set", "name", "version", "license"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** A record is an object with a text set and name. No other value was ever written, and none has an effect. */
const namesAnIcon = (value: unknown): value is Record<string, unknown> => isRecord(value) && typeof value.set === "string" && typeof value.name === "string";
const statesAGrid = (value: unknown): value is Record<string, unknown> => isRecord(value) && finite(value.width) && finite(value.height);

/** What is wrong with a record, or null. */
export function iconRecordError(value: unknown): string | null {
  if (!namesAnIcon(value)) return null;
  for (const key of Object.keys(value)) {
    if (key === "detached") {
      if (value.detached !== true) return "icon.detached must be true or left out";
      continue;
    }
    const limit = RECORD_LIMITS[key as keyof typeof RECORD_LIMITS];
    if (limit === undefined) return `icon has an unknown field "${key}"`;
    const text = value[key];
    if (typeof text !== "string" || text.length === 0 || text.length > limit) return `icon.${key} must be a text of 1 to ${limit} characters`;
  }
  const missing = REQUIRED.find((key) => value[key] === undefined);
  return missing ? `icon.${missing} is missing` : null;
}

/** What is wrong with a grid, or null. */
export function drawingBoxError(value: unknown): string | null {
  if (!statesAGrid(value)) return null;
  for (const [key, entry] of Object.entries(value)) {
    if (key === "width" || key === "height") {
      if (!(finite(entry) && entry > 0 && entry <= MAX_COORDINATE)) return `drawing_box.${key} must be above 0`;
    } else if (key === "line_width") {
      if (!(finite(entry) && entry > 0 && entry <= MAX_LINE_WIDTH)) return `drawing_box.line_width must be above 0 and at most ${MAX_LINE_WIDTH}`;
    } else if (key === "line_fixed") {
      if (entry !== true) return "drawing_box.line_fixed must be true or left out";
    } else return `drawing_box has an unknown field "${key}"`;
  }
  return value.line_fixed && value.line_width === undefined ? "drawing_box.line_fixed needs line_width" : null;
}

/** The record of a layer, attached or not. */
export function iconOf(node: { icon?: unknown }): IconRef | undefined {
  return namesAnIcon(node.icon) && iconRecordError(node.icon) === null ? (node.icon as unknown as IconRef) : undefined;
}

export function drawingBoxOf(surface: NodeSurface | null | undefined): DrawingBox | undefined {
  const box = surface?.drawing_box;
  return statesAGrid(box) && drawingBoxError(box) === null ? (box as unknown as DrawingBox) : undefined;
}

/** Why a layer cannot be swapped or restyled as an icon, or null. */
export function iconRefusal(node: Pick<Node, "kind" | "icon" | "surface">): string | null {
  const record = iconOf(node);
  if (!record) return "the layer is not an icon";
  if (record.detached) return "the icon was turned into paths";
  return node.kind === "rect" && drawingBoxOf(node.surface) ? null : "the layer is not an icon";
}

export const isIconLayer = (node: Pick<Node, "kind" | "icon" | "surface">): boolean => iconRefusal(node) === null;

/** How many px one grid unit is in a box of this size: the drawing keeps its proportions. */
export function drawingScale(box: DrawingBox, width: number, height: number): number {
  return Math.max(0, Math.min(width / box.width, height / box.height));
}

/**
 * A surface with a grid as the plain path it draws in a box of `width` by `height`, with the paint of the
 * layer. Null for a surface without a grid. The engine does the same (`lh_core::fit_drawing`).
 */
export function fitDrawing(
  surface: NodeSurface | null | undefined,
  paint: Paint,
  width: number,
  height: number,
): { surface: NodeSurface; paint: Paint } | null {
  const box = drawingBoxOf(surface);
  if (!surface || !box) return null;
  const scale = drawingScale(box, width, height);
  const offset = { x: (width - box.width * scale) / 2, y: (height - box.height * scale) / 2 };
  const place = (point: Vec2): Vec2 => ({ x: offset.x + point.x * scale, y: offset.y + point.y * scale });
  const curves = (surface.curves ?? []).map((curve) => ({ id: curve.id, p0: place(curve.p0), c1: place(curve.c1), c2: place(curve.c2), p1: place(curve.p1) }));
  const { drawing_box: _grid, ...rest } = surface;
  const next: NodeSurface = { ...rest, curves };
  if (box.line_width === undefined) return { surface: next, paint };
  if (paint.kind === "solid") {
    const line: StrokeLayer = {
      id: "icon-line", visible: true, thickness: box.line_fixed ? box.line_width : box.line_width * scale,
      align: "center", cap: "round", join: "round", dash: [], color: { r: paint.r, g: paint.g, b: paint.b, a: paint.a },
    };
    next.strokes = [line, ...(surface.strokes ?? [])];
  }
  // The paint colors the line, so it does not also fill what the line surrounds.
  return { surface: next, paint: { kind: "none" } };
}

/** What is wrong with a drawing that a command or an override brings, or null. */
export function iconDrawingError(value: unknown): string | null {
  if (!isRecord(value)) return "an icon drawing must be an object";
  const extra = Object.keys(value).find((key) => !["icon", "drawing_box", "fill_rule", "curves"].includes(key));
  if (extra) return `an icon drawing has an unknown field "${extra}"`;
  if (!namesAnIcon(value.icon)) return "an icon drawing needs a record with a set and a name";
  if (!statesAGrid(value.drawing_box)) return "an icon drawing needs a drawing_box";
  const record = iconRecordError(value.icon) ?? drawingBoxError(value.drawing_box);
  if (record) return record;
  if (value.fill_rule !== undefined && value.fill_rule !== "nonzero") return 'fill_rule must be "nonzero"';
  const curves = value.curves;
  if (!Array.isArray(curves) || curves.length === 0 || curves.length > MAX_ICON_CURVES) return `an icon drawing needs 1 to ${MAX_ICON_CURVES} curves`;
  const point = (p: unknown) => isRecord(p) && finite(p.x) && finite(p.y) && Math.abs(p.x) <= MAX_COORDINATE && Math.abs(p.y) <= MAX_COORDINATE;
  const whole = curves.every((curve) => isRecord(curve) && typeof curve.id === "string" && [curve.p0, curve.c1, curve.c2, curve.p1].every(point));
  return whole ? null : "an icon drawing has a curve that cannot be read";
}

/** Put a drawing on a layer exactly as it says. A label the drawing brings is the layer's; without one the layer's stays. */
export function applyIconDrawing(node: Node, drawing: IconDrawing): void {
  const label = drawing.icon.label ?? iconOf(node)?.label;
  const { detached: _detached, label: _label, ...record } = drawing.icon;
  node.icon = { ...record, ...(label !== undefined ? { label } : {}) };
  const { network: _network, fill_rule: _rule, ...rest } = node.surface ?? {};
  node.surface = {
    ...rest,
    curves: structuredClone(drawing.curves),
    drawing_box: { ...drawing.drawing_box },
    ...(drawing.fill_rule ? { fill_rule: drawing.fill_rule } : {}),
  };
}

/**
 * The drawing a swap gives a layer: the new shape, with the line width the layer had when both are line
 * drawings.
 */
export function keptStyle(from: DrawingBox, to: DrawingBox): DrawingBox {
  if (from.line_width === undefined || to.line_width === undefined) return to;
  const width = from.line_fixed ? from.line_width : (from.line_width * to.width) / from.width;
  const { line_fixed: _fixed, ...rest } = to;
  return { ...rest, line_width: width, ...(from.line_fixed ? { line_fixed: true as const } : {}) };
}

/** A swap on an icon layer, and the icon override of an instance: the new drawing, with the line width the layer had. */
export function applySwappedDrawing(node: Node, drawing: IconDrawing): void {
  applyIconDrawing(node, { ...drawing, drawing_box: keptStyle(drawingBoxOf(node.surface)!, drawing.drawing_box) });
}

/**
 * The icon an instance puts in place of the component's. The component's label names the component's icon,
 * so another icon does not take it: a screen reader would hear the old one.
 */
export function applyInstanceIcon(node: Node, drawing: IconDrawing): void {
  const before = iconOf(node)!;
  if (before.set !== drawing.icon.set || before.name !== drawing.icon.name) {
    const { label: _label, ...record } = before;
    node.icon = record;
  }
  applySwappedDrawing(node, drawing);
}

/** Swap the icon of a layer and keep the rest of it. Returns why it cannot, or null. */
export function swapIcon(node: Node, drawing: IconDrawing): string | null {
  const refused = iconRefusal(node) ?? iconDrawingError(drawing);
  if (refused) return refused;
  const before = iconOf(node)!;
  applySwappedDrawing(node, drawing);
  // A name the person gave stays; the icon's own name follows the icon.
  if (node.name === before.name) node.name = drawing.icon.name;
  return null;
}

/** Color, line width and label of an icon layer. Returns why it cannot, or null. */
export function styleIcon(node: Node, style: IconStyle): string | null {
  const refused = iconRefusal(node);
  if (refused) return refused;
  const { color, line_width: width, line_fixed: fixed, label } = style;
  if (color === undefined && width === undefined && fixed === undefined && label === undefined) return "nothing to change";
  const box = { ...drawingBoxOf(node.surface)! };
  if (width !== undefined || fixed !== undefined) {
    if (box.line_width === undefined) return "a filled icon has no line width";
    if (fixed !== undefined && fixed !== Boolean(box.line_fixed)) {
      // The look at the size the layer has now stays.
      const scale = drawingScale(box, node.geometry.width, node.geometry.height) || 1;
      box.line_width = Number((fixed ? box.line_width * scale : box.line_width / scale).toFixed(4));
      if (fixed) box.line_fixed = true;
      else delete box.line_fixed;
    }
    if (width !== undefined) box.line_width = width;
    const issue = drawingBoxError(box);
    if (issue) return issue;
  }
  if (color !== undefined) {
    if (!isRecord(color) || ![color.r, color.g, color.b, color.a].every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) return "a color needs r, g, b and a from 0 to 255";
    // Fill layers would hide the color of a filled icon; a line is drawn over them.
    if (box.line_width === undefined && node.surface?.fills?.some((fill) => fill.visible)) return "the layer has a fill of its own, which would hide the color";
  }
  if (label !== undefined && label !== null && (typeof label !== "string" || label.length > MAX_ICON_LABEL)) return `a label is a text of at most ${MAX_ICON_LABEL} characters`;

  if (width !== undefined || fixed !== undefined) node.surface = { ...node.surface!, drawing_box: box };
  if (color !== undefined) {
    node.paint = { kind: "solid", r: color.r, g: color.g, b: color.b, a: color.a };
    if (node.token_bindings?.fill) {
      const { fill: _fill, ...others } = node.token_bindings;
      if (Object.keys(others).length > 0) node.token_bindings = others;
      else delete node.token_bindings;
    }
  }
  if (label !== undefined) {
    const { label: _label, ...record } = iconOf(node)!;
    const text = label?.trim();
    node.icon = { ...record, ...(text ? { label: text } : {}) };
  }
  return null;
}

/** Marks the record when something other than an icon command redrew the layer. */
export function markRedrawnIcon(before: Pick<Node, "icon" | "surface">, node: Node): void {
  const record = iconOf(before);
  if (!record || record.detached || !iconOf(node)) return;
  const drawing = (surface: NodeSurface | null | undefined) => JSON.stringify([surface?.curves ?? null, surface?.drawing_box ?? null, surface?.fill_rule ?? null, surface?.network ?? null]);
  if (drawing(before.surface) !== drawing(node.surface)) node.icon = { ...iconOf(node)!, detached: true };
}

// ---- required feature, read from a raw document ----

const namesIconKey = (key: unknown): boolean => typeof key === "string" && (key === "icon" || key.endsWith(".icon"));

/** A drawing under a key for an icon. A component property may be named `icon` too; its value is no drawing. */
const holdsDrawing = ([key, value]: [string, unknown]): boolean =>
  key.split(/[./]/).pop() === "icon" && isRecord(value) && namesAnIcon(value.icon) && statesAGrid(value.drawing_box);
const swapsADrawing = (values: unknown): boolean => isRecord(values) && Object.entries(values).some(holdsDrawing);

/** Whether a raw layer needs `icons.1`. */
export function nodeUsesIcons(node: Record<string, unknown>): boolean {
  const surface = isRecord(node.surface) ? node.surface : {};
  return (
    namesAnIcon(node.icon) ||
    statesAGrid(surface.drawing_box) ||
    surface.fill_rule === "nonzero" ||
    swapsADrawing(node.overrides)
  );
}

/** Whether a raw component needs it apart from its layers. */
export function componentUsesIcons(component: Record<string, unknown>): boolean {
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  return (
    list(component.overrides_whitelist).some(namesIconKey) ||
    list(component.variants).some((variant) => isRecord(variant) && swapsADrawing(variant.properties))
  );
}
