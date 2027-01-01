// ED04 and V5-F11 (0.4.10): copy the look of a layer and paste it onto others. The clipboard is `layouthero.style`; it
// is not a part of a document. Fields of an older version keep their meaning, so that such a version reads what it
// knows and nothing else. Framework-independent: no DOM, React, SDK or network imports.

import type { Component, Document, Id, Node, NodeKind, Paint, SizeMode, Layout, TextBody, Token } from "./index";
import { PINNED_FONT_ID, parseId } from "./index";
import type { NodePatch, Operation } from "./commands";
import { CLIPBOARD_FORMAT_VERSION, STYLE_CLIPBOARD_KIND } from "./clipboard";
import { resolveInstance, validateOverrideEntry } from "./components";
import { pictureRefs } from "./assetRefs";
import { parseProjectFace } from "./projectFonts";
import { familyFace } from "./variableRanges";
import { combinedOpacity } from "./opacity";
import { keepModes } from "./modes";
import { instanceSizeMode } from "./ownSize";
import { instanceSurface } from "./paintFields";
import { detachedStylePatch, styledNode, type StyleField, type StyleKind } from "./styles";
import { dropItemTokens, itemTokenIds, itemTokenUses } from "./surfaceTokens";
import { hasHeads } from "./shapes";
import { normalizedSurface, type BlurEffect, type CornerRadii, type FillLayer, type NodeSurface, type ShadowEffect, type StrokeLayer } from "./surface";
import { scopeAllows } from "./tokenLibrary";
import { effectiveArtworkTheme, bindingAccepts, resolveNodeCorners, resolveNodeLayout, resolveNodePaint, resolveNodeTypography, TEXT_BINDING_PROPERTIES, type TokenBindingProperty, type TokenBindings } from "./tokens";
import { TEXT_LAYOUT_KEYS } from "./textLayout";
import { usableTextBody } from "./textParagraph";
import { charLength, formatRuns, runsOf } from "./textRuns";
import { boundNode } from "./variables";

/** The parts of a look, in the order a list shows them. */
export const STYLE_PARTS = ["fill", "stroke", "shadows", "blur", "blend", "corners", "opacity", "clip", "typography", "layout"] as const;
export type StylePart = (typeof STYLE_PARTS)[number];
/** What Paste style gives: the look. Layout and sizes are pasted only when asked for. */
export const LOOK_STYLE_PARTS: ReadonlySet<StylePart> = new Set(STYLE_PARTS.filter((part) => part !== "layout"));

export interface ClipboardTypography {
  font_size: number;
  font_id: string;
  /** The family of a font of the project, to name it where the other project does not have the file. */
  family?: string;
  extras: Record<string, unknown>;
}

/** A saved style by id and name: another project may have another style under the same id. */
export interface ClipboardSavedStyle {
  id: string;
  name: string;
}

const SEEN_TEXT_KEYS = ["font_size", "font_id", "line_height", "letter_spacing", "paragraph_spacing", "paragraph_indent"] as const;
type SeenTextKey = (typeof SEEN_TEXT_KEYS)[number];

/** What was seen on the source. Used where a variable or a saved style does not come along. */
export interface ClipboardSeenValues {
  paint?: Paint;
  fills?: FillLayer[];
  strokes?: StrokeLayer[];
  shadows?: ShadowEffect[];
  blurs?: BlurEffect[];
  corners?: CornerRadii | null;
  opacity?: number;
  typography?: Partial<Pick<TextBody, SeenTextKey>>;
  /** The family of the seen font, where it is a font of the project. */
  family?: string;
  layout?: Layout;
  min?: [number, number];
  max?: [number, number];
}

export interface ClipboardStyleFields {
  paint?: Paint;
  layout?: Layout;
  size_mode?: [SizeMode, SizeMode];
  min?: [number, number];
  max?: [number, number];
  typography?: ClipboardTypography;
  token_bindings?: TokenBindings;
  /** The factor of the fill token (`tokens.types.2`). */
  fill_color_opacity?: number;
  strokes?: StrokeLayer[];
  /** Fills drawn on the letters of a text or over a picture (`paint.on-content.1`): an older version reads these. */
  content_fills?: FillLayer[];
  /** All fills that are drawn, pictures too. */
  fills?: FillLayer[];
  /** The pictures that strokes are painted with, by stroke id: an older version takes the strokes without them. */
  stroke_pictures?: Record<string, Paint>;
  /** Of a frame: whether it cuts what is outside it (`paint.clip.1`). */
  clip_content?: boolean;
  effects?: Pick<NodeSurface, "shadows" | "blur" | "more_blur" | "blend">;
  corners?: CornerRadii;
  opacity?: number;
  /** The saved styles of the layer (`styles.saved.1`), in place of the values that they cover. */
  style?: ClipboardSavedStyle;
  effect_style?: ClipboardSavedStyle;
  /** The parts this text says in full: what one of them does not hold, the source did not have. */
  parts?: StylePart[];
  /** The names of the variables used, by id. */
  variables?: Record<string, string>;
  seen?: ClipboardSeenValues;
  /**
   * One copied item, added on top of the layer's list. It stands apart from the lists above, which replace: an older
   * version does not know it and changes nothing, rather than replacing a list with one item.
   */
  add?: { fills?: FillLayer[]; strokes?: StrokeLayer[]; shadows?: ShadowEffect[]; blurs?: BlurEffect[] };
}

export interface ClipboardStyle {
  kind: typeof STYLE_CLIPBOARD_KIND;
  format_version: typeof CLIPBOARD_FORMAT_VERSION;
  source_kind: NodeKind;
  fields: ClipboardStyleFields;
}

/** Bindings that are what a layer says, where it stands or how large it is: a look leaves them alone. */
const CONTENT_BINDING_PROPS: readonly TokenBindingProperty[] = ["width", "height", "visible", "characters", "rotation"];

const BINDINGS_OF: Partial<Record<StylePart, readonly TokenBindingProperty[]>> = {
  fill: ["fill"],
  corners: ["radius"],
  opacity: ["opacity"],
  shadows: ["shadow"],
  typography: ["typography", "font_size", "line_height", "letter_spacing", "paragraph_spacing", "paragraph_indent", "font_weight", "font_family", "text_case"],
  layout: ["gap", "padding", "row_gap", "padding_top", "padding_right", "padding_bottom", "padding_left", "min_width", "max_width", "min_height", "max_height"],
};
/** The field of a style that a variable of "Layout and sizes" sets. */
const SIZE_FIELD_OF: Partial<Record<TokenBindingProperty, "layout" | "min" | "max">> = {
  gap: "layout", row_gap: "layout", padding: "layout", padding_top: "layout", padding_right: "layout", padding_bottom: "layout", padding_left: "layout",
  min_width: "min", min_height: "min", max_width: "max", max_height: "max",
};
/** What of a text each variable sets. */
const TEXT_KEYS_OF: Partial<Record<TokenBindingProperty, readonly SeenTextKey[]>> = {
  typography: ["font_size", "font_id", "line_height", "letter_spacing"],
  font_size: ["font_size"], line_height: ["line_height"], letter_spacing: ["letter_spacing"],
  paragraph_spacing: ["paragraph_spacing"], paragraph_indent: ["paragraph_indent"],
  font_weight: ["font_id"], font_family: ["font_id"],
};
const partOfBinding = (property: TokenBindingProperty): StylePart | undefined => STYLE_PARTS.find((part) => BINDINGS_OF[part]?.includes(property));

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const hasPath = (node: Node): boolean => (node.surface?.curves?.length ?? 0) > 0 || node.surface?.network != null;

