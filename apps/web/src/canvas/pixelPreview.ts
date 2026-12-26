import {
  MAX_COORDINATE,
  MAX_TILE_SCALE,
  MIN_TILE_SCALE,
  type AxisAnchor,
  type BlurEffect,
  type Document,
  type FillLayer,
  type Layout,
  type Node,
  type NodeSurface,
  type Placement,
  type Token,
  type WidthOverrideSet,
} from "@layouthero/core";
import { MAX_RENDER_SURFACE } from "./surface.ts";
import type { Camera } from "./types.ts";
import { translateNow } from "../i18n/index.ts";

export type PixelPreviewScale = "off" | 1 | 2;

export const PIXEL_GRID_MIN_ZOOM = 4;
export const MAX_PIXEL_GRID_LINES_PER_AXIS = 400;

export interface PixelPreviewSceneKey {
  wire: string;
  pageId: string;
  pixelPreviewScale: PixelPreviewScale;
}

export interface PixelGridLine {
  axis: "x" | "y";
  worldPos: number;
  screenPos: number;
}

/**
 * Guard against displaying a stale raster buffer from a previous preview scale,
 * document revision, or page. Changing `pixelPreviewScale` invalidates any cached scene immediately.
 */
export function isPixelPreviewSceneValid(
  state: { wire: string; pageId: string; pixelPreviewScale: PixelPreviewScale } | null,
  expected: PixelPreviewSceneKey,
): boolean {
  if (!state) return false;
  return (
    state.wire === expected.wire &&
    state.pageId === expected.pageId &&
    state.pixelPreviewScale === expected.pixelPreviewScale
  );
}

export function targetRasterSize(
  renderSize: { width: number; height: number },
  scale: PixelPreviewScale,
): { ok: true; width: number; height: number; rasterScale: 1 | 2 } | { ok: false; error: string } {
  const factor: 1 | 2 = scale === 2 ? 2 : 1;
  const width = Math.max(1, Math.round(renderSize.width * factor));
  const height = Math.max(1, Math.round(renderSize.height * factor));
  if (width > MAX_RENDER_SURFACE || height > MAX_RENDER_SURFACE) {
    return {
      ok: false,
      error: translateNow("cmd.pixelPreview.podgladPikselowyPrzekraczaLimitPowierzchni", { factor, width, height, maxRenderSurface: MAX_RENDER_SURFACE }),
    };
  }
  return { ok: true, width, height, rasterScale: factor };
}

function scaleBound(value: number, factor: number): number {
  if (!Number.isFinite(value)) return value;
  const scaled = value * factor;
  return Math.min(MAX_COORDINATE, Math.max(-MAX_COORDINATE, scaled));
}

function scaleLayout(layout: Layout, factor: number): Layout {
  if (layout.kind === "none") return layout;
  const padding = {
    top: scaleBound(layout.padding.top, factor),
    right: scaleBound(layout.padding.right, factor),
    bottom: scaleBound(layout.padding.bottom, factor),
    left: scaleBound(layout.padding.left, factor),
  };
  if (layout.kind === "wrap") {
    return {
      ...layout,
      gap: scaleBound(layout.gap, factor),
      row_gap: scaleBound(layout.row_gap, factor),
      padding,
    };
  }
  if (layout.kind === "grid") {
    return {
      ...layout,
      gap: scaleBound(layout.gap, factor),
      row_gap: scaleBound(layout.row_gap, factor),
      padding,
    };
  }
  return {
    ...layout,
    gap: scaleBound(layout.gap, factor),
    padding,
  };
}

function scaleTypographyObject(
  value: Record<string, unknown>,
  factor: number,
): Record<string, unknown> {
  return {
    ...value,
    ...(typeof value.font_size === "number" ? { font_size: scaleBound(value.font_size, factor) } : {}),
    ...(typeof value.line_height === "number" ? { line_height: scaleBound(value.line_height, factor) } : {}),
    ...(typeof value.letter_spacing === "number"
      ? { letter_spacing: scaleBound(value.letter_spacing, factor) }
      : {}),
  };
}

