// Distribution along the main axis (`layout.distribute.1`).
//
// `align` of a row, a column or a wrapping row places both axes. The optional `distribute` takes the
// main axis over and leaves the cross axis to `align`. Without the field a document keeps its bytes
// and its picture; `format_version` stays 1 and a document that uses the field declares the feature
// (see migrations.ts), so an older build refuses it instead of drawing it wrong.
import type { Alignment, Layout } from "./index";

export const LAYOUT_DISTRIBUTE_FEATURE = "layout.distribute.1";

/** `between`: equal spaces between the children, on top of the gap. `around` and `evenly` spread the
 * leftover over the children too (`layout.space.1`); on overflow they fall back to the start,
 * as every value does and as the browsers draw `space-around` and `space-evenly` now. */
export type Distribution = "start" | "center" | "end" | "between" | "around" | "evenly";
/** What `align` can say about the cross axis alone. */
export type CrossAlignment = Exclude<Alignment, "justify">;
/** A layout with a main axis; the cells of a grid have none. */
export type AxisLayout = Extract<Layout, { kind: "row" | "column" | "wrap" }>;

const DISTRIBUTIONS: readonly unknown[] = ["start", "center", "end", "between", "around", "evenly"];

/** Validate `distribute` of a raw or typed layout. Null when valid or absent. */
export function distributionError(layout: { kind?: unknown; distribute?: unknown }, context: string): string | null {
  const raw = layout.distribute;
  if (raw === undefined || raw === null) return null;
  if (layout.kind === "grid" || layout.kind === "none") return `${context}.distribute belongs to a row, a column or a wrapping row.`;
  return DISTRIBUTIONS.includes(raw) ? null : `${context}.distribute must be start, center, end, between, around or evenly.`;
}

/** The field to spread into a layout that is written again; nothing when the layout has none. */
export function distributionField(layout: Layout | { distribute?: unknown }): { distribute?: Distribution } {
  const value = (layout as { distribute?: unknown }).distribute;
  return value == null ? {} : { distribute: value as Distribution };
}

/** Where the children stand along each axis, whichever field says it. */
export function layoutAxes(layout: Pick<AxisLayout, "align" | "distribute">): { main: Distribution; cross: CrossAlignment } {
  const both = layout.align;
  return {
    main: layout.distribute ?? (both === "justify" ? "between" : both),
    cross: both === "justify" ? "start" : both,
  };
}

/** The fields for both axes. `distribute` is written only when one `align` cannot say the same. */
export function axesFields(main: Distribution, cross: CrossAlignment): { align: Alignment; distribute?: Distribution } {
  if (main === cross) return { align: cross };
  if (main === "between" && cross === "start") return { align: "justify" };
  return { align: cross, distribute: main };
}

/** `layout` with other places for its children along one axis or both. */
export function withLayoutAxes<T extends AxisLayout>(layout: T, change: { main?: Distribution; cross?: CrossAlignment }): T {
  const now = layoutAxes(layout);
  const { distribute: _, ...rest } = layout;
  return { ...rest, ...axesFields(change.main ?? now.main, change.cross ?? now.cross) } as T;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isLayoutKey = (key: unknown): boolean => typeof key === "string" && /(?:^|[./])layout$/.test(key);

/** A layout as `{ kind: "row", ... }` or, in an override of a file, as `{ row: { ... } }`. */
function usedInLayout(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return [value, value.row, value.column, value.wrap].some((body) => isRecord(body) && body.distribute != null);
}

function usedInProperties(properties: unknown): boolean {
  return isRecord(properties) && Object.entries(properties).some(([key, value]) => isLayoutKey(key) && usedInLayout(value));
}

/** Whether a raw layer needs the feature: its layout, a width range or an override uses the field. */
export function nodeUsesDistribution(node: Record<string, unknown>): boolean {
  const ranges = Array.isArray(node.width_overrides) ? node.width_overrides : [];
  return (
    usedInLayout(node.layout) ||
    ranges.some((range) => isRecord(range) && isRecord(range.set) && usedInLayout(range.set.layout)) ||
    usedInProperties(node.overrides)
  );
}

/** Whether a raw component needs the feature, apart from its layers. */
export function componentUsesDistribution(component: Record<string, unknown>): boolean {
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  return (
    list(component.variants).some((variant) => isRecord(variant) && usedInProperties(variant.properties)) ||
    list(component.properties).some((property) => isRecord(property) && isLayoutKey(property.target) && usedInLayout(property.default))
  );
}
