// V5-W02, 0.5.0: where a cell is written. One rule for a drop and for an arrow alike, for the
// cell only: everything else in a batch goes to the base, as before this card.
//
// What is written must be what is seen: the range of the shown width takes the cell when it is the one
// chosen in the inspector, or when the layer already has its own `grid_cell` there. Else the base. A chosen
// range that is not the one shown gets nothing: the layer would stand still and another width would change unseen.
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
  if (exists(input.shownRangeId)) {
    if (input.chosenRangeId === input.shownRangeId) return input.shownRangeId;
    const own = input.node.width_overrides?.some(
      (override) => override.range_ids.some((id) => id.value === input.shownRangeId) && override.set.grid_cell !== undefined,
    );
    if (own) return input.shownRangeId;
  }
  return null;
}