function scaleTokenModeEntry(kind: Token["kind"]["kind"], entry: unknown, factor: number): unknown {
  if (entry === null || entry === undefined || typeof entry === "string") return entry;
  if ((kind === "spacing" || kind === "radius") && typeof entry === "number") {
    return scaleBound(entry, factor);
  }
  if (kind === "typography" && typeof entry === "object" && !Array.isArray(entry)) {
    const rec = entry as Record<string, unknown>;
    if ("alias" in rec) return entry;
    return scaleTypographyObject(rec, factor);
  }
  return entry;
}

function scaleToken(token: Token, factor: number): Token {
  if (token.kind.kind === "color") return token;
  let value: unknown = token.value;
  if ((token.kind.kind === "spacing" || token.kind.kind === "radius") && typeof token.value === "number") {
    value = scaleBound(token.value, factor);
  } else if (
    token.kind.kind === "typography" &&
    token.value !== null &&
    typeof token.value === "object" &&
    !Array.isArray(token.value)
  ) {
    value = scaleTypographyObject(token.value as Record<string, unknown>, factor);
  }
  const modes = token.modes
    ? {
        ...(token.modes.light !== undefined
          ? { light: scaleTokenModeEntry(token.kind.kind, token.modes.light, factor) }
          : {}),
        ...(token.modes.dark !== undefined
          ? { dark: scaleTokenModeEntry(token.kind.kind, token.modes.dark, factor) }
          : {}),
      }
    : undefined;
  return {
    ...token,
    value,
    ...(modes ? { modes } : {}),
  };
}

/**
 * Lengths inside node.surface are CSS px like geometry, so they scale with it: corner radii, shadow
 * offset/blur/spread, stroke width and dash, blur radius and vector coordinates. Unit-less values
 * (gradient stops, opacity, fills) stay.
 */
function scaleSurface(surface: NodeSurface, factor: number): NodeSurface {
  const f = (v: number) => scaleBound(v, factor);
  const vec = (v: { x: number; y: number }) => ({ x: f(v.x), y: f(v.y) });
  // The two points of a progressive blur are fractions of the box; its two radii are lengths.
  const blurred = (blur: BlurEffect): BlurEffect => ({ ...blur, radius: f(blur.radius), ...(blur.progressive ? { progressive: { ...blur.progressive, start: f(blur.progressive.start) } } : {}) });
  return {
    ...surface,
    ...(surface.corners
      ? { corners: { ...surface.corners, radii: surface.corners.radii.map(f) as [number, number, number, number] } }
      : {}),
    ...(surface.shadows
      ? { shadows: surface.shadows.map((s) => ({ ...s, blur: f(s.blur), spread: f(s.spread), offset_x: f(s.offset_x), offset_y: f(s.offset_y) })) }
      : {}),
    ...(surface.strokes
      ? { strokes: surface.strokes.map((s) => ({ ...s, thickness: f(s.thickness), dash: s.dash.map(f) })) }
      : {}),
    ...(surface.blur ? { blur: blurred(surface.blur) } : {}),
    ...(surface.more_blur ? { more_blur: surface.more_blur.map(blurred) } : {}),
    // Curves on a grid are drawn to fit the layer, so they follow its size on their own.
    ...(surface.drawing_box?.line_fixed && surface.drawing_box.line_width !== undefined
      ? { drawing_box: { ...surface.drawing_box, line_width: f(surface.drawing_box.line_width) } }
      : {}),
    ...(surface.curves && !surface.drawing_box
      ? { curves: surface.curves.map((c) => ({ ...c, p0: vec(c.p0), c1: vec(c.c1), c2: vec(c.c2), p1: vec(c.p1) })) }
      : {}),
    ...(surface.network
      ? { network: { ...surface.network, vertices: surface.network.vertices.map((v) => ({ ...v, x: f(v.x), y: f(v.y) })) } }
      : {}),
  };
}

/** Font size, own line height and letter spacing of a text body; other values stay as they are. */
function scaleTextBody<T extends Record<string, unknown>>(body: T, factor: number): T {
  const next: Record<string, unknown> = { ...body };
  for (const key of ["font_size", "line_height", "letter_spacing"]) {
    if (typeof next[key] === "number") next[key] = scaleBound(next[key], factor);
  }
  return next as T;
}

