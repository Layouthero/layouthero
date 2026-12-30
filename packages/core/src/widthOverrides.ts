// Per-width overrides (`layout.width-overrides.1`): document-level breakpoint ranges and, per node,
// layout values that replace the base values while the ROOT frame's width is inside a range.
//
// Storage is `manifest.breakpoints` and the optional `Node.width_overrides`; both are omitted when
// unused, so other documents keep their bytes. `format_version` stays 1 and a document that uses
// either declares the feature (see migrations.ts).
//
// Active width: the width the root frame has from its BASE values (a `fill` root takes the viewport,
// a `fixed` root its authored width). A root's own override may change its box, never the range.
import { distributionError, distributionField } from "./distribution";
import { normalizedGridCell, type GridCell } from "./gridPlace";
import { alignContentError, alignContentField } from "./layoutSpace";
import { strokesTakeSpaceField } from "./strokeRoom";
import {
  normalizedStackOrder,
  reverseError,
  reverseField,
  stackOrderError,
  stackingError,
  stackingField,
} from "./layoutOrder";
import { alignSelfError, keepsSpaceError, marginError, normalizedAlignSelf, normalizedKeepsSpace, normalizedMargin, normalizedSizeRel, sizeRelError, type AlignSelf, type Margin, type SizeRel } from "./layoutItem";
import { normalizedGridSpan, type GridSpan } from "./gridSpan";
import { gridTrackFields, gridTracksError } from "./gridTracks";
import { normalizedPlacement, type Placement } from "./placement";
import { textLetterSpacingError, textLineHeightError } from "./textParagraph";
import { MAX_COORDINATE, type Document, type Id, type Layout, type Node, type SizeMode } from "./index";
import type { TokenBindingProperty } from "./tokens";

export const WIDTH_OVERRIDES_FEATURE = "layout.width-overrides.1";
/** Text size, line height and letter spacing of a range (`set.text`). */
export const WIDTH_TEXT_FEATURE = "layout.width-text.1";
export const MAX_BREAKPOINTS = 8;
export const MAX_WIDTH_OVERRIDES = 8;

/** A named, half-open width range [min_width, max_width) in px. `max_width: null` is unbounded. */
export interface BreakpointRange {
  id: Id;
  name: string;
  min_width: number;
  max_width: number | null;
}

/**
 * The sizes of a text while a range is active (`layout.width-text.1`). A field left out keeps what the
 * layer, its text style and its variables say; in a patch `null` clears the field.
 */
export interface WidthTextSet {
  font_size?: number | null;
  line_height?: number | null;
  letter_spacing?: number | null;
}

const TEXT_SIZE_FIELDS = ["font_size", "line_height", "letter_spacing"] as const;

/** The fields of `set.text` that hold a value, as the layer takes them. */
export type WidthTextValues = { [K in keyof WidthTextSet]?: number };

/**
 * Marks the sizes a range gave a node, so that a text style and a variable cannot take them back
 * (`resolveNodeTypography`). A symbol: it is never written to a file.
 */
const RANGE_TEXT: unique symbol = Symbol.for("layouthero.range-text");

export function rangeTextOf(node: object): WidthTextValues | undefined {
  return (node as { [RANGE_TEXT]?: WidthTextValues })[RANGE_TEXT];
}

