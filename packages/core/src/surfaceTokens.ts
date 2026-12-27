// V5-F05 (0.3.1): token references on the items of a surface: the color of a solid fill, of a gradient
// stop, of a stroke and of a shadow, and the width of a stroke. A reference stands on the item itself, so
// that removing, copying and reordering an item takes it along. Mirrors `surface_tokens.rs`.

import type { NodeSurface, Rgba } from "./surface";
import type { TokenScope } from "./tokenLibrary";

/** Which item: a fill, a stroke or a shadow by its id; `stop` names one stop of its gradient. */
export interface SurfaceItemRef {
  list: "fills" | "strokes" | "shadows";
  item: string;
  stop?: string;
}

export type ItemTokenProperty = "color" | "width";

/** A place of a surface that takes a token. */
export interface SurfaceSlot extends SurfaceItemRef {
  property: ItemTokenProperty;
  scope: TokenScope;
  /** The object that holds the value and the reference. */
  holder: Holder;
}

/** A solid paint, a stop, a stroke or a shadow. */
export interface Holder {
  color?: Rgba;
  thickness?: number;
  color_token?: string;
  color_opacity?: number;
  width_token?: string;
}

export interface ItemTokenUse extends SurfaceItemRef {
  property: ItemTokenProperty;
  scope: TokenScope;
  token_id: string;
}

type Raw = Record<string, unknown>;
const isRecord = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value);
const records = (value: unknown): Raw[] => (Array.isArray(value) ? value.filter(isRecord) : []);

/** Every place of a surface, in the order fills, strokes, shadows. Reads raw files too. */
export function surfaceSlots(surface: unknown): SurfaceSlot[] {
  if (!isRecord(surface)) return [];
  const slots: SurfaceSlot[] = [];
  const add = (list: SurfaceItemRef["list"], item: Raw, holder: Raw, property: ItemTokenProperty, scope: TokenScope, stop?: Raw) =>
    slots.push({ list, item: String(item.id), ...(stop ? { stop: String(stop.id) } : {}), property, scope, holder: holder as Holder });
  const stops = (list: SurfaceItemRef["list"], item: Raw, paint: unknown) => {
    if (!isRecord(paint) || paint.kind !== "gradient" || !isRecord(paint.gradient)) return;
    for (const stop of records(paint.gradient.stops)) add(list, item, stop, "color", "gradient", stop);
  };
  for (const fill of records(surface.fills)) {
    if (isRecord(fill.paint) && fill.paint.kind === "solid") add("fills", fill, fill.paint, "color", "fill");
    stops("fills", fill, fill.paint);
  }
  for (const stroke of records(surface.strokes)) {
    add("strokes", stroke, stroke, "color", "stroke");
    add("strokes", stroke, stroke, "width", "stroke_width");
    stops("strokes", stroke, stroke.paint);
  }
  for (const shadow of records(surface.shadows)) add("shadows", shadow, shadow, "color", "shadow");
  return slots;
}

const refKey = (property: ItemTokenProperty) => (property === "color" ? "color_token" : "width_token");

/** The references a surface holds. */
export function itemTokenUses(surface: unknown): ItemTokenUse[] {
  return surfaceSlots(surface).flatMap(({ holder, ...slot }) => {
    const id = holder[refKey(slot.property)];
    return typeof id === "string" ? [{ ...slot, token_id: id }] : [];
  });
}

/**
 * The places of an appearance that can take a token, by the names `BindItemToken` uses. Ids only: what an
 * agent or an assistant needs to name an item, without its colors.
 */
export function itemPlaces(surface: unknown): SurfaceItemRef[] {
  const places = new Map<string, SurfaceItemRef>();
  for (const { list, item, stop } of surfaceSlots(surface)) {
    places.set(JSON.stringify([list, item, stop ?? null]), { list, item, ...(stop === undefined ? {} : { stop }) });
  }
  return [...places.values()];
}

/** A color factor on an item: it needs `tokens.types.2`. */
export function hasColorFactor(surface: unknown): boolean {
  return surfaceSlots(surface).some((slot) => slot.holder.color_opacity !== undefined);
}

/** Why the references of a raw surface cannot be read; null when they can. */
export function itemTokensError(surface: unknown, context: string): string | null {
  const slots = surfaceSlots(surface);
  for (const { holder, list, item, property } of slots) {
    const at = `${context}.surface.${list} item ${item}`;
    const id = holder[refKey(property)];
    if (id !== undefined && (typeof id !== "string" || id.length === 0)) return `${at}: ${refKey(property)} must be a token id`;
    if (property !== "color" || holder.color_opacity === undefined) continue;
    const factor: unknown = holder.color_opacity;
    if (holder.color_token === undefined) return `${at}: color_opacity stands only beside color_token`;
    if (typeof factor !== "number" || !(factor >= 0 && factor <= 1)) return `${at}: color_opacity must be a number from 0 to 1`;
  }
  // A reference on a paint that has no color of its own would be dropped by the other core.
  if (!isRecord(surface)) return null;
  const paints = [...records(surface.fills), ...records(surface.strokes)].map((item) => item.paint);
  const lost = paints.some((paint) => isRecord(paint) && paint.kind !== "solid" && (paint.color_token !== undefined || paint.color_opacity !== undefined));
  return lost ? `${context}.surface: color_token stands on a solid paint only` : null;
}

