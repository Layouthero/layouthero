// V5-F11 0.4.10 part A: the values seen in a selection, and changing them across it.
//
// `selectionValues` walks the chosen layers and everything inside them, once each, and reports the
// values as they are seen: saved styles and variables are written in, so a row names the variable or
// style that gives its value. `replaceValue` takes places from such a report and gives one batch
// (one undo step) that changes them all. No new command, nothing in the native core.

import { rangeTextOf, textValuesOf } from "./widthOverrides";
import type { Batch, Document, Id, Node, Operation, ProjectFont, TextBody, Token, TokenBindingProperty } from "./index";
import { MAX_COORDINATE, parseId } from "./index";
import { boundTokenId, effectiveArtworkTheme, resolveNodeCorners, resolveNodeLayout, resolveNodePaint, resolveNodeTypography, tokenResolver, type TokenResolver, type TypedTokenValue } from "./tokens";
import { modeChoice, modesAt, type ModeChoice } from "./modes";
import { detachedStylePatch, styledNode } from "./styles";
import { drawnFace } from "./textWeight";
import { familyFace } from "./variableRanges";
import { charLength, formatRuns, runsOf, type TextFormat } from "./textRuns";
import { surfaceSlots } from "./surfaceTokens";
import type { Rgba } from "./surface";
import type { NodePatch } from "./commands";
import type { Layout } from "./index";

/** What gives a value: a variable, or a saved style. */
export interface ValueSource {
  kind: "token" | "style";
  id: string;
  name: string;
}

/** One place a value stands, precise enough to change it. */
export interface ValueUse {
  /** The layer the place is on. */
  layer: string;
  /** `paint`, `fill`, `stroke`, `shadow`, `text`, `layout` or `corners`. */
  property: string;
  /** The fill, stroke or shadow by id, for surface places. */
  item?: string;
  /** The gradient stop by id, when the place is a stop. */
  stop?: string;
  /** The range of the text, for places of a part. */
  range?: { start: number; end: number };
  /** The width ranges that say the value (`layout.width-text.1`): the place is in their overrides, not on the layer. */
  rangeIds?: string[];
  /**
   * What of the place it is: `color`, `underline_color`, `font_family`, `font_weight`, `italic`,
   * `font_size`, `font` (the whole face of a text), `gap`, `row_gap`, `padding`, `padding_sides`,
   * `radius` (one value from a variable) or `radii` (the four corners as stored).
   */
  field?: string;
  /** The variable binding that gives the value, when it is one. */
  binding?: TokenBindingProperty;
}

export type ExcludedKind = "locked" | "hidden" | "inInstances";
export type ValueExcluded = Record<ExcludedKind, string[]>;

export type ValueKind = "color" | "font" | "text_size" | "corner" | "gap" | "padding" | "order";

export interface SelectionValueRow {
  kind: ValueKind;
  /** The value as it is seen: a color, a face, a number, or one value or four for corners and padding. */
  value: unknown;
  /** The variable or style that gives every place of this row, or none when they differ. */
  source: ValueSource | null;
  /** The places that may be changed. */
  uses: ValueUse[];
  /** Places with the same value that are left out: locked, hidden, or inside an instance. */
  excluded: ValueExcluded;
}

export interface SelectionValues {
  rows: SelectionValueRow[];
  layersRead: number;
}

/** How many places one row names, and how many rows a reading names, as `inspect` names 20 and 200. */
export const VALUE_ROW_PLACES_LIMIT = 20;
export const VALUE_ROWS_LIMIT = 200;

/** A row as a reading gives it: a count of places, at most the places named, and counts of the left-out layers. */
export interface BoundedSelectionValueRow {
  kind: ValueKind;
  value: unknown;
  source: ValueSource | null;
  use_count: number;
  uses: ValueUse[];
  excluded: Record<ExcludedKind, number>;
}

export function boundValuesRows(rows: readonly SelectionValueRow[]): { rows: BoundedSelectionValueRow[]; omittedRows: number } {
  return {
    rows: rows.slice(0, VALUE_ROWS_LIMIT).map((row) => ({
      kind: row.kind, value: row.value, source: row.source,
      use_count: row.uses.length,
      uses: row.uses.slice(0, VALUE_ROW_PLACES_LIMIT),
      excluded: { locked: row.excluded.locked.length, hidden: row.excluded.hidden.length, inInstances: row.excluded.inInstances.length },
    })),
    omittedRows: Math.max(0, rows.length - VALUE_ROWS_LIMIT),
  };
}

/** The CLI and MCP inspect summaries select the first page with a visible match. */
export function inspectSelectionValues(document: Document, ids: readonly string[], isWithheld: (id: string) => boolean) {
  const chosen = new Set(ids.filter((id) => !isWithheld(id)));
  const page = document.manifest.pages.find((candidate) => candidate.nodes.some((node) => chosen.has(node.id.value)));
  if (!page) return { layers_read: 0, truncated: false, values: [] };
  const visible = { ...page, nodes: page.nodes.filter((node) => !isWithheld(node.id.value)) };
  const { rows, layersRead } = selectionValues(
    { ...document, manifest: { ...document.manifest, pages: [visible] } },
    page.id,
    Array.from(chosen, (value) => ({ value })),
  );
  return {
    layers_read: layersRead,
    truncated: rows.length > VALUE_ROWS_LIMIT,
    values: rows.slice(0, VALUE_ROWS_LIMIT).map(({ kind, value, source, uses, excluded }) => ({
      ...(kind === "color" ? { kind, color: value }
        : kind === "font" ? { kind, ...(value as { family: string; weight: number; italic: boolean }) }
        : { kind: kind === "text_size" ? "size" : kind === "corner" ? "radius" : kind, value }),
      ...(source ? { from: { ...source, kind: source.kind === "token" ? "variable" : "style" } } : {}),
      places: uses.length + excluded.locked.length + excluded.hidden.length,
      locked_or_hidden: excluded.locked.length + excluded.hidden.length,
      in_instances: excluded.inInstances.length,
      layer_ids: [...new Set([...uses.map((use) => use.layer), ...excluded.locked, ...excluded.hidden])].slice(0, VALUE_ROWS_LIMIT),
    })),
  };
}

type Place = { kind: ValueKind; key: string; value: unknown; source: ValueSource | null; use: ValueUse; excluded?: ExcludedKind; /** The link that gives the value, so a linked and an unlinked value never share a row. */ link?: string };

const emptyExcluded = (): ValueExcluded => ({ locked: [], hidden: [], inInstances: [] });

interface WalkContext {
  document: Document;
  tokensById: Map<string, Token>;
  resolver: TokenResolver;
  theme: ReturnType<typeof effectiveArtworkTheme>;
  collections: NonNullable<Document["token_collections"]>;
  fonts: readonly ProjectFont[] | undefined;
  stylesById: Map<string, import("./styles").SavedStyle>;
}

/** The modes in force at a layer, from the page down to it; one map of the page, no search per layer. */
function choiceAt(context: WalkContext, page: Document["manifest"]["pages"][number], byId: Map<string, Node>, node: Node): ModeChoice {
  if (!context.collections.some((collection) => collection.modes)) return {};
  const chain: Array<Document["manifest"]["pages"][number]["modes"] | undefined> = [];
  let current: Node | undefined = node;
  while (current) {
    chain.push(current.modes ?? undefined);
    current = current.parent_id ? byId.get(current.parent_id.value) : undefined;
  }
  return modeChoice(context.collections, page.modes ?? undefined, ...chain.reverse());
}