export function textValuesOf(text: WidthTextSet | null | undefined): WidthTextValues | undefined {
  if (!text) return undefined;
  const out: WidthTextValues = {};
  for (const key of TEXT_SIZE_FIELDS) if (typeof text[key] === "number") out[key] = text[key];
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Closed list of layout properties a range may override. */
export interface WidthOverrideSet {
  visible?: boolean;
  size_mode?: [SizeMode, SizeMode];
  /** Replaces `geometry.width` / `geometry.height`. */
  size?: { width?: number; height?: number };
  min?: [number, number];
  max?: [number, number];
  /** Replaces the WHOLE layout object. */
  layout?: Layout;
  /** `null` puts the node back in flow. */
  placement?: Placement | null;
  /** `null` is a span of one column. */
  grid_span?: GridSpan | null;
  grid_cell?: GridCell | null;
  /** `null` and `0` remove the stacking order (`layout.order.1`). */
  stack_order?: number | null;
  /** The item's own cross-axis alignment (`layout.item.1`); `null` clears it. */
  align_self?: AlignSelf | null;
  /** The item's room (`layout.item.1`); `null` clears it. */
  margin?: Margin | null;
  /** Whether a hidden layer stays in flow (`layout.item.1`); `null` clears it. */
  keeps_space?: boolean | null;
  /** A size as a percent of the parent or of the main frame (`layout.item.1`); `null` clears it. */
  size_rel?: SizeRel | null;
  /** The sizes of a text (`layout.width-text.1`); `null` clears them. */
  text?: WidthTextSet | null;
}

export type OverridableProperty = keyof WidthOverrideSet;

export const OVERRIDABLE_PROPERTIES: readonly OverridableProperty[] = [
  "visible",
  "size_mode",
  "size",
  "min",
  "max",
  "layout",
  "placement",
  "grid_span",
  "grid_cell",
  "stack_order",
  "align_self",
  "margin",
  "keeps_space",
  "size_rel",
  "text",
];

export interface WidthOverride {
  range_ids: Id[];
  set: WidthOverrideSet;
}

type Loose = Record<string, unknown>;

function isRecord(value: unknown): value is Loose {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Id of a typed (`{value}`) or wire (string) id. */
function idText(raw: unknown): string | null {
  if (typeof raw === "string") return raw;
  return isRecord(raw) && typeof raw.value === "string" ? raw.value : null;
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function pairError(value: unknown, path: string): string | null {
  return Array.isArray(value) && value.length === 2 && value.every(finite) ? null : `${path} must be two finite numbers.`;
}

/** Same limits and words as the fields of the text body; an empty object says nothing and is refused. */
function widthTextError(raw: unknown, context: string): string | null {
  if (!isRecord(raw)) return `${context}.text must be an object.`;
  const keys = Object.keys(raw).filter((key) => raw[key] !== undefined);
  if (keys.length === 0) return `${context}.text must hold at least one of font_size, line_height and letter_spacing.`;
  for (const key of keys) {
    if (!(TEXT_SIZE_FIELDS as readonly string[]).includes(key)) return `${context}.text.${key} is not a text size field.`;
  }
  const size = raw.font_size;
  if (size !== undefined && size !== null && (!finite(size) || size <= 0 || size > MAX_COORDINATE)) {
    return `${context}.text.font_size must be finite and positive.`;
  }
  for (const [key, error] of [["line_height", textLineHeightError], ["letter_spacing", textLetterSpacingError]] as const) {
    const found = raw[key] === undefined ? null : error(raw[key]);
    if (found) return `${context}.${found}.`;
  }
  return null;
}

/** Shape of one `set`. Values that also exist on a node are validated by applying them to it. */
export function widthOverrideSetError(raw: unknown, context: string): string | null {
  if (!isRecord(raw)) return `${context} must be an object.`;
  const keys = Object.keys(raw).filter((key) => raw[key] !== undefined);
  if (keys.length === 0) return `${context} must override at least one property.`;
  for (const key of keys) {
    if (!(OVERRIDABLE_PROPERTIES as readonly string[]).includes(key)) {
      return `${context}.${key} cannot be overridden per width.`;
    }
    const value = raw[key];
    if (value === null && key !== "placement" && key !== "grid_span" && key !== "grid_cell" && key !== "stack_order" && key !== "align_self" && key !== "margin" && key !== "keeps_space" && key !== "size_rel" && key !== "text") return `${context}.${key} must not be null.`;
  }
  if (raw.visible !== undefined && typeof raw.visible !== "boolean") return `${context}.visible must be a boolean.`;
  if (raw.size_mode !== undefined) {
    const modes = raw.size_mode;
    if (!Array.isArray(modes) || modes.length !== 2 || !modes.every((m) => m === "fixed" || m === "fill" || m === "hug")) {
      return `${context}.size_mode must be two of fixed, fill, hug.`;
    }
  }
  if (raw.size !== undefined) {
    const size = raw.size;
    if (!isRecord(size)) return `${context}.size must be an object.`;
    const sizeKeys = Object.keys(size).filter((key) => size[key] !== undefined);
    if (sizeKeys.length === 0) return `${context}.size needs a width or a height.`;
    for (const key of sizeKeys) {
      if (key !== "width" && key !== "height") return `${context}.size.${key} is not a size field.`;
      const v = size[key];
      if (!finite(v) || v < 0 || v > MAX_COORDINATE) return `${context}.size.${key} must be between 0 and ${MAX_COORDINATE}.`;
    }
  }
  if (raw.min !== undefined) {
    const err = pairError(raw.min, `${context}.min`);
    if (err) return err;
  }
  if (raw.max !== undefined) {
    const err = pairError(raw.max, `${context}.max`);
    if (err) return err;
  }
  if (raw.layout !== undefined) {
    const layout = raw.layout;
    if (!isRecord(layout) || !["none", "row", "column", "wrap", "grid"].includes(layout.kind as string)) {
      return `${context}.layout must be a layout object.`;
    }
    if (layout.kind !== "none" && !isRecord(layout.padding)) return `${context}.layout.padding must be an object.`;
    if (layout.kind !== "none" && !["start", "center", "end", "justify"].includes(layout.align as string)) {
      return `${context}.layout.align must be start, center, end or justify.`;
    }
    const distributionErr = distributionError(layout, `${context}.layout`);
    if (distributionErr) return distributionErr;
    const tracksErr = gridTracksError(layout, `${context}.layout`);
    if (tracksErr) return tracksErr;
    const alignContentErr = alignContentError(layout, `${context}.layout`);
    if (alignContentErr) return alignContentErr;
    const reverseErr = reverseError(layout, `${context}.layout`);
    if (reverseErr) return reverseErr;
    const stackingErr = stackingError(layout, `${context}.layout`);
    if (stackingErr) return stackingErr;
    if (layout.kind !== "none") {
      const gapCheck = (label: string, value: unknown): string | null =>
        typeof value !== "number" || !Number.isFinite(value)
          ? `${context}.layout.${label} must be a finite number.`
          : layout.kind === "grid" && value < 0
            ? `${context}.layout.${label} cannot be negative in a grid.`
            : value < -1000 || value > MAX_COORDINATE
              ? `${context}.layout.${label} is out of range.`
              : null;
      return gapCheck("gap", layout.gap) ?? ((layout.kind === "wrap" || layout.kind === "grid") ? gapCheck("row_gap", layout.row_gap) : null);
    }
  }
  if (raw.text !== undefined && raw.text !== null) {
    const err = widthTextError(raw.text, context);
    if (err) return err;
  }
  if (raw.stack_order !== undefined) {
    const err = stackOrderError(raw.stack_order, context);
    if (err) return err;
  }
  if (raw.align_self !== undefined) {
    const alignErr = alignSelfError(raw, context);
    if (alignErr) return alignErr;
  }
  if (raw.margin !== undefined) {
    const marginErr = marginError(raw, context);
    if (marginErr) return marginErr;
  }
  if (raw.keeps_space !== undefined) {
    const keepsErr = keepsSpaceError(raw, context);
    if (keepsErr) return keepsErr;
  }
  if (raw.size_rel !== undefined) {
    const relErr = sizeRelError(raw, context);
    if (relErr) return relErr;
    if (raw.size_rel !== null && normalizedSizeRel(raw.size_rel as SizeRel | null) === undefined) {
      return `${context}.size_rel with no axis is never stored; clear it with null instead.`;
    }
  }
  return null;
}

/** Shape of `Node.width_overrides`, on raw or typed data. Null when valid or absent. */
export function widthOverridesError(node: { width_overrides?: unknown; kind?: unknown }, context: string): string | null {
  const raw = node.width_overrides;
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw)) return `${context}.width_overrides must be an array.`;
  if (raw.length > MAX_WIDTH_OVERRIDES) return `${context}.width_overrides holds at most ${MAX_WIDTH_OVERRIDES} entries.`;
  const seen = new Set<string>();
  for (const [index, entry] of raw.entries()) {
    const path = `${context}.width_overrides[${index}]`;
    if (!isRecord(entry)) return `${path} must be an object.`;
    for (const key of Object.keys(entry)) {
      if (key !== "range_ids" && key !== "set") return `${path}.${key} is not a width override field.`;
    }
    if (!Array.isArray(entry.range_ids) || entry.range_ids.length === 0) return `${path}.range_ids must not be empty.`;
    for (const rawId of entry.range_ids) {
      const id = idText(rawId);
      if (id === null) return `${path}.range_ids must hold ids.`;
      if (seen.has(id)) return `WIDTH_OVERRIDE_DUPLICATE_RANGE: ${path} repeats range ${id}.`;
      seen.add(id);
    }
    const err = widthOverrideSetError(entry.set, `${path}.set`);
    if (err) return err;
    // An instance takes them for a component whose root is a text.
    const set = entry.set as { text?: unknown };
    if (set.text !== undefined && set.text !== null && typeof node.kind === "string" && node.kind !== "text" && node.kind !== "instance") {
      return `${path}.set.text is only for text layers.`;
    }
  }
  return null;
}

/** Shape, limits and overlap of `manifest.breakpoints`, on raw or typed data. */
export function breakpointsError(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw)) return "manifest.breakpoints must be an array.";
  if (raw.length > MAX_BREAKPOINTS) return `manifest.breakpoints holds at most ${MAX_BREAKPOINTS} ranges.`;
  const ranges: { id: string; min: number; max: number }[] = [];
  for (const [index, entry] of raw.entries()) {
    const path = `manifest.breakpoints[${index}]`;
    if (!isRecord(entry)) return `${path} must be an object.`;
    for (const key of Object.keys(entry)) {
      if (!["id", "name", "min_width", "max_width"].includes(key)) return `${path}.${key} is not a breakpoint field.`;
    }
    const id = idText(entry.id);
    if (id === null || id.length === 0) return `${path}.id must be an id.`;
    if (ranges.some((r) => r.id === id)) return `${path}.id ${id} is used twice.`;
    if (typeof entry.name !== "string" || entry.name.trim().length === 0 || entry.name.length > 80) {
      return `${path}.name must be 1 to 80 characters.`;
    }
    const min = entry.min_width;
    if (!finite(min) || min < 0 || min > MAX_COORDINATE) return `${path}.min_width must be between 0 and ${MAX_COORDINATE}.`;
    const max = entry.max_width;
    if (max !== null && (!finite(max) || max <= min || max > MAX_COORDINATE)) {
      return `${path}.max_width must be null or greater than min_width.`;
    }
    ranges.push({ id, min, max: max === null ? Number.POSITIVE_INFINITY : (max as number) });
  }
  for (const [i, a] of ranges.entries()) {
    for (const b of ranges.slice(i + 1)) {
      if (a.min < b.max && b.min < a.max) {
        return `BREAKPOINT_RANGE_OVERLAP: ranges ${a.id} and ${b.id} overlap.`;
      }
    }
  }
  return null;
}

