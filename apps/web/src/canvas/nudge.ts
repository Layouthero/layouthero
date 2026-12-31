/** Moving the chosen layers from the keys. */
import {
  MAX_COORDINATE,
  MAX_GRID_ROWS,
  normalizedGridCell,
  parseId,
  setGridCellBatch,
  type Document,
  type GridCell,
  type LayoutGrid,
  type Node,
  type Operation,
  type Page,
} from "@layouthero/core";
import { formatLocaleNumber } from "../i18n/format.ts";
import { translateNow, type Locale } from "../i18n/index.ts";
import { byId } from "./byId.ts";
import { splitChangeable, withLeftOut } from "./changeable.ts";
import { cellRangeFor } from "./cellRange.ts";
import { canvasEdits } from "./drawnRange.ts";
import { placedByParent } from "./dropTarget.ts";
import { newlyUnderLocked, underLockedMessage } from "./gridUnderLocked.ts";
import { shiftPlacement } from "./hierarchyCommand.ts";
import { updateNodeCommand } from "./nodeCommand.ts";
import { describeSelectionBlock, selectionBlock, topmostIds } from "./selection.ts";
import { isLaidOut } from "./shownGeometry.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

/** `batch` is null where nothing changes; `message` then says why. */
export type KeyMoveResult = { batch: CanvasBatch | null; message: string };

const nothing = (message: string): KeyMoveResult => ({ batch: null, message });
/** Steps of 0.1 must not add up to 0.30000000000000004. */
const round = (value: number) => Math.round(value * 1e6) / 1e6 + 0;

export type NudgeEdge = "first-column" | "last-column" | "first-row" | "last-row";

export type NudgeDecision =
  | { kind: "move" }
  | { kind: "held"; name: string }
  | { kind: "cell"; id: string; name: string; column: number; row: number; cell: GridCell }
  | { kind: "edge"; name: string; edge: NudgeEdge };

// V5-W02, 0.5.0 (B091): what an arrow key does to a layer, decided on the values as shown.
//
// A placed layer in a grid moves by one cell, also with Shift (the size of the step is not the
// size of the cell). A layer its parent puts in place (auto layout, or a grid without a cell) is
// held: writing its x and y would change numbers nobody sees. The caller reports and applies.
export function nudgeDecision(input: { node: Node; parent: Node | undefined; dx: number; dy: number; single: boolean }): NudgeDecision {
  const { node, parent, dx, dy } = input;
  const cell = node.grid_cell;
  if (
    input.single && parent?.layout.kind === "grid" && node.placement == null && cell?.column !== undefined && cell.row !== undefined &&
    cell.column >= 1 && cell.column <= parent.layout.columns
  ) {
    const span = node.grid_span?.columns ?? 1;
    const rows = cell.rows ?? 1;
    const own: GridCell = {
      ...(cell.rows !== undefined ? { rows: cell.rows } : {}),
      ...(cell.justify !== undefined ? { justify: cell.justify } : {}),
      ...(cell.align !== undefined ? { align: cell.align } : {}),
    };
    if (dx < 0) {
      if (cell.column <= 1) return { kind: "edge", name: node.name, edge: "first-column" };
      const column = cell.column - 1;
      return { kind: "cell", id: node.id.value, name: node.name, column, row: cell.row, cell: normalizedGridCell({ ...own, column, row: cell.row })! };
    }
    if (dx > 0) {
      if (cell.column + span > parent.layout.columns) return { kind: "edge", name: node.name, edge: "last-column" };
      const column = cell.column + 1;
      return { kind: "cell", id: node.id.value, name: node.name, column, row: cell.row, cell: normalizedGridCell({ ...own, column, row: cell.row })! };
    }
    if (dy < 0) {
      if (cell.row <= 1) return { kind: "edge", name: node.name, edge: "first-row" };
      const row = cell.row - 1;
      return { kind: "cell", id: node.id.value, name: node.name, column: cell.column, row, cell: normalizedGridCell({ ...own, column: cell.column, row })! };
    }
    if (dy > 0) {
      if (cell.row + rows - 1 >= MAX_GRID_ROWS) return { kind: "edge", name: node.name, edge: "last-row" };
      const row = cell.row + 1;
      return { kind: "cell", id: node.id.value, name: node.name, column: cell.column, row, cell: normalizedGridCell({ ...own, column: cell.column, row })! };
    }
  }
  if (placedByParent(parent, node)) return { kind: "held", name: node.name };
  return { kind: "move" };
}

