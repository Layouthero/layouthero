// A height in percent of grid rows that nothing else gives a height is of a height nobody knows: the layer keeps its
// own, as the engine says (`grid_flow`). A browser would make it 0, so a written file must not carry the percent.
import { placeAsk, placeItems } from "./gridPlace";
import { takesPlaceInFlow } from "./layoutItem";
import { paddingWithStrokeRoom } from "./strokeRoom";
import type { Node } from "./index";

const percentOfRow = (node: Node): boolean => node.size_rel?.height?.of === "parent";

/** The ids of the grid layers of a page whose height percent says nothing. */
export function percentsOfNothing(nodes: readonly Node[]): Set<string> {
  const found = new Set<string>();
  if (!nodes.some(percentOfRow)) return found;
  const byId = new Map(nodes.map((node) => [node.id.value, node]));
  /** Whether a layer has a height from what it holds: words, layers in its layout, a padding. */
  const holds = (node: Node): boolean => {
    if (node.text?.characters) return true;
    if (node.layout.kind === "none") return false;
    const { top, bottom } = paddingWithStrokeRoom(node.layout, node);
    return top + bottom > 0 || node.children.some(({ value }) => { const child = byId.get(value); return child !== undefined && takesPlaceInFlow(child); });
  };
  /**
   * Whether a layer gives its rows a height. A percent of them gives none by itself, and neither do the minimum
   * and the margin of such a layer: the percent would be of the layer's own number.
   */
  const gives = (node: Node): boolean => {
    if (percentOfRow(node)) return holds(node);
    if (node.size_rel?.height) return node.size_rel.height.percent > 0;
    if (node.size_mode[1] === "fixed") return Math.max(node.min[1], Math.min(node.geometry.height, node.max[1])) > 0;
    return node.min[1] > 0 || holds(node);
  };
  for (const grid of nodes) {
    const layout = grid.layout;
    if (layout.kind !== "grid" || grid.size_mode[1] === "hug") continue;
    const flowing = grid.children.flatMap(({ value }) => byId.get(value) ?? []).filter(takesPlaceInFlow);
    if (!flowing.some(percentOfRow)) continue;
    const areas = placeItems(flowing.map(placeAsk), layout.columns);
    flowing.forEach((node, index) => {
      if (!percentOfRow(node) || holds(node)) return;
      const { row, rows } = areas[index]!;
      // Only a row as high as its layers asks them; any other has a size without them.
      for (let at = row; at < row + rows; at += 1) {
        const kind = layout.row_tracks?.[at]?.kind;
        if (kind !== undefined && kind !== "hug") return;
      }
      const beside = flowing.some((other, k) => other !== node && areas[k]!.row < row + rows && row < areas[k]!.row + areas[k]!.rows && gives(other));
      if (!beside) found.add(node.id.value);
    });
  }
  return found;
}