/** The parts a layer of this kind can hold itself. */
export function lookPartsOf(node: Node): Set<StylePart> {
  const base: StylePart[] = ["blend", "opacity", "layout"];
  if (node.kind === "group" || node.kind === "instance") return new Set(base);
  const parts = new Set<StylePart>([...base, "fill", "stroke", "shadows", "blur"]);
  if ((node.kind === "frame" || node.kind === "rect") && !hasPath(node) && !node.surface?.drawing_box) parts.add("corners");
  if (node.kind === "frame") parts.add("clip");
  if (node.kind === "text") parts.add("typography");
  return parts;
}

interface DrawnLook {
  fills: FillLayer[];
  strokes: StrokeLayer[];
  shadows: ShadowEffect[];
  blurs: BlurEffect[];
  blend: NodeSurface["blend"] | undefined;
}

/** What the surface of a layer draws: an unmarked text or instance keeps entries that nothing draws. */
function drawn(node: Node): DrawnLook {
  const surface = node.surface ?? {};
  const onContent = surface.on_content === true;
  if ((node.kind === "text" || node.kind === "instance") && !onContent) return { fills: [], strokes: [], shadows: [], blurs: [], blend: node.kind === "text" ? undefined : surface.blend };
  return {
    fills: (node.kind === "text" || node.kind === "image") && !onContent ? [] : (surface.fills ?? []),
    strokes: surface.strokes ?? [],
    shadows: surface.shadows ?? [],
    blurs: [...(surface.blur ? [surface.blur] : []), ...(surface.more_blur ?? [])],
    blend: surface.blend,
  };
}

const roundedCorners = (corners: CornerRadii | null | undefined): CornerRadii | undefined =>
  corners && (corners.radii.some((radius) => radius > 0) || corners.smooth > 0) ? corners : undefined;

/** The layer that stands for an instance, as it is seen; null where its component is not there. */
function seenInstance(document: Document, node: Node): { layer: Node; radius: unknown; rootOpacity: number } | null {
  const resolved = resolveInstance(document, node, effectiveArtworkTheme(document));
  const component: Component | undefined = document.components.find((item) => item.id.value === resolved.component_id?.value);
  const root = component && resolved.resolved_nodes.find((item) => item.template_node_id.value === component.root_node_id.value);
  if (!root) return null;
  const layer: Node = {
    ...root.node,
    paint: root.effective_paint,
    layout: root.effective_layout,
    size_mode: instanceSizeMode(root.node, node),
    min: node.min,
    max: node.max,
  };
  const opacity = combinedOpacity(node, root.node);
  if (opacity === undefined) delete layer.opacity;
  else layer.opacity = opacity;
  if (node.surface?.on_content) layer.surface = instanceSurface(node, layer) ?? null;
  // A radius of the instance's own counts for all four corners, as the renderer draws it.
  if (typeof root.node.overrides.radius === "number") {
    const radius = root.node.overrides.radius;
    layer.surface = { ...layer.surface, corners: { radii: [radius, radius, radius, radius], smooth: layer.surface?.corners?.smooth ?? 0, proportion_lock: true } };
  }
  keepModes(root.node, layer);
  return { layer, radius: root.node.overrides.radius, rootOpacity: root.node.opacity ?? 1 };
}

/**
 * Extract appearance only: no position, content, name, id or bindings to assets. `document` holds the saved styles,
 * the variables and the components: what is copied is what is seen. Where a saved style is used, the style goes along
 * and the layer's own hidden values stay behind.
 */
export function copyNodeStyle(node: Node, document?: Partial<Document>): ClipboardStyle {
  const full = document?.tokens && document.manifest ? (document as Document) : null;
  const instance = node.kind === "instance" && full?.components ? seenInstance(full, node) : null;
  // The opacity variable of an instance is its own: no layer of the component holds it.
  const faded = instance ? node.token_bindings?.opacity : undefined;
  const source = !instance ? node : faded ? { ...instance.layer, token_bindings: { ...instance.layer.token_bindings, opacity: faded } } : instance.layer;
  if (faded) keepModes(instance!.layer, source);
  const theme = full ? effectiveArtworkTheme(full) : "light";
  const shown = full ? boundNode(full, source, theme) : document?.styles ? styledNode({ styles: document.styles }, source) : source;
  const holds = lookPartsOf(source);
  const look = drawn(source);

  const fields: ClipboardStyleFields = {
    layout: clone(source.layout),
    size_mode: clone(source.size_mode),
    min: clone(source.min),
    max: clone(source.max),
    parts: STYLE_PARTS.filter((part) => holds.has(part)),
  };
  if (holds.has("fill")) fields.paint = clone(source.paint);
  if (source.token_bindings) {
    const bindings: TokenBindings = clone(source.token_bindings);
    for (const prop of CONTENT_BINDING_PROPS) delete bindings[prop];
    for (const [prop, ref] of Object.entries(bindings)) {
      const part = partOfBinding(prop as TokenBindingProperty);
      if (!ref || (part && !holds.has(part))) delete bindings[prop as TokenBindingProperty];
    }
    if (Object.keys(bindings).length > 0) fields.token_bindings = bindings;
    if (bindings.fill && source.fill_color_opacity !== undefined) fields.fill_color_opacity = source.fill_color_opacity;
  }
  if (source.kind === "text") {
    const body: Partial<TextBody> = usableTextBody(source.text) ?? { characters: "", font_size: 16, font_id: PINNED_FONT_ID };
    const extras: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(body)) {
      // Ranges and the language belong to the letters of their text, not to the look of a layer.
      if (key === "characters" || key === "font_size" || key === "font_id" || key === "runs" || key === "language") continue;
      extras[key] = clone(value);
    }
    const face = parseProjectFace(body.font_id);
    const family = face && document?.fonts?.find((font) => font.sha256 === face.sha256)?.family;
    fields.typography = { font_size: body.font_size ?? 16, font_id: body.font_id ?? PINNED_FONT_ID, ...(family ? { family } : {}), extras };
  }
  if (source.kind === "frame") fields.clip_content = source.clip_content !== false;

  if (holds.has("stroke") && look.strokes.length > 0) {
    const pictures: Record<string, Paint> = {};
    fields.strokes = clone(look.strokes).map((stroke) => {
      if (stroke.paint?.kind === "image") {
        pictures[stroke.id] = stroke.paint as unknown as Paint;
        delete stroke.paint;
      }
      return stroke;
    });
    if (Object.keys(pictures).length > 0) fields.stroke_pictures = pictures;
  }
  if (holds.has("fill") && look.fills.length > 0) {
    fields.fills = clone(look.fills);
    const onContent = source.surface?.on_content === true;
    const painted = onContent ? fields.fills.filter((fill) => fill.paint.kind !== "image") : [];
    if (painted.length > 0) fields.content_fills = clone(painted);
  }
  const effects = {
    ...(holds.has("shadows") && look.shadows.length ? { shadows: look.shadows } : {}),
    ...(holds.has("blur") && look.blurs.length ? { blur: look.blurs[0] } : {}),
    ...(holds.has("blur") && look.blurs.length > 1 ? { more_blur: look.blurs.slice(1) } : {}),
    ...(look.blend && (look.blend.mode !== "normal" || look.blend.isolated) ? { blend: look.blend } : {}),
  };
  if (Object.keys(effects).length > 0) fields.effects = clone(effects);

  const radius = full && holds.has("corners") ? resolveNodeCorners(full, source, theme) : null;
  const corners = holds.has("corners") ? roundedCorners(instance?.radius !== undefined ? radius : source.surface?.corners) : undefined;
  if (corners) fields.corners = clone(corners);
  if (source.opacity != null && source.opacity < 1) fields.opacity = source.opacity;

  const saved = (id: string | null | undefined, kind: StyleKind): ClipboardSavedStyle | undefined => {
    const found = document?.styles?.find((style) => style.id.value === id && style.kind === kind);
    return found && { id: found.id.value, name: found.name };
  };
  const appearance = saved(source.style, "appearance");
  const effectStyle = saved(source.effect_style, "effects");
  if (appearance) {
    fields.style = appearance;
    delete fields.paint;
    delete fields.strokes;
    delete fields.stroke_pictures;
    delete fields.content_fills;
    delete fields.fills;
    delete fields.token_bindings?.fill;
    delete fields.fill_color_opacity;
  }
  if (effectStyle) fields.effect_style = effectStyle;
  // The shadows and blurs that are seen come from a style; the blend mode is the layer's own.
  if ((appearance || effectStyle) && fields.effects) {
    const { blend } = fields.effects;
    if (blend) fields.effects = { blend };
    else delete fields.effects;
  }
  if (appearance || effectStyle) delete fields.token_bindings?.shadow;

  if (full) {
    const uses = [...Object.values(fields.token_bindings ?? {}).map((ref) => ref!.value), ...itemTokenIds(shown.surface)];
    if (uses.length > 0) fields.variables = Object.fromEntries(full.tokens.filter((token) => uses.includes(token.id.value)).map((token) => [token.id.value, token.name]));
    // What stands for a variable or a style that does not come along.
    if (uses.length > 0 || appearance || effectStyle) {
      const seen = drawn(shown);
      const type = shown.kind === "text" ? resolveNodeTypography(full, shown, theme) : null;
      // A text style from a variable lies over the stored values, its family and weight too.
      const letters = shown.kind === "text" && shown.text ? { ...shown.text } : null;
      if (letters && type) {
        const styled = familyFace(type.font_family, type.font_weight, full.fonts);
        Object.assign(letters, { font_size: type.font_size, line_height: type.line_height, ...(type.letter_spacing === undefined ? {} : { letter_spacing: type.letter_spacing }), ...(styled ? { font_id: styled.id } : {}) });
      }
      const rounded = holds.has("corners") ? roundedCorners(resolveNodeCorners(full, shown, theme) ?? shown.surface?.corners) : undefined;
      const seenFace = parseProjectFace(letters?.font_id);
      const seenFamily = seenFace && document?.fonts?.find((font) => font.sha256 === seenFace.sha256)?.family;
      fields.seen = clone({
        ...(holds.has("fill") ? { paint: resolveNodePaint(full, shown, theme), fills: seen.fills } : {}),
        ...(holds.has("stroke") ? { strokes: seen.strokes } : {}),
        ...(holds.has("shadows") ? { shadows: seen.shadows } : {}),
        ...(holds.has("blur") ? { blurs: seen.blurs } : {}),
        ...(holds.has("corners") ? { corners: rounded ?? null } : {}),
        // The instance fades on top of what its component fades.
        opacity: (shown.opacity ?? 1) * (faded ? instance!.rootOpacity : 1),
        layout: resolveNodeLayout(full, shown, theme),
        min: shown.min,
        max: shown.max,
        ...(letters ? { typography: Object.fromEntries(SEEN_TEXT_KEYS.map((key) => [key, letters[key] ?? undefined])) } : {}),
        ...(seenFamily ? { family: seenFamily } : {}),
      });
    }
  }
  return { kind: STYLE_CLIPBOARD_KIND, format_version: CLIPBOARD_FORMAT_VERSION, source_kind: node.kind, fields };
}