/** The text sizes an instance override or a variant sets for a layer of the component. */
function scaleTextProperties(properties: Record<string, unknown>, factor: number): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(properties).map(([key, value]) => {
      if (typeof value === "number" && /(^|[./])text\.(font_size|line_height|letter_spacing)$/.test(key)) return [key, scaleBound(value, factor)];
      if (/(^|[./])text$/.test(key) && typeof value === "object" && value !== null && !Array.isArray(value)) {
        return [key, scaleTextBody(value as Record<string, unknown>, factor)];
      }
      return [key, value];
    }),
  );
}

function scaleNode(node: Node, factor: number): Node {
  const overrides = scaleTextProperties(node.overrides, factor);
  if (typeof overrides.radius === "number") {
    overrides.radius = scaleBound(overrides.radius, factor);
  }
  if (
    overrides.typography &&
    typeof overrides.typography === "object" &&
    !Array.isArray(overrides.typography)
  ) {
    overrides.typography = scaleTypographyObject(
      overrides.typography as Record<string, unknown>,
      factor,
    );
  }
  return {
    ...node,
    geometry: {
      ...node.geometry,
      x: scaleBound(node.geometry.x, factor),
      y: scaleBound(node.geometry.y, factor),
      width: scaleBound(node.geometry.width, factor),
      height: scaleBound(node.geometry.height, factor),
    },
    layout: scaleLayout(node.layout, factor),
    min: [scaleBound(node.min[0], factor), scaleBound(node.min[1], factor)],
    max: [scaleBound(node.max[0], factor), scaleBound(node.max[1], factor)],
    overrides,
    ...(node.surface ? { surface: scaleSurface(node.surface, factor) } : {}),
    ...(node.text ? { text: scaleTextBody(node.text, factor) } : {}),
  };
}

/**
 * The rest of the lengths: the offsets of pinned layers, the size of a repeated picture, and the width
 * ranges with the sizes they set. Without this a phone page at 2x is a tablet page.
 */
function scaleTheRest(document: Document, scale: number): Document {
  const by = (value: number) => scaleBound(value, scale);
  const pair = ([a, b]: [number, number]): [number, number] => [by(a), by(b)];
  const anchor = (at: AxisAnchor): AxisAnchor =>
    at.kind === "stretch" ? { ...at, start: by(at.start), end: by(at.end) } : { ...at, offset: by(at.offset) };
  const pinned = ({ x, y }: Placement): Placement => ({ x: anchor(x), y: anchor(y) });
  const inRange = (set: WidthOverrideSet): WidthOverrideSet => ({
    ...set,
    ...(set.size
      ? {
          size: {
            ...(set.size.width !== undefined ? { width: by(set.size.width) } : {}),
            ...(set.size.height !== undefined ? { height: by(set.size.height) } : {}),
          },
        }
      : {}),
    ...(set.min ? { min: pair(set.min) } : {}),
    ...(set.max ? { max: pair(set.max) } : {}),
    ...(set.layout ? { layout: scaleLayout(set.layout, scale) } : {}),
    ...(set.placement ? { placement: pinned(set.placement) } : {}),
  });
  const repeated = (fill: FillLayer): FillLayer =>
    fill.paint.kind === "image" && fill.paint.scale_mode === "tile"
      ? { ...fill, paint: { ...fill.paint, tile_scale: Math.max(MIN_TILE_SCALE, Math.min(MAX_TILE_SCALE, (fill.paint.tile_scale ?? 1) * scale)) } }
      : fill;
  const nodesOf = (nodes: Node[]) =>
    nodes.map((node) => ({
      ...node,
      ...(node.surface?.fills ? { surface: { ...node.surface, fills: node.surface.fills.map(repeated) } } : {}),
      ...(node.placement ? { placement: pinned(node.placement) } : {}),
      ...(node.width_overrides ? { width_overrides: node.width_overrides.map((item) => ({ ...item, set: inRange(item.set) })) } : {}),
    }));
  return {
    ...document,
    components: document.components.map((component) => ({ ...component, nodes: nodesOf(component.nodes) })),
    manifest: {
      ...document.manifest,
      ...(document.manifest.breakpoints
        ? {
            breakpoints: document.manifest.breakpoints.map((range) => ({
              ...range,
              min_width: by(range.min_width),
              max_width: range.max_width === null ? null : by(range.max_width),
            })),
          }
        : {}),
      pages: document.manifest.pages.map((page) => ({ ...page, nodes: nodesOf(page.nodes) })),
    },
  };
}