/** Every `range_id` of `node` must name a range of the document. */
export function unknownRangeError(
  node: { width_overrides?: unknown },
  ranges: ReadonlySet<string>,
  context: string,
): string | null {
  if (!Array.isArray(node.width_overrides)) return null;
  for (const entry of node.width_overrides as { range_ids?: unknown[] }[]) {
    for (const rawId of entry.range_ids ?? []) {
      const id = idText(rawId);
      if (id !== null && !ranges.has(id)) return `WIDTH_OVERRIDE_UNKNOWN_RANGE: ${context} refers to missing range ${id}.`;
    }
  }
  return null;
}

/** The range with `min_width <= width < max_width`, or null (gap: base values apply). */
export function activeRange(
  breakpoints: readonly BreakpointRange[] | null | undefined,
  width: number,
): BreakpointRange | null {
  return breakpoints?.find((r) => r.min_width <= width && (r.max_width === null || width < r.max_width)) ?? null;
}

/** Widths no range covers (base values apply there), in ascending order. */
export function breakpointGaps(breakpoints: readonly BreakpointRange[]): { from: number; to: number | null }[] {
  const sorted = sortedBreakpoints(breakpoints);
  const gaps: { from: number; to: number | null }[] = [];
  let covered = 0;
  for (const range of sorted) {
    if (range.min_width > covered) gaps.push({ from: covered, to: range.min_width });
    if (range.max_width === null) return gaps;
    covered = Math.max(covered, range.max_width);
  }
  if (sorted.length > 0) gaps.push({ from: covered, to: null });
  return gaps;
}

