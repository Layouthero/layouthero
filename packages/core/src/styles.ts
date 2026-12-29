// V5-F05 (0.3.2): saved styles (`styles.saved.1`). A style holds the fills, strokes and effects of a layer under a
// name; a layer refers to it and keeps its own values, which count again when the reference is taken away.
// Mirrors `styles.rs`.

import { createId, isValidId, ValidationError, type Document, type Id, type Node } from "./index";
import type { Batch, NodePatch } from "./commands";
import { keepModes } from "./modes";
import { fitPaintFields } from "./paintFields";
import { normalizedSurface, validateSurfaceRaw, type BlurEffect, type CornerRadii, type FillLayer, type NodeSurface, type ShadowEffect, type StrokeLayer } from "./surface";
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
  /** The corners of a layer, as on a layer; only an appearance style holds them (`styles.corners.1`). */
  corners?: CornerRadii;
}

/** The field of a layer that names a style of each kind. */
export const STYLE_FIELD = { appearance: "style", effects: "effect_style" } as const;
export type StyleField = (typeof STYLE_FIELD)[StyleKind];

const styleOf = (document: Pick<Document, "styles">, id: string | null | undefined, kind: StyleKind): SavedStyle | undefined =>
  id ? document.styles?.find((style) => style.id.value === id && style.kind === kind) : undefined;

/** The paint and the surface that the styles of a layer give it; null: it names none. */
function styled(document: Pick<Document, "styles">, node: Node): { paint: Node["paint"]; surface: NodeSurface | undefined; appearance: boolean; corners: boolean } | null {
  const appearance = styleOf(document, node.style, "appearance");
  const effects = styleOf(document, node.effect_style, "effects");
  if (!appearance && !effects) return null;
  let surface = drawnSurface(node);
  let paint = node.paint;
  let corners = false;
  if (appearance) {
    const { fills, strokes, shadows, blur, more_blur, corners: styleCorners } = appearance;
    surface = { ...surface, fills, strokes, shadows, blur, more_blur };
    // A text and an ellipse draw no corners of their own; every other layer takes the style's, as it
    // takes a surface's corners today.
    if (styleCorners && node.kind !== "text" && node.kind !== "ellipse") { surface.corners = styleCorners; corners = true; }
    // On a text the fills paint the letters; on a picture they lie over it, unless it has fills under it already.
    if (node.kind === "text" || (node.kind === "image" && appearance.fills?.length && !node.surface?.fills?.length)) surface.on_content = true;
    else if (node.kind !== "image") paint = { kind: "none" };
  }
  if (effects) surface = { ...surface, shadows: effects.shadows, blur: effects.blur, more_blur: effects.more_blur };
  const own = structuredClone(surface);
  fitPaintFields(own, node.kind);
  // Letters draw what is theirs only when they are marked.
  if (node.kind === "text" && (own.shadows?.length || own.blur)) own.on_content = true;
  return { paint, surface: normalizedSurface(own), appearance: appearance !== undefined, corners };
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
  // The style's corners are the layer's now; a radius variable would paint over them.
  if (given.corners) delete bindings.radius;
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
    if (seen.corners && node.kind !== "text" && node.kind !== "ellipse") surface.corners = seen.surface!.corners;
    patch.paint = seen.paint;
    const bindings = { ...node.token_bindings };
    delete bindings.fill;
    if (seen.corners && node.kind !== "text" && node.kind !== "ellipse") delete bindings.radius;
    if (node.token_bindings?.fill || (seen.corners && node.token_bindings?.radius)) patch.token_bindings = bindings;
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

/** A style in a folder, or a folder of styles; a `/` in a name makes a folder, no field holds it. */
export type StyleFolderEntry =
  | { kind: "folder"; name: string; children: StyleFolderEntry[] }
  | { kind: "style"; style: SavedStyle };

/** The name's parts, trimmed, with empty parts dropped; a name of only slashes has none. */
const nameParts = (name: string): string[] => name.split("/").map((part) => part.trim()).filter((part) => part.length > 0);

/** The styles as a tree of folders, in the order of the list; a folder stands where its first style stands. */
export function styleFolders(styles: readonly SavedStyle[] | undefined): StyleFolderEntry[] {
  const out: StyleFolderEntry[] = [];
  for (const style of styles ?? []) {
    const parts = nameParts(style.name);
    if (parts.length <= 1) { out.push({ kind: "style", style }); continue; }
    let siblings = out;
    for (const part of parts.slice(0, -1)) {
      let folder = siblings.find((entry): entry is Extract<StyleFolderEntry, { kind: "folder" }> => entry.kind === "folder" && entry.name === part);
      if (!folder) { folder = { kind: "folder", name: part, children: [] }; siblings.push(folder); }
      siblings = folder.children;
    }
    siblings.push({ kind: "style", style });
  }
  return out;
}

/**
 * One batch of `UpdateStyle` that renames every style in the folder `from` to `to`. `from` is a path of
 * any depth, compared part by part after trimming; the parts of `to` replace it. `to` empty lifts the
 * styles one level up, out of the folder named. With a `kind`, only the styles of that kind are renamed:
 * a folder of the same name in the other kind keeps its name. Without one, both kinds are renamed.
 * Two styles left with the same name are both renamed, as today; the batch alone says it, as today.
 */
export function renameStyleFolder(document: Pick<Document, "styles"> & Pick<Document, "manifest">, from: string, to: string, kind?: StyleKind): Batch {
  const fromParts = nameParts(from);
  const toParts = nameParts(to);
  const operations: Batch["operations"] = [];
  if (fromParts.length === 0) return { expected_revision: document.manifest.revision, operations };
  for (const style of document.styles ?? []) {
    if (kind !== undefined && style.kind !== kind) continue;
    const parts = nameParts(style.name);
    if (parts.length <= fromParts.length || !fromParts.every((part, index) => parts[index] === part)) continue;
    const rest = parts.slice(fromParts.length);
    // Empty `to`: out of the named folder, one level up, keeping the path above it.
    const name = toParts.length > 0 ? [...toParts, ...rest].join("/") : [...parts.slice(0, fromParts.length - 1), ...rest].join("/");
    operations.push({ kind: "UpdateStyle", id: style.id, patch: { name } });
  }
  return { expected_revision: document.manifest.revision, operations };
}

/** One batch that copies a style under `name`, with new ids for the style and every item id, put right after the original; null when there is no such style. */
export function duplicateStyle(document: Pick<Document, "styles"> & Pick<Document, "manifest">, id: string, name: string): Batch | null {
  const styles = document.styles ?? [];
  const index = styles.findIndex((style) => style.id.value === id);
  if (index < 0) return null;
  const copy = structuredClone(styles[index]!) as SavedStyle;
  copy.id = createId();
  copy.name = name;
  for (const list of [copy.fills, copy.strokes, copy.shadows]) for (const item of list ?? []) item.id = createId().value;
  return {
    expected_revision: document.manifest.revision,
    operations: [{ kind: "CreateStyle", style: copy }, { kind: "MoveStyle", id: copy.id, index: index + 1 }],
  };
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
  if (raw.kind === "effects" && raw.corners !== undefined) return "an effect style holds shadows and blur only, not corners";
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
    // The corners of a style are the corners of a surface, checked as such.
    const cornersErr = style.corners != null ? validateSurfaceRaw({ corners: style.corners }, `style '${style.name}'`) : null;
    const items = wrong ?? cornersErr ?? validateSurfaceRaw(surface, `style '${style.name}'`);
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
