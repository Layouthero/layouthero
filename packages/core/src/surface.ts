// Paint, vector and text effects (ED21–ED33, ED35).
// Optional `Node.surface`. Format version stays 1; old documents omit the field.
// Authored values are stored. Clamping and raster samples are derived.

import { retargetLinks } from "./links";
import { drawingBoxError, type DrawingBox } from "./icons";
import { itemTokensError } from "./surfaceTokens";
import { pathBoxError, type PathBoxSize } from "./pathBox";
import type { Batch } from "./commands";
import type { Document, Id, Node } from "./index";
import { normalizedPaintFields } from "./paintFields";
import { STROKE_HEADS, type StrokeHead } from "./shapes";
import { moveVisualCaret, type BidiResolver } from "./bidiCaret";

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface CornerRadii {
  /** Authored radii in order TL, TR, BR, BL. Resolution never overwrites these. */
  radii: [number, number, number, number];
  /** 0 = circular quarter-arc, 1 = smooth cubic. */
  smooth: number;
  proportion_lock: boolean;
}

/** A color that may come from a color token (`tokens.bindings.3`); `color` is then what is stored. */
export interface ColorRef {
  color_token?: string;
  /** 0 to 1, multiplied into the alpha of the token (`tokens.types.2`). */
  color_opacity?: number;
}

export interface GradientStop extends ColorRef {
  id: string;
  /** 0..1 along the gradient. */
  offset: number;
  color: Rgba;
}

export interface LinearGradient {
  kind: "linear";
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  stops: GradientStop[];
}

export interface RadialGradient {
  kind: "radial";
  cx: number;
  cy: number;
  r: number;
  stops: GradientStop[];
}

export interface AngularGradient {
  kind: "angular";
  cx: number;
  cy: number;
  /** Degrees. Sampling wraps at 360; the authored value is kept. */
  rotation: number;
  stops: GradientStop[];
}

export type Gradient = LinearGradient | RadialGradient | AngularGradient;

export interface FillSolid extends ColorRef {
  kind: "solid";
  color: Rgba;
}

/**
 * How an image fill is scaled into its box. Absent = "fill", which is what documents written before
 * scale modes always drew: cover the box, keep the aspect ratio, centre, crop the overflow.
 * "fit" shows the whole image inside the box; "crop" draws it at natural size, centred and clipped;
 * "tile" repeats it at natural size times `tile_scale` from the top-left corner.
 */
export type ImageScaleMode = "fill" | "fit" | "crop" | "tile";
export const IMAGE_SCALE_MODES: readonly ImageScaleMode[] = ["fill", "fit", "crop", "tile"];
export const MIN_TILE_SCALE = 0.05;
export const MAX_TILE_SCALE = 16;

export interface FillImage {
  kind: "image";
  asset_ref: string;
  status: "ok" | "broken";
  repair_ref?: string;
  scale_mode?: ImageScaleMode;
  /** Only with `scale_mode: "tile"`; absent = 1. */
  tile_scale?: number;
}

export interface FillGradient {
  kind: "gradient";
  gradient: Gradient;
}

export type FillPaint = FillSolid | FillImage | FillGradient;

export interface FillLayer {
  id: string;
  visible: boolean;
  /** 0..1, multiplied into the paint alpha. */
  opacity: number;
  /** Known modes or an unknown token preserved for round-trip. */
  blend: string;
  paint: FillPaint;
}

export type StrokeAlign = "inner" | "center" | "outer";
export type StrokeCap = "butt" | "round" | "square";
export type StrokeJoin = "miter" | "round" | "bevel";

export type StrokeSide = "top" | "right" | "bottom" | "left";
/** The order chosen sides are written in. */
export const STROKE_SIDES: readonly StrokeSide[] = ["top", "right", "bottom", "left"];

/** A paint of a stroke beside its color. */
export type StrokePaint = FillGradient | FillImage;

export interface StrokeLayer extends ColorRef {
  /** A numeric token that gives `thickness` (`tokens.bindings.3`). */
  width_token?: string;
  id: string;
  visible: boolean;
  thickness: number;
  align: StrokeAlign;
  cap: StrokeCap;
  join: StrokeJoin;
  dash: number[];
  color: Rgba;
  /** Chosen sides of a box, in the order of `STROKE_SIDES`; absent: all four (`paint.strokes.2`). */
  sides?: StrokeSide[];
  /** Dashes placed so that a whole one stands on every corner (`paint.strokes.2`). */
  dash_fit?: "corners";
  /** Painted in place of `color`, over the outer edge of the stroke (`paint.strokes.2`). */
  paint?: StrokePaint;
  /** A head where an open run begins and ends, sized from the width (`shapes.1`). */
  start_head?: StrokeHead;
  end_head?: StrokeHead;
}

export interface ShadowEffect extends ColorRef {
  id: string;
  visible: boolean;
  kind: "inner" | "outer";
  blur: number;
  spread: number;
  offset_x: number;
  offset_y: number;
  color: Rgba;
  /** Outer only: also drawn under the layer's own box, where a see-through fill shows it (`paint.effects.2`). */
  behind?: true;
}

/** A blur whose radius runs from `start` at the first point to `radius` at the second; fractions of the box. */
export interface ProgressiveBlur {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  start: number;
}

export interface BlurEffect {
  kind: "background" | "layer";
  radius: number;
  progressive?: ProgressiveBlur;
}

/** How many blurs a layer can have beside its first one. */
export const MAX_MORE_BLURS = 3;

export interface BlendIsolation {
  mode: string;
  isolated: boolean;
}

export interface MaskDef {
  kind: "alpha" | "vector";
  mask_id: string;
}

export type BooleanOp = "union" | "subtract" | "intersect" | "xor";