function resolved(context: WalkContext, tokenId: string, choice: ModeChoice): TypedTokenValue | null {
  const found = context.resolver.resolve({ value: tokenId }, context.theme, choice);
  return found.ok ? found.value.typed : null;
}

function tokenColor(context: WalkContext, tokenId: string, choice: ModeChoice): Rgba | null {
  const typed = resolved(context, tokenId, choice);
  return typed?.kind === "color" ? typed.value : null;
}

function numberFrom(typed: TypedTokenValue | null): number | null {
  return typed && (typed.kind === "number" || typed.kind === "spacing" || typed.kind === "radius" || typed.kind === "font_weight") ? typed.value : null;
}

function stringFrom(typed: TypedTokenValue | null): string | null {
  return typed?.kind === "text" || typed?.kind === "font_family" ? typed.value : null;
}

const sameFour = (values: [number, number, number, number]): boolean => values.every((v) => v === values[0]);
const oneOrFour = (values: [number, number, number, number]): number | [number, number, number, number] => (sameFour(values) ? values[0] : [...values]);

/**
 * The values seen in the chosen layers of one page and everything inside them, each layer once.
 * Locked, hidden and instance layers are not given as uses; their values are counted apart.
 */
/** Whether an appearance style with fills covers the layer's paint, so the paint is not seen. */
function paintCoveredByStyle(stylesById: Map<string, import("./styles").SavedStyle>, node: Node): boolean {
  return Boolean(node.style) && stylesById.get(node.style!)?.fills !== undefined;
}

export function selectionValues(document: Document, pageId: Id, ids: readonly Id[]): SelectionValues {
  const page = document.manifest.pages.find((candidate) => candidate.id.value === pageId.value);
  if (!page) return { rows: [], layersRead: 0 };
  const byId = new Map(page.nodes.map((node) => [node.id.value, node] as const));
  const context: WalkContext = {
    document,
    tokensById: new Map(document.tokens.map((token) => [token.id.value, token] as const)),
    resolver: tokenResolver(document.tokens),
    theme: effectiveArtworkTheme(document),
    collections: document.token_collections ?? [],
    fonts: document.fonts,
    stylesById: new Map((document.styles ?? []).map((style) => [style.id.value, style] as const)),
  };

  const places: Place[] = [];
  const visited = new Set<string>();
  const visit = (node: Node, inInstance: boolean, lockedAbove: boolean, hiddenAbove: boolean): void => {
    if (visited.has(node.id.value)) return;
    visited.add(node.id.value);
    const inInst = inInstance || node.kind === "instance";
    const locked = lockedAbove || node.locked;
    const hidden = hiddenAbove || !node.visible;
    const excluded: ExcludedKind | undefined = inInst ? "inInstances" : locked ? "locked" : hidden ? "hidden" : undefined;
    collect(context, page, byId, node, excluded, places);
    for (const childId of node.children) {
      const child = byId.get(childId.value);
      if (child) visit(child, inInst, locked, hidden);
    }
  };
  for (const id of ids) {
    const node = byId.get(id.value);
    if (!node) continue;
    // What stands above a chosen layer counts, whether its parent is chosen or not.
    let inInstance = false, lockedAbove = false, hiddenAbove = false;
    let ancestor = node.parent_id ? byId.get(node.parent_id.value) : undefined;
    while (ancestor) {
      if (ancestor.kind === "instance") inInstance = true;
      if (ancestor.locked) lockedAbove = true;
      if (!ancestor.visible) hiddenAbove = true;
      ancestor = ancestor.parent_id ? byId.get(ancestor.parent_id.value) : undefined;
    }
    visit(node, inInstance, lockedAbove, hiddenAbove);
  }

  const grouped = new Map<string, { row: SelectionValueRow; seenExcluded: Set<string> }>();
  for (const place of places) {
    const key = `${place.kind}\0${place.key}\0${place.link ?? ""}`;
    let entry = grouped.get(key);
    if (!entry) {
      entry = { row: { kind: place.kind, value: place.value, source: place.source, uses: [], excluded: emptyExcluded() }, seenExcluded: new Set() };
      grouped.set(key, entry);
    }
    if (place.excluded) {
      const bucket = place.excluded;
      const marker = `${bucket}\0${place.use.layer}`;
      if (!entry.seenExcluded.has(marker)) {
        entry.seenExcluded.add(marker);
        entry.row.excluded[bucket].push(place.use.layer);
      }
    } else {
      entry.row.uses.push(place.use);
    }
  }
  const rows = [...grouped.values()].map((entry) => entry.row);
  rows.sort((a, b) =>
    b.uses.length - a.uses.length ||
    a.kind.localeCompare(b.kind) ||
    JSON.stringify(a.value).localeCompare(JSON.stringify(b.value)));
  return { rows, layersRead: visited.size };
}