/** A maximum from here up limits nothing, as the inspector reads it. */
const NO_LIMIT = 10_000;

/** The parts a copied style has something in, in the order a list shows them. */
export function clipboardStyleParts(style: ClipboardStyle): StylePart[] {
  const { fields } = style;
  const incoming = incomingOf(fields);
  const seen = fields.seen ?? {};
  const bound = (part: StylePart) => Object.keys(fields.token_bindings ?? {}).some((name) => partOfBinding(name as TokenBindingProperty) === part);
  const styled = fields.style !== undefined;
  const cast = styled || fields.effect_style !== undefined;
  const has: Record<StylePart, boolean> = {
    fill: bound("fill") || (styled ? seen.paint?.kind !== "none" || (seen.fills?.length ?? 0) > 0 : (incoming.paint !== undefined && incoming.paint.kind !== "none") || (incoming.fills?.length ?? 0) > 0),
    stroke: ((styled ? seen.strokes : incoming.strokes)?.length ?? 0) > 0,
    shadows: bound("shadows") || ((cast ? seen.shadows : incoming.shadows)?.length ?? 0) > 0,
    blur: ((cast ? seen.blurs : incoming.blurs)?.length ?? 0) > 0,
    blend: (incoming.blend?.mode ?? "normal") !== "normal",
    corners: bound("corners") || Boolean(incoming.corners),
    opacity: bound("opacity") || (incoming.opacity ?? 1) < 1,
    clip: incoming.clip === false,
    typography: fields.typography !== undefined,
    layout:
      bound("layout") ||
      (fields.layout !== undefined && fields.layout.kind !== "none") ||
      (fields.size_mode ?? []).some((mode) => mode !== "fixed") ||
      (fields.min ?? []).some((value) => value > 0) ||
      (fields.max ?? []).some((value) => value < NO_LIMIT),
  };
  const added: Partial<Record<StylePart, readonly unknown[] | undefined>> = { fill: fields.add?.fills, stroke: fields.add?.strokes, shadows: fields.add?.shadows, blur: fields.add?.blurs };
  return STYLE_PARTS.filter((part) => has[part] || (added[part]?.length ?? 0) > 0);
}

/** How many of the chosen layers take nothing of a part, or only a part of it. */
export type StyleTargetGaps = Partial<Record<StylePart, { none: number; partly: number }>>;

/** What the chosen layers cannot hold of a copied style, to be said before it is pasted. */
export function styleTargetGaps(document: Document, style: ClipboardStyle, targetIds: readonly string[]): StyleTargetGaps {
  const gaps: StyleTargetGaps = {};
  const lookup = new Lookup(document);
  const targets = targetIds.flatMap((id) => lookup.node(id) ?? []).filter((target) => !lookup.leftAlone(target));
  for (const part of clipboardStyleParts(style)) {
    for (const target of targets) {
      const { applied, skipped } = applyWith(lookup, document, style, target, new Set([part]));
      if (skipped.length === 0) continue;
      const count = (gaps[part] ??= { none: 0, partly: 0 });
      // A style that stays behind is no lack of the layer: its values are written.
      if (skipped.every((name) => name === "style" || name === "effect_style")) continue;
      count[applied.length === 0 ? "none" : "partly"] += 1;
    }
    if (gaps[part] && gaps[part]!.none === 0 && gaps[part]!.partly === 0) delete gaps[part];
  }
  return gaps;
}

/** What "Copy" on one item, "Copy all" on a heading and "Copy corners" take. */
export type StylePiece =
  | { kind: "paint" }
  | { kind: "fill" | "stroke" | "shadow"; id: string }
  | { kind: "blur"; index: number }
  | { kind: "fills" | "strokes" | "shadows" | "blurs" | "corners" };

const withVariables = (document: Document, fields: ClipboardStyleFields): ClipboardStyleFields => {
  const uses = [...Object.values(fields.token_bindings ?? {}).map((ref) => ref!.value), ...itemTokenIds({ fills: fields.add?.fills ?? fields.fills, strokes: fields.add?.strokes ?? fields.strokes, shadows: fields.add?.shadows ?? fields.effects?.shadows })];
  return uses.length > 0 ? { ...fields, variables: Object.fromEntries(document.tokens.filter((token) => uses.includes(token.id.value)).map((token) => [token.id.value, token.name])) } : fields;
};

/**
 * Copies a part of a look. What a saved style gives is copied as the values it gives, so that one item of a styled
 * layer can be put on another.
 */
