// Pure helpers for the inspector "Appearance" section (ED21–ED27, ED33).
// Every edit builds a complete next `NodeSurface` and goes through
// `setNodeSurfaceCommand`, so validation, revision checks and undo stay in core.

import { commandErrorText } from "../i18n/commandErrors.ts";
import { knownCoreMessage } from "../i18n/coreMessages.ts";
import {
  collapseGradientToSolid,
  normalizedSurface,
  removeGradientStop,
  setNodeSurfaceCommand,
  type AngularGradient,
  type CornerRadii,
  type Document,
  type FillLayer,
  type FillPaint,
  type Gradient,
  type GradientStop,
  type LinearGradient,
  type Node,
  type NodeSurface,
  type RadialGradient,
  type Rgba,
  type ShadowEffect,
  type StrokeLayer,
} from "@layouthero/core";
import type { CanvasBatch } from "./types.ts";
import { formatLocaleNumber, parseLocaleNumber, type LocaleId } from "../i18n/format.ts";

export type SurfaceBuild = { ok: true; batch: CanvasBatch } | { ok: false; message: string };

/** Deep copy of the authored surface, or an empty one. */
export function cloneSurface(surface: NodeSurface | null | undefined): NodeSurface {
  return surface ? structuredClone(surface) : {};
}

/** Sets the blend mode of a layer in an edit of its surface. */
export function setLayerBlend(node: Pick<Node, "kind" | "children">, surface: NodeSurface, mode: string): void {
  // Only a layer that can hold others keeps its isolation; elsewhere "normal" leaves nothing behind.
  const holds = node.kind === "frame" || node.kind === "group" || node.children.length > 0;
  if (node.kind === "text" || node.kind === "image" || node.kind === "instance") {
    surface.blend = mode === "normal" ? null : { mode, isolated: node.kind === "instance" };
    return;
  }
  const isolated = surface.blend?.isolated === true || (holds && mode !== "normal" && (surface.blend?.mode ?? "normal") === "normal");
  surface.blend = mode === "normal" && !isolated ? null : { mode, isolated };
}

/** Build one command that replaces the node surface. Empty surfaces are removed. */
export function buildSurfaceCommand(
  document: Document,
  nodeId: string,
  next: NodeSurface,
): SurfaceBuild {
  const normalized = normalizedSurface(next);
  const built = setNodeSurfaceCommand(document, { value: nodeId }, normalized ?? null);
  // What has no sentence of its own the core says with ids and field names of the file.
  if (!built.ok) return { ok: false, message: knownCoreMessage(built.message) ?? commandErrorText({ code: "VALIDATION" }) };
  return { ok: true, batch: built.batch as CanvasBatch };
}

/** The same for an edit of the corners: the radius that the user sets replaces the token, in one undo step. */
export function buildCornersCommand(document: Document, node: Node, next: NodeSurface): SurfaceBuild {
  const built = buildSurfaceCommand(document, node.id.value, next);
  if (!built.ok || !node.token_bindings?.radius) return built;
  const free = { kind: "BindToken" as const, node_id: node.id, property: "radius" as const, token_id: null };
  return { ok: true, batch: { ...built.batch, operations: [free, ...built.batch.operations] } };
}

/** The same corners with other radii. Corners that are square again leave nothing in the file. */
export function buildRadiiCommand(document: Document, node: Node, corners: CornerRadii, radii: CornerRadii["radii"]): SurfaceBuild {
  const next = cloneSurface(node.surface);
  if (radii.every((radius) => radius === 0) && corners.smooth === 0 && !corners.proportion_lock) delete next.corners;
  else next.corners = { ...corners, radii };
  return buildCornersCommand(document, node, next);
}

/** Smallest unused `prefix-N` id in `existing`. */
export function nextSurfaceId(prefix: string, existing: readonly string[]): string {
  const used = new Set(existing);
  let n = 1;
  while (used.has(`${prefix}-${n}`)) n += 1;
  return `${prefix}-${n}`;
}

export function rgbaToHex(color: Rgba): string {
  return "#" + [color.r, color.g, color.b].map((v) => v.toString(16).padStart(2, "0")).join("");
}

export function hexToRgba(hex: string, alpha = 255): Rgba | null {
  const match = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(hex.trim());
  if (!match) return null;
  return {
    r: parseInt(match[1]!, 16),
    g: parseInt(match[2]!, 16),
    b: parseInt(match[3]!, 16),
    a: alpha,
  };
}

/**
 * Parse a dash pattern like "4 2", "4, 2" or "4; 2" with the chosen language's decimal mark.
 * Empty text is a solid line; a number that reads two ways rejects the whole pattern.
 */
export function parseDash(text: string, locale: LocaleId): number[] | null {
  const parts = text.split(/[\s;]+|,(?=\s)/).filter((part) => part.length > 0);
  const values: number[] = [];
  for (const part of parts) {
    const parsed = parseLocaleNumber(part, locale);
    if (!parsed.ok) return null;
    values.push(parsed.value);
  }
  return values;
}

export function formatDash(dash: readonly number[], locale: LocaleId): string {
  return dash.map((value) => formatLocaleNumber(value, locale)).join(" ");
}

export const DEFAULT_CORNERS: CornerRadii = { radii: [0, 0, 0, 0], smooth: 0, proportion_lock: false };

export const DEFAULT_FILL_COLOR: Rgba = { r: 204, g: 204, b: 204, a: 255 };

export type FillKind = "solid" | "linear" | "radial" | "angular" | "image";