function collect(
  context: WalkContext,
  page: Document["manifest"]["pages"][number],
  byId: Map<string, Node>,
  node: Node,
  excluded: ExcludedKind | undefined,
  places: Place[],
): void {
  const document = context.document;
  const styled = styledNode(document, node);
  const choice = choiceAt(context, page, byId, node);
  const push = (place: Place) => places.push(excluded ? { ...place, excluded } : place);
  const pushColor = (color: Rgba, source: ValueSource | null, link: string, use: ValueUse) =>
    push({ kind: "color", key: `${color.r},${color.g},${color.b},${color.a}|${link}`, value: { ...color }, source, use });

  // Paint: the stored one, or the color of its variable, with the factor of the place.
  // An appearance style with fills covers the paint, so there is no paint place to change.
  const seenPaint = paintCoveredByStyle(context.stylesById, node) ? { kind: "none" as const } : resolveNodePaint(document, styled, context.theme, choice);
  if (seenPaint.kind === "solid") {
    const shown = { r: seenPaint.r, g: seenPaint.g, b: seenPaint.b, a: seenPaint.a };
    const bindingId = boundTokenId(styled, "fill");
    const token = bindingId ? context.tokensById.get(bindingId.value) : undefined;
    if (bindingId && token) {
      pushColor(shown, { kind: "token", id: bindingId.value, name: token.name }, `token:${bindingId.value}`,
        { layer: node.id.value, property: "paint", field: "color", binding: "fill" });
    } else {
      pushColor(shown, null, "", { layer: node.id.value, property: "paint", field: "color" });
    }
  }

  // Surface items, as the styles and the item variables give them.
  const surface = styled.surface;
  if (surface) {
    const appearance = node.style ? context.stylesById.get(node.style) : undefined;
    const effects = node.effect_style ? context.stylesById.get(node.effect_style) : undefined;
    const styleSourceFor = (list: "fills" | "strokes" | "shadows"): ValueSource | null => {
      if (list === "shadows") {
        if (effects?.shadows !== undefined) return { kind: "style", id: effects.id.value, name: effects.name };
        if (appearance?.shadows !== undefined) return { kind: "style", id: appearance.id.value, name: appearance.name };
        return null;
      }
      if (list === "fills" && appearance?.fills !== undefined) return { kind: "style", id: appearance.id.value, name: appearance.name };
      if (list === "strokes" && appearance?.strokes !== undefined) return { kind: "style", id: appearance.id.value, name: appearance.name };
      return null;
    };
    // A fill, stroke or shadow that is not visible is not seen.
    const invisible = new Set<string>();
    for (const list of ["fills", "strokes", "shadows"] as const) {
      for (const item of surface[list] ?? []) if ((item as { visible?: boolean }).visible === false) invisible.add(`${list}:${item.id}`);
    }
    for (const slot of surfaceSlots(surface)) {
      if (invisible.has(`${slot.list}:${slot.item}`)) continue;
      if (slot.property !== "color") continue;
      const holder = slot.holder as { color?: Rgba; color_token?: string; color_opacity?: number };
      if (!holder.color) continue;
      const use: ValueUse = { layer: node.id.value, property: slot.list.slice(0, -1), item: slot.item, ...(slot.stop ? { stop: slot.stop } : {}), field: "color" };
      if (holder.color_token) {
        const token = context.tokensById.get(holder.color_token);
        const given = tokenColor(context, holder.color_token, choice);
        const shown = given ? { r: given.r, g: given.g, b: given.b, a: holder.color_opacity == null ? given.a : Math.round(given.a * holder.color_opacity) } : holder.color;
        if (token) {
          pushColor(shown, { kind: "token", id: holder.color_token, name: token.name }, `token:${holder.color_token}`, use);
          continue;
        }
      }
      const styleSource = styleSourceFor(slot.list);
      pushColor(holder.color, styleSource, styleSource ? `style:${styleSource.id}` : "", use);
    }
    // The shadows a shadow variable gives, one row per shadow.
    const shadowBinding = boundTokenId(styled, "shadow");
    if (shadowBinding) {
      const typed = resolved(context, shadowBinding.value, choice);
      const token = context.tokensById.get(shadowBinding.value);
      if (typed?.kind === "shadow" && token) {
        for (const [index, shadowValue] of typed.value.entries()) {
          pushColor(shadowValue.color, { kind: "token", id: shadowBinding.value, name: token.name }, `token:${shadowBinding.value}`,
            { layer: node.id.value, property: "shadow", item: `${shadowBinding.value}-${index + 1}`, field: "color", binding: "shadow" });
        }
      }
    }
  }

  // Text: the face and size of the whole text, then of each part that says something of its own.
  if (styled.text) {
    const text = styled.text;
    const base = baseText(context, styled, choice);
    if (base) {
      push({ kind: "font", key: `${base.family}|${base.weight}|${base.italic}`, value: { family: base.family, weight: base.weight, italic: base.italic },
        link: base.source ? `token:${base.source.id}` : "", source: base.source,
        use: { layer: node.id.value, property: "text", field: "font", ...(base.binding ? { binding: base.binding } : {}) } });
    }
    const size = base?.size ?? text.font_size;
    push({ kind: "text_size", key: String(size), value: size, link: base?.sizeSource ? `token:${base.sizeSource.id}` : "", source: base?.sizeSource ?? null,
      use: { layer: node.id.value, property: "text", field: "font_size", ...(base?.sizeBinding ? { binding: base.sizeBinding } : {}) } });
    // Sizes of width ranges. A document that is shown as one range draws it already in the size above.
    if (!rangeTextOf(node)) {
      for (const entry of node.width_overrides ?? []) {
        const ranged = textValuesOf(entry.set.text)?.font_size;
        if (ranged === undefined) continue;
        push({ kind: "text_size", key: String(ranged), value: ranged, link: "", source: null,
          use: { layer: node.id.value, property: "text", field: "font_size", rangeIds: entry.range_ids.map((id) => id.value) } });
      }
    }
    for (const run of runsOf(text)) {
      if (run.font_family !== undefined || run.font_weight !== undefined || run.italic !== undefined) {
        const family = run.font_family ?? base?.family;
        const weight = run.font_weight ?? base?.weight;
        if (family !== undefined && weight !== undefined) {
          push({ kind: "font", key: `${family}|${weight}|${run.italic ?? false}`, value: { family, weight, italic: run.italic ?? false }, source: null,
            use: { layer: node.id.value, property: "text", range: { start: run.start, end: run.end }, field: "font" } });
        }
      }
      if (run.font_size !== undefined) {
        push({ kind: "text_size", key: String(run.font_size), value: run.font_size, source: null,
          use: { layer: node.id.value, property: "text", range: { start: run.start, end: run.end }, field: "font_size" } });
      }
      if (run.color) {
        pushColor(run.color, null, "", { layer: node.id.value, property: "text", range: { start: run.start, end: run.end }, field: "color" });
      }
      if (run.underline_color) {
        pushColor(run.underline_color, null, "", { layer: node.id.value, property: "text", range: { start: run.start, end: run.end }, field: "underline_color" });
      }
    }
  }

  // Layout, as the variables give it.
  if (styled.layout.kind !== "none") {
    const resolvedLayout = resolveNodeLayout(document, styled, context.theme, choice);
    if (resolvedLayout.kind === "none") return;
    const bound = (property: TokenBindingProperty): ValueSource | null => {
      const id = boundTokenId(styled, property);
      if (!id) return null;
      const token = context.tokensById.get(id.value);
      return token && numberFrom(resolved(context, id.value, choice)) !== null
        ? { kind: "token", id: id.value, name: token.name } : null;
    };
    const gapSource = bound("gap");
    push({ kind: "gap", key: String(resolvedLayout.gap), value: resolvedLayout.gap, link: gapSource ? `token:${gapSource.id}` : "", source: gapSource,
      use: { layer: node.id.value, property: "layout", field: "gap", ...(gapSource ? { binding: "gap" as const } : {}) } });
    if (resolvedLayout.kind === "wrap" || resolvedLayout.kind === "grid") {
      const rowSource = bound("row_gap");
      push({ kind: "gap", key: String(resolvedLayout.row_gap), value: resolvedLayout.row_gap, link: rowSource ? `token:${rowSource.id}` : "", source: rowSource,
        use: { layer: node.id.value, property: "layout", field: "row_gap", ...(rowSource ? { binding: "row_gap" as const } : {}) } });
    }
    const sides: Array<[number, TokenBindingProperty]> = [
      [resolvedLayout.padding.top, "padding_top"],
      [resolvedLayout.padding.right, "padding_right"],
      [resolvedLayout.padding.bottom, "padding_bottom"],
      [resolvedLayout.padding.left, "padding_left"],
    ];
    const sideSources = sides.map(([, property]) => bound(property) ?? bound("padding"));
    const four = [resolvedLayout.padding.top, resolvedLayout.padding.right, resolvedLayout.padding.bottom, resolvedLayout.padding.left] as [number, number, number, number];
    const allSameSource = sideSources.every((source) => source?.id === sideSources[0]?.id && source?.kind === sideSources[0]?.kind);
    const paddingSource = allSameSource ? sideSources[0] : null;
    push({ kind: "padding", key: JSON.stringify(four), value: oneOrFour(four), link: allSameSource ? (paddingSource ? `token:${paddingSource.id}` : "") : `sides:${sideSources.map((source) => source?.id ?? "-").join(",")}`, source: paddingSource,
      use: { layer: node.id.value, property: "layout", field: sameFour(four) && sideSources.every(Boolean) ? "padding" : "padding_sides", // Four sides bound to one variable each on its own are no binding of the whole padding.
        ...(boundTokenId(styled, "padding") && paddingSource ? { binding: "padding" as const } : {}) } });
    if (resolvedLayout.kind !== "grid" && resolvedLayout.reverse) {
      push({ kind: "order", key: "reverse", value: true, link: "", source: null, use: { layer: node.id.value, property: "layout", field: "reverse" } });
    }
    if (resolvedLayout.stacking) {
      push({ kind: "order", key: "stacking", value: resolvedLayout.stacking, link: "", source: null, use: { layer: node.id.value, property: "layout", field: "stacking" } });
    }
  }

  // Corners, from a radius variable or as stored.
  const corners = resolveNodeCorners(document, styled, context.theme, choice);
  if (corners) {
    const radiusId = boundTokenId(styled, "radius");
    const radiusToken = radiusId ? context.tokensById.get(radiusId.value) : undefined;
    const source: ValueSource | null = radiusId && radiusToken && numberFrom(resolved(context, radiusId.value, choice)) !== null
      ? { kind: "token", id: radiusId.value, name: radiusToken.name } : null;
    push({ kind: "corner", key: JSON.stringify(corners.radii), value: oneOrFour([...corners.radii]), link: source ? `token:${source.id}` : "", source,
      use: { layer: node.id.value, property: "corners", field: source ? "radius" : "radii", ...(source ? { binding: "radius" as const } : {}) } });
  } else if (styled.surface?.corners) {
    const radii = [...styled.surface.corners.radii] as [number, number, number, number];
    push({ kind: "corner", key: JSON.stringify(radii), value: oneOrFour(radii), source: null,
      use: { layer: node.id.value, property: "corners", field: "radii" } });
  }
}