/** Why `fill_color_opacity` of a layer is no factor; null when it is one or is absent. */
export function fillFactorError(node: object, context: string): string | null {
  const factor = (node as { fill_color_opacity?: unknown }).fill_color_opacity;
  return factor === undefined || (typeof factor === "number" && factor >= 0 && factor <= 1)
    ? null
    : `${context}: fill_color_opacity must be a number from 0 to 1`;
}

/** The color a token gives at a place, with the factor of the place. */
export function colorWithFactor(color: Rgba, factor: number | null | undefined): Rgba {
  return { r: color.r, g: color.g, b: color.b, a: factor == null ? color.a : Math.round(color.a * factor) };
}

/**
 * `surface` with the values of its references written in; the same object when no reference gives one.
 * The references stay, so that what reads the copy can name the variable.
 */
export function withItemValues(
  surface: NodeSurface,
  color: (tokenId: string) => Rgba | null,
  width: (tokenId: string) => number | null,
): NodeSurface {
  if (itemTokenUses(surface).length === 0) return surface;
  const out = structuredClone(surface);
  let changed = false;
  for (const { holder, property } of surfaceSlots(out)) {
    const id = holder[refKey(property)];
    if (id === undefined) continue;
    if (property === "color") {
      const value = color(id);
      if (!value) continue;
      holder.color = colorWithFactor(value, holder.color_opacity);
    } else {
      const value = width(id);
      if (value === null) continue;
      holder.thickness = value;
    }
    changed = true;
  }
  return changed ? out : surface;
}

const sameRef = (a: SurfaceItemRef, b: SurfaceItemRef): boolean => a.list === b.list && a.item === b.item && (a.stop ?? null) === (b.stop ?? null);

/**
 * A copy of `surface` with the token set at a place, or the reference removed (`tokenId` null: the factor
 * goes too). Null when the surface has no such place.
 */
export function withItemToken(surface: NodeSurface, ref: SurfaceItemRef, property: ItemTokenProperty, tokenId: string | null): NodeSurface | null {
  const out = structuredClone(surface);
  const slot = surfaceSlots(out).find((candidate) => candidate.property === property && sameRef(candidate, ref));
  if (!slot) return null;
  if (tokenId === null) {
    delete slot.holder[refKey(property)];
    if (property === "color") delete slot.holder.color_opacity;
  } else {
    slot.holder[refKey(property)] = tokenId;
  }
  return out;
}

/**
 * `surface` without its references to `tokenId`, each item holding what the token gave it: what detaching
 * writes. The other references stay as they are.
 */
export function withTokenWrittenOut(surface: NodeSurface, tokenId: string, color: Rgba | null, width: number | null): NodeSurface {
  const out = structuredClone(surface);
  for (const { holder, property } of surfaceSlots(out)) {
    if (holder[refKey(property)] !== tokenId) continue;
    if (property === "color") {
      if (color) holder.color = colorWithFactor(color, holder.color_opacity);
      delete holder.color_opacity;
    } else if (width !== null) {
      holder.thickness = width;
    }
    delete holder[refKey(property)];
  }
  return out;
}

/** The tokens a surface refers to. */
export const itemTokenIds = (surface: unknown): string[] => itemTokenUses(surface).map((use) => use.token_id);

/** Removes, in place, the references `keep` says no to; the item keeps its stored value. How many went. */
export function dropItemTokens(surface: NodeSurface | null | undefined, keep: (use: ItemTokenUse) => boolean): number {
  let dropped = 0;
  for (const { holder, ...slot } of surfaceSlots(surface)) {
    const id = holder[refKey(slot.property)];
    if (id === undefined || keep({ ...slot, token_id: id })) continue;
    delete holder[refKey(slot.property)];
    if (slot.property === "color") delete holder.color_opacity;
    dropped += 1;
  }
  return dropped;
}

/** Gives every reference the id `map` has for it, in place. */
export function remapItemTokens(surface: NodeSurface | null | undefined, map: (tokenId: string) => string): void {
  for (const { holder, property } of surfaceSlots(surface)) {
    const id = holder[refKey(property)];
    if (id !== undefined) holder[refKey(property)] = map(id);
  }
}

/** The name of a place in a message: `stroke 2`, `stop 1 of fill 1`. */
export function describeItem(ref: SurfaceItemRef): string {
  const item = `${ref.list.slice(0, -1)} '${ref.item}'`;
  return ref.stop ? `stop '${ref.stop}' of ${item}` : item;
}