export function sortedBreakpoints(breakpoints: readonly BreakpointRange[]): BreakpointRange[] {
  return [...breakpoints].sort((a, b) => a.min_width - b.min_width);
}

export function widthOverrideFor(
  node: Pick<Node, "width_overrides">,
  rangeId: string,
): WidthOverride | null {
  return node.width_overrides?.find((o) => o.range_ids.some((id) => id.value === rangeId)) ?? null;
}

/** The variables a value of a range takes over; the value of the range is what the layer then has. */
function bindingsReplacedByRange(set: WidthOverrideSet): TokenBindingProperty[] {
  return [
    ...(set.visible !== undefined ? (["visible"] as const) : []),
    ...(set.size?.width !== undefined ? (["width"] as const) : []),
    ...(set.size?.height !== undefined ? (["height"] as const) : []),
    ...(set.min !== undefined ? (["min_width", "min_height"] as const) : []),
    ...(set.max !== undefined ? (["max_width", "max_height"] as const) : []),
    ...(typeof set.text?.font_size === "number" ? (["font_size"] as const) : []),
    ...(typeof set.text?.line_height === "number" ? (["line_height"] as const) : []),
    ...(typeof set.text?.letter_spacing === "number" ? (["letter_spacing"] as const) : []),
    ...(set.layout !== undefined
      ? (["gap", "row_gap", "padding", "padding_top", "padding_right", "padding_bottom", "padding_left"] as const)
      : []),
  ];
}