export function nudgeLayers(input: {
  document: Document;
  page: Page;
  selection: readonly string[];
  dx: number;
  dy: number;
  locale: Locale;
  chosenRangeId?: string | null;
  sceneNodes?: readonly SceneBox[] | null;
}): KeyMoveResult {
  const { document, page, locale } = input;
  // The layers as the canvas shows them: each with the values of the width range it is drawn with.
  const edits = canvasEdits(document, page, input.sceneNodes, input.chosenRangeId);
  const shown = byId(edits.page.nodes);
  const [dx, dy] = [round(input.dx), round(input.dy)];
  // V5-F11: locked and hidden layers stay, the others move, and the message counts them.
  const chosen = topmostIds(page, [...input.selection]);
  const { ids: targets, leftOut: held } = splitChangeable(edits.page, chosen);
  if (targets.length === 0) {
    const block = chosen[0] === undefined ? undefined : selectionBlock(edits.page, chosen[0]);
    return nothing(block && !block.ok ? describeSelectionBlock(page, chosen[0]!, block.reason) : "");
  }
  const nodes = byId(page.nodes);
  const components = byId(document.components);
  const shownOf = (id: string) => shown.get(id);
  const operations: Operation[] = [];
  const moved: string[] = [];
  /** Layers whose auto layout gives them their place: an X or Y written there is never read. */
  const laidOut: string[] = [];
  const heldBySlot: string[] = [];
  let cellMessage: string | null = null;
  for (const id of targets) {
    const stored = nodes.get(id)!;
    const node = shownOf(id) ?? stored;
    const parent = node.parent_id ? shownOf(node.parent_id.value) : undefined;
    const decision = nudgeDecision({ node, parent: parent ?? undefined, dx, dy, single: targets.length === 1 });
    if (decision.kind === "cell") {
      const range = cellRangeFor({ document, node: stored, chosenRangeId: input.chosenRangeId ?? null, shownRangeId: edits.drawnOf(id) });
      if (range) operations.push({ kind: "SetWidthOverride", id: { value: decision.id }, range_ids: [{ value: range }], set: { grid_cell: decision.cell } });
      else operations.push(...setGridCellBatch(document, parseId(decision.id), decision.cell).operations);
      const siblings = parent!.children.flatMap((child) => shownOf(child.value) ?? []);
      const under = underLockedMessage(locale, newlyUnderLocked({ id: parent!.id, layout: parent!.layout as LayoutGrid }, siblings, operations));
      cellMessage = [translateNow("viewport.report.gridCell", { name: decision.name, column: decision.column, row: decision.row }), under].filter(Boolean).join(". ");
      moved.push(decision.name);
      continue;
    }
    if (decision.kind === "edge") {
      return nothing(translateNow(`viewport.report.grid${decision.edge === "first-column" ? "FirstColumn" : decision.edge === "last-column" ? "LastColumn" : decision.edge === "first-row" ? "FirstRow" : "LastRow"}`, { name: decision.name }));
    }
    if (decision.kind === "held" || isLaidOut(edits.page, node)) {
      laidOut.push(stored.name);
      continue;
    }
    if (parent?.kind === "instance" && parent.component_ref && !node.placement) {
      const component = components.get(parent.component_ref.value);
      const slot = stored.slot !== undefined
        ? component?.slots?.find((item) => item.id === stored.slot)
        : component?.slots?.[0];
      const host = slot && component?.nodes.find((item) => item.id.value === slot.node_id.value);
      if (host && host.layout.kind !== "none") {
        heldBySlot.push(stored.name);
        continue;
      }
    }
    const pins = node.placement;
    if (pins) {
      // A pinned layer is where its anchors say, so they are what moves, as with a drag.
      const placement = shiftPlacement(pins, dx, dy);
      const values = [placement.x, placement.y].flatMap((anchor) => (anchor.kind === "stretch" ? [anchor.start, anchor.end] : [anchor.offset]));
      if (values.some((value) => Math.abs(value) > MAX_COORDINATE)) return nothing(translateNow("cmd.frame.frameGeometryExceedsTheCoordinate"));
      operations.push(...edits.send([{ kind: "SetPlacement", id: { value: id }, placement }]));
    } else {
      const built = updateNodeCommand({
        document,
        pageId: page.id.value,
        id,
        patch: { geometry: { ...stored.geometry, x: round(stored.geometry.x + dx), y: round(stored.geometry.y + dy) } },
      });
      if (!built.ok) return nothing(built.message);
      operations.push(...built.batch.operations);
    }
    moved.push(stored.name);
  }

  const leftOut = laidOut.length > 0 ? translateNow("arrange.layoutLeftOut", { count: laidOut.length }) : "";
  const slotNotice = heldBySlot.length ? translateNow("viewport.report.heldBySlot", { name: heldBySlot.join(", ") }) : "";
  if (moved.length === 0) {
    const layoutNotice = chosen.length === 1 && laidOut[0] ? translateNow("viewport.report.heldByLayout", { name: laidOut[0] }) : leftOut;
    return nothing(withLeftOut(locale, [layoutNotice, slotNotice].filter(Boolean).join(" "), held.length));
  }
  if (cellMessage && moved.length === 1) {
    return { batch: { expected_revision: document.manifest.revision, operations }, message: withLeftOut(locale, cellMessage, held.length) };
  }
  const way = [
    ...(dx !== 0 ? [translateNow(dx > 0 ? "viewport.way.right" : "viewport.way.left", { n: formatLocaleNumber(Math.abs(dx), locale) })] : []),
    ...(dy !== 0 ? [translateNow(dy > 0 ? "viewport.way.down" : "viewport.way.up", { n: formatLocaleNumber(Math.abs(dy), locale) })] : []),
  ].join(", ");
  const what =
    moved.length === 1
      ? translateNow("viewport.report.nudged", { name: moved[0]!, way })
      : translateNow("viewport.report.nudgedMany", { count: moved.length, way });
  return { batch: { expected_revision: document.manifest.revision, operations }, message: withLeftOut(locale, [what, leftOut, slotNotice].filter(Boolean).join(" "), held.length) };
}