export function fillKindOf(paint: FillPaint): FillKind {
  if (paint.kind === "solid") return "solid";
  if (paint.kind === "image") return "image";
  return paint.gradient.kind;
}

function fillColorOf(paint: FillPaint): Rgba {
  if (paint.kind === "solid") return { ...paint.color };
  if (paint.kind === "gradient") return collapseGradientToSolid(paint.gradient).color;
  return { ...DEFAULT_FILL_COLOR };
}

function stopsFor(existing: readonly GradientStop[] | null, color: Rgba): GradientStop[] {
  if (existing && existing.length >= 2) return existing.map((stop) => ({ ...stop, color: { ...stop.color } }));
  return [
    { id: "stop-1", offset: 0, color: { ...color } },
    { id: "stop-2", offset: 1, color: { r: 255, g: 255, b: 255, a: 255 } },
  ];
}

/** Default geometry for each gradient kind, in normalized node space. */
export function gradientOfKind(
  kind: "linear" | "radial" | "angular",
  stops: GradientStop[],
): Gradient {
  if (kind === "linear") return { kind, x0: 0, y0: 0.5, x1: 1, y1: 0.5, stops } satisfies LinearGradient;
  if (kind === "radial") return { kind, cx: 0.5, cy: 0.5, r: 0.5, stops } satisfies RadialGradient;
  return { kind, cx: 0.5, cy: 0.5, rotation: 0, stops } satisfies AngularGradient;
}

/** Switch the paint kind. Gradient to gradient keeps the stops; to solid it is explicit. */
export function convertFillPaint(paint: FillPaint, kind: FillKind): FillPaint {
  if (kind === "image") return paint;
  if (kind === "solid") {
    return paint.kind === "solid" ? paint : { kind: "solid", color: fillColorOf(paint) };
  }
  const existing = paint.kind === "gradient" ? paint.gradient.stops : null;
  if (paint.kind === "gradient" && paint.gradient.kind === kind) return paint;
  return { kind: "gradient", gradient: gradientOfKind(kind, stopsFor(existing, fillColorOf(paint))) };
}

export function newSolidFill(existing: readonly FillLayer[]): FillLayer {
  return {
    id: nextSurfaceId("fill", existing.map((fill) => fill.id)),
    visible: true,
    opacity: 1,
    blend: "normal",
    paint: { kind: "solid", color: { ...DEFAULT_FILL_COLOR } },
  };
}

export function newStroke(existing: readonly StrokeLayer[]): StrokeLayer {
  return {
    id: nextSurfaceId("stroke", existing.map((stroke) => stroke.id)),
    visible: true,
    thickness: 1,
    align: "center",
    cap: "butt",
    join: "miter",
    dash: [],
    color: { r: 0, g: 0, b: 0, a: 255 },
  };
}

export function newShadow(existing: readonly ShadowEffect[], kind: "inner" | "outer"): ShadowEffect {
  return {
    id: nextSurfaceId("shadow", existing.map((shadow) => shadow.id)),
    visible: true,
    kind,
    blur: 8,
    spread: 0,
    offset_x: 0,
    offset_y: 4,
    color: { r: 0, g: 0, b: 0, a: 64 },
  };
}

export function addGradientStop(gradient: Gradient): Gradient {
  const sorted = [...gradient.stops].sort((a, b) => a.offset - b.offset);
  const last = sorted[sorted.length - 1]!;
  const prev = sorted[sorted.length - 2] ?? last;
  const offset = Math.round(((prev.offset + last.offset) / 2) * 1000) / 1000;
  const color: Rgba = {
    r: Math.round((prev.color.r + last.color.r) / 2),
    g: Math.round((prev.color.g + last.color.g) / 2),
    b: Math.round((prev.color.b + last.color.b) / 2),
    a: Math.round((prev.color.a + last.color.a) / 2),
  };
  const id = nextSurfaceId("stop", gradient.stops.map((stop) => stop.id));
  return { ...gradient, stops: [...gradient.stops, { id, offset, color }] };
}

export { removeGradientStop };

/** Move `items[index]` by `delta` positions. Returns the same array at the ends. */
export function moveItem<T>(items: readonly T[], index: number, delta: number): T[] {
  const target = index + delta;
  const copy = [...items];
  if (index < 0 || index >= copy.length || target < 0 || target >= copy.length) return copy;
  const [moved] = copy.splice(index, 1);
  copy.splice(target, 0, moved!);
  return copy;
}

type Painted = Pick<Node, "kind" | "surface">;

/** The surface as it is drawn: a text that is not painted and an instance show none of the entries an old file may hold. */
export function shownSurface(node: Painted): NodeSurface {
  if ((node.kind !== "text" && node.kind !== "instance") || node.surface?.on_content === true) return node.surface ?? {};
  const { fills: _fills, strokes: _strokes, shadows: _shadows, blur: _blur, more_blur: _more, blend: _blend, ...rest } = node.surface ?? {};
  return rest;
}

/**
 * Marks fills and strokes drawn on the content of a layer (`paint.on-content.1`). `next` is an edit of
 * `shownSurface`. The fills of a picture lie over it when the first one is added here; fills that an
 * old file has under it stay where they are.
 */
export function withContentPaint(node: Painted, next: NodeSurface): NodeSurface {
  if (node.kind === "text" || node.kind === "instance") return { ...next, on_content: true };
  if (node.kind !== "image") return next;
  const has = (next.fills?.length ?? 0) > 0;
  if (has && (node.surface?.fills?.length ?? 0) === 0) return { ...next, on_content: true };
  if (has) return next;
  const { on_content: _on, ...rest } = next;
  return rest;
}