/**
 * The node with `set` applied. A value of the range wins over a variable: a `layout` override drops the
 * gap and padding bindings, a size or visibility of the range those of the size or visibility.
 */
export function applyWidthOverride(node: Node, set: WidthOverrideSet): Node {
  const out: Node = { ...node };
  if (set.visible !== undefined) out.visible = set.visible;
  if (set.size_mode !== undefined) out.size_mode = [set.size_mode[0], set.size_mode[1]];
  if (set.size !== undefined) {
    out.geometry = {
      ...node.geometry,
      ...(set.size.width !== undefined ? { width: set.size.width } : {}),
      ...(set.size.height !== undefined ? { height: set.size.height } : {}),
    };
  }
  if (set.min !== undefined) out.min = [set.min[0], set.min[1]];
  if (set.max !== undefined) out.max = [set.max[0], set.max[1]];
  if (set.layout !== undefined) out.layout = set.layout;
  const replaced = bindingsReplacedByRange(set);
  if (node.token_bindings && replaced.some((property) => node.token_bindings![property])) {
    const bindings = { ...node.token_bindings };
    for (const property of replaced) delete bindings[property];
    out.token_bindings = bindings;
  }
  if (node.overrides && replaced.some((property) => `token_bindings.${property}` in node.overrides)) {
    const overrides = { ...node.overrides };
    for (const property of replaced) delete overrides[`token_bindings.${property}`];
    out.overrides = overrides;
  }
  if (set.placement !== undefined) {
    if (set.placement === null) delete out.placement;
    else out.placement = set.placement;
  }
  if (set.grid_span !== undefined) {
    if (set.grid_span === null) delete out.grid_span;
    else out.grid_span = set.grid_span;
  }
  if (set.grid_cell !== undefined) {
    if (set.grid_cell === null) delete out.grid_cell;
    else out.grid_cell = set.grid_cell;
  }
  if (set.stack_order !== undefined) {
    const order = normalizedStackOrder(set.stack_order);
    if (order === undefined) delete out.stack_order;
    else out.stack_order = order;
  }
  if (set.align_self !== undefined) {
    const alignSelf = normalizedAlignSelf(set.align_self);
    if (alignSelf) out.align_self = alignSelf;
    else delete out.align_self;
  }
  if (set.margin !== undefined) {
    const margin = normalizedMargin(set.margin);
    if (margin) out.margin = margin;
    else delete out.margin;
  }
  if (set.keeps_space !== undefined) {
    if (normalizedKeepsSpace(set.keeps_space)) out.keeps_space = true;
    else delete out.keeps_space;
  }
  if (set.size_rel !== undefined) {
    const sizeRel = normalizedSizeRel(set.size_rel);
    if (sizeRel) out.size_rel = sizeRel;
    else delete out.size_rel;
  }
  const text = textValuesOf(set.text);
  if (text) {
    if (node.text) out.text = { ...node.text, ...text };
    (out as { [RANGE_TEXT]?: WidthTextValues })[RANGE_TEXT] = text;
  }
  return out;
}