/**
 * Create a non-canonical derived document scaled by `scale` for target export raster projection.
 */
export function buildPixelPreviewDocument(document: Document, scale: number): Document {
  if (scale === 1) return document;
  return scaleTheRest({
    ...document,
    tokens: document.tokens.map((token) => scaleToken(token, scale)),
    components: document.components.map((component) => ({
      ...component,
      nodes: component.nodes.map((node) => scaleNode(node, scale)),
      ...(component.variants
        ? { variants: component.variants.map((v) => ({ ...v, properties: scaleTextProperties(v.properties, scale) })) }
        : {}),
    })),
    manifest: {
      ...document.manifest,
      pages: document.manifest.pages.map((page) => ({
        ...page,
        nodes: page.nodes.map((node) => scaleNode(node, scale)),
      })),
    },
  }, scale);
}

export function normalizeSceneBoxesFromRaster<
  T extends { x: number; y: number; width: number; height: number },
>(nodes: readonly T[], rasterScale: 1 | 2): T[] {
  if (rasterScale === 1) return [...nodes];
  return nodes.map((node) => ({
    ...node,
    x: node.x / rasterScale,
    y: node.y / rasterScale,
    width: node.width / rasterScale,
    height: node.height / rasterScale,
  }));
}

export function computePixelGridLines(input: {
  camera: Camera;
  viewSize: { width: number; height: number };
  scale: PixelPreviewScale;
  worldBounds?: { width: number; height: number } | null;
}): PixelGridLine[] {
  const { camera, viewSize, scale, worldBounds } = input;
  if (scale === "off" || !Number.isFinite(camera.zoom) || camera.zoom < PIXEL_GRID_MIN_ZOOM) {
    return [];
  }
  if (viewSize.width <= 0 || viewSize.height <= 0) return [];

  const stepWorld = 1 / scale;
  const viewMinX = camera.x;
  const viewMaxX = camera.x + viewSize.width / camera.zoom;
  const viewMinY = camera.y;
  const viewMaxY = camera.y + viewSize.height / camera.zoom;

  const minX = Math.max(worldBounds ? 0 : -Infinity, viewMinX);
  const maxX = Math.min(worldBounds ? worldBounds.width : Infinity, viewMaxX);
  const minY = Math.max(worldBounds ? 0 : -Infinity, viewMinY);
  const maxY = Math.min(worldBounds ? worldBounds.height : Infinity, viewMaxY);

  const lines: PixelGridLine[] = [];

  if (maxX > minX) {
    const startIdx = Math.ceil(minX / stepWorld);
    const endIdx = Math.floor(maxX / stepWorld);
    const count = endIdx - startIdx + 1;
    if (count > 0 && count <= MAX_PIXEL_GRID_LINES_PER_AXIS) {
      for (let i = startIdx; i <= endIdx; i += 1) {
        const worldPos = i * stepWorld;
        lines.push({
          axis: "x",
          worldPos,
          screenPos: (worldPos - camera.x) * camera.zoom,
        });
      }
    }
  }

  if (maxY > minY) {
    const startIdx = Math.ceil(minY / stepWorld);
    const endIdx = Math.floor(maxY / stepWorld);
    const count = endIdx - startIdx + 1;
    if (count > 0 && count <= MAX_PIXEL_GRID_LINES_PER_AXIS) {
      for (let i = startIdx; i <= endIdx; i += 1) {
        const worldPos = i * stepWorld;
        lines.push({
          axis: "y",
          worldPos,
          screenPos: (worldPos - camera.y) * camera.zoom,
        });
      }
    }
  }

  return lines;
}

export function extractRgbaSlice(
  rgba: Uint8Array,
  sceneWidth: number,
  rect: { x: number; y: number; width: number; height: number },
): Uint8Array {
  const out = new Uint8Array(rect.width * rect.height * 4);
  for (let row = 0; row < rect.height; row += 1) {
    const srcStart = ((rect.y + row) * sceneWidth + rect.x) * 4;
    const dstStart = row * rect.width * 4;
    out.set(rgba.subarray(srcStart, srcStart + rect.width * 4), dstStart);
  }
  return out;
}