export interface BooleanDef {
  op: BooleanOp;
  argument_ids: string[];
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface CubicCurve {
  id: string;
  p0: Vec2;
  c1: Vec2;
  c2: Vec2;
  p1: Vec2;
}

export interface VectorVertex {
  id: string;
  x: number;
  y: number;
}

export interface VectorEdge {
  id: string;
  a: string;
  b: string;
}

export interface VectorRegion {
  id: string;
  edge_ids: string[];
  open: boolean;
}

export interface VectorNetwork {
  vertices: VectorVertex[];
  edges: VectorEdge[];
  regions: VectorRegion[];
}

export interface ImageAdjust {
  exposure: number;
  saturation: number;
  contrast: number;
  decode: "ok" | "interrupted";
  last_good: Rgba | null;
}

export interface TextComposition {
  direction: "ltr" | "rtl" | "auto";
  ligatures: boolean;
  fallback_font_id: string | null;
}

export interface NodeSurface {
  corners?: CornerRadii | null;
  fills?: FillLayer[] | null;
  strokes?: StrokeLayer[] | null;
  shadows?: ShadowEffect[] | null;
  blur?: BlurEffect | null;
  /** Further blurs, applied after `blur`; only beside it (`paint.effects.2`). */
  more_blur?: BlurEffect[] | null;
  blend?: BlendIsolation | null;
  mask?: MaskDef | null;
  boolean?: BooleanDef | null;
  curves?: CubicCurve[] | null;
  network?: VectorNetwork | null;
  image_adjust?: ImageAdjust | null;
  text_composition?: TextComposition | null;
  /** Open path: inner/outer stroke alignment is rejected. */
  path_open?: boolean | null;
  /** Fills and strokes are drawn on the letters of a text, fills over an image (`paint.on-content.1`). */
  on_content?: true | null;
  /** The grid the curves are written on; they are drawn to fit the layer's box (`icons.1`). */
  drawing_box?: DrawingBox | null;
  /** The size the points of a path were written for; they are drawn times box/path_box (`paint.path-box.1`). */
  path_box?: PathBoxSize | null;
  /** All closed outlines are filled together, so one inside another cuts a hole (`icons.1`). */
  fill_rule?: "nonzero" | null;
}

/** The blend modes of fills and layers: the CSS words, those of the W3C compositing model. */
export const KNOWN_BLEND_MODES = [
  "normal",
  "darken", "multiply", "color-burn",
  "lighten", "screen", "color-dodge",
  "overlay", "soft-light", "hard-light",
  "difference", "exclusion",
  "hue", "saturation", "color", "luminosity",
] as const;
/** The modes `paint.blend.2` added: a file that holds one declares the name. */
export const ADDED_BLEND_MODES: ReadonlySet<string> = new Set(KNOWN_BLEND_MODES.filter((mode) => mode !== "normal" && mode !== "multiply" && mode !== "screen"));
export const BLEND_COLOR_SPACE = "srgb-u8";
export const CURVE_SAMPLE_TOLERANCE = 1e-4;
export const PINNED_LATIN_FONT_ID = "inter-regular-4.0";
export const PINNED_ARABIC_FALLBACK_FONT_ID = "amiri-regular-1.001";

const SURFACE_FEATURES: Array<[keyof NodeSurface, string]> = [
  ["corners", "paint.corners"],
  ["fills", "paint.fills"],
  ["strokes", "paint.strokes"],
  ["shadows", "paint.shadows"],
  ["blur", "paint.blur"],
  ["blend", "paint.blend"],
  ["mask", "paint.masks"],
  ["boolean", "paint.boolean"],
  ["curves", "paint.curves"],
  ["network", "paint.network"],
  ["image_adjust", "paint.image-adjust"],
  ["text_composition", "text.composition"],
];

export function surfaceFeatureFlags(surface: unknown): string[] {
  if (!surface || typeof surface !== "object") return [];
  const record = surface as Record<string, unknown>;
  const flags = new Set<string>();
  for (const [key, flag] of SURFACE_FEATURES) {
    const value = record[key];
    if (value == null) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    flags.add(flag);
  }
  const fills = record.fills;
  if (Array.isArray(fills)) {
    for (const fill of fills) {
      if (!fill || typeof fill !== "object") continue;
      const paint = (fill as { paint?: { kind?: string; scale_mode?: unknown; gradient?: { kind?: string } } }).paint;
      if (paint?.kind === "gradient") {
        flags.add("paint.gradients");
        if (paint.gradient?.kind === "angular") flags.add("paint.angular");
      }
      if (paint?.kind === "image" && paint.scale_mode !== undefined) flags.add("paint.image-scale");
    }
  }
  if (record.path_open === true) flags.add("paint.strokes");
  return [...flags];
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function rgbaError(color: unknown, path: string): string | null {
  if (!color || typeof color !== "object") return `${path} must be an RGBA object`;
  const c = color as Record<string, unknown>;
  for (const channel of ["r", "g", "b", "a"] as const) {
    if (!finite(c[channel]) || !Number.isInteger(c[channel]) || (c[channel] as number) < 0 || (c[channel] as number) > 255) {
      return `${path}.${channel} must be an integer 0..255`;
    }
  }
  return null;
}

function stopsError(stops: unknown, path: string): string | null {
  if (!Array.isArray(stops) || stops.length < 2) {
    return `${path} needs at least two color stops; fewer requires an explicit change to a solid color`;
  }
  const ids = new Set<string>();
  for (let i = 0; i < stops.length; i += 1) {
    const stop = stops[i] as Record<string, unknown>;
    if (!stop || typeof stop !== "object") return `${path}[${i}] must be an object`;
    if (typeof stop.id !== "string" || stop.id.length === 0 || stop.id.length > 128) {
      return `${path}[${i}].id must be a non-empty id`;
    }
    if (ids.has(stop.id)) return `${path}[${i}].id is duplicated`;
    ids.add(stop.id);
    if (!finite(stop.offset) || stop.offset < 0 || stop.offset > 1) {
      return `${path}[${i}].offset must be between 0 and 1`;
    }
    const colorErr = rgbaError(stop.color, `${path}[${i}].color`);
    if (colorErr) return colorErr;
  }
  return null;
}

export function validateSurfaceRaw(raw: unknown, context: string): string | null {
  if (raw == null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return `${context}.surface must be an object`;
  const surface = raw as Record<string, unknown>;
  if (surface.corners != null) {
    const corners = surface.corners as Record<string, unknown>;
    if (!corners || typeof corners !== "object" || !Array.isArray(corners.radii) || corners.radii.length !== 4) {
      return `${context}.surface.corners.radii must be four numbers`;
    }
    for (const radius of corners.radii) {
      if (!finite(radius) || radius < 0) return `${context}.surface.corners.radii must be finite and >= 0`;
    }
    if (!finite(corners.smooth) || corners.smooth < 0 || corners.smooth > 1) {
      return `${context}.surface.corners.smooth must be between 0 and 1`;
    }
    if (typeof corners.proportion_lock !== "boolean") {
      return `${context}.surface.corners.proportion_lock must be a boolean`;
    }
  }
  if (surface.fills != null) {
    if (!Array.isArray(surface.fills)) return `${context}.surface.fills must be an array`;
    const err = fillsError(surface.fills, `${context}.surface.fills`);
    if (err) return err;
  }
  if (surface.strokes != null) {
    if (!Array.isArray(surface.strokes)) return `${context}.surface.strokes must be an array`;
    for (let i = 0; i < surface.strokes.length; i += 1) {
      const stroke = surface.strokes[i] as Record<string, unknown>;
      if (!stroke || typeof stroke.id !== "string") return `${context}.surface.strokes[${i}].id is required`;
      if (!finite(stroke.thickness) || stroke.thickness < 0) {
        return `${context}.surface.strokes[${i}].thickness must be >= 0`;
      }
      if (stroke.align !== "inner" && stroke.align !== "center" && stroke.align !== "outer") {
        return `${context}.surface.strokes[${i}].align is invalid`;
      }
      if (surface.path_open === true && stroke.align !== "center") {
        return "An open path can only have its stroke on the center of the line. Set the stroke to Center.";
      }
      if (stroke.cap !== "butt" && stroke.cap !== "round" && stroke.cap !== "square") {
        return `${context}.surface.strokes[${i}].cap is invalid`;
      }
      if (stroke.join !== "miter" && stroke.join !== "round" && stroke.join !== "bevel") {
        return `${context}.surface.strokes[${i}].join is invalid`;
      }
      if (!Array.isArray(stroke.dash) || stroke.dash.some((n) => !finite(n) || n < 0)) {
        return `${context}.surface.strokes[${i}].dash must be non-negative numbers`;
      }
      const colorErr = rgbaError(stroke.color, `${context}.surface.strokes[${i}].color`);
      if (colorErr) return colorErr;
      const fieldErr = strokeFieldsError(stroke, `${context}.surface.strokes[${i}]`);
      if (fieldErr) return fieldErr;
    }
  }
  if (surface.on_content != null && surface.on_content !== true) return `${context}.surface.on_content must be true`;
  if (surface.shadows != null) {
    if (!Array.isArray(surface.shadows)) return `${context}.surface.shadows must be an array`;
    for (let i = 0; i < surface.shadows.length; i += 1) {
      const shadow = surface.shadows[i] as Record<string, unknown>;
      if (!shadow || (shadow.kind !== "inner" && shadow.kind !== "outer")) {
        return `${context}.surface.shadows[${i}].kind must be inner or outer`;
      }
      for (const key of ["blur", "spread", "offset_x", "offset_y"] as const) {
        if (!finite(shadow[key]) || (key !== "offset_x" && key !== "offset_y" && (shadow[key] as number) < 0)) {
          return `${context}.surface.shadows[${i}].${key} is invalid`;
        }
      }
      const colorErr = rgbaError(shadow.color, `${context}.surface.shadows[${i}].color`);
      if (colorErr) return colorErr;
      if (shadow.behind !== undefined) {
        if (typeof shadow.behind !== "boolean") return `${context}.surface.shadows[${i}].behind must be true or false`;
        if (shadow.behind && shadow.kind !== "outer") return `${context}.surface.shadows[${i}].behind is only for a drop shadow`;
      }
    }
  }
  if (surface.blur != null) {
    const err = blurError(surface.blur, `${context}.surface.blur`);
    if (err) return err;
  }
  if (surface.more_blur != null) {
    const more = surface.more_blur;
    if (!Array.isArray(more) || more.length > MAX_MORE_BLURS) return `${context}.surface.more_blur must be a list of at most ${MAX_MORE_BLURS} blurs`;
    if (more.length > 0 && surface.blur == null) return `${context}.surface.more_blur needs a first blur`;
    for (let i = 0; i < more.length; i += 1) {
      const err = blurError(more[i], `${context}.surface.more_blur[${i}]`);
      if (err) return err;
    }
  }
  if (surface.blend != null) {
    const blend = surface.blend as Record<string, unknown>;
    if (!blend || typeof blend.mode !== "string" || blend.mode.length === 0 || typeof blend.isolated !== "boolean") {
      return `${context}.surface.blend must carry a mode and isolation flag`;
    }
  }
  if (surface.mask != null) {
    const mask = surface.mask as Record<string, unknown>;
    if (!mask || (mask.kind !== "alpha" && mask.kind !== "vector") || typeof mask.mask_id !== "string" || mask.mask_id.length === 0) {
      return `${context}.surface.mask is invalid`;
    }
  }
  if (surface.boolean != null) {
    const bool = surface.boolean as Record<string, unknown>;
    if (!bool || !["union", "subtract", "intersect", "xor"].includes(String(bool.op)) || !Array.isArray(bool.argument_ids)) {
      return `${context}.surface.boolean is invalid`;
    }
  }
  if (surface.curves != null) {
    if (!Array.isArray(surface.curves)) return `${context}.surface.curves must be an array`;
    for (let i = 0; i < surface.curves.length; i += 1) {
      const curve = surface.curves[i] as Record<string, unknown>;
      if (!curve || typeof curve.id !== "string") return `${context}.surface.curves[${i}] is invalid`;
      for (const point of ["p0", "c1", "c2", "p1"] as const) {
        const pt = curve[point] as Record<string, unknown> | undefined;
        if (!pt || !finite(pt.x) || !finite(pt.y)) return `${context}.surface.curves[${i}].${point} is invalid`;
      }
    }
  }
  if (surface.network != null) {
    const network = surface.network as Record<string, unknown>;
    if (!network || !Array.isArray(network.vertices) || !Array.isArray(network.edges) || !Array.isArray(network.regions)) {
      return `${context}.surface.network is invalid`;
    }
  }
  if (surface.image_adjust != null) {
    const adjust = surface.image_adjust as Record<string, unknown>;
    if (!adjust || !finite(adjust.exposure) || !finite(adjust.saturation) || !finite(adjust.contrast)) {
      return `${context}.surface.image_adjust parameters must be finite`;
    }
    if (adjust.decode !== "ok" && adjust.decode !== "interrupted") {
      return `${context}.surface.image_adjust.decode is invalid`;
    }
  }
  if (surface.text_composition != null) {
    const text = surface.text_composition as Record<string, unknown>;
    if (!text || (text.direction !== "ltr" && text.direction !== "rtl" && text.direction !== "auto")) {
      return `${context}.surface.text_composition.direction is invalid`;
    }
    if (typeof text.ligatures !== "boolean") return `${context}.surface.text_composition.ligatures must be a boolean`;
  }
  if (surface.path_open != null && typeof surface.path_open !== "boolean") {
    return `${context}.surface.path_open must be a boolean`;
  }
  const grid = drawingBoxError(surface.drawing_box) ?? pathBoxError(surface);
  if (grid) return `${context}.surface.${grid}`;
  return itemTokensError(surface, context);
}

function fillsError(fills: unknown[], path: string): string | null {
  const ids = new Set<string>();
  for (let i = 0; i < fills.length; i += 1) {
    const fill = fills[i] as Record<string, unknown>;
    if (!fill || typeof fill !== "object") return `${path}[${i}] must be an object`;
    if (typeof fill.id !== "string" || fill.id.length === 0 || ids.has(fill.id)) return `${path}[${i}].id is invalid`;
    ids.add(fill.id);
    if (typeof fill.visible !== "boolean") return `${path}[${i}].visible must be a boolean`;
    if (!finite(fill.opacity) || fill.opacity < 0 || fill.opacity > 1) return `${path}[${i}].opacity must be 0..1`;
    if (typeof fill.blend !== "string" || fill.blend.length === 0) return `${path}[${i}].blend must be a string`;
    const paintErr = paintError(fill.paint, `${path}[${i}].paint`);
    if (paintErr) return paintErr;
  }
  return null;
}

function paintError(value: unknown, path: string): string | null {
  const paint = value as Record<string, unknown> | undefined;
  if (!paint || typeof paint !== "object") return `${path} is required`;
  if (paint.kind === "solid") return rgbaError(paint.color, `${path}.color`);
  if (paint.kind === "image") {
    if (typeof paint.asset_ref !== "string" || paint.asset_ref.length === 0) return `${path}.asset_ref is required`;
    if (paint.status !== "ok" && paint.status !== "broken") return `${path}.status is invalid`;
    if (paint.status === "broken" && (typeof paint.repair_ref !== "string" || paint.repair_ref.length === 0)) {
      return `${path}.repair_ref is required when the image is broken`;
    }
    if (paint.scale_mode !== undefined && !(IMAGE_SCALE_MODES as readonly unknown[]).includes(paint.scale_mode)) {
      return `${path}.scale_mode must be fill, fit, crop or tile`;
    }
    if (paint.tile_scale !== undefined) {
      if (paint.scale_mode !== "tile") return `${path}.tile_scale needs scale_mode tile`;
      if (!finite(paint.tile_scale) || paint.tile_scale < MIN_TILE_SCALE || paint.tile_scale > MAX_TILE_SCALE) {
        return `${path}.tile_scale must be between ${MIN_TILE_SCALE} and ${MAX_TILE_SCALE}`;
      }
    }
    return null;
  }
  if (paint.kind !== "gradient") return `${path}.kind is invalid`;
  const gradient = paint.gradient as Record<string, unknown> | undefined;
  if (!gradient) return `${path}.gradient is required`;
  const stopErr = stopsError(gradient.stops, `${path}.gradient.stops`);
  if (stopErr) return stopErr;
  if (gradient.kind !== "linear" && gradient.kind !== "radial" && gradient.kind !== "angular") return `${path}.gradient.kind is invalid`;
  for (const key of Object.keys(gradient)) {
    if (key === "kind" || key === "stops") continue;
    if (!finite(gradient[key])) return `${path}.gradient.${key} must be finite`;
  }
  return null;
}

function strokeFieldsError(stroke: Record<string, unknown>, path: string): string | null {
  const { sides, dash_fit: fit, paint } = stroke;
  for (const end of ["start_head", "end_head"] as const) {
    if (stroke[end] !== undefined && !(STROKE_HEADS as readonly unknown[]).includes(stroke[end])) {
      return `${path}.${end} must be arrow, triangle, circle, diamond or bar`;
    }
  }
  if (sides !== undefined) {
    // Each side once, in the order of STROKE_SIDES.
    const places = Array.isArray(sides) ? sides.map((side) => (STROKE_SIDES as readonly unknown[]).indexOf(side)) : [];
    if (places.length === 0 || places.some((place, i) => place < 0 || (i > 0 && place <= places[i - 1]!))) {
      return `${path}.sides must name some of top, right, bottom and left, each once and in that order`;
    }
  }
  if (fit !== undefined && (fit !== "corners" || !(stroke.dash as number[]).some((n) => n > 0))) {
    return `${path}.dash_fit must be "corners", on a stroke with dashes`;
  }
  if (paint !== undefined) {
    if ((paint as { kind?: unknown } | null)?.kind === "solid") return `${path}.paint is a gradient or an image; one color is \`color\``;
    return paintError(paint, `${path}.paint`);
  }
  return null;
}

function blurError(value: unknown, path: string): string | null {
  const blur = value as Record<string, unknown> | null;
  if (!blur || (blur.kind !== "background" && blur.kind !== "layer") || !finite(blur.radius) || blur.radius < 0) {
    return `${path} must be a background or layer radius`;
  }
  if (blur.progressive === undefined) return null;
  const { x0, y0, x1, y1, start } = (blur.progressive ?? {}) as Record<string, unknown>;
  if (!finite(x0) || !finite(y0) || !finite(x1) || !finite(y1) || !finite(start) || start < 0 || (x0 === x1 && y0 === y1)) {
    return `${path}.progressive needs two different points and a start radius of 0 or more`;
  }
  return null;
}

/** Whether a blur of the surface changes any pixel. */
export function blurDraws(blur: unknown): boolean {
  const record = blur as { radius?: unknown; progressive?: { start?: unknown } } | null;
  return record?.radius !== 0 || (record.progressive?.start ?? 0) !== 0;
}

export function surfaceGraphError(nodes: readonly Node[]): string | null {
  const byId = new Map(nodes.map((node) => [node.id.value, node]));
  for (const node of nodes) {
    const surface = node.surface;
    if (!surface) continue;
    if (surface.mask) {
      if (surface.mask.mask_id === node.id.value) {
        return `Mask on ${node.id.value} cannot reference itself`;
      }
      if (!byId.has(surface.mask.mask_id)) {
        return `Mask ${surface.mask.mask_id} does not exist`;
      }
      if (isAncestor(byId, node.id.value, surface.mask.mask_id)) {
        return `Mask ${surface.mask.mask_id} is an ancestor of ${node.id.value}; a mask cannot contain its own ancestor`;
      }
    }
    if (surface.boolean) {
      for (const argumentId of surface.boolean.argument_ids) {
        const argument = byId.get(argumentId);
        if (!argument || argument.parent_id?.value !== node.id.value) {
          return `Boolean argument ${argumentId} must remain an editable child of ${node.id.value}`;
        }
      }
    }
  }
  return null;
}

/**
 * Make a copied layer refer to the other copies. `copyOf` gives the id of the copy of a layer, or undefined
 * for a layer that was not copied: a mask then stays the original one, which `exists` tells from a layer that
 * the document does not have. Changes `node` in place.
 */
export function pointToCopies(
  node: Node,
  copyOf: (id: string) => string | undefined,
  exists: (id: string) => boolean = () => true,
  pageOf: (id: string) => string | undefined = () => undefined,
): void {
  // Site links inside what was copied point at the copies, the rest stays.
  const remapTarget = (target: string): string => {
    if (target.startsWith("node:")) {
      const copy = copyOf(target.slice(5));
      return copy !== undefined ? `node:${copy}` : target;
    }
    if (target.startsWith("page:")) {
      const copy = pageOf(target.slice(5));
      return copy !== undefined ? `page:${copy}` : target;
    }
    return target;
  };
  retargetLinks(node, remapTarget);
  const surface = node.surface;
  if (!surface || (!surface.boolean && !surface.mask)) return;
  const next: NodeSurface = { ...surface };
  if (surface.boolean) {
    next.boolean = { ...surface.boolean, argument_ids: surface.boolean.argument_ids.map((id) => copyOf(id) ?? id) };
  }
  if (surface.mask) {
    const copy = copyOf(surface.mask.mask_id);
    if (copy !== undefined || exists(surface.mask.mask_id)) next.mask = { ...surface.mask, mask_id: copy ?? surface.mask.mask_id };
    else delete next.mask;
  }
  const kept = normalizedSurface(next);
  if (kept) node.surface = kept;
  else delete node.surface;
}

function isAncestor(byId: Map<string, Node>, startId: string, ancestorId: string): boolean {
  let current = byId.get(startId)?.parent_id?.value ?? null;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    current = byId.get(current)?.parent_id?.value ?? null;
  }
  return false;
}

/** A corner radius moved outwards by `spread`, as the editor grows a stroke (and CSS a box shadow): a sharp corner stays sharp. */
export function grownRadius(radius: number, spread: number): number {
  if (radius <= 0) return 0;
  return radius >= spread ? radius + spread : radius + spread * (1 + (radius / spread - 1) ** 3);
}

export function resolveCornerRadii(
  width: number,
  height: number,
  corners: CornerRadii,
): { radii: [number, number, number, number]; clamped: boolean } {
  const [tl, tr, br, bl] = corners.radii;
  let scale = 1;
  const limit = (sum: number, span: number) => {
    if (sum > span && sum > 0) scale = Math.min(scale, span / sum);
  };
  limit(tl + tr, Math.max(0, width));
  limit(bl + br, Math.max(0, width));
  limit(tl + bl, Math.max(0, height));
  limit(tr + br, Math.max(0, height));
  const radii: [number, number, number, number] = [tl * scale, tr * scale, br * scale, bl * scale];
  return { radii, clamped: scale < 1 - 1e-9 };
}

export function arcsOverlap(width: number, height: number, radii: readonly number[]): boolean {
  const [tl = 0, tr = 0, br = 0, bl = 0] = radii;
  const eps = 1e-4;
  return tl + tr > width + eps || bl + br > width + eps || tl + bl > height + eps || tr + br > height + eps;
}

export function setAuthoredCorner(
  corners: CornerRadii,
  index: 0 | 1 | 2 | 3,
  value: number,
): CornerRadii {
  if (corners.proportion_lock) {
    return { ...corners, radii: [value, value, value, value] };
  }
  const radii = [...corners.radii] as [number, number, number, number];
  radii[index] = value;
  return { ...corners, radii };
}

/** Local outline. The top edge begins at the resolved top-left radius. */
export function cornerOutline(
  width: number,
  height: number,
  corners: CornerRadii,
): { x: number; y: number }[] {
  const { radii } = resolveCornerRadii(width, height, corners);
  const [tl, tr, br, bl] = radii;
  const points: { x: number; y: number }[] = [
    { x: tl, y: 0 },
    { x: width - tr, y: 0 },
  ];
  points.push(cornerSample(width - tr, tr, tr, corners.smooth, 0));
  points.push({ x: width, y: tr }, { x: width, y: height - br });
  points.push(cornerSample(width - br, height - br, br, corners.smooth, 1));
  points.push({ x: width - br, y: height }, { x: bl, y: height });
  points.push(cornerSample(bl, height - bl, bl, corners.smooth, 2));
  points.push({ x: 0, y: height - bl }, { x: 0, y: tl });
  points.push(cornerSample(tl, tl, tl, corners.smooth, 3));
  return points;
}

function cornerSample(cx: number, cy: number, radius: number, smooth: number, quadrant: number): { x: number; y: number } {
  if (radius <= 0) return { x: cx, y: cy };
  const t = 0.5;
  const angle = (Math.PI / 2) * (quadrant + t);
  const circular = { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius };
  const corner = [
    { x: cx + radius, y: cy - radius },
    { x: cx + radius, y: cy + radius },
    { x: cx - radius, y: cy + radius },
    { x: cx - radius, y: cy - radius },
  ][quadrant] ?? circular;
  return {
    x: circular.x + (corner.x - circular.x) * smooth,
    y: circular.y + (corner.y - circular.y) * smooth,
  };
}

export function removeGradientStop(gradient: Gradient, stopId: string): { ok: true; gradient: Gradient } | { ok: false; message: string } {
  if (!gradient.stops.some((stop) => stop.id === stopId)) {
    return { ok: false, message: `Gradient stop ${stopId} does not exist` };
  }
  if (gradient.stops.length <= 2) {
    return {
      ok: false,
      message: "A gradient has at least two colors. To keep one, change the fill to Solid.",
    };
  }
  return { ok: true, gradient: { ...gradient, stops: gradient.stops.filter((stop) => stop.id !== stopId) } };
}

export function collapseGradientToSolid(gradient: Gradient): FillSolid {
  const stop = [...gradient.stops].sort((a, b) => a.offset - b.offset)[0] ?? gradient.stops[0]!;
  return { kind: "solid", color: { ...stop.color } };
}

export function sampleGradient(gradient: Gradient, u: number, v: number): Rgba {
  const stops = [...gradient.stops].sort((a, b) => a.offset - b.offset);
  let t = 0;
  if (gradient.kind === "linear") {
    const dx = gradient.x1 - gradient.x0;
    const dy = gradient.y1 - gradient.y0;
    const len2 = dx * dx + dy * dy;
    t = len2 === 0 ? 0 : ((u - gradient.x0) * dx + (v - gradient.y0) * dy) / len2;
  } else if (gradient.kind === "radial") {
    const distance = Math.hypot(u - gradient.cx, v - gradient.cy);
    t = gradient.r === 0 ? 0 : distance / gradient.r;
  } else {
    const degrees = (Math.atan2(v - gradient.cy, u - gradient.cx) * 180) / Math.PI - gradient.rotation;
    const wrapped = ((degrees % 360) + 360) % 360;
    t = wrapped / 360;
  }
  return sampleStops(stops, Math.min(1, Math.max(0, t)));
}

function sampleStops(stops: GradientStop[], t: number): Rgba {
  if (stops.length === 0) return { r: 0, g: 0, b: 0, a: 0 };
  if (t <= stops[0]!.offset) return { ...stops[0]!.color };
  const last = stops[stops.length - 1]!;
  if (t >= last.offset) return { ...last.color };
  for (let i = 1; i < stops.length; i += 1) {
    const right = stops[i]!;
    const left = stops[i - 1]!;
    if (t <= right.offset) {
      const span = right.offset - left.offset;
      const local = span === 0 ? 0 : (t - left.offset) / span;
      return lerpRgba(left.color, right.color, local);
    }
  }
  return { ...last.color };
}

function lerpRgba(a: Rgba, b: Rgba, t: number): Rgba {
  const channel = (from: number, to: number) => Math.round(from + (to - from) * t);
  return { r: channel(a.r, b.r), g: channel(a.g, b.g), b: channel(a.b, b.b), a: channel(a.a, b.a) };
}

export function exportAngularGradient(
  objectId: string,
  gradient: Gradient,
  support: { angular: boolean },
): { ok: true; kind: "vector" } | { ok: false; objectId: string; warning: string; offer: "raster" } {
  if (gradient.kind !== "angular" || support.angular) return { ok: true, kind: "vector" };
  return {
    ok: false,
    objectId,
    warning: `Object ${objectId} uses an angular gradient that this exporter cannot write as vectors`,
    offer: "raster",
  };
}

export interface CompositeResult {
  color: Rgba;
  repairs: string[];
}

export function compositeFills(
  fills: readonly FillLayer[],
  u: number,
  v: number,
  sampleImage: (assetRef: string, u: number, v: number) => Rgba | null,
): CompositeResult {
  let dst: Rgba = { r: 0, g: 0, b: 0, a: 0 };
  const repairs: string[] = [];
  for (const fill of fills) {
    if (!fill.visible || fill.opacity <= 0) continue;
    if (fill.blend !== "normal" && !isKnownBlend(fill.blend)) continue;
    let src: Rgba | null = null;
    if (fill.paint.kind === "solid") src = { ...fill.paint.color };
    else if (fill.paint.kind === "gradient") src = sampleGradient(fill.paint.gradient, u, v);
    else if (fill.paint.status === "broken") {
      repairs.push(fill.paint.repair_ref ?? fill.paint.asset_ref);
      continue;
    } else {
      src = sampleImage(fill.paint.asset_ref, u, v);
      if (!src) {
        repairs.push(fill.paint.repair_ref ?? fill.paint.asset_ref);
        continue;
      }
    }
    src = { ...src, a: Math.round(src.a * fill.opacity) };
    dst = fill.blend === "normal" ? sourceOver(dst, src) : blendOver(dst, src, fill.blend);
  }
  return { color: dst, repairs };
}

export function isKnownBlend(mode: string): boolean {
  return (KNOWN_BLEND_MODES as readonly string[]).includes(mode);
}

export function blendDiagnostic(mode: string): string | null {
  if (isKnownBlend(mode)) return null;
  return `Unknown blend mode "${mode}" was kept in the document and was not applied`;
}

type Rgb = Pick<Rgba, "r" | "g" | "b">;
type Triple = [number, number, number];

/**
 * One channel of a separable mode, both sides in 0..1: `s` over the backdrop `b` (W3C compositing and blending).
 * Mirrors `separable` of the Rust core.
 */
const SEPARABLE: Record<string, (b: number, s: number) => number> = {
  darken: Math.min,
  lighten: Math.max,
  "color-burn": (b, s) => (b === 1 ? 1 : s === 0 ? 0 : 1 - Math.min(1, (1 - b) / s)),
  "color-dodge": (b, s) => (b === 0 ? 0 : s === 1 ? 1 : Math.min(1, b / (1 - s))),
  overlay: (b, s) => hardLight(s, b),
  "soft-light": (b, s) => {
    if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b);
    const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
    return b + (2 * s - 1) * (d - b);
  },
  "hard-light": (b, s) => hardLight(b, s),
  difference: (b, s) => Math.abs(b - s),
  exclusion: (b, s) => b + s - 2 * b * s,
};
const hardLight = (b: number, s: number): number => (s <= 0.5 ? b * 2 * s : b + (2 * s - 1) - b * (2 * s - 1));

const lum = ([r, g, b]: Triple): number => 0.3 * r + 0.59 * g + 0.11 * b;
function withLum(color: Triple, value: number): Triple {
  const moved = color.map((c) => c + (value - lum(color))) as Triple;
  const l = lum(moved);
  const low = Math.min(...moved);
  const high = Math.max(...moved);
  let out = moved;
  if (low < 0) out = out.map((c) => l + ((c - l) * l) / (l - low)) as Triple;
  if (high > 1) out = out.map((c) => l + ((c - l) * (1 - l)) / (high - l)) as Triple;
  return out;
}
const sat = (color: Triple): number => Math.max(...color) - Math.min(...color);
function withSat(color: Triple, value: number): Triple {
  const [low, mid, high] = [0, 1, 2].sort((a, b) => color[a]! - color[b]!) as Triple;
  const out: Triple = [0, 0, 0];
  if (color[high]! > color[low]!) {
    out[mid] = ((color[mid]! - color[low]!) * value) / (color[high]! - color[low]!);
    out[high] = value;
  }
  return out;
}

/** The modes that mix the three channels together. */
const WHOLE: Record<string, (b: Triple, s: Triple) => Triple> = {
  hue: (b, s) => withLum(withSat(s, sat(b)), lum(b)),
  saturation: (b, s) => withLum(withSat(b, sat(s)), lum(b)),
  color: (b, s) => withLum(s, lum(b)),
  luminosity: (b, s) => withLum(b, lum(s)),
};

/** `src` mixed with the backdrop `dst` by a mode, without their opacities; null for a word that is no mode. */
export function blendColor(mode: string, src: Rgb, dst: Rgb): Rgb | null {
  if (mode === "normal") return { r: src.r, g: src.g, b: src.b };
  // Multiply and screen keep the whole-number arithmetic they always had.
  if (mode === "multiply") {
    const of = (s: number, d: number) => Math.trunc((s * d) / 255);
    return { r: of(src.r, dst.r), g: of(src.g, dst.g), b: of(src.b, dst.b) };
  }
  if (mode === "screen") {
    const of = (s: number, d: number) => 255 - Math.trunc(((255 - s) * (255 - d)) / 255);
    return { r: of(src.r, dst.r), g: of(src.g, dst.g), b: of(src.b, dst.b) };
  }
  const unit = (c: Rgb): Triple => [c.r / 255, c.g / 255, c.b / 255];
  const [s, b] = [unit(src), unit(dst)];
  const channel = SEPARABLE[mode];
  const mixed = channel ? (s.map((value, i) => channel(b[i]!, value)) as Triple) : WHOLE[mode]?.(b, s);
  if (!mixed) return null;
  const [r, g, blue] = mixed.map((value) => Math.round(Math.min(1, Math.max(0, value)) * 255)) as Triple;
  return { r, g, b: blue };
}

/** One channel of a mode that mixes channel by channel; null for any other word. */
export function blendChannel(mode: string, src: number, dst: number): number | null {
  if (mode in WHOLE) return null;
  return blendColor(mode, { r: src, g: src, b: src }, { r: dst, g: dst, b: dst })?.r ?? null;
}

function sourceOver(dst: Rgba, src: Rgba): Rgba {
  const sa = src.a / 255;
  const da = dst.a / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return { r: 0, g: 0, b: 0, a: 0 };
  const channel = (s: number, d: number) => Math.round((s * sa + d * da * (1 - sa)) / outA);
  return { r: channel(src.r, dst.r), g: channel(src.g, dst.g), b: channel(src.b, dst.b), a: Math.round(outA * 255) };
}

function blendOver(dst: Rgba, src: Rgba, mode: string): Rgba {
  const blended: Rgba = { ...(blendColor(mode, src, dst) ?? src), a: src.a };
  return sourceOver({ ...dst, a: 255 }, blended);
}

export function compositeIsolatedGroup(
  backdrop: Rgba,
  children: readonly Rgba[],
  mode: string,
  isolated: boolean,
): Rgba {
  if (!isolated) {
    return children.reduce((dst, src) => blendOver(dst, src, mode), backdrop);
  }
  const inner = children.reduce((dst, src) => sourceOver(dst, src), { r: 0, g: 0, b: 0, a: 0 });
  return blendOver(backdrop, inner, mode);
}

export interface StrokeSpan {
  id: string;
  align: StrokeAlign;
  thickness: number;
  inner: number;
  outer: number;
  color: Rgba;
}

export function strokeSpan(stroke: StrokeLayer): StrokeSpan | { error: string } {
  if (stroke.thickness < 0) return { error: "Stroke thickness must be >= 0" };
  if (stroke.align === "inner") {
    return { id: stroke.id, align: stroke.align, thickness: stroke.thickness, inner: -stroke.thickness, outer: 0, color: stroke.color };
  }
  if (stroke.align === "outer") {
    return { id: stroke.id, align: stroke.align, thickness: stroke.thickness, inner: 0, outer: stroke.thickness, color: stroke.color };
  }
  const half = stroke.thickness / 2;
  return { id: stroke.id, align: stroke.align, thickness: stroke.thickness, inner: -half, outer: half, color: stroke.color };
}

export function strokesToSvg(width: number, height: number, strokes: readonly StrokeLayer[], pathOpen: boolean): { ok: true; svg: string } | { ok: false; message: string } {
  if (pathOpen && strokes.some((stroke) => stroke.visible && stroke.align !== "center")) {
    return { ok: false, message: "An open path can only have its stroke on the center of the line. Set the stroke to Center." };
  }
  const body = strokes.map((stroke, index) => {
    const span = strokeSpan(stroke);
    if ("error" in span) return "";
    const inset = stroke.align === "inner" ? stroke.thickness / 2 : stroke.align === "outer" ? -stroke.thickness / 2 : 0;
    const x = inset;
    const y = inset;
    const w = width - inset * 2;
    const h = height - inset * 2;
    const dash = stroke.dash.length > 0 ? ` stroke-dasharray="${stroke.dash.join(" ")}"` : "";
    return `<g id="${stroke.id}" data-align="${stroke.align}" data-order="${index}"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${hex(stroke.color)}" stroke-width="${stroke.thickness}" stroke-linecap="${stroke.cap}" stroke-linejoin="${stroke.join}"${dash}/></g>`;
  });
  return {
    ok: true,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body.join("")}</svg>`,
  };
}

function hex(color: Rgba): string {
  const channel = (value: number) => value.toString(16).padStart(2, "0");
  return `#${channel(color.r)}${channel(color.g)}${channel(color.b)}`;
}

export function topStrokeAt(strokes: readonly StrokeLayer[], distance: number): StrokeLayer | null {
  let found: StrokeLayer | null = null;
  for (const stroke of strokes) {
    if (!stroke.visible) continue;
    const span = strokeSpan(stroke);
    if ("error" in span) continue;
    if (distance >= span.inner - 1e-6 && distance <= span.outer + 1e-6) found = stroke;
  }
  return found;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How far the soft edge of a blur has ink: the engine's Gaussian (sigma = blur / 2) ends after 3 sigma. */
function blurReach(blur: number): number {
  return blur > 0 ? Math.ceil(blur * 1.5) : 0;
}

export function shadowMargin(shadow: ShadowEffect): { left: number; top: number; right: number; bottom: number } {
  if (!shadow.visible || shadow.kind === "inner") return { left: 0, top: 0, right: 0, bottom: 0 };
  const expand = blurReach(shadow.blur) + shadow.spread;
  return {
    left: Math.max(0, expand - shadow.offset_x),
    right: Math.max(0, expand + shadow.offset_x),
    top: Math.max(0, expand - shadow.offset_y),
    bottom: Math.max(0, expand + shadow.offset_y),
  };
}

export function shadowExportBounds(bounds: Bounds, shadows: readonly ShadowEffect[]): Bounds {
  let left = bounds.x;
  let top = bounds.y;
  let right = bounds.x + bounds.width;
  let bottom = bounds.y + bounds.height;
  for (const shadow of shadows) {
    const margin = shadowMargin(shadow);
    left = Math.min(left, bounds.x - margin.left);
    top = Math.min(top, bounds.y - margin.top);
    right = Math.max(right, bounds.x + bounds.width + margin.right);
    bottom = Math.max(bottom, bounds.y + bounds.height + margin.bottom);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Auto Layout reads geometry only. Shadows never change the returned size. */
export function autoLayoutSize(bounds: Bounds, _shadows: readonly ShadowEffect[]): { width: number; height: number } {
  return { width: bounds.width, height: bounds.height };
}

export function shadowClassAt(bounds: Bounds, shadows: readonly ShadowEffect[], x: number, y: number): "outer" | "inner" | "shape" | "clear" {
  const inside = x >= bounds.x && y >= bounds.y && x < bounds.x + bounds.width && y < bounds.y + bounds.height;
  for (const shadow of shadows) {
    if (!shadow.visible) continue;
    if (shadow.kind === "outer") {
      const shifted: Bounds = {
        x: bounds.x + shadow.offset_x - shadow.spread,
        y: bounds.y + shadow.offset_y - shadow.spread,
        width: bounds.width + shadow.spread * 2 + shadow.blur,
        height: bounds.height + shadow.spread * 2 + shadow.blur,
      };
      const inShadow = x >= shifted.x && y >= shifted.y && x < shifted.x + shifted.width && y < shifted.y + shifted.height;
      if (inShadow && !inside) return "outer";
    } else if (inside) {
      const edge = Math.min(x - bounds.x, y - bounds.y, bounds.x + bounds.width - x, bounds.y + bounds.height - y);
      if (edge < shadow.spread + shadow.blur) return "inner";
    }
  }
  return inside ? "shape" : "clear";
}

export interface BlurResult {
  preview: Uint8ClampedArray;
  exportImage: Uint8ClampedArray;
  previewQuality: "full" | "reduced";
}

export function blurBackdrop(input: {
  pixels: Uint8ClampedArray;
  width: number;
  height: number;
  glass: Bounds;
  radius: number;
  budget: number;
  kind: "background" | "layer";
}): BlurResult {
  const area = Math.max(0, input.glass.width) * Math.max(0, input.glass.height);
  const cost = input.radius * area;
  const reduced = cost > input.budget;
  const previewRadius = reduced ? 0 : input.radius;
  const source = input.kind === "layer" ? input.pixels : input.pixels;
  return {
    preview: maskedBlur(source, input.width, input.height, input.glass, previewRadius),
    exportImage: maskedBlur(source, input.width, input.height, input.glass, input.radius),
    previewQuality: reduced ? "reduced" : "full",
  };
}

function maskedBlur(pixels: Uint8ClampedArray, width: number, height: number, glass: Bounds, radius: number): Uint8ClampedArray {
  const blurred = boxBlur(pixels, width, height, radius);
  const out = new Uint8ClampedArray(pixels);
  const x0 = Math.max(0, Math.floor(glass.x));
  const y0 = Math.max(0, Math.floor(glass.y));
  const x1 = Math.min(width, Math.ceil(glass.x + glass.width));
  const y1 = Math.min(height, Math.ceil(glass.y + glass.height));
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * width + x) * 4;
      out[i] = blurred[i]!;
      out[i + 1] = blurred[i + 1]!;
      out[i + 2] = blurred[i + 2]!;
      out[i + 3] = blurred[i + 3]!;
    }
  }
  return out;
}

function boxBlur(pixels: Uint8ClampedArray, width: number, height: number, radius: number): Uint8ClampedArray {
  if (radius <= 0) return new Uint8ClampedArray(pixels);
  const r = Math.floor(radius);
  const horizontal = new Uint8ClampedArray(pixels.length);
  const kernel = r * 2 + 1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let rs = 0;
      let gs = 0;
      let bs = 0;
      let as = 0;
      for (let k = -r; k <= r; k += 1) {
        const sx = Math.min(width - 1, Math.max(0, x + k));
        const i = (y * width + sx) * 4;
        rs += pixels[i]!;
        gs += pixels[i + 1]!;
        bs += pixels[i + 2]!;
        as += pixels[i + 3]!;
      }
      const o = (y * width + x) * 4;
      horizontal[o] = Math.round(rs / kernel);
      horizontal[o + 1] = Math.round(gs / kernel);
      horizontal[o + 2] = Math.round(bs / kernel);
      horizontal[o + 3] = Math.round(as / kernel);
    }
  }
  const out = new Uint8ClampedArray(pixels.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let rs = 0;
      let gs = 0;
      let bs = 0;
      let as = 0;
      for (let k = -r; k <= r; k += 1) {
        const sy = Math.min(height - 1, Math.max(0, y + k));
        const i = (sy * width + x) * 4;
        rs += horizontal[i]!;
        gs += horizontal[i + 1]!;
        bs += horizontal[i + 2]!;
        as += horizontal[i + 3]!;
      }
      const o = (y * width + x) * 4;
      out[o] = Math.round(rs / kernel);
      out[o + 1] = Math.round(gs / kernel);
      out[o + 2] = Math.round(bs / kernel);
      out[o + 3] = Math.round(as / kernel);
    }
  }
  return out;
}