/** The node as it is laid out while range `rangeId` is active (the node itself without an override). */
export function nodeForRange(node: Node, rangeId: string | null | undefined): Node {
  const override = rangeId ? widthOverrideFor(node, rangeId) : null;
  return override ? applyWidthOverride(node, override.set) : node;
}

export function documentUsesWidthOverrides(document: Document): boolean {
  return (document.manifest.breakpoints?.length ?? 0) > 0;
}

/** Every page node replaced by its form under `rangeId`. The document itself is not changed. */
export function documentForRange(document: Document, rangeId: string | null): Document {
  if (!rangeId) return document;
  return {
    ...document,
    manifest: {
      ...document.manifest,
      pages: document.manifest.pages.map((page) => ({
        ...page,
        nodes: page.nodes.map((node) => nodeForRange(node, rangeId)),
      })),
    },
  };
}

function copyLayout(layout: Layout): Layout {
  if (layout.kind === "none") return { kind: "none" };
  const padding = {
    top: layout.padding.top,
    right: layout.padding.right,
    bottom: layout.padding.bottom,
    left: layout.padding.left,
  };
  const baseline = layout.baseline === true ? { baseline: true as const } : {};
  const space = strokesTakeSpaceField(layout);
  if (layout.kind === "grid") {
    return { kind: "grid", columns: layout.columns, gap: layout.gap, row_gap: layout.row_gap, padding, align: layout.align, ...gridTrackFields(layout), ...stackingField(layout), ...baseline, ...space };
  }
  if (layout.kind === "wrap") {
    return { kind: "wrap", gap: layout.gap, row_gap: layout.row_gap, padding, align: layout.align, ...distributionField(layout), ...alignContentField(layout), ...reverseField(layout), ...stackingField(layout), ...baseline, ...space };
  }
  return { kind: layout.kind, gap: layout.gap, padding, align: layout.align, ...distributionField(layout), ...reverseField(layout), ...stackingField(layout), ...baseline, ...space };
}

/** The stored form of one set: known keys only, in a fixed order, explicit `null`s kept. */
export function normalizedWidthOverrideSet(set: WidthOverrideSet): WidthOverrideSet {
  const out: WidthOverrideSet = {};
  if (set.visible !== undefined) out.visible = set.visible;
  if (set.size_mode !== undefined) out.size_mode = [set.size_mode[0], set.size_mode[1]];
  if (set.size !== undefined) {
    out.size = {
      ...(set.size.width !== undefined ? { width: set.size.width } : {}),
      ...(set.size.height !== undefined ? { height: set.size.height } : {}),
    };
  }
  if (set.min !== undefined) out.min = [set.min[0], set.min[1]];
  if (set.max !== undefined) out.max = [set.max[0], set.max[1]];
  if (set.layout !== undefined) out.layout = copyLayout(set.layout);
  if (set.placement !== undefined) out.placement = normalizedPlacement(set.placement) ?? null;
  if (set.grid_span !== undefined) out.grid_span = normalizedGridSpan(set.grid_span) ?? null;
  if (set.grid_cell !== undefined) out.grid_cell = normalizedGridCell(set.grid_cell) ?? null;
  if (set.stack_order !== undefined) out.stack_order = normalizedStackOrder(set.stack_order) ?? null;
  if (set.align_self !== undefined) out.align_self = normalizedAlignSelf(set.align_self) ?? null;
  if (set.margin !== undefined) out.margin = normalizedMargin(set.margin) ?? null;
  if (set.keeps_space !== undefined) out.keeps_space = normalizedKeepsSpace(set.keeps_space) ?? null;
  if (set.size_rel !== undefined) out.size_rel = normalizedSizeRel(set.size_rel) ?? null;
  const text = textValuesOf(set.text);
  if (text) out.text = text;
  return out;
}