export function copyStylePiece(node: Node, document: Document, piece: StylePiece): ClipboardStyle {
  const theme = effectiveArtworkTheme(document);
  // The layer as it stands, with what its styles give written on it.
  const source = node.kind === "instance" ? (seenInstance(document, node)?.layer ?? node) : node;
  const plain: Node = { ...styledNode(document, source) };
  delete plain.style;
  delete plain.effect_style;
  const whole = copyNodeStyle(plain, document);
  const all = whole.fields;
  const shown = boundNode(document, plain, theme);
  const look = drawn(plain);
  const valueSeen = drawn(shown);
  const seenOf = (list: "fills" | "strokes" | "shadows") => (itemTokenUses({ [list]: look[list] }).length > 0 ? { [list]: clone(valueSeen[list]) } : {});
  const bound = (property: TokenBindingProperty) => (all.token_bindings?.[property] ? { token_bindings: { [property]: all.token_bindings[property] } as TokenBindings } : {});
  let fields: ClipboardStyleFields = {};

  if (piece.kind === "paint") {
    const paint = resolveNodePaint(document, shown, theme);
    const token = plain.token_bindings?.fill?.value;
    if (paint.kind === "solid") {
      const color = { r: paint.r, g: paint.g, b: paint.b, a: paint.a };
      const factor = plain.fill_color_opacity;
      fields.add = { fills: [{ id: "fill-1", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color, ...(token ? { color_token: token, ...(factor === undefined ? {} : { color_opacity: factor }) } : {}) } }] };
    }
  } else if (piece.kind === "fill") {
    fields = { add: { fills: clone(look.fills.filter((item) => item.id === piece.id)) }, seen: seenOf("fills") };
  } else if (piece.kind === "stroke") {
    fields = { add: { strokes: clone(look.strokes.filter((item) => item.id === piece.id)) }, seen: seenOf("strokes") };
  } else if (piece.kind === "shadow") {
    fields = { add: { shadows: clone(look.shadows.filter((item) => item.id === piece.id)) }, seen: seenOf("shadows") };
  } else if (piece.kind === "blur") {
    fields = { add: { blurs: clone(look.blurs.slice(piece.index, piece.index + 1)) } };
  } else if (piece.kind === "fills") {
    fields = {
      parts: ["fill"],
      ...(all.paint ? { paint: all.paint } : {}),
      ...(all.fills ? { fills: all.fills } : {}),
      ...(all.content_fills ? { content_fills: all.content_fills } : {}),
      ...bound("fill"),
      ...(all.fill_color_opacity === undefined ? {} : { fill_color_opacity: all.fill_color_opacity }),
      ...(all.seen ? { seen: { ...(all.seen.paint ? { paint: all.seen.paint } : {}), ...seenOf("fills") } } : {}),
    };
  } else if (piece.kind === "strokes") {
    fields = { parts: ["stroke"], ...(all.strokes ? { strokes: all.strokes } : {}), ...(all.stroke_pictures ? { stroke_pictures: all.stroke_pictures } : {}), seen: seenOf("strokes") };
  } else if (piece.kind === "shadows") {
    fields = { parts: ["shadows"], ...(all.effects?.shadows ? { effects: { shadows: all.effects.shadows } } : {}), ...bound("shadow"), seen: all.token_bindings?.shadow ? { shadows: clone(valueSeen.shadows) } : seenOf("shadows") };
  } else if (piece.kind === "blurs") {
    const { blur, more_blur } = all.effects ?? {};
    fields = { parts: ["blur"], ...(blur ? { effects: { blur, ...(more_blur ? { more_blur } : {}) } } : {}) };
  } else {
    fields = { parts: ["corners"], ...(all.corners ? { corners: all.corners } : {}), ...bound("radius"), ...(all.token_bindings?.radius ? { seen: { corners: all.seen?.corners ?? null } } : {}) };
  }
  if (fields.seen && Object.keys(fields.seen).length === 0) delete fields.seen;
  return { kind: STYLE_CLIPBOARD_KIND, format_version: CLIPBOARD_FORMAT_VERSION, source_kind: node.kind, fields: withVariables(document, fields) };
}

export function serializeClipboardStyle(style: ClipboardStyle): string {
  return JSON.stringify(style);
}

export function parseClipboardStyle(text: string): ClipboardStyle | null {
  try {
    const raw = JSON.parse(text) as unknown;
    const plain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
    if (!plain(raw) || raw.kind !== STYLE_CLIPBOARD_KIND || raw.format_version !== CLIPBOARD_FORMAT_VERSION) return null;
    if (typeof raw.source_kind !== "string" || !plain(raw.fields)) return null;
    return clone(raw as unknown as ClipboardStyle);
  } catch {
    return null;
  }
}

export interface StyleApplication {
  patch: NodePatch;
  applied: string[];
  skipped: string[];
  /** Names of the variables and saved styles that this project does not have. */
  missing: string[];
  /** Names of the saved styles taken off the layer so that the pasted values show. */
  detached: string[];
  /** Of an instance: the values it gets as its own, each under a key its component allows. */
  overrides?: Array<{ key: string; value: unknown }>;
}

/** What a pasted text says about the parts: a value, or nothing where the layer keeps its own. */
interface Incoming {
  paint?: Paint | undefined;
  fills?: FillLayer[] | undefined;
  strokes?: StrokeLayer[] | undefined;
  shadows?: ShadowEffect[] | undefined;
  blurs?: BlurEffect[] | undefined;
  blend?: NodeSurface["blend"] | null | undefined;
  corners?: CornerRadii | null | undefined;
  opacity?: number | undefined;
  clip?: boolean | undefined;
}

/** A text of an older version says only what it holds. */
function incomingOf(fields: ClipboardStyleFields): Incoming {
  const stated = new Set(fields.parts ?? []);
  const effects = fields.effects ?? {};
  const blurs = [...(effects.blur ? [effects.blur] : []), ...(effects.more_blur ?? [])];
  const restored = fields.strokes?.map((stroke) => {
    const picture = fields.stroke_pictures?.[stroke.id];
    return picture ? ({ ...stroke, paint: picture } as unknown as StrokeLayer) : stroke;
  });
  return {
    paint: fields.paint,
    fills: fields.fills ?? fields.content_fills ?? (stated.has("fill") && !fields.style ? [] : undefined),
    strokes: restored ?? (stated.has("stroke") && !fields.style ? [] : undefined),
    shadows: effects.shadows?.length ? effects.shadows : stated.has("shadows") && !fields.style && !fields.effect_style ? [] : undefined,
    blurs: blurs.length ? blurs : stated.has("blur") && !fields.style && !fields.effect_style ? [] : undefined,
    blend: effects.blend ?? (stated.has("blend") ? null : undefined),
    corners: fields.corners ?? (stated.has("corners") ? null : undefined),
    opacity: fields.opacity ?? (stated.has("opacity") ? 1 : undefined),
    clip: fields.clip_content,
  };
}

/**
 * Build an UpdateNode patch from a copied style. Position, content, name and id are never included. A variable that
 * the target document does not have, or that is of another kind there, stays behind; the value seen is written in its
 * place. What the layer cannot hold is listed in `skipped`. `parts` says what is pasted; absent: the look, without
 * layout and sizes.
 */
export function applyNodeStyle(document: Document, style: ClipboardStyle, target: Node, parts: ReadonlySet<StylePart> = LOOK_STYLE_PARTS): StyleApplication {
  return applyWith(new Lookup(document), document, style, target, parts);
}

function applyWith(lookup: Lookup, document: Document, style: ClipboardStyle, target: Node, parts: ReadonlySet<StylePart>): StyleApplication {
  if (target.kind === "instance") {
    const component = document.components.find((item) => item.id.value === target.component_ref?.value);
    const seen = component && seenInstance(document, target);
    if (component && seen) return applyToInstance(lookup, document, style, target, component, seen, parts);
  }
  return applyToLayer(lookup, document, style, target, parts);
}

/** The parts of the look that live on the root of the component, as far as an instance goes. */
const ROOT_PARTS: ReadonlySet<StylePart> = new Set(["fill", "stroke", "shadows", "blur", "corners", "clip", "typography"]);

