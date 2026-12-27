// V5-F05 (0.3.2): saved styles (`styles.saved.1`). A style holds the fills, strokes and effects of a layer under a
// name; a layer refers to it and keeps its own values, which count again when the reference is taken away.
// Mirrors `styles.rs`.

import { isValidId, ValidationError, type Document, type Id, type Node } from "./index";
import type { NodePatch } from "./commands";
import { keepModes } from "./modes";
import { fitPaintFields } from "./paintFields";
import { normalizedSurface, validateSurfaceRaw, type BlurEffect, type FillLayer, type NodeSurface, type ShadowEffect, type StrokeLayer } from "./surface";
import { itemTokenUses } from "./surfaceTokens";
import { instanceValueUses } from "./instanceValues";

export const STYLE_KINDS = ["appearance", "effects"] as const;
export type StyleKind = (typeof STYLE_KINDS)[number];

export const MAX_STYLES = 1000;

/** An appearance holds fills, strokes, shadows and blurs together; an effect style shadows and blurs only. */
export interface SavedStyle {
  id: Id;
  name: string;
  description?: string;
  kind: StyleKind;
  fills?: FillLayer[];
  strokes?: StrokeLayer[];
  shadows?: ShadowEffect[];
  blur?: BlurEffect;
  /** The blurs after the first one, as on a layer. */
  more_blur?: BlurEffect[];
}

/** The field of a layer that names a style of each kind. */
export const STYLE_FIELD = { appearance: "style", effects: "effect_style" } as const;
export type StyleField = (typeof STYLE_FIELD)[StyleKind];

const styleOf = (document: Pick<Document, "styles">, id: string | null | undefined, kind: StyleKind): SavedStyle | undefined =>
  id ? document.styles?.find((style) => style.id.value === id && style.kind === kind) : undefined;

/** The paint and the surface that the styles of a layer give it; null: it names none. */
function styled(document: Pick<Document, "styles">, node: Node): { paint: Node["paint"]; surface: NodeSurface | undefined; appearance: boolean } | null {
  const appearance = styleOf(document, node.style, "appearance");
  const effects = styleOf(document, node.effect_style, "effects");
  if (!appearance && !effects) return null;
  let surface = drawnSurface(node);
  let paint = node.paint;
  if (appearance) {
    const { fills, strokes, shadows, blur, more_blur } = appearance;
    surface = { ...surface, fills, strokes, shadows, blur, more_blur };
    // On a text the fills paint the letters; on a picture they lie over it, unless it has fills under it already.
    if (node.kind === "text" || (node.kind === "image" && appearance.fills?.length && !node.surface?.fills?.length)) surface.on_content = true;
    else if (node.kind !== "image") paint = { kind: "none" };
  }
  if (effects) surface = { ...surface, shadows: effects.shadows, blur: effects.blur, more_blur: effects.more_blur };
  const own = structuredClone(surface);
  fitPaintFields(own, node.kind);
  // Letters draw what is theirs only when they are marked.
  if (node.kind === "text" && (own.shadows?.length || own.blur)) own.on_content = true;
  return { paint, surface: normalizedSurface(own), appearance: appearance !== undefined };
}

/** The surface of a layer without what nothing draws: all an unmarked text holds. */
function drawnSurface(node: Node): NodeSurface {
  if (node.kind !== "text" || node.surface?.on_content === true) return { ...node.surface };
  const { fills: _fills, strokes: _strokes, shadows: _shadows, blur: _blur, more_blur: _more, blend: _blend, ...rest } = node.surface ?? {};
  return rest;
}

/** The layer as its styles make it look; the layer itself when it names none. The stored layer is not changed. */
export function styledNode(document: Pick<Document, "styles">, node: Node): Node {
  const given = styled(document, node);
  if (!given) return node;
  const out: Node = { ...node, paint: given.paint };
  keepModes(node, out);
  if (given.surface) out.surface = given.surface;
  else delete out.surface;
  // What the style covers, no variable of the layer paints over.
  const bindings = { ...node.token_bindings };
  delete bindings.shadow;
  if (given.appearance) {
    delete bindings.fill;
    delete out.fill_color_opacity;
  }
  if (node.token_bindings) out.token_bindings = bindings;
  return out;
}