interface BaseText {
  family: string;
  weight: number;
  italic: boolean;
  size: number;
  source: ValueSource | null;
  binding: TokenBindingProperty | undefined;
  sizeSource: ValueSource | null;
  sizeBinding: TokenBindingProperty | undefined;
}

function baseText(context: WalkContext, node: Node, choice: ModeChoice): BaseText | null {
  const text = node.text!;
  const typedOf = (property: TokenBindingProperty) => {
    const id = boundTokenId(node, property);
    return id ? { id, token: context.tokensById.get(id.value), typed: resolved(context, id.value, choice) } : null;
  };
  const typography = typedOf("typography");
  const familyBinding = typedOf("font_family");
  const weightBinding = typedOf("font_weight");
  const sizeBinding = typedOf("font_size");
  const style = typography?.typed?.kind === "typography" ? typography.typed.value : null;
  const own = drawnFace(text, null, context.fonts);
  const family = stringFrom(familyBinding?.typed ?? null) ?? style?.font_family ?? own?.family;
  const weight = numberFrom(weightBinding?.typed ?? null) ?? style?.font_weight ?? own?.weight;
  const size = numberFrom(sizeBinding?.typed ?? null) ?? style?.font_size ?? text.font_size;
  if (family === undefined || weight === undefined) return null;
  const familySource = familyBinding?.token && stringFrom(familyBinding.typed) !== null
    ? { kind: "token" as const, id: familyBinding.id.value, name: familyBinding.token.name } : null;
  const weightSource = weightBinding?.token && numberFrom(weightBinding.typed) !== null
    ? { kind: "token" as const, id: weightBinding.id.value, name: weightBinding.token.name } : null;
  const typoSource = typography?.token && style ? { kind: "token" as const, id: typography.id.value, name: typography.token.name } : null;
  const sizeSource = sizeBinding?.token && numberFrom(sizeBinding.typed) !== null
    ? { kind: "token" as const, id: sizeBinding.id.value, name: sizeBinding.token.name } : typoSource;
  return {
    family, weight, italic: false, size,
    source: familySource ?? weightSource ?? typoSource,
    binding: familySource ? "font_family" : weightSource ? "font_weight" : typoSource ? "typography" : undefined,
    sizeSource,
    sizeBinding: sizeBinding && sizeSource?.id === sizeBinding.id.value ? "font_size" : typoSource ? "typography" : undefined,
  };
}

// ── Changing values across a selection ──────────────────────────────────────

/** What the value is changed to: a value as seen, or a variable of the right kind. */
export type ReplaceTarget =
  | { kind: "value"; value: unknown }
  | { kind: "token"; token_id: string };

/**
 * Why `replaceValue` refuses, checked before anything is built. Every refusal has the same
 * shape: `{ ok: false, reason, layer }`, with the layer named even when the layer itself is
 * the problem (`no_places` names an empty layer, since there is none).
 * - `no_places`: no place was given.
 * - `unknown_layer`: no layer with that id is on any page.
 * - `unknown_place`: the place is not there on the layer as seen, or its binding or field does not fit.
 * - `in_instance`: the layer stands inside an instance.
 * - `locked`: the layer, or a layer above it, is locked.
 * - `hidden`: the layer, or a layer above it, is not visible.
 * - `mixed_kinds`: the places hold more than one kind of value.
 * - `value_out_of_range`: the value is outside the limits of its kind.
 * - `unknown_token`: no token with that id exists.
 * - `token_kind`: the token is not of a kind the place can take.
 * - `runs_cannot_bind`: a part of a text cannot take a variable.
 * - `range_cannot_bind`: the size of a width range cannot take a variable.
 * - `unknown_font`: no face has the family and weight asked for.
 */
export type ReplaceRefusalReason =
  | "no_places"
  | "unknown_layer"
  | "unknown_place"
  | "in_instance"
  | "locked"
  | "hidden"
  | "mixed_kinds"
  | "value_out_of_range"
  | "unknown_token"
  | "token_kind"
  | "runs_cannot_bind"
  | "range_cannot_bind"
  | "unknown_font";

export type ReplaceValueResult =
  | { ok: true; batch: Batch; unlinked: number; detached: number; layers: string[] }
  | { ok: false; reason: ReplaceRefusalReason; layer: { id: string; name: string } };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isNumberInRange = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_COORDINATE;
const fourValues = (value: unknown): [number, number, number, number] | null => {
  if (isNumberInRange(value)) return [value, value, value, value];
  if (Array.isArray(value) && value.length === 4 && value.every(isNumberInRange)) return value as [number, number, number, number];
  return null;
};

type NormTarget =
  | { kind: "color"; value: Rgba }
  | { kind: "font"; value: { family: string; weight: number; italic: boolean } }
  | { kind: "text_size"; value: number }
  | { kind: "corner"; value: [number, number, number, number] }
  | { kind: "gap"; value: number }
  | { kind: "padding"; value: [number, number, number, number] };

/** The kind of value a place holds, from its property and field; null: no such place. */
function kindOf(use: ValueUse): ValueKind | null {
  switch (use.property) {
    case "paint":
    case "fill":
    case "stroke":
    case "shadow":
      return "color";
    case "text":
      if (use.field === "font_size") return "text_size";
      if (use.field === "font" || use.field === "font_family" || use.field === "font_weight" || use.field === "italic") return "font";
      if (use.field === "color" || use.field === "underline_color") return "color";
      return null;
    case "layout":
      if (use.field === "gap" || use.field === "row_gap") return "gap";
      if (use.field === "padding" || use.field === "padding_sides" || use.field?.startsWith("padding_")) return "padding";
      if (use.field === "reverse" || use.field === "stacking") return "order";
      return null;
    case "corners":
      return use.field === "radius" || use.field === "radii" ? "corner" : null;
    default:
      return null;
  }
}