/**
 * An instance takes the look of its component's root as values of its own, where the component allows them. What
 * the root would become is made like on any layer; what differs from what is seen is then set key by key. Blend
 * mode, opacity, layout and sizes are of the instance layer itself.
 */
function applyToInstance(
  lookup: Lookup,
  document: Document,
  style: ClipboardStyle,
  target: Node,
  component: Component,
  seen: NonNullable<ReturnType<typeof seenInstance>>,
  parts: ReadonlySet<StylePart>,
): StyleApplication {
  const out = applyToLayer(lookup, document, style, target, new Set([...parts].filter((part) => part === "blend" || part === "layout")));
  const skip = (name: string) => {
    if (!out.skipped.includes(name)) out.skipped.push(name);
  };
  const root: Node = { ...seen.layer, id: target.id };
  const inner = applyToLayer(lookup, document, style, root, new Set([...parts].filter((part) => ROOT_PARTS.has(part) || part === "opacity")));
  for (const name of inner.skipped) skip(name);
  for (const name of inner.missing) if (!out.missing.includes(name)) out.missing.push(name);

  const after = { ...root } as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(inner.patch)) {
    if (value === null) delete after[key];
    else after[key] = value;
  }
  const next = after as unknown as Node;

  // The instance fades what its component fades, so its own share is what is left to the wanted one. A variable
  // stands for the whole share: beside a component that fades by itself the value goes along instead.
  const { fields } = style;
  if (parts.has("opacity") && (fields.opacity !== undefined || fields.token_bindings?.opacity || fields.parts?.includes("opacity"))) {
    const own = seen.rootOpacity;
    const given = next.token_bindings?.opacity;
    const kept = own === 1 ? given : undefined;
    const wanted = (given && !kept ? boundNode(document, next, effectiveArtworkTheme(document)) : next).opacity ?? 1;
    const { opacity: had, ...others } = (out.patch.token_bindings === undefined ? target.token_bindings : out.patch.token_bindings) ?? {};
    if (!same(kept ?? null, had ?? null)) {
      const bindings: TokenBindings = kept ? { ...others, opacity: { value: kept.value } } : others;
      out.patch.token_bindings = Object.keys(bindings).length > 0 ? bindings : null;
      out.applied.push(kept ? "token_bindings.opacity" : "opacity");
    }
    if (given && !kept) skip("token_bindings.opacity");
    // A copy cannot show more than its component lets through.
    if (wanted > own) skip("opacity");
    const share = own > 0 ? Math.min(1, wanted / own) : 1;
    if (share !== (target.opacity ?? 1)) {
      out.patch.opacity = share < 1 ? share : null;
      if (!out.applied.includes("opacity")) out.applied.push("opacity");
    }
  }
  const overrides: Array<{ key: string; value: unknown }> = [];
  const values = { ...target.overrides };
  const rootId = component.root_node_id.value;
  const allowed = (prop: string, value: unknown): string | null => {
    for (const key of [`${rootId}.${prop}`, prop]) {
      if (component.locked_overrides?.includes(key)) return null;
      if (validateOverrideEntry(component, key, value, document.tokens, document.components, values, document.styles).ok) return key;
    }
    return null;
  };
  const set = (prop: string, value: unknown, name: string): boolean => {
    const key = allowed(prop, value);
    if (key === null) {
      skip(name);
      return false;
    }
    overrides.push({ key, value });
    values[key] = value;
    out.applied.push(name);
    return true;
  };

  // A style first: setting one drops the instance's own values that it covers.
  const restyled = new Set<string>();
  for (const [field, covered] of [["style", ["fills", "strokes", "shadows", "blur", "corners"]], ["effect_style", ["shadows", "blur"]]] as const) {
    const wanted = next[field] ?? null;
    if (wanted === (root[field] ?? null)) continue;
    // A locked value that the style would write refuses the style too.
    const locked = wanted !== null && covered.some((list) => component.locked_overrides?.includes(`${rootId}.surface.${list}`));
    if (!locked && set(field, wanted, field)) {
      for (const list of covered) restyled.add(list);
    } else if (wanted !== null) skip("saved_style");
  }
  if (!same(next.paint, root.paint)) set("paint", next.paint, "paint");
  const before = drawn(styledNode(document, root));
  const now = drawn(styledNode(document, next));
  // Setting a list takes a style off the root; what the style gave elsewhere is read from the component again.
  for (const list of ["fills", "strokes", "shadows"] as const) {
    if (next.style && restyled.has(list)) continue;
    if (!same(now[list], before[list]) || (restyled.has(list) && now[list].length > 0)) set(`surface.${list}`, now[list].length > 0 ? now[list] : null, `surface.${list}`);
  }
  if (!(next.style && restyled.has("blur")) && !same(now.blurs, before.blurs)) {
    set("surface.blur", now.blurs[0] ?? null, "surface.blur");
    if (now.blurs.length > 1 || before.blurs.length > 1) set("surface.more_blur", now.blurs.length > 1 ? now.blurs.slice(1) : null, "surface.blur");
  }
  for (const list of new Set(inner.detached)) if (overrides.length > 0 && !out.detached.includes(list)) out.detached.push(list);

  const cornersNow = roundedCorners(next.surface?.corners);
  const radiusBound = next.token_bindings?.radius;
  if (radiusBound && !same(radiusBound, root.token_bindings?.radius)) set("token_bindings.radius", radiusBound.value, "surface.corners");
  else if (!same(cornersNow, roundedCorners(root.surface?.corners))) {
    const radii = cornersNow?.radii ?? [0, 0, 0, 0];
    // A radius is one number for all corners, and keeps the smoothing of the component.
    if (radii.every((value) => value === radii[0]) && (cornersNow?.smooth ?? 0) === (roundedCorners(root.surface?.corners)?.smooth ?? 0)) set("radius", radii[0], "surface.corners");
    else skip("surface.corners");
  }
  if (next.clip_content !== root.clip_content) skip("clip_content");
  if (next.text && root.text && parts.has("typography")) {
    for (const prop of ["font_size", "font_id", "align", "line_height", "letter_spacing"] as const) {
      if (!same(next.text[prop], root.text[prop])) set(`text.${prop}`, next.text[prop] ?? null, `text.${prop}`);
    }
  }
  if (overrides.length > 0) out.overrides = overrides;
  return out;
}

