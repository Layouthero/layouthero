// The paint fields of 0.2.5 that are bound to a kind of layer: a frame that does not clip
// (`paint.clip.1`), a stroke of chosen sides, with dashes fitted to the corners or a paint of its own
// (`paint.strokes.2`), and a surface drawn on the letters of a text or over a picture
// (`paint.on-content.1`). The values of the surface itself are checked in surface.ts; here is which
// layer may hold them. Mirrors `paint_fields.rs`.
import { blurDraws, rgbaError, type FillImage, type NodeSurface, type StrokeLayer } from "./surface";

export const PAINT_STROKES_FEATURE = "paint.strokes.2";
export const PAINT_CLIP_FEATURE = "paint.clip.1";
export const PAINT_ON_CONTENT_FEATURE = "paint.on-content.1";
export const PAGE_CANVAS_FEATURE = "page.canvas.1";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);

/** Kinds whose box has sides a stroke can be limited to. */
export const SIDED_KINDS: ReadonlySet<string> = new Set(["frame", "rect", "image"]);
/** Kinds whose surface can be drawn on what they show. */
export const ON_CONTENT_KINDS: ReadonlySet<string> = new Set(["text", "image"]);

/** Whether the layer cuts what is inside it at its edge. */
export function clipsContent(node: { readonly kind: string; readonly clip_content?: unknown } | null | undefined): boolean {
  return node?.kind === "frame" && node.clip_content !== false;
}

const followsPath = (surface: Record<string, unknown>): boolean =>
  surface.path_open === true || (Array.isArray(surface.curves) && surface.curves.length > 0) || isRecord(surface.network);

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
  if (surface.on_content === undefined || surface.on_content === null) return null;
  if (!ON_CONTENT_KINDS.has(kind)) return `${context}.surface.on_content is only for a text or image layer`;
  if (kind !== "text") return null;
  if (strokes.some((stroke) => Array.isArray(stroke.dash) && stroke.dash.length > 0)) {
    return `${context}: letters have no dashed outline`;
  }
  if (list(surface.shadows).some((shadow) => shadow.visible !== false)) return `${context}: a shadow is not drawn on letters`;
  if (isRecord(surface.blur) && blurDraws(surface.blur)) return `${context}: a blur is not drawn on letters`;
  if (isRecord(surface.blend) && surface.blend.mode !== "normal") return `${context}: a blend mode is not drawn on letters`;
  return null;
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

/** The surface in the form commands write it: four sides are none, and an empty drawing on content is none. */
export function normalizedPaintFields(surface: NodeSurface): NodeSurface {
  const next: NodeSurface = { ...surface };
  if (surface.strokes?.some((stroke) => stroke.sides?.length === 4)) {
    next.strokes = surface.strokes.map((stroke): StrokeLayer => {
      if (stroke.sides?.length !== 4) return stroke;
      const { sides: _all, ...rest } = stroke;
      return rest;
    });
  }
  // A value that is not `true` is left for validation to refuse.
  const empty = !surface.fills?.length && !surface.strokes?.length;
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
