// One item its own way (`layout.item.1`): a layer inside a row, a column or a wrapping row may
// place itself on the cross axis with `align_self` and stand off its neighbours with `margin`.
// The fields are optional and flat, written only when used, so other documents keep their bytes;
// `format_version` stays 1 and a document that uses them declares the feature (see migrations.ts),
// so an older build refuses it instead of drawing the item with the container's alignment. The
// Rust twin is `layout_item.rs`; the shared cases are `__fixtures__/layout-item-cases.json`. A fill
// on that axis stays filled, and margins add to the item's room and to a hugging parent, as in
// CSS flex: no collapsing.
import type { Node } from "./index";

export const LAYOUT_ITEM_FEATURE = "layout.item.1";

/**
 * Where an item stands on the cross axis, over the container's `align`. `baseline` stands the item on the
 * common first baseline of its row or wrapping row; in a column or a grid it has no effect.
 */
export type AlignSelf = "start" | "center" | "end" | "baseline";

const ALIGN_SELF_VALUES: readonly unknown[] = ["start", "center", "end", "baseline"];

/** Validate `align_self` of a raw or typed node. Null when valid or absent. */
export function alignSelfError(node: { align_self?: unknown }, context: string): string | null {
  const raw = node.align_self;
  if (raw === undefined || raw === null) return null;
  return ALIGN_SELF_VALUES.includes(raw)
    ? null
    : `${context}.align_self must be start, center, end or baseline.`;
}

/** Validate the layout item fields of a raw or typed node. Null when valid or absent. */
export function layoutItemError(node: { align_self?: unknown; margin?: unknown; keeps_space?: unknown; size_rel?: unknown }, context: string): string | null {
  return alignSelfError(node, context) ?? marginError(node, context) ?? keepsSpaceError(node, context) ?? sizeRelError(node, context);
}

/** Validate `keeps_space` of a raw or typed node. Null when valid or absent. */
export function keepsSpaceError(node: { keeps_space?: unknown }, context: string): string | null {
  const raw = node.keeps_space;
  if (raw === undefined || raw === null || typeof raw === "boolean") return null;
  return `${context}.keeps_space must be true or false.`;
}

/** The stored form of `keeps_space`: true only; false and absent are omitted. */
export function normalizedKeepsSpace(value: boolean | null | undefined): true | undefined {
  return value === true ? true : undefined;
}

/**
 * Whether the auto layout of its parent gives a layer a place: it is shown and not pinned, or hidden and keeps
 * its space, which a private layer never does. The same rule as `flow_children` of the engine.
 */
export function takesPlaceInFlow(node: Pick<Node, "visible" | "placement"> & Partial<Pick<Node, "keeps_space" | "semantic_role">>): boolean {
  if (node.placement != null) return false;
  return node.visible || (node.keeps_space === true && node.semantic_role !== "private" && node.semantic_role !== "confidential");
}

/**
 * The sides of a layer's `margin`. Numbers only (no variables), whole or decimal, from -1000
 * to 1000. A missing side is 0, and a margin with all four sides 0 is never stored: the stored
 * form holds the non-zero sides only.
 */
export type Margin = Partial<Record<"top" | "right" | "bottom" | "left", number>>;

const MARGIN_SIDES = ["top", "right", "bottom", "left"] as const;

/** Validate `margin` of a raw or typed node. Null when valid or absent. */
export function marginError(node: { margin?: unknown }, context: string): string | null {
  const raw = node.margin;
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return `${context}.margin must be an object with top, right, bottom and left numbers.`;
  for (const [side, value] of Object.entries(raw)) {
    if (!(MARGIN_SIDES as readonly string[]).includes(side)) return `${context}.margin.${side} is not a side.`;
    if (typeof value !== "number" || !Number.isFinite(value) || value < -1000 || value > 1000) {
      return `${context}.margin.${side} must be a number from -1000 to 1000.`;
    }
  }
  return null;
}

/**
 * The stored form of `margin`: the non-zero sides, or undefined when the margin is absent or
 * all four sides are 0 (never stored). Assumes the value passed `marginError`.
 */