/** The patch of a layer for what it can hold itself. */
function applyToLayer(lookup: Lookup, document: Document, style: ClipboardStyle, target: Node, parts: ReadonlySet<StylePart>): StyleApplication {
  const patch: NodePatch = {};
  const applied: string[] = [];
  const skipped: string[] = [];
  const missing: string[] = [];
  const detachedNames: string[] = [];
  const skip = (name: string) => {
    if (!skipped.includes(name)) skipped.push(name);
  };
  const lost = (name: string) => {
    if (!missing.includes(name)) missing.push(name);
  };
  const { fields } = style;
  const chosen = (part: StylePart) => parts.has(part);
  const holds = lookPartsOf(target);
  const incoming = incomingOf(fields);
  const seen = fields.seen ?? {};
  const variableName = (id: string) => fields.variables?.[id] ?? "";

  // The variables that come along, by property; the others give the value that was seen.
  const tokenOf = (id: string) => document.tokens.find((token) => token.id.value === id);
  const bindings: TokenBindings = {};
  /** The variables that stay behind and give a part of a text. */
  const lostText: TokenBindingProperty[] = [];
  /** Gap, padding and limits as they were seen, where their variable stays behind. */
  const keptSizes: Pick<ClipboardSeenValues, "layout" | "min" | "max"> = {};
  for (const [name, ref] of Object.entries(fields.token_bindings ?? {})) {
    const property = name as TokenBindingProperty;
    const part = partOfBinding(property);
    if (!ref || CONTENT_BINDING_PROPS.includes(property) || (part && !chosen(part))) continue;
    const token = tokenOf(ref.value);
    const fits = !TEXT_BINDING_PROPERTIES.includes(property) || target.kind === "text" || target.kind === "instance";
    const held = property !== "radius" || holds.has("corners") || target.kind === "instance";
    if (!held) {
      skip("surface.corners");
      continue;
    }
    if (token && fits && bindingAccepts(property, token.kind.kind)) {
      bindings[property] = { value: ref.value };
      continue;
    }
    skip(`token_bindings.${property}`);
    if (!token) lost(variableName(ref.value));
    if (property === "fill" && seen.paint) incoming.paint = seen.paint;
    if (property === "radius" && seen.corners !== undefined) incoming.corners = seen.corners;
    if (property === "opacity" && seen.opacity !== undefined) incoming.opacity = seen.opacity;
    if (property === "shadow" && seen.shadows) incoming.shadows = seen.shadows;
    if (TEXT_KEYS_OF[property]) lostText.push(property);
    const size = SIZE_FIELD_OF[property];
    if (size && seen[size]) Object.assign(keptSizes, { [size]: seen[size] });
  }

  // A saved style comes along when the project has it and nothing it covers is left out.
  const here = (saved: ClipboardSavedStyle | undefined, kind: StyleKind) =>
    saved && document.styles?.find((entry) => entry.id.value === saved.id && entry.name === saved.name && entry.kind === kind);
  const paintable = holds.has("fill");
  // An appearance would lie over the shadows of an effect style that stays behind, so it stays behind with it.
  const noEffects = fields.effect_style !== undefined && !here(fields.effect_style, "effects");
  const appearance = !noEffects && paintable && chosen("fill") && chosen("stroke") && chosen("shadows") && chosen("blur") ? here(fields.style, "appearance") : undefined;
  const effectStyle = paintable && chosen("shadows") && chosen("blur") ? here(fields.effect_style, "effects") : undefined;
  if (fields.style && !here(fields.style, "appearance")) {
    skip("style");
    lost(fields.style.name);
  }
  if (noEffects) {
    skip("effect_style");
    lost(fields.effect_style!.name);
  }
  if (fields.style && !appearance) {
    incoming.paint = seen.paint;
    incoming.fills = seen.fills;
    incoming.strokes = seen.strokes;
  }
  if ((fields.style || fields.effect_style) && !appearance && !effectStyle) {
    incoming.shadows = seen.shadows;
    incoming.blurs = seen.blurs;
  }
  if (appearance || effectStyle) {
    incoming.shadows = undefined;
    incoming.blurs = undefined;
  }
  if (appearance) {
    incoming.paint = undefined;
    incoming.fills = undefined;
    incoming.strokes = undefined;
  }

  // A variable of another kind under the same id is as good as none, as on the way the surface is written.
  const itemFits = (use: ReturnType<typeof itemTokenUses>[number]) => {
    const token = tokenOf(use.token_id);
    return Boolean(token && (use.property === "width" ? bindingAccepts("width", token.kind.kind) : token.kind.kind === "color"));
  };
  // Items whose variable is not here take the colour and width that were seen.
  for (const list of ["fills", "strokes", "shadows"] as const) if (fields.add?.[list] && seen[list] && itemTokenUses({ [list]: fields.add[list] }).some((use) => !itemFits(use))) Object.assign(incoming, { [list]: seen[list] });
  const usable = (list: "fills" | "strokes" | "shadows") => {
    const items = incoming[list];
    const gone = itemTokenUses({ [list]: items ?? [] }).filter((use) => !itemFits(use));
    for (const use of gone) lost(variableName(use.token_id));
    if (gone.length === 0 || !seen[list]) return;
    const written = clone(seen[list]);
    dropItemTokens({ [list]: written } as NodeSurface, itemFits);
    Object.assign(incoming, { [list]: written });
    skip("surface.tokens");
  };
  usable("fills");
  usable("strokes");
  usable("shadows");

  // One copied item goes on top of the list the layer shows.
  const added = fields.add;
  if (added) {
    const shown = drawn(styledNode(document, target));
    const onTop = <T extends { id: string }>(list: readonly T[], items: readonly T[]): T[] => {
      const taken = new Set(list.map((item) => item.id));
      return [
        ...list,
        ...items.map((item) => {
          let id = item.id;
          for (let n = 2; taken.has(id); n += 1) id = `${item.id}-${n}`;
          taken.add(id);
          return { ...item, id };
        }),
      ];
    };
    if (added.fills?.length) incoming.fills = onTop(shown.fills, incoming.fills ?? added.fills);
    if (added.strokes?.length) incoming.strokes = onTop(shown.strokes, incoming.strokes ?? added.strokes);
    if (added.shadows?.length) incoming.shadows = onTop(shown.shadows, incoming.shadows ?? added.shadows);
    if (added.blurs?.length) incoming.blurs = [...shown.blurs, ...added.blurs];
  }

  // What the layer cannot hold is named, and only where there was something to give.
  const give = <K extends keyof Incoming>(key: K, part: StylePart, name: string, something: (value: NonNullable<Incoming[K]>) => boolean): Incoming[K] => {
    const value = incoming[key];
    if (value === undefined || !chosen(part)) return undefined;
    if (holds.has(part)) return value;
    if (value !== null && something(value as NonNullable<Incoming[K]>)) skip(name);
    return undefined;
  };
  const writes: Incoming = {
    paint: give("paint", "fill", "paint", (paint) => paint.kind !== "none"),
    strokes: give("strokes", "stroke", "surface.strokes", (list) => list.length > 0),
    fills: give("fills", "fill", "surface.fills", (list) => list.length > 0),
    shadows: give("shadows", "shadows", "surface.shadows", (list) => list.length > 0),
    blurs: give("blurs", "blur", "surface.blur", (list) => list.length > 0),
    blend: give("blend", "blend", "surface.blend", () => true),
    corners: give("corners", "corners", "surface.corners", () => true),
    opacity: give("opacity", "opacity", "opacity", () => true),
    clip: chosen("clip") && target.kind === "frame" ? incoming.clip : undefined,
  };

  // Pictures that this project does not use may not be there.
  const known = (paint: unknown): boolean => {
    const image = paint as { kind?: string; asset_ref?: string } | undefined;
    if (image?.kind !== "image" || (image.asset_ref && lookup.pictures.has(image.asset_ref))) return true;
    skip("picture");
    return false;
  };
  if (writes.fills) writes.fills = writes.fills.filter((fill) => known(fill.paint));
  if (writes.strokes) {
    writes.strokes = writes.strokes.map((stroke) => {
      if (known(stroke.paint)) return stroke;
      const { paint: _gone, ...rest } = stroke;
      return rest;
    });
  }

  // A saved style of the target covers what is pasted as plain values, so it comes off first, and the layer keeps
  // what the paste does not bring.
  const before = styledNode(document, target);
  const drawnBefore = drawn(before);
  const differs = (value: unknown, old: unknown) => value !== undefined && !same(value, old);
  const paints = !appearance && (differs(writes.paint, before.paint) || differs(writes.fills, drawnBefore.fills) || differs(writes.strokes, drawnBefore.strokes));
  const casts = differs(writes.shadows, drawnBefore.shadows) || differs(writes.blurs, drawnBefore.blurs) || (bindings.shadow !== undefined && !same(bindings.shadow, target.token_bindings?.shadow));
  const covering: StyleField[] = [];
  if (target.style && !appearance && (paints || (casts && !target.effect_style))) covering.push("style");
  if (target.effect_style && !effectStyle && casts) covering.push("effect_style");
  for (const field of covering) {
    const name = document.styles?.find((entry) => entry.id.value === target[field])?.name;
    if (name) detachedNames.push(name);
  }
  const detached: NodePatch = covering.length > 0 ? detachedStylePatch(document, target, covering) : {};
  if (covering.includes("style") && writes.paint !== undefined && writes.fills === undefined && detached.surface) {
    // Fills lie over the paint, so those of the style would hide the pasted one.
    const { fills: _fills, ...rest } = detached.surface;
    if (!rest.strokes?.length && !rest.shadows?.length && !rest.blur) delete rest.on_content;
    detached.surface = normalizedSurface(rest) ?? null;
  }
  const bare = { ...target, ...detached } as Node;
  for (const [key, value] of Object.entries(detached)) if (value === null) delete (bare as unknown as Record<string, unknown>)[key];

  if (writes.paint !== undefined) {
    patch.paint = clone(writes.paint);
    applied.push("paint");
  }
  if (chosen("layout")) {
    for (const key of ["layout", "size_mode", "min", "max"] as const) {
      const value = key === "size_mode" ? fields[key] : (keptSizes[key] ?? fields[key]);
      if (value === undefined) continue;
      Object.assign(patch, { [key]: clone(value) });
      applied.push(key);
    }
  }
  if (writes.clip !== undefined && writes.clip !== (target.clip_content !== false)) {
    patch.clip_content = writes.clip ? null : false;
    applied.push("clip_content");
  }

  let text: TextBody | undefined;
  if (fields.typography !== undefined && chosen("typography")) {
    const typo = fields.typography;
    if (bare.kind !== "text") {
      skip("text.font_size");
      skip("text.font_id");
      for (const key of Object.keys(typo.extras ?? {})) skip(`text.${key}`);
    } else {
      const current: TextBody = bare.text ?? { characters: "", font_size: typo.font_size, font_id: PINNED_FONT_ID };
      const next: TextBody = { ...clone(current), characters: current.characters, font_size: typo.font_size, font_id: typo.font_id };
      // A source without paragraph values of its own gives the defaults.
      delete next.align;
      delete next.line_height;
      delete next.letter_spacing;
      for (const key of TEXT_LAYOUT_KEYS) delete next[key];
      for (const [key, value] of Object.entries(typo.extras ?? {})) {
        if (key === "characters" || key === "font_size" || key === "font_id" || key === "runs" || key === "language") continue;
        next[key] = clone(value);
      }
      // A text variable that stays behind leaves what was seen.
      const kept = Object.fromEntries(lostText.flatMap((property) => TEXT_KEYS_OF[property]!).flatMap((key) => (seen.typography?.[key] === undefined ? [] : [[key, seen.typography[key]]])));
      Object.assign(next, kept);
      // A font file that this project does not hold stays behind: the letters keep their own.
      const face = parseProjectFace(next.font_id);
      if (face && !document.fonts?.some((font) => font.sha256 === face.sha256)) {
        next.font_id = current.font_id;
        skip("text.font_id");
        lost((kept.font_id ? seen.family : typo.family) ?? "");
      } else applied.push("text.font_id");
      text = next;
      applied.push("text.font_size");
      for (const key of Object.keys(typo.extras ?? {})) if (key !== "characters" && key !== "font_size" && key !== "font_id") applied.push(`text.${key}`);
    }
  }
  // Letters take one color: the colors of parts of the text would hide the pasted one.
  if (bare.kind === "text" && bare.text && (writes.paint !== undefined || writes.fills !== undefined || appearance)) {
    const body = text ?? bare.text;
    const runs = runsOf(body);
    if (runs.some((run) => run.color !== undefined)) text = { ...body, runs: formatRuns(body.characters, runs, 0, charLength(body.characters), { color: null }) };
  }
  if (text) patch.text = usableTextBody(text);

  // Variables: those of the pasted parts give way to the source's.
  const stated = new Set(fields.parts ?? []);
  const replaced = (property: TokenBindingProperty): boolean => {
    if (CONTENT_BINDING_PROPS.includes(property)) return false;
    const part = partOfBinding(property);
    if (part && (!chosen(part) || (!holds.has(part) && target.kind !== "instance"))) return false;
    // A text of an older version said all its variables at once.
    return fields.parts ? part !== undefined && (stated.has(part) || bindings[property] !== undefined) : fields.token_bindings !== undefined;
  };
  const nextBindings: TokenBindings = {};
  for (const [name, ref] of Object.entries(bare.token_bindings ?? {})) if (ref && !replaced(name as TokenBindingProperty)) nextBindings[name as TokenBindingProperty] = { value: ref.value };
  for (const [name, ref] of Object.entries(bindings)) {
    nextBindings[name as TokenBindingProperty] = ref!;
    applied.push(`token_bindings.${name}`);
  }
  if (fields.token_bindings !== undefined || !same(nextBindings, bare.token_bindings ?? {})) {
    patch.token_bindings = Object.keys(nextBindings).length > 0 ? nextBindings : null;
  }
  // The factor goes with the fill token it stands beside.
  if (chosen("fill") && holds.has("fill")) {
    const factor = nextBindings.fill ? fields.fill_color_opacity : undefined;
    if (factor !== undefined || (bare.fill_color_opacity !== undefined && (replaced("fill") || !nextBindings.fill))) patch.fill_color_opacity = factor ?? null;
  }
  if (writes.opacity !== undefined && writes.opacity !== (target.opacity ?? 1)) {
    patch.opacity = writes.opacity < 1 ? writes.opacity : null;
    applied.push("opacity");
  }

  applySurface(document.tokens, writes, bare, target, patch, applied, skip);

  if (appearance) {
    patch.style = appearance.id.value;
    applied.push("style");
    // The source takes its shadows from its appearance, so no effect style of the target may stand over them.
    if (!fields.effect_style && target.effect_style) patch.effect_style = null;
  }
  if (effectStyle) {
    patch.effect_style = effectStyle.id.value;
    applied.push("effect_style");
  }

  return { patch: { ...detached, ...patch }, applied, skipped, missing: missing.filter(Boolean), detached: detachedNames };
}