function normalizeValue(kind: ValueKind, value: unknown): NormTarget | null {
  switch (kind) {
    case "color": {
      if (!isRecord(value)) return null;
      const { r, g, b, a } = value;
      return [r, g, b, a].every((channel) => Number.isInteger(channel) && (channel as number) >= 0 && (channel as number) <= 255)
        ? { kind, value: { r: r as number, g: g as number, b: b as number, a: a as number } } : null;
    }
    case "font": {
      if (!isRecord(value) || typeof value.family !== "string" || !value.family.trim() || value.family.length > 80) return null;
      if (!Number.isInteger(value.weight) || (value.weight as number) < 1 || (value.weight as number) > 1000) return null;
      if (value.italic !== undefined && typeof value.italic !== "boolean") return null;
      return { kind, value: { family: value.family, weight: value.weight as number, italic: value.italic ?? false } };
    }
    case "text_size":
      return typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= MAX_COORDINATE ? { kind, value } : null;
    case "gap":
      return isNumberInRange(value) ? { kind, value } : null;
    case "corner":
    case "padding": {
      const four = fourValues(value);
      return four ? { kind, value: four } : null;
    }
    case "order": return null; // `reverse` and `stacking` take no variable.
  }
}

const NUMERIC_TOKEN_KINDS = ["number", "spacing", "radius"] as const;

/** The binding a variable takes for this place, or a refusal reason when it takes none. `color` is the item property of BindItemToken. */
function tokenBindingFor(use: ValueUse, kind: ValueKind, token: Token, document: Document, byPage: Map<string, Node>): { property: TokenBindingProperty | "color" } | { reason: ReplaceRefusalReason } {
  if (use.range) return { reason: "runs_cannot_bind" };
  if (kind === "order") return { reason: "token_kind" }; // `reverse` and `stacking` take no variable.
  const tokenKind = token.kind.kind;
  if (kind === "color") {
    if (use.property === "paint") return tokenKind === "color" ? { property: "fill" } : { reason: "token_kind" };
    if (use.property === "shadow" && use.binding === "shadow") return tokenKind === "shadow" ? { property: "shadow" } : { reason: "token_kind" };
    return tokenKind === "color" ? { property: "color" } : { reason: "token_kind" };
  }
  if (use.range) return { reason: "runs_cannot_bind" };
  if (kind === "font") {
    if (tokenKind === "typography") return { property: "typography" };
    if (tokenKind === "font_family" || tokenKind === "text") return { property: "font_family" };
    if (tokenKind === "font_weight" || tokenKind === "number") return { property: "font_weight" };
    return { reason: "token_kind" };
  }
  if (kind === "text_size") return NUMERIC_TOKEN_KINDS.includes(tokenKind as never) ? { property: "font_size" } : { reason: "token_kind" };
  if (kind === "gap") {
    if (!NUMERIC_TOKEN_KINDS.includes(tokenKind as never)) return { reason: "token_kind" };
    return { property: use.field === "row_gap" ? "row_gap" : "gap" };
  }
  if (kind === "padding") {
    if (!NUMERIC_TOKEN_KINDS.includes(tokenKind as never)) return { reason: "token_kind" };
    // A padding variable wins over the side bindings, whatever the place is called.
    if (use.field === "padding" || use.field === "padding_sides" || use.binding === "padding") return { property: "padding" };
    if (use.binding && use.binding.startsWith("padding_")) return { property: use.binding };
    if (use.field?.startsWith("padding_")) return { property: use.field as TokenBindingProperty };
    return { reason: "token_kind" };
  }
  // corner
  if (!NUMERIC_TOKEN_KINDS.includes(tokenKind as never)) return { reason: "token_kind" };
  if (use.field === "radius") return { property: "radius" };
  const node = byPage.get(use.layer);
  const corners = node ? styledNode(document, node).surface?.corners : undefined;
  return corners && corners.radii.every((radius) => radius === corners.radii[0]) ? { property: "radius" } : { reason: "token_kind" };
}

/** The style fields that give one of the places, taken off so the new value is seen. */
function styleFieldsFor(context: WalkContext, original: Node, layerUses: readonly ValueUse[]): Array<"style" | "effect_style"> {
  const fields: Array<"style" | "effect_style"> = [];
  for (const use of layerUses) {
    // Only the style that gives exactly this list comes off: a fill takes the fills,
    // a stroke the strokes, and no other list of the style.
    if (use.property === "fill" && original.style && context.stylesById.get(original.style)?.fills !== undefined && !fields.includes("style")) fields.push("style");
    if (use.property === "stroke" && original.style && context.stylesById.get(original.style)?.strokes !== undefined && !fields.includes("style")) fields.push("style");
    if (use.property === "shadow" && !use.binding) {
      const effects = original.effect_style ? context.stylesById.get(original.effect_style) : undefined;
      const appearance = original.style ? context.stylesById.get(original.style) : undefined;
      if (effects?.shadows !== undefined) {
        if (!fields.includes("effect_style")) fields.push("effect_style");
        // An appearance style stands over the shadows as stored, so it comes off too.
        if (original.style && !fields.includes("style")) fields.push("style");
      } else if (appearance?.shadows !== undefined && !fields.includes("style")) fields.push("style");
    }
  }
  return fields;
}

/**
 * Change every place in `uses` to `to`, as one batch: one undo step. Nothing is changed when a
 * place cannot be; the refusal names the first layer and a code for the reason.
 */
