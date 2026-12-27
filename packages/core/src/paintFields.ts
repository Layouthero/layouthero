// The paint fields of 0.2.5 that are bound to a kind of layer: a frame that does not clip
// (`paint.clip.1`), a stroke of chosen sides, with dashes fitted to the corners or a paint of its own
// (`paint.strokes.2`), and a surface drawn on the letters of a text or over a picture
// (`paint.on-content.1`). The values of the surface itself are checked in surface.ts; here is which
// layer may hold them. Mirrors `paint_fields.rs`.
import type { Node } from "./index";
import { ADDED_BLEND_MODES, blurDraws, rgbaError, type FillImage, type NodeSurface, type ShadowEffect, type StrokeLayer } from "./surface";

export const PAINT_STROKES_FEATURE = "paint.strokes.2";
export const PAINT_CLIP_FEATURE = "paint.clip.1";
export const PAINT_ON_CONTENT_FEATURE = "paint.on-content.1";
export const PAGE_CANVAS_FEATURE = "page.canvas.1";
export const PAINT_BLEND_FEATURE = "paint.blend.2";
export const PAINT_EFFECTS_FEATURE = "paint.effects.2";
export const PAINT_TEXT_EFFECTS_FEATURE = "paint.on-content.2";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);

/** Kinds whose box has sides a stroke can be limited to. */
export const SIDED_KINDS: ReadonlySet<string> = new Set(["frame", "rect", "image"]);
/** Kinds whose surface can be drawn on what they show; an instance takes only a blend mode there. */
export const ON_CONTENT_KINDS: ReadonlySet<string> = new Set(["text", "image", "instance"]);

/** Whether the layer cuts what is inside it at its edge. */
export function clipsContent(node: { readonly kind: string; readonly clip_content?: unknown } | null | undefined): boolean {
  return node?.kind === "frame" && node.clip_content !== false;
}

const followsPath = (surface: Record<string, unknown>): boolean =>
  surface.path_open === true || (Array.isArray(surface.curves) && surface.curves.length > 0) || isRecord(surface.network);

/** The blurs of a raw surface, the first one first. */
const blursOf = (surface: Record<string, unknown>): Record<string, unknown>[] => [...(isRecord(surface.blur) ? [surface.blur] : []), ...list(surface.more_blur)];

/** Why a layer of this kind cannot hold its paint fields. */
export function paintFieldsError(raw: { kind?: unknown; surface?: unknown; clip_content?: unknown }, context: string): string | null {
  const kind = String(raw.kind);
  const clip = raw.clip_content;
  if (clip !== undefined && clip !== null) {
    if (typeof clip !== "boolean") return `${context}.clip_content must be true or false`;
    if (kind !== "frame") return `${context}.clip_content is only for a frame`;
  }
  if (!isRecord(raw.surface)) return null;
  const surface = raw.surface;
  const strokes = list(surface.strokes);
  for (const stroke of strokes) {
    if ((stroke.sides !== undefined || stroke.dash_fit !== undefined) && (!SIDED_KINDS.has(kind) || followsPath(surface))) {
      return `${context}: stroke sides and fitted dashes are only for frames, rectangles and images`;
    }
  }
  const shadows = list(surface.shadows);
  if (kind !== "image" && followsPath(surface) && shadows.some((shadow) => shadow.behind === true)) {
    return `${context}: only a box casts a shadow behind itself`;
  }
  if (surface.on_content === undefined || surface.on_content === null) return null;
  if (!ON_CONTENT_KINDS.has(kind)) return `${context}.surface.on_content is only for a text, image or instance layer`;
  if (kind === "instance") {
    const drawn = strokes.length > 0 || list(surface.fills).length > 0 || shadows.some((shadow) => shadow.visible !== false) || blursOf(surface).some(blurDraws);
    return drawn ? `${context}: an instance takes only a blend mode` : null;
  }
  if (kind !== "text") return null;
  if (strokes.some((stroke) => Array.isArray(stroke.dash) && stroke.dash.length > 0)) {
    return `${context}: letters have no dashed outline`;
  }
  // Neither has a counterpart for letters in CSS.
  const seen = shadows.filter((shadow) => shadow.visible !== false);
  if (seen.some((shadow) => shadow.spread !== 0)) return `${context}: a shadow of letters has no spread`;
  if (seen.some((shadow) => shadow.behind === true)) return `${context}: a shadow of letters lies behind them already`;
  if (blursOf(surface).some((blur) => blur.kind === "background" && blurDraws(blur))) return `${context}: letters cannot blur what is behind them`;
  return null;
}

/**
 * Leaves out of `surface`, a copy that the caller owns, what a layer of this kind cannot hold, as `paintFieldsError`
 * says: what a saved style gives is made for any layer.
 */
export function fitPaintFields(surface: NodeSurface, kind: string): void {
  const path = followsPath(surface as Record<string, unknown>);
  if (kind === "text") {
    for (const stroke of surface.strokes ?? []) stroke.dash = [];
    // Letters cast a shadow with no spread, behind them as it is, and blur nothing that is behind them.
    for (const shadow of surface.shadows ?? []) shadow.spread = 0;
    const [blur, ...more] = [...(surface.blur ? [surface.blur] : []), ...(surface.more_blur ?? [])].filter((item) => item.kind !== "background");
    surface.blur = blur;
    surface.more_blur = more.length > 0 ? more : undefined;
  }
  if (!SIDED_KINDS.has(kind) || path) {
    for (const stroke of surface.strokes ?? []) {
      delete stroke.sides;
      delete stroke.dash_fit;
    }
  }
  if (kind === "text" || (kind !== "image" && path)) for (const shadow of surface.shadows ?? []) delete shadow.behind;
}

