// V5-W02, 0.5.0: where a cell is written. One rule for a drop and for an arrow alike, for the
// cell only: everything else in a batch goes to the base, as before this card.
//
// The range chosen in the inspector wins. Else the range of the shown width, but only when the
// layer already has its own `grid_cell` there (what is seen is stored there). Else the base.
import type { Document, Node } from "@layouthero/core";

export function cellRangeFor(input: {
  document: Document;
  /** The layer as stored (its base values). */
  node: Node;
  /** The range chosen in the inspector, if one is chosen. */
  chosenRangeId?: string | null;
  /** The range of the width shown on the canvas, if one covers it. */
  shownRangeId?: string | null;
}): string | null {
  const ranges = input.document.manifest.breakpoints ?? [];
  const exists = (id: string | null | undefined): id is string => id !== null && id !== undefined && ranges.some((range) => range.id.value === id);
  if (exists(input.chosenRangeId)) return input.chosenRangeId;
  if (exists(input.shownRangeId)) {
    const own = input.node.width_overrides?.some(
      (override) => override.range_ids.some((id) => id.value === input.shownRangeId) && override.set.grid_cell !== undefined,
    );
    if (own) return input.shownRangeId;
  }
  return null;
}