export function replaceValue(document: Document, uses: readonly ValueUse[], to: ReplaceTarget): ReplaceValueResult {
  const refuse = (reason: ReplaceRefusalReason, layer: { id: string; name: string }): ReplaceValueResult => ({ ok: false, reason, layer });
  if (uses.length === 0) return refuse("no_places", { id: "", name: "" });
  // The same place given twice counts once.
  uses = [...new Map(uses.map((use) => [JSON.stringify(use), use])).values()];

  // One map over the pages, and one per page for the parents of a layer.
  const byPage = new Map<string, Node>();
  const pageMapOf = new Map<string, Map<string, Node>>();
  for (const page of document.manifest.pages) {
    const map = new Map(page.nodes.map((node) => [node.id.value, node] as const));
    for (const node of page.nodes) {
      byPage.set(node.id.value, node);
      pageMapOf.set(node.id.value, map);
    }
  }

  const theme = effectiveArtworkTheme(document);
  const resolver = tokenResolver(document.tokens);
  const context: WalkContext = {
    document,
    tokensById: new Map(document.tokens.map((token) => [token.id.value, token] as const)),
    resolver,
    theme,
    collections: document.token_collections ?? [],
    fonts: document.fonts,
    stylesById: new Map((document.styles ?? []).map((style) => [style.id.value, style] as const)),
  };

  // Every place must exist, and its layer must be one that may change.
  const kinds: ValueKind[] = [];
  for (const use of uses) {
    const node = byPage.get(use.layer);
    if (!node) return refuse("unknown_layer", { id: use.layer, name: use.layer });
    const pageMap = pageMapOf.get(node.id.value);
    let current: Node | undefined = node;
    let inInstance = false;
    while (current) {
      if (current.kind === "instance") inInstance = true;
      if (current.locked) return refuse("locked", { id: node.id.value, name: node.name });
      if (!current.visible) return refuse("hidden", { id: node.id.value, name: node.name });
      current = current.parent_id ? pageMap?.get(current.parent_id.value) : undefined;
    }
    if (inInstance) return refuse("in_instance", { id: node.id.value, name: node.name });
    const kind = kindOf(use);
    if (!kind || !placeExists(context, node, use)) return refuse("unknown_place", { id: node.id.value, name: node.name });
    kinds.push(kind);
  }
  if (new Set(kinds).size !== 1) return refuse("mixed_kinds", { id: uses[0]!.layer, name: byPage.get(uses[0]!.layer)!.name });
  const kind = kinds[0]!;

  let norm: NormTarget | null = null;
  let token: Token | null = null;
  if (to.kind === "value") {
    norm = normalizeValue(kind, to.value);
    if (!norm) return refuse("value_out_of_range", { id: uses[0]!.layer, name: byPage.get(uses[0]!.layer)!.name });
    // A base face with no face behind it cannot be written.
    for (const use of uses) {
      if (kind === "font" && !use.range && norm.kind === "font" && !familyFace(norm.value.family, norm.value.weight, document.fonts)) {
        return refuse("unknown_font", { id: use.layer, name: byPage.get(use.layer)!.name });
      }
    }
  } else {
    token = context.tokensById.get(to.token_id) ?? null;
    if (!token) return refuse("unknown_token", { id: uses[0]!.layer, name: byPage.get(uses[0]!.layer)!.name });
    for (const use of uses) {
      if (use.rangeIds) return refuse("range_cannot_bind", { id: use.layer, name: byPage.get(use.layer)!.name });
      const binding = tokenBindingFor(use, kind, token, document, byPage);
      if ("reason" in binding) return refuse(binding.reason, { id: use.layer, name: byPage.get(use.layer)!.name });
    }
  }

  if (to.kind === "token") {
    // The same rules as for a value: take off the style or binding that gives the place,
    // keep the rest of the look, and count it. A place that has this variable already is no change.
    const operations: Operation[] = [];
    let unlinked = 0;
    let detached = 0;
    const layers = [...new Set(uses.map((use) => use.layer))];
    for (const layerId of layers) {
      const original = byPage.get(layerId)!;
      const work: Node = structuredClone(original);
      const layerUses = uses.filter((use) => use.layer === layerId);
      const fields = styleFieldsFor(context, original, layerUses);
      if (fields.length > 0) {
        const patch = detachedStylePatch(document, original, fields);
        for (const field of fields) if (original[field]) detached += 1;
        applyPatchToWork(work, patch);
      }
      const dropBinding = (property: TokenBindingProperty): boolean => {
        if (!work.token_bindings?.[property]) return false;
        const next = { ...work.token_bindings };
        delete next[property];
        if (Object.values(next).some(Boolean)) work.token_bindings = next;
        else delete work.token_bindings;
        return true;
      };
      const binds: TokenBindingProperty[] = [];
      const itemBinds: ValueUse[] = [];
      for (const use of layerUses) {
        const binding = tokenBindingFor(use, kind, token!, document, byPage);
        if ("reason" in binding) continue;
        if (binding.property === "color") {
          const slot = work.surface ? surfaceSlots(work.surface).find((entry) => entry.list === `${use.property}s` && entry.item === use.item && (entry.stop ?? null) === (use.stop ?? null) && entry.property === "color") : undefined;
          if (slot && (slot.holder as { color_token?: string }).color_token === to.token_id) continue;
          itemBinds.push(use);
          continue;
        }
        // A variable that gives the whole place takes the narrower bindings that would
        // override it off, as a value change would; the binding itself may already be this one.
        if (binding.property === "typography") for (const property of ["font_family", "font_weight", "font_size"] as const) if (dropBinding(property)) unlinked += 1;
        if (binding.property === "padding") for (const property of ["padding_top", "padding_right", "padding_bottom", "padding_left"] as const) if (dropBinding(property)) unlinked += 1;
        if (binding.property.startsWith("padding_")) if (dropBinding("padding")) unlinked += 1;
        if (boundTokenId(work, binding.property)?.value === to.token_id) continue;
        if (!binds.includes(binding.property)) binds.push(binding.property);
      }
      const patch: NodePatch = {};
      if (JSON.stringify(work.paint) !== JSON.stringify(original.paint)) patch.paint = structuredClone(work.paint);
      if (JSON.stringify(work.surface ?? null) !== JSON.stringify(original.surface ?? null)) patch.surface = work.surface ? structuredClone(work.surface) : null;
      if (JSON.stringify(work.token_bindings ?? null) !== JSON.stringify(original.token_bindings ?? null)) patch.token_bindings = work.token_bindings ? structuredClone(work.token_bindings) : null;
      if (original.style && !work.style) patch.style = null;
      if (original.effect_style && !work.effect_style) patch.effect_style = null;
      if (original.fill_color_opacity !== undefined && work.fill_color_opacity === undefined) patch.fill_color_opacity = null;
      if (Object.keys(patch).length > 0) operations.push({ kind: "UpdateNode", id: original.id, patch });
      for (const property of binds) operations.push({ kind: "BindToken", node_id: original.id, property, token_id: parseId(to.token_id) });
      for (const use of itemBinds) operations.push({ kind: "BindItemToken", list: ({ fill: "fills", stroke: "strokes", shadow: "shadows" } as const)[use.property as "fill" | "stroke" | "shadow"], item: use.item!, ...(use.stop ? { stop: use.stop } : {}), property: "color", node_id: original.id, token_id: parseId(to.token_id) });
    }
    return { ok: true, batch: { expected_revision: document.manifest.revision, operations }, unlinked, detached, layers: operations.length > 0 ? layers : [] };
  }

  // Value target: one working copy per layer, one UpdateNode patch per layer.
  let unlinked = 0;
  let detached = 0;
  const operations: Operation[] = [];
  const layers = [...new Set(uses.map((use) => use.layer))];
  for (const layerId of layers) {
    const original = byPage.get(layerId)!;
    const work: Node = structuredClone(original);
    const layerUses = uses.filter((use) => use.layer === layerId);

    // A style that gives one of the places is taken off first, by the helper that keeps the look.
    const fields = styleFieldsFor(context, original, layerUses);
    if (fields.length > 0) {
      const patch = detachedStylePatch(document, original, fields);
      for (const field of fields) if (original[field]) detached += 1;
      applyPatchToWork(work, patch);
    }

    const dropBinding = (property: TokenBindingProperty): boolean => {
      if (!work.token_bindings?.[property]) return false;
      const next = { ...work.token_bindings };
      delete next[property];
      if (Object.values(next).some(Boolean)) work.token_bindings = next;
      else delete work.token_bindings;
      return true;
    };
    const runEdits: Array<{ start: number; end: number; format: TextFormat }> = [];
    let layout: Layout | null = null;
    // Every shadow of one variable is written out once, or the first change drops the
    // binding and the second shadow finds none to change.
    let shadowExpanded = false;
    let shadowBindingDropped = false;

    for (const use of layerUses) {
      if (use.property === "paint") {
        work.paint = { kind: "solid", ...norm!.value as Rgba };
        if (dropBinding("fill")) unlinked += 1;
        delete work.fill_color_opacity;
      } else if (use.property === "fill" || use.property === "stroke" || use.property === "shadow") {
        if (use.binding === "shadow") {
          if (!shadowExpanded) {
            const bindingId = boundTokenId(work, "shadow");
            if (bindingId) {
              const found = resolver.resolve(bindingId, theme, modesAt(document, original));
              if (found.ok && found.value.typed.kind === "shadow") {
                work.surface = { ...work.surface, shadows: found.value.typed.value.map((item, i) => ({ id: `${bindingId.value}-${i + 1}`, visible: true, ...item })) };
                shadowExpanded = true;
              }
            }
          }
          if (shadowExpanded && work.surface?.shadows) {
            // The item names the shadow one-based: `shadow3-1` is the first shadow.
            const index = Number.parseInt(use.item!.split("-").pop() ?? "", 10) - 1;
            if (Number.isInteger(index) && work.surface.shadows[index]) work.surface.shadows[index]!.color = { ...(norm!.value as Rgba) };
          }
          if (shadowExpanded && !shadowBindingDropped) {
            shadowBindingDropped = true;
            if (dropBinding("shadow")) unlinked += 1;
          }
        } else if (work.surface) {
          for (const slot of surfaceSlots(work.surface)) {
            if (slot.property !== "color" || slot.list !== `${use.property}s` || slot.item !== use.item || (slot.stop ?? null) !== (use.stop ?? null)) continue;
            const holder = slot.holder as { color: Rgba; color_token?: string; color_opacity?: number };
            if (holder.color_token) unlinked += 1;
            holder.color = { ...(norm!.value as Rgba) };
            delete holder.color_token;
            delete holder.color_opacity;
          }
        }
      } else if (use.property === "text" && use.rangeIds) {
        const entry = rangeEntry(original, use.rangeIds)!;
        operations.push({ kind: "SetWidthOverride", id: original.id, range_ids: entry.range_ids, set: { text: { font_size: (norm as { kind: "text_size"; value: number }).value } } });
      } else if (use.property === "text") {
        if (!work.text) continue;
        if (use.range) {
          const format: TextFormat = use.field === "color" ? { color: norm!.value as Rgba }
            : use.field === "underline_color" ? { underline_color: norm!.value as Rgba }
            : use.field === "font_size" ? { font_size: (norm as { kind: "text_size"; value: number }).value }
            : { font_family: (norm as { kind: "font"; value: { family: string; weight: number; italic: boolean } }).value.family,
                font_weight: (norm as { kind: "font"; value: { family: string; weight: number; italic: boolean } }).value.weight,
                italic: (norm as { kind: "font"; value: { family: string; weight: number; italic: boolean } }).value.italic };
          runEdits.push({ start: use.range.start, end: use.range.end, format });
        } else if (use.field === "font_size" || use.field === "font" || use.field === "font_family" || use.field === "font_weight" || use.field === "italic") {
          // Every seen value is written on the layer before a binding that gives it goes:
          // a typography variable under a single binding would otherwise give its own value back.
          const seenTypo = resolveNodeTypography(document, original, theme, modesAt(document, original));
          const storedFace = drawnFace(work.text, null, document.fonts);
          const base = {
            family: seenTypo?.font_family ?? storedFace?.family,
            weight: seenTypo?.font_weight ?? storedFace?.weight,
            size: seenTypo?.font_size ?? work.text.font_size,
            italic: false,
          };
          if (use.field === "font") {
            const target = (norm as { kind: "font"; value: { family: string; weight: number; italic: boolean } }).value;
            base.family = target.family; base.weight = target.weight; base.italic = target.italic;
          } else if (use.field === "font_size") {
            base.size = (norm as { kind: "text_size"; value: number }).value;
          } else if (use.field === "font_family") {
            base.family = (norm as { kind: "font"; value: { family: string; weight: number; italic: boolean } }).value.family;
          } else if (use.field === "font_weight") {
            base.weight = (norm as { kind: "font"; value: { family: string; weight: number; italic: boolean } }).value.weight;
          } else {
            base.italic = (norm as { kind: "font"; value: { family: string; weight: number; italic: boolean } }).value.italic;
          }
          if (seenTypo) {
            work.text.line_height = seenTypo.line_height;
            // A style without letter spacing leaves the stored value as the seen one.
            if (seenTypo.letter_spacing !== undefined) work.text.letter_spacing = seenTypo.letter_spacing;
          }
          // The typography variable goes: its stored values would be overridden by it.
          // Only the bindings of the replaced value go with it; the others still give
          // their seen values, which a face alone may not represent.
          if (dropBinding("typography")) unlinked += 1;
          if (use.field === "font" || use.field === "font_family") if (dropBinding("font_family")) unlinked += 1;
          if (use.field === "font" || use.field === "font_weight") if (dropBinding("font_weight")) unlinked += 1;
          if (use.field === "font_size") if (dropBinding("font_size")) unlinked += 1;
          const face = base.family !== undefined && base.weight !== undefined ? familyFace(base.family, base.weight, document.fonts) : undefined;
          if (face) work.text.font_id = face.id;
          work.text.font_size = base.size;
          if ((use.field === "font" || use.field === "italic") && base.italic) runEdits.push({ start: 0, end: charLength(work.text.characters), format: { italic: true } });
        }
      } else if (use.property === "layout") {
        if (!layout) layout = structuredClone(work.layout);
        if (layout.kind === "none") continue;
        if (use.field === "gap") {
          (layout as { gap: number }).gap = (norm as { kind: "gap"; value: number }).value;
          if (dropBinding("gap")) unlinked += 1;
        } else if (use.field === "row_gap" && (layout.kind === "wrap" || layout.kind === "grid")) {
          layout.row_gap = (norm as { kind: "gap"; value: number }).value;
          if (dropBinding("row_gap")) unlinked += 1;
        } else if (use.field === "padding" || use.field === "padding_sides" || use.field?.startsWith("padding_")) {
          const four = (norm as { kind: "padding"; value: [number, number, number, number] }).value;
          if (use.field !== "padding" && use.field !== "padding_sides" && use.field?.startsWith("padding_")) {
            const side = use.field.slice("padding_".length) as "top" | "right" | "bottom" | "left";
            layout.padding[side] = ["top", "right", "bottom", "left"].indexOf(side) >= 0 ? four[["top", "right", "bottom", "left"].indexOf(side)] : four[0];
          } else layout.padding = { top: four[0], right: four[1], bottom: four[2], left: four[3] };
          for (const property of ["padding", "padding_top", "padding_right", "padding_bottom", "padding_left"] as const) {
            if (dropBinding(property)) unlinked += 1;
          }
        }
      } else if (use.property === "corners") {
        if (use.field === "radius" && dropBinding("radius")) unlinked += 1;
        const four = (norm as { kind: "corner"; value: [number, number, number, number] }).value;
        const previous = work.surface?.corners;
        work.surface = { ...work.surface, corners: { radii: four, smooth: previous?.smooth ?? 0, proportion_lock: previous?.proportion_lock ?? false } };
      }
    }

    if (runEdits.length > 0 && work.text) {
      let runs = runsOf(work.text);
      for (const edit of runEdits) runs = formatRuns(work.text.characters, runs, edit.start, edit.end, edit.format);
      if (runs.length > 0) work.text = { ...work.text, runs };
      else {
        const { runs: _runs, ...rest } = work.text;
        work.text = rest as TextBody;
      }
    }

    const patch: NodePatch = {};
    if (JSON.stringify(work.paint) !== JSON.stringify(original.paint)) patch.paint = structuredClone(work.paint);
    if (JSON.stringify(work.surface ?? null) !== JSON.stringify(original.surface ?? null)) patch.surface = work.surface ? structuredClone(work.surface) : null;
    if (JSON.stringify(work.token_bindings ?? null) !== JSON.stringify(original.token_bindings ?? null)) patch.token_bindings = work.token_bindings ? structuredClone(work.token_bindings) : null;
    if (JSON.stringify(work.text ?? null) !== JSON.stringify(original.text ?? null)) patch.text = work.text ? structuredClone(work.text) : null;
    if (original.style && !work.style) patch.style = null;
    if (original.effect_style && !work.effect_style) patch.effect_style = null;
    if (original.fill_color_opacity !== undefined && work.fill_color_opacity === undefined) patch.fill_color_opacity = null;
    if (Object.keys(patch).length > 0) operations.push({ kind: "UpdateNode", id: original.id, patch });
    if (layout && JSON.stringify(layout) !== JSON.stringify(original.layout)) operations.push({ kind: "SetLayout", id: original.id, layout });
  }

  return { ok: true, batch: { expected_revision: document.manifest.revision, operations }, unlinked, detached, layers: operations.length > 0 ? layers : [] };
}