/** Puts the lists, the corners and the blend mode on `bare`, each without what a layer of its kind cannot hold. */
function applySurface(
  tokens: readonly Token[],
  writes: Incoming,
  bare: Node,
  target: Node,
  patch: NodePatch,
  applied: string[],
  skip: (name: string) => void,
): void {
  const text = bare.kind === "text";
  const marked = text || bare.kind === "instance";
  const held = drawn(bare);
  const blendWanted = writes.blend === null ? undefined : writes.blend;
  const changes = {
    strokes: writes.strokes !== undefined && !same(writes.strokes, held.strokes),
    fills: writes.fills !== undefined && !same(writes.fills, held.fills),
    shadows: writes.shadows !== undefined && !same(writes.shadows, held.shadows),
    blurs: writes.blurs !== undefined && !same(writes.blurs, held.blurs),
    blend: writes.blend !== undefined && !same(blendWanted?.mode ?? "normal", held.blend?.mode ?? "normal"),
    corners: writes.corners !== undefined && !same(writes.corners, roundedCorners(bare.surface?.corners)),
  };
  if (!Object.values(changes).some(Boolean)) return;

  let surface: NodeSurface = { ...bare.surface };
  // A text or an instance that is not marked holds entries that nothing draws; painting, mixing or casting starts without them.
  if (marked && surface.on_content !== true && (changes.strokes || changes.fills || changes.shadows || changes.blurs || changes.blend)) {
    const { fills: _fills, strokes: _strokes, shadows: _shadows, blur: _blur, more_blur: _more, blend: _blend, ...rest } = surface;
    surface = rest;
  }
  const path = surface.path_open === true || (surface.curves?.length ?? 0) > 0 || surface.network != null;

  if (changes.strokes) {
    const sided = !path && (bare.kind === "frame" || bare.kind === "rect" || bare.kind === "image");
    surface.strokes = clone(writes.strokes!).map((stroke) => {
      if (!sided && (stroke.sides !== undefined || stroke.dash_fit !== undefined)) {
        delete stroke.sides;
        delete stroke.dash_fit;
        skip("surface.strokes.sides");
      }
      if (!path && hasHeads(stroke)) {
        delete stroke.start_head;
        delete stroke.end_head;
        skip("surface.strokes.heads");
      }
      if (text && stroke.dash.length > 0) {
        stroke.dash = [];
        skip("surface.strokes.dash");
      }
      return stroke;
    });
    applied.push("surface.strokes");
  }
  if (changes.fills) {
    surface.fills = clone(writes.fills!);
    applied.push("surface.fills");
  }
  if (changes.shadows) {
    surface.shadows = clone(writes.shadows!).map((shadow) => {
      if (text && shadow.spread !== 0) {
        shadow.spread = 0;
        skip("surface.shadows.spread");
      }
      if (shadow.behind && (text || (path && bare.kind !== "image"))) {
        delete shadow.behind;
        skip("surface.shadows.behind");
      }
      return shadow;
    });
  }
  if (changes.blurs) {
    const taken = writes.blurs!.filter((blur) => !text || blur.kind !== "background");
    if (taken.length < writes.blurs!.length) skip("surface.blur.background");
    if (taken[0]) surface.blur = clone(taken[0]);
    else delete surface.blur;
    if (taken.length > 1) surface.more_blur = clone(taken.slice(1));
    else delete surface.more_blur;
  }
  if (changes.blend) {
    if (blendWanted) {
      // A layer that holds others mixes as one picture, as the editor writes it.
      const holds = bare.kind === "group" || bare.kind === "instance" || bare.children.length > 0;
      const isolated = text || bare.kind === "image" ? false : blendWanted.isolated || (holds && blendWanted.mode !== "normal");
      surface.blend = { mode: blendWanted.mode, isolated };
    } else delete surface.blend;
  }
  if (changes.shadows || changes.blurs || changes.blend) applied.push("surface.effects");
  if (changes.corners) {
    if (writes.corners) surface.corners = clone(writes.corners);
    else delete surface.corners;
    applied.push("surface.corners");
  }

  for (const list of ["fills", "strokes", "shadows"] as const) if (surface[list]?.length === 0) delete surface[list];
  const lettered = Boolean(surface.fills || surface.strokes || surface.shadows || surface.blur || surface.blend);
  if (marked) {
    if (lettered) surface.on_content = true;
    else delete surface.on_content;
  } else if (bare.kind === "image") {
    if (surface.fills) surface.on_content = true;
    else if (changes.fills) delete surface.on_content;
  }

  // A token that this project does not have, or that is of another kind here, stays behind. So does one that
  // may not be used at that place, unless the layer has it there already: the command would refuse the whole paste.
  const already = new Set(itemTokenUses(target.surface).map((use) => `${use.scope} ${use.token_id}`));
  const gone = dropItemTokens(surface, (use) => {
    const token = tokens.find((entry) => entry.id.value === use.token_id);
    if (!token || !(use.property === "width" ? bindingAccepts("width", token.kind.kind) : token.kind.kind === "color")) return false;
    return already.has(`${use.scope} ${use.token_id}`) || scopeAllows(token, use.scope);
  });
  if (gone > 0) skip("surface.tokens");
  patch.surface = normalizedSurface(surface) ?? null;
}

