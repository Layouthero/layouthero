// V5-W02: locked layers stay where they are when a step moves the others, so the step may put one of them under a
// locked layer. The picture does not say that by itself, so the message of the step does.
import { placeAsk, placeItems, type LayoutGrid, type Node, type Operation, type PlacedArea } from "@layouthero/core";
import { translateCount, type Locale } from "../i18n/index.ts";

/** What this reads of the layers of a grid, in layer order. */
export type UnderChild = Pick<Node, "id" | "name" | "visible" | "locked" | "placement" | "grid_span" | "grid_cell">;

const overlap = (a: PlacedArea, b: PlacedArea) =>
  a.column < b.column + b.columns && b.column < a.column + a.columns && a.row < b.row + b.rows && b.row < a.row + a.rows;

/** "layer under locked layer" pairs, by the cells the layers take. The later layer is painted over the earlier one. */
function covered(children: readonly UnderChild[], columns: number): Map<string, string> {
  const shown = children.filter((child) => child.visible && child.placement == null);
  const areas = placeItems(shown.map(placeAsk), columns);
  const pairs = new Map<string, string>();
  shown.forEach((under, index) => {
    if (under.locked) return;
    for (let over = index + 1; over < shown.length; over += 1) {
      if (shown[over]!.locked && overlap(areas[index]!, areas[over]!)) pairs.set(`${under.id.value} ${shown[over]!.id.value}`, under.name);
    }
  });
  return pairs;
}

/** The names of the layers that `operations` put under a locked layer of the grid where they were not before. */
export function newlyUnderLocked(grid: { id: Node["id"]; layout: LayoutGrid }, children: readonly UnderChild[], operations: readonly Operation[]): string[] {
  let columns = grid.layout.columns;
  const after = new Map(children.map((child) => [child.id.value, child]));
  const write = (id: string, patch: Partial<UnderChild>) => {
    const child = after.get(id);
    if (child) after.set(id, { ...child, ...patch });
  };
  for (const op of operations) {
    if (op.kind === "SetLayout" && op.id.value === grid.id.value && op.layout.kind === "grid") columns = op.layout.columns;
    else if (op.kind === "SetGridCell") write(op.id.value, { grid_cell: op.grid_cell ?? undefined });
    else if (op.kind === "SetGridSpan") write(op.id.value, { grid_span: op.grid_span ?? undefined });
    else if (op.kind === "SetWidthOverride") {
      if (op.set.grid_cell !== undefined) write(op.id.value, { grid_cell: op.set.grid_cell ?? undefined });
      if (op.set.grid_span !== undefined) write(op.id.value, { grid_span: op.set.grid_span ?? undefined });
    }
  }
  const before = covered(children, grid.layout.columns);
  const names = new Map<string, string>();
  for (const [pair, name] of covered([...after.values()], columns)) if (!before.has(pair)) names.set(pair.split(" ")[0]!, name);
  return [...names.values()];
}

/** The sentence for them, or "" when there are none. */
export function underLockedMessage(locale: Locale, names: readonly string[]): string {
  return names.length === 0 ? "" : translateCount(locale, "gridTracks.underLocked", names.length, { name: names[0]! });
}