/** The override entry of a layer that gives its text a size in exactly these ranges. */
const rangeEntry = (node: Node, rangeIds: readonly string[]) =>
  node.width_overrides?.find((entry) => textValuesOf(entry.set.text)?.font_size !== undefined && entry.range_ids.map((id) => id.value).join(" ") === rangeIds.join(" "));

/** Whether a place is there on the layer as it is seen. */
function placeExists(context: WalkContext, node: Node, use: ValueUse): boolean {
  const styled = styledNode(context.document, node);
  const choice = modesAt(context.document, node);
  // What gives a place is decided from the document, never from the request: a named
  // binding must be bound on the layer as seen, and must fit the field it is named for.
  if (use.binding !== undefined) {
    if (!boundTokenId(styled, use.binding)) return false;
    switch (use.property) {
      case "paint": if (use.binding !== "fill") return false; break;
      case "fill": case "stroke": if (use.binding !== "shadow") return false; break;
      case "shadow": if (use.binding !== "shadow") return false; break;
      case "text":
        if (use.range) return false;
        if (use.field === "font") { if (!["typography", "font_family", "font_weight"].includes(use.binding)) return false; }
        else if (use.field === "font_family") { if (!["typography", "font_family"].includes(use.binding)) return false; }
        else if (use.field === "font_weight") { if (!["typography", "font_weight"].includes(use.binding)) return false; }
        else if (use.field === "font_size") { if (!["typography", "font_size"].includes(use.binding)) return false; }
        else if (!["typography", "font_family", "font_weight"].includes(use.binding)) return false;
        break;
      case "layout":
        if (use.field === "gap" && use.binding !== "gap") return false;
        if (use.field === "row_gap" && use.binding !== "row_gap") return false;
        if (use.field === "padding" && use.binding !== "padding") return false;
        if (use.field?.startsWith("padding_") && use.binding !== use.field && use.binding !== "padding") return false;
        break;
      case "corners": if (use.binding !== "radius") return false; break;
      default: return false;
    }
  }
  switch (use.property) {
    case "paint":
      return !paintCoveredByStyle(context.stylesById, node) && resolveNodePaint(context.document, styled, context.theme, choice).kind === "solid";
    case "fill":
    case "stroke":
    case "shadow": {
      if (use.binding === "shadow") {
        if (use.property !== "shadow" || !boundTokenId(styled, "shadow")) return false;
        const bindingId = boundTokenId(styled, "shadow")!;
        const found = context.resolver.resolve(bindingId, context.theme, choice);
        if (!found.ok || found.value.typed.kind !== "shadow") return false;
        const index = Number.parseInt(use.item?.split("-").pop() ?? "", 10) - 1;
        return Number.isInteger(index) && index >= 0 && index < found.value.typed.value.length;
      }
      if (!styled.surface) return false;
      return surfaceSlots(styled.surface).some((slot) => {
        if (slot.property !== "color" || slot.list !== `${use.property}s` || slot.item !== use.item || (slot.stop ?? null) !== (use.stop ?? null) || !slot.holder.color) return false;
        const item = (styled.surface as Record<string, Array<{ id: string; visible?: boolean }>>)[`${use.property}s`]?.find((entry) => entry.id === use.item);
        return item?.visible !== false;
      });
    }
    case "text": {
      if (!styled.text) return false;
      if (use.rangeIds) {
        if (use.field !== "font_size" || use.range || use.binding !== undefined) return false;
        return rangeEntry(node, use.rangeIds) !== undefined;
      }
      if (use.range) {
        if (!Number.isInteger(use.range.start) || !Number.isInteger(use.range.end)) return false;
        const length = charLength(styled.text.characters);
        const run = runsOf(styled.text).find((entry) => entry.start === use.range!.start && entry.end === use.range!.end);
        if (!run || use.range.start < 0 || use.range.end <= use.range.start || use.range.end > length) return false;
        switch (use.field) {
          case "color": return Boolean(run.color);
          case "underline_color": return Boolean(run.underline_color);
          case "font_size": return run.font_size !== undefined;
          case "font": return run.font_family !== undefined || run.font_weight !== undefined || run.italic !== undefined;
          case "font_family": return run.font_family !== undefined;
          case "font_weight": return run.font_weight !== undefined;
          case "italic": return run.italic !== undefined;
          default: return false;
        }
      }
      if (use.field === "color" || use.field === "underline_color") return false;
      return use.field === "font" || use.field === "font_size" || use.field === "font_family" || use.field === "font_weight" || use.field === "italic";
    }
    case "layout": {
      if (styled.layout.kind === "none") return false;
      if (use.field === "row_gap") return styled.layout.kind === "wrap" || styled.layout.kind === "grid";
      return use.field === "gap" || use.field === "padding" || use.field === "padding_sides" || use.field?.startsWith("padding_") === true;
    }
    case "corners":
      return use.field === "radius" ? Boolean(boundTokenId(styled, "radius")) : !use.binding && Boolean(styled.surface?.corners);
    default:
      return false;
  }
}

/** The fields `detachedStylePatch` returns, written onto a working copy. */
function applyPatchToWork(work: Node, patch: NodePatch): void {
  if (patch.paint !== undefined) work.paint = structuredClone(patch.paint);
  if (patch.surface !== undefined) {
    if (patch.surface === null) delete work.surface;
    else work.surface = structuredClone(patch.surface);
  }
  if (patch.token_bindings !== undefined) {
    if (patch.token_bindings === null) delete work.token_bindings;
    else work.token_bindings = structuredClone(patch.token_bindings);
  }
  if (patch.fill_color_opacity !== undefined) {
    if (patch.fill_color_opacity === null) delete work.fill_color_opacity;
    else work.fill_color_opacity = patch.fill_color_opacity;
  }
  for (const field of ["style", "effect_style"] as const) {
    if (patch[field] !== undefined) {
      if (patch[field]) work[field] = patch[field] as string;
      else delete work[field];
    }
  }
}
