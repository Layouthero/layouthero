// The spacing of release 0.5.1 "Space" (`layout.space.1`): `distribute` values `around` and `evenly`,
// `align_content` of a wrapping row, gaps below zero and strokes that take space. The feature is declared only when one of
// those is used; a document that uses none of them keeps its bytes. `format_version` stays 1, and an
// older build refuses a document that declares the feature instead of drawing it wrong.

export const LAYOUT_SPACE_FEATURE = "layout.space.1";

import type { AlignContent } from "./index";

const ALIGN_CONTENTS: readonly unknown[] = ["start", "center", "end", "between", "around", "evenly"];

/** Validate `align_content` of a raw or typed layout. Null when valid or absent. */
export function alignContentError(layout: { kind?: unknown; align_content?: unknown }, context: string): string | null {
  const raw = layout.align_content;
  if (raw === undefined || raw === null) return null;
  if (layout.kind !== "wrap") return `${context}.align_content belongs to a wrapping row.`;
  return ALIGN_CONTENTS.includes(raw) ? null : `${context}.align_content must be start, center, end, between, around or evenly.`;
}

/** The field to spread into a layout that is written again; nothing for a missing key or `start`, which is never stored. */
export function alignContentField(layout: { align_content?: unknown }): { align_content?: AlignContent } {
  const value = layout.align_content;
  return value == null || value === "start" ? {} : { align_content: value as AlignContent };
}

/** The `distribute` values this release adds; the rest belong to `layout.distribute.1`. */
const SPACE_DISTRIBUTIONS: readonly unknown[] = ["around", "evenly"];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isLayoutKey = (key: unknown): boolean => typeof key === "string" && /(?:^|[./])layout$/.test(key);

/** A layout as `{ kind: "row", ... }` or, in an override of a file, as `{ row: { ... } }`. */
function usedInLayout(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return [value, value.row, value.column, value.wrap].some(
    (body) =>
      isRecord(body) &&
      (SPACE_DISTRIBUTIONS.includes(body.distribute) ||
        body.strokes_take_space === true ||
        body.align_content != null ||
        (typeof body.gap === "number" && body.gap < 0) ||
        (typeof body.row_gap === "number" && body.row_gap < 0)),
  );
}

function usedInProperties(properties: unknown): boolean {
  return isRecord(properties) && Object.entries(properties).some(([key, value]) => isLayoutKey(key) && usedInLayout(value));
}

/** Whether a raw layer needs the feature: its layout, a width range or an override uses one of the new values. */
export function nodeUsesSpace(node: Record<string, unknown>): boolean {
  const ranges = Array.isArray(node.width_overrides) ? node.width_overrides : [];
  return (
    usedInLayout(node.layout) ||
    ranges.some((range) => isRecord(range) && isRecord(range.set) && usedInLayout(range.set.layout)) ||
    usedInProperties(node.overrides)
  );
}

/** Whether a raw component needs the feature, apart from its layers. */
export function componentUsesSpace(component: Record<string, unknown>): boolean {
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  return (
    list(component.variants).some((variant) => isRecord(variant) && usedInProperties(variant.properties)) ||
    list(component.properties).some((property) => isRecord(property) && isLayoutKey(property.target) && usedInLayout(property.default))
  );
}