export interface CopyStylePlan {
  ok: true;
  style: ClipboardStyle;
  operations: Operation[];
  applications: Array<{ id: Id } & StyleApplication>;
}

export type CopyStylePlanResult = CopyStylePlan | { ok: false; message: string };

/** How many of the chosen layers a paste leaves alone because they are locked or hidden, or stand in one that is. */
export interface LeftLayers {
  locked: number;
  hidden: number;
}

export interface ApplyStylePlan {
  ok: true;
  operations: Operation[];
  applications: Array<{ id: Id } & StyleApplication>;
  left: LeftLayers;
  /** The pasted style, for what is said about it. */
  style: ClipboardStyle;
}

export type ApplyStylePlanResult = ApplyStylePlan | { ok: false; message: string };

/** What a paste onto many layers looks up again and again, read from the document once. It is good for one document as it stands. */
class Lookup {
  private places: Map<string, { node: Node; around: ReadonlyMap<string, Node> }> | null = null;
  private used: ReadonlySet<string> | null = null;
  private readonly document: Document;

  constructor(document: Document) {
    this.document = document;
  }

  private place(id: string) {
    if (!this.places) {
      this.places = new Map();
      for (const holder of [...this.document.manifest.pages, ...this.document.components]) {
        const around = new Map(holder.nodes.map((entry) => [entry.id.value, entry]));
        for (const node of holder.nodes) if (!this.places.has(node.id.value)) this.places.set(node.id.value, { node, around });
      }
    }
    return this.places.get(id);
  }

  node(id: string): Node | undefined {
    return this.place(id)?.node;
  }

  /** The pictures this project uses. */
  get pictures(): ReadonlySet<string> {
    return (this.used ??= pictureRefs([this.document.manifest, this.document.components, this.document.styles ?? []]));
  }

  /** Why a paste leaves a layer alone: it, or one around it, is locked or hidden. */
  leftAlone(node: Node): keyof LeftLayers | null {
    const around = this.place(node.id.value)?.around;
    const theme = effectiveArtworkTheme(this.document);
    const visited = new Set<string>();
    let hidden = false;
    for (let at: Node | undefined = node; at && !visited.has(at.id.value); at = at.parent_id ? around?.get(at.parent_id.value) : undefined) {
      visited.add(at.id.value);
      if (at.locked) return "locked";
      if (!hidden && !(at.token_bindings?.visible ? boundNode(this.document, at, theme) : at).visible) hidden = true;
    }
    return hidden ? "hidden" : null;
  }
}

/** Build one atomic batch applying a copied style to target nodes. */
export function buildApplyStyleOperations(document: Document, style: ClipboardStyle, targetIds: readonly (string | Id)[], parts?: ReadonlySet<StylePart>): ApplyStylePlanResult {
  if (targetIds.length === 0) return { ok: false, message: "Select a layer to paste the style onto." };
  const operations: Operation[] = [];
  const applications: ApplyStylePlan["applications"] = [];
  const left: LeftLayers = { locked: 0, hidden: 0 };
  const lookup = new Lookup(document);
  for (const rawTarget of targetIds) {
    const key = typeof rawTarget === "string" ? rawTarget : rawTarget.value;
    const target = lookup.node(key);
    if (!target) return { ok: false, message: `Style target ${key} was not found.` };
    const why = lookup.leftAlone(target);
    if (why) {
      left[why] += 1;
      continue;
    }
    const application = applyWith(lookup, document, style, target, parts ?? LOOK_STYLE_PARTS);
    applications.push({ ...clone(application), id: parseId(key) });
    if (Object.keys(application.patch).length > 0) operations.push({ kind: "UpdateNode", id: parseId(key), patch: clone(application.patch) });
    for (const own of application.overrides ?? []) operations.push({ kind: "SetOverride", instance_id: parseId(key), key: own.key, value: clone(own.value) });
  }
  return { ok: true, operations, applications, left, style };
}

/** Build one atomic batch applying the style of one node to one or more target nodes. */
export function buildCopyStyleOperations(document: Document, sourceId: string | Id, targetIds: readonly (string | Id)[]): CopyStylePlanResult {
  const key = typeof sourceId === "string" ? sourceId : sourceId.value;
  const source = new Lookup(document).node(key);
  if (!source) return { ok: false, message: `Style source ${key} was not found.` };
  const style = copyNodeStyle(source, document);
  const applied = buildApplyStyleOperations(document, style, targetIds);
  if (!applied.ok) return applied;
  return { ok: true, style, operations: applied.operations, applications: applied.applications };
}
