// The order of release 0.5.1 "Order and overlap" (`layout.order.1`): `reverse` on a row, a column
// and a wrapping row, `stacking` on any auto layout, and `stack_order` on an item of one. The
// feature is declared only when one of them is used; a document that uses none of them keeps its
// bytes. `format_version` stays 1, and an older build refuses a document that declares the feature
// instead of drawing it wrong. Mirrors `layout_order.rs` in the Rust core.

export const LAYOUT_ORDER_FEATURE = "layout.order.1";

/** The only stacking value; the default (last on top) is a missing key and never stored. */
export const STACKING_FIRST_ON_TOP = "first_on_top" as const;

/** Validate `reverse` of a raw or typed layout. Null when valid or absent. */
export function reverseError(layout: { kind?: unknown; reverse?: unknown }, context: string): string | null {
  const raw = layout.reverse;
  if (raw === undefined || raw === null || raw === false) return null;
  if (layout.kind !== "row" && layout.kind !== "column" && layout.kind !== "wrap") {
    return `${context}.reverse belongs to a row, a column or a wrapping row, not a grid.`;
  }
  return raw === true ? null : `${context}.reverse must be true.`;
}

/** The field to spread into a layout that is written again; anything but `true` stores nothing. */
export function reverseField(layout: { reverse?: unknown }): { reverse?: true } {
  return layout.reverse === true ? { reverse: true } : {};
}

/** Validate `stacking` of a raw or typed layout. Null when valid or absent. */
export function stackingError(layout: { kind?: unknown; stacking?: unknown }, context: string): string | null {
  const raw = layout.stacking;
  if (raw === undefined || raw === null) return null;
  if (layout.kind !== "row" && layout.kind !== "column" && layout.kind !== "wrap" && layout.kind !== "grid") {
    return `${context}.stacking belongs to an auto layout.`;
  }
  return raw === STACKING_FIRST_ON_TOP
    ? null
    : `${context}.stacking must be "first_on_top".`;
}

/** The field to spread into a layout that is written again; anything but the value stores nothing. */
export function stackingField(layout: { stacking?: unknown }): { stacking?: "first_on_top" } {
  return layout.stacking === STACKING_FIRST_ON_TOP ? { stacking: STACKING_FIRST_ON_TOP } : {};
}

/** A stored `stack_order`: a whole number from -99 to 99. `0` is the meaning of a missing key. */
export function stackOrderError(value: unknown, context: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isInteger(value)) {
    return `${context}.stack_order must be a whole number.`;
  }
  if (value < -99 || value > 99) return `${context}.stack_order must be between -99 and 99.`;
  return null;
}

/**
 * The drawing order of the children of one auto layout: by `stack_order` (lower first), then by
 * layer order, which `first_on_top` turns round. The ONE ordering rule for drawing and hit
 * testing; reading and keyboard order stay in layer order. Returns child indices, first drawn
 * first. A parent without an auto layout keeps layer order: `stack_order` does nothing there.
 */
export function siblingDrawOrder<T extends { stack_order?: number }>(
  children: readonly T[],
  stacking: "first_on_top" | undefined,
  isAutoLayout: boolean,
): number[] {
  const indices = children.map((_, index) => index);
  if (!isAutoLayout) return indices;
  return indices.sort((a, b) => {
    const byStack = (children[a]!.stack_order ?? 0) - (children[b]!.stack_order ?? 0);
    if (byStack !== 0) return byStack;
    return stacking === STACKING_FIRST_ON_TOP ? b - a : a - b;
  });
}

/** The stored form of a `stack_order`: `0`, `null` and absent are all a missing key. */
export function normalizedStackOrder(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value !== 0 ? value : undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isLayoutKey = (key: unknown): boolean => typeof key === "string" && /(?:^|[./])layout$/.test(key);

/** A layout as `{ kind: "row", ... }` or, in an override of a file, as `{ row: { ... } }`. */
function usedInLayout(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return [value, value.row, value.column, value.wrap, value.grid].some(
    (body) =>
      isRecord(body) &&
      (body.reverse === true || body.stacking === STACKING_FIRST_ON_TOP),
  );
}

function usedInProperties(properties: unknown): boolean {
  return isRecord(properties) && Object.entries(properties).some(([key, value]) => isLayoutKey(key) && usedInLayout(value));
}

/** Whether a raw layer needs the feature: its layout, a width range, an override, or its `stack_order`. */
export function nodeUsesOrder(node: Record<string, unknown>): boolean {
  if (normalizedStackOrder(node.stack_order) !== undefined) return true;
  const ranges = Array.isArray(node.width_overrides) ? node.width_overrides : [];
  return (
    usedInLayout(node.layout) ||
    ranges.some(
      (range) =>
        isRecord(range) &&
        isRecord(range.set) &&
        (usedInLayout(range.set.layout) || normalizedStackOrder(range.set.stack_order) !== undefined),
    ) ||
    usedInProperties(node.overrides)
  );
}

/** Whether a raw component needs the feature, apart from its layers. */
export function componentUsesOrder(component: Record<string, unknown>): boolean {
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  return (
    list(component.variants).some((variant) => isRecord(variant) && usedInProperties(variant.properties)) ||
    list(component.properties).some(
      (property) => isRecord(property) && isLayoutKey(property.target) && usedInLayout(property.default),
    )
  );
}
