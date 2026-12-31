// An instance's own size (`components.sizing.1`): for each side, whether the instance says how large it is, fixed or
// by content, whatever its component says. Without the field a side follows the component, as before. The Rust twin
// is `benchmarks/native/core/src/own_size.rs`.
import type { Node } from "./index";
import { clearOverrideValues, setOverrideValues, type OverridableProperty, type WidthOverride } from "./widthOverrides";

export const OWN_SIZE_FEATURE = "components.sizing.1";

/** Width, height. */
export type OwnSize = [boolean, boolean];

type Sized = { own_size?: OwnSize | null };

export function ownsSide(node: Sized, axis: 0 | 1): boolean {
  return node.own_size?.[axis] === true;
}

/** Why the `own_size` of a layer is not valid; null when it is valid or absent. Works on raw JSON and typed layers. */
export function ownSizeError(node: { own_size?: unknown; kind?: unknown }, context: string): string | null {
  const value = node.own_size;
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length !== 2 || !value.every((side) => typeof side === "boolean")) {
    return `${context}.own_size must be two yes or no values, width and height.`;
  }
  return value.some(Boolean) && node.kind !== "instance" ? `${context}.own_size is for instances.` : null;
}

/** The value as it is stored: absent unless a side is the instance's own. */
export function normalizedOwnSize(value: unknown): OwnSize | undefined {
  return Array.isArray(value) && value.length === 2 && value.some((side) => side === true) ? [value[0] === true, value[1] === true] : undefined;
}

/**
 * The size modes of an instance as it is seen. Whether a side takes the free room of the frame around it belongs to
 * the place, so the instance decides it, as it does for a side of its own. Another side is as large as the component
 * says: fixed, or its content.
 */
export function instanceSizeMode(template: Pick<Node, "size_mode">, instance: Pick<Node, "size_mode" | "own_size">): Node["size_mode"] {
  const side = (axis: 0 | 1) =>
    (ownsSide(instance, axis) || template.size_mode[axis] === "fill" || instance.size_mode[axis] === "fill" ? instance : template).size_mode[axis];
  return [side(0), side(1)];
}

/**
 * The percent sizes of an instance as it is seen: what it says itself, side by side. A side it says nothing about takes
 * the component's percent, unless the instance has a size of its own there or takes the free room of its frame.
 */
export function instanceSizeRel(template: Pick<Node, "size_rel">, instance: Pick<Node, "size_rel" | "size_mode" | "own_size">): Node["size_rel"] {
  const side = (axis: 0 | 1) => {
    const key = axis === 0 ? "width" : "height";
    return instance.size_rel?.[key] ?? (ownsSide(instance, axis) || instance.size_mode[axis] === "fill" ? undefined : template.size_rel?.[key]);
  };
  const width = side(0);
  const height = side(1);
  return width || height ? { ...(width ? { width } : {}), ...(height ? { height } : {}) } : undefined;
}

/**
 * The per-width values a component's root gives to an instance of it: a range does not change the size or the mode of a
 * side that is the instance's own. Its limits and the other side stay the component's.
 */
export function ownSideOverrides(overrides: Node["width_overrides"], instance: Pick<Node, "size_mode" | "own_size">): Node["width_overrides"] {
  const owned = ([0, 1] as const).filter((axis) => ownsSide(instance, axis));
  if (owned.length === 0 || !overrides) return overrides;
  const kept = overrides.flatMap((entry): WidthOverride[] => {
    const set = { ...entry.set };
    if (set.size_mode) {
      const modes: Node["size_mode"] = [...set.size_mode];
      for (const axis of owned) modes[axis] = instance.size_mode[axis];
      set.size_mode = modes;
    }
    if (set.size) {
      const size = { ...set.size };
      for (const axis of owned) delete size[axis === 0 ? "width" : "height"];
      if (Object.keys(size).length > 0) set.size = size;
      else delete set.size;
    }
    return Object.keys(set).length > 0 ? [{ ...entry, set }] : [];
  });
  return kept.length > 0 ? kept : undefined;
}

/** Per-width values that belong to the place of an instance: its component's own say nothing about them. */
const OF_THE_PLACE: readonly OverridableProperty[] = ["visible", "size", "placement", "grid_span", "grid_cell", "size_rel"];

/**
 * The per-width values of an instance as it is seen, for the picture, for exports and for the layer that takes its place
 * when it is detached: those of the component's root, without what the place decides, and the instance's own on top.
 */
export function instanceRootOverrides(template: Pick<Node, "width_overrides" | "visible">, instance: Node): Node["width_overrides"] {
  const ranges = (template.width_overrides ?? []).flatMap((entry) => entry.range_ids);
  let merged = ownSideOverrides(clearOverrideValues(template.width_overrides, ranges, OF_THE_PLACE), instance);
  for (const entry of instance.width_overrides ?? []) merged = setOverrideValues(merged, entry.range_ids, entry.set);
  // At a width the copy is shown when its own layer and the main layer of the component both are.
  const said = (node: Pick<Node, "width_overrides" | "visible">, range: string) =>
    node.width_overrides?.find((entry) => entry.set.visible !== undefined && entry.range_ids.some((id) => id.value === range))?.set.visible ?? node.visible;
  for (const entry of [...(template.width_overrides ?? []), ...(instance.width_overrides ?? [])]) {
    if (entry.set.visible === undefined) continue;
    for (const id of entry.range_ids) {
      const shown = said(template, id.value) && said(instance, id.value);
      merged = shown === (template.visible && instance.visible) ? clearOverrideValues(merged, [id], ["visible"]) : setOverrideValues(merged, [id], { visible: shown });
    }
  }
  return merged && merged.length > 0 ? merged : undefined;
}