export function pointInEllipse(cx: number, cy: number, rx: number, ry: number, x: number, y: number): boolean {
  if (rx <= 0 || ry <= 0) return false;
  const nx = (x - cx) / rx;
  const ny = (y - cy) / ry;
  return nx * nx + ny * ny <= 1;
}

export function maskCovers(point: Vec2, mask: Bounds, kind: "ellipse" | "rect", released: boolean, contentCovers: boolean): boolean {
  if (!contentCovers) return false;
  if (released) return true;
  if (kind === "rect") {
    return point.x >= mask.x && point.y >= mask.y && point.x < mask.x + mask.width && point.y < mask.y + mask.height;
  }
  return pointInEllipse(mask.x + mask.width / 2, mask.y + mask.height / 2, mask.width / 2, mask.height / 2, point.x, point.y);
}

export interface Aabb {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function aabbArea(box: Aabb): number {
  return Math.max(0, box.width) * Math.max(0, box.height);
}

export function intersectionArea(a: Aabb, b: Aabb): number {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  return Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
}

export function booleanArea(op: BooleanOp, a: Aabb, b: Aabb): number {
  const areaA = aabbArea(a);
  const areaB = aabbArea(b);
  const shared = intersectionArea(a, b);
  if (op === "union") return areaA + areaB - shared;
  if (op === "subtract") return areaA - shared;
  if (op === "intersect") return shared;
  return areaA + areaB - 2 * shared;
}

export function cubicAt(curve: CubicCurve, t: number): Vec2 {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const c = 3 * mt * t * t;
  const d = t * t * t;
  return {
    x: a * curve.p0.x + b * curve.c1.x + c * curve.c2.x + d * curve.p1.x,
    y: a * curve.p0.y + b * curve.c1.y + c * curve.c2.y + d * curve.p1.y,
  };
}

export function splitCubic(curve: CubicCurve, t: number): [CubicCurve, CubicCurve] {
  const lerp = (p: Vec2, q: Vec2, amount: number): Vec2 => ({
    x: p.x + (q.x - p.x) * amount,
    y: p.y + (q.y - p.y) * amount,
  });
  const p01 = lerp(curve.p0, curve.c1, t);
  const p12 = lerp(curve.c1, curve.c2, t);
  const p23 = lerp(curve.c2, curve.p1, t);
  const p012 = lerp(p01, p12, t);
  const p123 = lerp(p12, p23, t);
  const mid = lerp(p012, p123, t);
  return [
    { id: `${curve.id}-a`, p0: curve.p0, c1: p01, c2: p012, p1: mid },
    { id: `${curve.id}-b`, p0: mid, c1: p123, c2: p23, p1: curve.p1 },
  ];
}

export function curveSplitDeviation(curve: CubicCurve, t: number, samples = 101): number {
  const [left, right] = splitCubic(curve, t);
  let max = 0;
  for (let i = 0; i < samples; i += 1) {
    const u = i / (samples - 1);
    const original = cubicAt(curve, u);
    const piece = u <= t ? cubicAt(left, t === 0 ? 0 : u / t) : cubicAt(right, t === 1 ? 1 : (u - t) / (1 - t));
    max = Math.max(max, Math.hypot(original.x - piece.x, original.y - piece.y));
  }
  return max;
}

export function lockedGroupId(nodes: readonly Node[], startId: string): string | null {
  const byId = new Map(nodes.map((node) => [node.id.value, node]));
  let current: string | null = startId;
  let found: string | null = null;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    seen.add(current);
    const node = byId.get(current);
    if (!node) break;
    if (node.locked) found = node.id.value;
    current = node.parent_id?.value ?? null;
  }
  return found;
}