/** Whether a raw layer has a stroke of 0.2.5. */
export function nodeUsesStrokeFields(node: Record<string, unknown>): boolean {
  const surface = isRecord(node.surface) ? node.surface : {};
  return list(surface.strokes).some(
    (stroke) => (Array.isArray(stroke.sides) && stroke.sides.length < 4) || stroke.dash_fit !== undefined || stroke.paint !== undefined,
  );
}

export function nodeUsesClipOff(node: Record<string, unknown>): boolean {
  return node.clip_content === false;
}

export function nodeUsesOnContent(node: Record<string, unknown>): boolean {
  const surface = isRecord(node.surface) ? node.surface : {};
  return surface.on_content === true && (list(surface.fills).length > 0 || list(surface.strokes).length > 0);
}

/** Whether a raw layer blends with one of the modes of `paint.blend.2`. */
export function nodeUsesAddedBlend(node: Record<string, unknown>): boolean {
  const surface = isRecord(node.surface) ? node.surface : {};
  const modes = [...list(surface.fills).map((fill) => fill.blend), isRecord(surface.blend) ? surface.blend.mode : undefined];
  return modes.some((mode) => typeof mode === "string" && ADDED_BLEND_MODES.has(mode));
}

export function nodeUsesAddedEffects(node: Record<string, unknown>): boolean {
  const surface = isRecord(node.surface) ? node.surface : {};
  return (
    list(surface.shadows).some((shadow) => shadow.behind === true) ||
    list(surface.more_blur).length > 0 ||
    blursOf(surface).some((blur) => blur.progressive !== undefined)
  );
}

/** A text whose letters cast a shadow, blur or blend, or an instance that blends. */
export function nodeUsesTextEffects(node: Record<string, unknown>): boolean {
  const surface = isRecord(node.surface) ? node.surface : {};
  if (surface.on_content !== true) return false;
  if (node.kind === "instance") return true;
  if (node.kind !== "text") return false;
  return (
    list(surface.shadows).some((shadow) => shadow.visible !== false) ||
    blursOf(surface).some(blurDraws) ||
    (isRecord(surface.blend) && surface.blend.mode !== "normal")
  );
}

/** The surface in the form commands write it: four sides are none, a shadow that is not behind says nothing, and an empty drawing on content is none. */
export function normalizedPaintFields(surface: NodeSurface): NodeSurface {
  const next: NodeSurface = { ...surface };
  if (surface.strokes?.some((stroke) => stroke.sides?.length === 4)) {
    next.strokes = surface.strokes.map((stroke): StrokeLayer => {
      if (stroke.sides?.length !== 4) return stroke;
      const { sides: _all, ...rest } = stroke;
      return rest;
    });
  }
  if (surface.shadows?.some((shadow) => (shadow.behind as unknown) === false)) {
    next.shadows = surface.shadows.map((shadow): ShadowEffect => {
      if ((shadow.behind as unknown) !== false) return shadow;
      const { behind: _not, ...rest } = shadow;
      return rest;
    });
  }
  // A value that is not `true` is left for validation to refuse.
  const empty = !surface.fills?.length && !surface.strokes?.length && !surface.shadows?.length && !surface.blur && !surface.blend;
  if (surface.on_content === null || (surface.on_content === true && empty)) delete next.on_content;
  return next;
}

/** Every picture a surface paints with: its fills and the paints of its strokes. */
export function imagePaints(surface: NodeSurface | null | undefined): FillImage[] {
  const paints = [...(surface?.fills ?? []).map((fill) => fill.paint), ...(surface?.strokes ?? []).flatMap((stroke) => stroke.paint ?? [])];
  return paints.filter((paint): paint is FillImage => paint.kind === "image");
}

/** Why this is no canvas color of a page (`page.canvas.1`): it lies behind the frames, so it is opaque. */
export function canvasColorError(color: unknown, context: string): string | null {
  return rgbaError(color, context) ?? ((color as { a: number }).a === 255 ? null : `${context}: a canvas color is opaque`);
}

/** Whether a page of a raw document has a canvas color. */
export function documentUsesCanvasColor(document: Record<string, unknown>): boolean {
  const manifest = isRecord(document.manifest) ? document.manifest : {};
  return list(manifest.pages).some((page) => page.canvas_color !== undefined);
}

/**
 * The surface of the layer that stands for an instance: that of its component's root, with the blend mode the instance
 * means (`on_content`). An older file may hold one on an instance that nothing drew; it stays without an effect.
 */
export function instanceSurface(instance: Pick<Node, "surface">, root: Pick<Node, "kind" | "surface">): Node["surface"] {
  const blend = instance.surface?.on_content === true ? instance.surface.blend : undefined;
  if (!blend) return root.surface;
  // Letters mix once they are marked; what an unmarked text holds was never drawn and stays out.
  if (root.kind === "text" && root.surface?.on_content !== true) {
    const { fills: _fills, strokes: _strokes, shadows: _shadows, blur: _blur, more_blur: _more, ...rest } = root.surface ?? {};
    return { ...rest, on_content: true, blend };
  }
  return { ...root.surface, blend };
}