/** Stored form of `Node.width_overrides` with typed ids; undefined when empty. */
export function normalizedWidthOverrides(overrides: WidthOverride[] | null | undefined): WidthOverride[] | undefined {
  if (!overrides || overrides.length === 0) return undefined;
  return overrides.map((o) => ({
    range_ids: o.range_ids.map((id) => ({ value: id.value })),
    set: normalizedWidthOverrideSet(o.set),
  }));
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${key}:${canonical(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * Change the override of each range in `rangeIds` with `change`. Ranges ending up with the same
 * values share one entry; an emptied set removes the range. Returns undefined when nothing is left.
 */
function editRanges(
  overrides: WidthOverride[] | null | undefined,
  rangeIds: readonly Id[],
  change: (set: WidthOverrideSet) => WidthOverrideSet,
): WidthOverride[] | undefined {
  const out: WidthOverride[] = (normalizedWidthOverrides(overrides) ?? []).map((o) => ({ ...o }));
  for (const rangeId of rangeIds) {
    const index = out.findIndex((o) => o.range_ids.some((id) => id.value === rangeId.value));
    const current = index >= 0 ? out[index]!.set : {};
    const next = normalizedWidthOverrideSet(change(current));
    if (canonical(next) === canonical(current)) continue;
    const empty = Object.keys(next).length === 0;
    const twin = empty ? -1 : out.findIndex((o, i) => i !== index && canonical(o.set) === canonical(next));
    if (index >= 0) {
      const alone = out[index]!.range_ids.length === 1;
      if (alone && !empty && twin < 0) {
        out[index] = { range_ids: out[index]!.range_ids, set: next };
        continue;
      }
      out[index] = { ...out[index]!, range_ids: out[index]!.range_ids.filter((id) => id.value !== rangeId.value) };
    }
    if (!empty) {
      if (twin >= 0) out[twin] = { ...out[twin]!, range_ids: [...out[twin]!.range_ids, { value: rangeId.value }] };
      else out.push({ range_ids: [{ value: rangeId.value }], set: next });
    }
    for (let i = out.length - 1; i >= 0; i -= 1) if (out[i]!.range_ids.length === 0) out.splice(i, 1);
  }
  return out.length > 0 ? out : undefined;
}

/** Merge `patch` into the override of every range in `rangeIds` (`size` merges per axis). */
export function setOverrideValues(
  overrides: WidthOverride[] | null | undefined,
  rangeIds: readonly Id[],
  patch: WidthOverrideSet,
): WidthOverride[] | undefined {
  return editRanges(overrides, rangeIds, (set) => ({
    ...set,
    ...patch,
    ...(patch.size ? { size: { ...set.size, ...patch.size } } : {}),
    // Field by field like `size`; `null` clears one field, or all of the text.
    ...(patch.text ? { text: { ...set.text, ...patch.text } } : {}),
  }));
}

/** Remove the listed properties (all when omitted) from the override of every range in `rangeIds`. */
export function clearOverrideValues(
  overrides: WidthOverride[] | null | undefined,
  rangeIds: readonly Id[],
  properties?: readonly OverridableProperty[] | null,
): WidthOverride[] | undefined {
  return editRanges(overrides, rangeIds, (set) => {
    if (!properties) return {};
    const next: WidthOverrideSet = { ...set };
    for (const property of properties) delete next[property];
    return next;
  });
}