/** The change that takes a style off a layer and leaves it looking as it did. */
export function detachedStylePatch(document: Pick<Document, "styles">, node: Node, fields: readonly StyleField[]): NodePatch {
  const patch: NodePatch = {};
  for (const field of fields) if (node[field]) patch[field] = null;
  const seen = styled(document, node);
  if (!seen) return patch;
  // Where the letters are marked from now on, what nothing drew stays out.
  const surface: NodeSurface = seen.surface?.on_content === true ? drawnSurface(node) : { ...node.surface };
  if (fields.includes("style") && styleOf(document, node.style, "appearance")) {
    const { fills, strokes, on_content } = seen.surface ?? {};
    Object.assign(surface, { fills, strokes, on_content });
    patch.paint = seen.paint;
    const bindings = { ...node.token_bindings };
    delete bindings.fill;
    if (node.token_bindings?.fill) patch.token_bindings = bindings;
    if (node.fill_color_opacity !== undefined) patch.fill_color_opacity = null;
  }
  // The shadows and the blur come from the effect style where there is one, else from the appearance.
  const effects = styleOf(document, node.effect_style, "effects") ? "effect_style" : "style";
  if (fields.includes(effects)) {
    const { shadows, blur, more_blur, on_content } = seen.surface ?? {};
    Object.assign(surface, { shadows, blur, more_blur }, node.kind === "text" ? { on_content } : {});
  }
  patch.surface = normalizedSurface(surface) ?? null;
  return patch;
}

/** The pages' and components' layers that name a style. */
export function stylePlaces(document: Pick<Document, "manifest" | "components">, styleId: string): Node[] {
  return [...document.manifest.pages.flatMap((page) => page.nodes), ...document.components.flatMap((component) => component.nodes)].filter(
    (node) => node.style === styleId || node.effect_style === styleId || instanceValueUses(node.overrides).styles.includes(styleId),
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The shape of one style as it stands in a file. An unknown kind is named: nothing of a newer file is dropped. */
export function styleShapeError(raw: unknown): string | null {
  if (!isRecord(raw)) return "must be an object";
  if (typeof raw.name !== "string") return "name must be a string";
  if (raw.description !== undefined && typeof raw.description !== "string") return "description must be a string";
  if (!(STYLE_KINDS as readonly unknown[]).includes(raw.kind)) return `kind '${String(raw.kind)}' is not known to this version`;
  if (raw.kind === "effects" && (raw.fills !== undefined || raw.strokes !== undefined)) return "an effect style holds shadows and blur only";
  return null;
}

const invalid = (message: string, id: string) => new ValidationError("INVALID_FORMAT", message, { id });

/** What the styles of a document, and the layers that name them, must satisfy. */
export function validateStyles(document: Pick<Document, "styles" | "tokens" | "manifest" | "components">): ValidationError | null {
  const styles = document.styles ?? [];
  if (styles.length > MAX_STYLES) return invalid(`A document has at most ${MAX_STYLES} styles`, styles[MAX_STYLES]!.id.value);
  const tokens = new Map(document.tokens.map((token) => [token.id.value, token]));
  const known = new Map<string, SavedStyle>();
  for (const style of styles) {
    const id = style.id.value;
    const wrong = !isValidId(id) ? "has no usable id" : !style.name.trim() ? "needs a name" : styleShapeError(style);
    const surface = { fills: style.fills, strokes: style.strokes, shadows: style.shadows, blur: style.blur, more_blur: style.more_blur };
    const items = wrong ?? validateSurfaceRaw(surface, `style '${style.name}'`);
    if (items) return invalid(wrong ? `Style '${style.name}' ${items}` : items, id);
    for (const use of itemTokenUses(surface)) {
      const token = tokens.get(use.token_id);
      if (!token) return new ValidationError("DANGLING_REFERENCE", `Style '${style.name}' uses the unknown token ${use.token_id}`, { id });
      const fits = use.property === "color" ? token.kind.kind === "color" : ["number", "spacing", "radius"].includes(token.kind.kind);
      if (!fits) return new ValidationError("ALIAS_TYPE_MISMATCH", `Style '${style.name}': token '${token.name}' is a ${token.kind.kind}, which mismatches the ${use.property}`, { id });
    }
    known.set(id, style);
  }
  for (const node of [...document.manifest.pages.flatMap((page) => page.nodes), ...document.components.flatMap((component) => component.nodes)]) {
    for (const kind of STYLE_KINDS) {
      const id = node[STYLE_FIELD[kind]];
      if (!id) continue;
      const style = known.get(id);
      if (!style) return new ValidationError("DANGLING_REFERENCE", `Layer '${node.name}' names the unknown style ${id}`, { id: node.id.value });
      if (style.kind !== kind) return invalid(`Layer '${node.name}': '${style.name}' is not an ${kind === "appearance" ? "appearance" : "effect"} style`, node.id.value);
    }
  }
  return null;
}