export function joinCurvesAllowed(groupA: string | null, groupB: string | null): { ok: true } | { ok: false; message: string } {
  if (groupA === groupB) return { ok: true };
  return { ok: false, message: "Cannot join path ends that belong to different locked groups" };
}

export function moveNetworkVertex(network: VectorNetwork, vertexId: string, x: number, y: number): VectorNetwork {
  return {
    ...network,
    vertices: network.vertices.map((vertex) => (vertex.id === vertexId ? { ...vertex, x, y } : vertex)),
  };
}

export function deleteNetworkEdge(network: VectorNetwork, edgeId: string): VectorNetwork {
  return {
    vertices: network.vertices,
    edges: network.edges.filter((edge) => edge.id !== edgeId),
    regions: network.regions.map((region) =>
      region.edge_ids.includes(edgeId)
        ? { ...region, open: true, edge_ids: region.edge_ids.filter((id) => id !== edgeId) }
        : region,
    ),
  };
}

export function applyImageAdjust(color: Rgba, adjust: ImageAdjust): Rgba {
  if (adjust.decode === "interrupted" && adjust.last_good) return { ...adjust.last_good };
  const exposure = Math.pow(2, adjust.exposure);
  const contrasted = [color.r, color.g, color.b].map((channel) => {
    const exposed = channel * exposure;
    return (exposed - 128) * (1 + adjust.contrast) + 128;
  });
  const luma = (contrasted[0] ?? 0) * 0.2126 + (contrasted[1] ?? 0) * 0.7152 + (contrasted[2] ?? 0) * 0.0722;
  const sat = 1 + adjust.saturation;
  const rgb = contrasted.map((channel) => clampByte(luma + ((channel ?? 0) - luma) * sat));
  return { r: rgb[0] ?? 0, g: rgb[1] ?? 0, b: rgb[2] ?? 0, a: color.a };
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

export interface TextRun {
  text: string;
  direction: "ltr" | "rtl";
  font_id: string;
  ligatures: string[];
}

export interface Composition {
  logical: string;
  runs: TextRun[];
  missing: { start: number; end: number; codepoint: string }[];
}

export function composeParagraph(characters: string, composition: TextComposition, hasGlyph: (codepoint: number) => boolean): Composition {
  const base = composition.direction === "auto" ? detectBase(characters) : composition.direction;
  const pieces = scriptPieces(characters);
  const ordered = base === "rtl" ? [...pieces].reverse() : pieces;
  const runs = ordered.map((piece) => ({
    text: piece.direction === "rtl" ? [...piece.text].reverse().join("") : piece.text,
    direction: piece.direction,
    font_id: piece.direction === "rtl" ? (composition.fallback_font_id ?? PINNED_ARABIC_FALLBACK_FONT_ID) : PINNED_LATIN_FONT_ID,
    ligatures: composition.ligatures ? latinLigatures(piece.text) : [],
  }));
  return { logical: characters, runs, missing: missingGlyphRanges(characters, hasGlyph) };
}

export function composeForCli(characters: string, composition: TextComposition, hasGlyph: (codepoint: number) => boolean): Composition {
  return composeParagraph(characters, composition, hasGlyph);
}

export function composeForUi(characters: string, composition: TextComposition, hasGlyph: (codepoint: number) => boolean): Composition {
  return composeParagraph(characters, composition, hasGlyph);
}

/**
 * Caret offset after one ArrowLeft/ArrowRight. With `bidi` (levels from the Rust text engine) the
 * caret moves visually through mixed LTR/RTL text; without it only the paragraph direction decides.
 */
export function visualCursorIndex(
  characters: string,
  index: number,
  arrow: "left" | "right",
  direction: "ltr" | "rtl" | "auto",
  bidi?: BidiResolver,
): number {
  if (bidi) return moveVisualCaret(characters, index, arrow, bidi).index;
  const base = direction === "auto" ? detectBase(characters) : direction;
  const step = arrow === "right" ? 1 : -1;
  const delta = base === "rtl" ? -step : step;
  return Math.max(0, Math.min(characters.length, index + delta));
}

function detectBase(characters: string): "ltr" | "rtl" {
  for (const char of characters) {
    const code = char.codePointAt(0) ?? 0;
    if (isRtl(code)) return "rtl";
    if (isLatin(code)) return "ltr";
  }
  return "ltr";
}

function isRtl(code: number): boolean {
  return (code >= 0x0590 && code <= 0x08ff) || (code >= 0xfb1d && code <= 0xfdff) || (code >= 0xfe70 && code <= 0xfeff);
}

function isLatin(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || (code >= 0x30 && code <= 0x39);
}

function scriptPieces(characters: string): { text: string; direction: "ltr" | "rtl" }[] {
  const pieces: { text: string; direction: "ltr" | "rtl" }[] = [];
  let buffer = "";
  let direction: "ltr" | "rtl" | null = null;
  const flush = () => {
    if (buffer.length > 0 && direction) pieces.push({ text: buffer, direction });
    buffer = "";
  };
  for (const char of characters) {
    const code = char.codePointAt(0) ?? 0;
    const next = isRtl(code) ? "rtl" : "ltr";
    if (char.trim() === "") {
      buffer += char;
      continue;
    }
    if (direction && next !== direction) flush();
    direction = next;
    buffer += char;
  }
  flush();
  return pieces;
}

function latinLigatures(text: string): string[] {
  const found: string[] = [];
  if (text.includes("fi")) found.push("fi");
  if (text.includes("fl")) found.push("fl");
  return found;
}

export function missingGlyphRanges(characters: string, hasGlyph: (codepoint: number) => boolean): { start: number; end: number; codepoint: string }[] {
  const ranges: { start: number; end: number; codepoint: string }[] = [];
  let index = 0;
  for (const char of characters) {
    const code = char.codePointAt(0) ?? 0;
    if (char.trim() !== "" && !hasGlyph(code)) {
      ranges.push({ start: index, end: index + char.length, codepoint: `U+${code.toString(16).toUpperCase().padStart(4, "0")}` });
    }
    index += char.length;
  }
  return ranges;
}

export function builtinImageRgba(assetRef: string): Rgba {
  if (assetRef === "test-red") return { r: 255, g: 0, b: 0, a: 255 };
  if (assetRef === "test-green") return { r: 0, g: 255, b: 0, a: 255 };
  let hash = 0;
  for (let i = 0; i < assetRef.length; i += 1) hash = Math.imul(hash, 167) + assetRef.charCodeAt(i);
  return { r: hash & 255, g: (hash >> 8) & 255, b: (hash >> 16) & 255, a: 255 };
}

export type SurfaceCommand = { ok: true; batch: Batch } | { ok: false; message: string };

export function setNodeSurfaceCommand(document: Document, id: Id, surface: NodeSurface | null): SurfaceCommand {
  const probe = structuredClone(document);
  const node = probe.manifest.pages.flatMap((page) => page.nodes).find((item) => item.id.value === id.value)
    ?? probe.components.flatMap((component) => component.nodes).find((item) => item.id.value === id.value);
  if (!node) return { ok: false, message: `Node ${id.value} not found` };
  if (surface == null) delete node.surface;
  else node.surface = surface;
  const rawErr = validateSurfaceRaw(node.surface ?? null, `node ${id.value}`);
  if (rawErr) return { ok: false, message: rawErr };
  const graphErr = surfaceGraphError(probe.manifest.pages.flatMap((page) => page.nodes));
  if (graphErr) return { ok: false, message: graphErr };
  return {
    ok: true,
    batch: {
      expected_revision: document.manifest.revision,
      operations: [{ kind: "UpdateNode", id: { value: id.value }, patch: { surface } }],
    },
  };
}

export function normalizedSurface(surface: NodeSurface | null | undefined): NodeSurface | undefined {
  if (!surface) return undefined;
  const out: NodeSurface = {};
  if (surface.corners) out.corners = surface.corners;
  if (surface.fills && surface.fills.length > 0) out.fills = surface.fills;
  if (surface.strokes && surface.strokes.length > 0) out.strokes = surface.strokes;
  if (surface.shadows && surface.shadows.length > 0) out.shadows = surface.shadows;
  if (surface.blur) out.blur = surface.blur;
  if (surface.more_blur && surface.more_blur.length > 0) out.more_blur = surface.more_blur;
  if (surface.blend) out.blend = surface.blend;
  if (surface.mask) out.mask = surface.mask;
  if (surface.boolean) out.boolean = surface.boolean;
  if (surface.curves && surface.curves.length > 0) out.curves = surface.curves;
  if (surface.network) out.network = surface.network;
  if (surface.image_adjust) out.image_adjust = surface.image_adjust;
  if (surface.text_composition) out.text_composition = surface.text_composition;
  if (surface.path_open) out.path_open = true;
  if (surface.on_content) out.on_content = true;
  // Kept as written: a value that was never valid has no effect (see icons.ts).
  if (surface.drawing_box != null) out.drawing_box = surface.drawing_box;
  if (surface.path_box != null) out.path_box = surface.path_box;
  if (surface.fill_rule != null) out.fill_rule = surface.fill_rule;
  const written = normalizedPaintFields(out);
  return Object.keys(written).length > 0 ? written : undefined;
}