export function normalizedMargin(value: Margin | null | undefined): Margin | undefined {
  if (value === undefined || value === null) return undefined;
  const out: Margin = {};
  for (const side of MARGIN_SIDES) {
    const sideValue = value[side];
    if (sideValue !== undefined && sideValue !== 0) out[side] = sideValue;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** The value of one side of a margin, 0 when the side is missing. */
export function marginSide(margin: Margin | undefined | null, side: "top" | "right" | "bottom" | "left"): number {
  return margin?.[side] ?? 0;
}

/**
 * The `set` of a `SetLayoutItem` command: each key sets or clears one field, a key left out
 * leaves the field as it is. `null` clears. Null when valid and non-empty.
 */
export function layoutItemSetError(set: unknown, context: string): string | null {
  if (typeof set !== "object" || set === null || Array.isArray(set)) return `${context} must be an object.`;
  const keys = Object.keys(set).filter((key) => (set as Record<string, unknown>)[key] !== undefined);
  if (keys.length === 0) return `${context} must set or clear at least one field.`;
  for (const key of keys) {
    if (key !== "align_self" && key !== "margin" && key !== "keeps_space" && key !== "size_rel") return `${context}.${key} is not a layout item field.`;
  }
  return (
    alignSelfError(set as { align_self?: unknown }, context) ??
    marginError(set as { margin?: unknown }, context) ??
    keepsSpaceError(set as { keeps_space?: unknown }, context) ??
    sizeRelError(set as { size_rel?: unknown }, context) ??
    ("margin" in set && normalizedMargin(set.margin as Margin | null | undefined) === undefined && (set as { margin?: unknown }).margin !== null
      ? `${context}.margin with all four sides 0 is never stored; clear it with null instead.`
      : null) ??
    ("size_rel" in set && normalizedSizeRel((set as { size_rel?: SizeRel | null }).size_rel) === undefined && (set as { size_rel?: unknown }).size_rel !== null
      ? `${context}.size_rel with no axis is never stored; clear it with null instead.`
      : null)
  );
}

/** The stored form of `align_self`: undefined when absent (the field is omitted). */
export function normalizedAlignSelf(value: AlignSelf | null | undefined): AlignSelf | undefined {
  return value ?? undefined;
}

/** What a relative size takes its percent of (`layout.item.1`). */
export type SizeRelOf = "parent" | "main_frame";

/** One axis of a relative size: `percent` of `of`, 0 to 1000. */
export type SizeRelAxis = { percent: number; of: SizeRelOf };

/** A relative size, one or both axes. */
export type SizeRel = { width?: SizeRelAxis; height?: SizeRelAxis };

/** Validate one axis of a `size_rel`. Null when valid. */
export function sizeRelAxisError(value: unknown, label: string): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return `${label} must be an object with percent and of.`;
  const axis = value as Record<string, unknown>;
  if (typeof axis.percent !== "number" || !Number.isFinite(axis.percent) || axis.percent < 0 || axis.percent > 1000) {
    return `${label}.percent must be a number from 0 to 1000.`;
  }
  if (axis.of !== "parent" && axis.of !== "main_frame") return `${label}.of must be "parent" or "main_frame".`;
  const extra = Object.keys(axis).filter((key) => key !== "percent" && key !== "of");
  if (extra.length > 0) return `${label} has unknown keys: ${extra.join(", ")}.`;
  return null;
}

/** Validate `size_rel` of a raw or typed node. Null when valid or absent. */
export function sizeRelError(node: { size_rel?: unknown }, context: string): string | null {
  const value = node.size_rel;
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return `${context}.size_rel must be an object.`;
  const extra = Object.keys(value).filter((key) => key !== "width" && key !== "height");
  if (extra.length > 0) return `${context}.size_rel has unknown keys: ${extra.join(", ")}.`;
  for (const axis of ["width", "height"] as const) {
    if ((value as Record<string, unknown>)[axis] !== undefined) {
      const error = sizeRelAxisError((value as Record<string, unknown>)[axis], `${context}.size_rel.${axis}`);
      if (error) return error;
    }
  }
  return null;
}

/** The stored relative size, with empty axes dropped; undefined when no axis is set. */
export function normalizedSizeRel(value: SizeRel | null | undefined): SizeRel | undefined {
  if (!value) return undefined;
  const out: SizeRel = {};
  if (value.width) out.width = { percent: value.width.percent, of: value.width.of };
  if (value.height) out.height = { percent: value.height.percent, of: value.height.of };
  return out.width || out.height ? out : undefined;
}

/** Validate `baseline` of a raw layout: only `true` is stored. Null when valid or absent. */
export function baselineError(layout: { baseline?: unknown }, context: string): string | null {
  const raw = layout.baseline;
  if (raw === undefined || raw === null || typeof raw === "boolean") return null;
  return `${context}.baseline must be true.`;
}

/** Whether a raw node needs the feature: its own field, its layout's `baseline`, or a width range that sets it. */
export function nodeUsesLayoutItem(node: Record<string, unknown>): boolean {
  if (node.align_self !== undefined && node.align_self !== null) return true;
  if (node.margin !== undefined && node.margin !== null) return true;
  if (node.keeps_space === true) return true;
  if (node.size_rel !== undefined && node.size_rel !== null) return true;
  if (typeof node.layout === "object" && node.layout !== null && (node.layout as { baseline?: unknown }).baseline === true) return true;
  const ranges = Array.isArray(node.width_overrides) ? node.width_overrides : [];
  return ranges.some(
    (range) =>
      typeof range === "object" && range !== null && !Array.isArray(range) &&
      typeof (range as { set?: unknown }).set === "object" && (range as { set?: unknown }).set !== null &&
      !Array.isArray((range as { set?: unknown }).set) &&
      (((range as { set: Record<string, unknown> }).set.align_self !== undefined &&
        (range as { set: Record<string, unknown> }).set.align_self !== null) ||
        ((range as { set: Record<string, unknown> }).set.margin !== undefined &&
          (range as { set: Record<string, unknown> }).set.margin !== null) ||
        (range as { set: Record<string, unknown> }).set.keeps_space === true ||
        ((range as { set: Record<string, unknown> }).set.size_rel !== undefined &&
          (range as { set: Record<string, unknown> }).set.size_rel !== null) ||
        ((range as { set: Record<string, unknown> }).set.layout as { baseline?: unknown } | undefined)?.baseline === true),
  );
}

/** The alignment of an item on the cross axis: its own, over the container's. `baseline` is kept as its own value; callers that place on a cross axis treat it as start unless they line baselines up. */
export function crossAlignmentOf(node: Pick<Node, "align_self">, containerAlign: "start" | "center" | "end" | "justify"): AlignSelf | "justify" {
  return node.align_self ?? containerAlign;
}
