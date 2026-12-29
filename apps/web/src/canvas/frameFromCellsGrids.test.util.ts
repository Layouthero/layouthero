// Seeded random grids for the frame-from-cells walkthroughs: px, fr, auto and hug tracks, spans,
// gaps, padding, fill and hug cards, texts, justify and align with stretch, layers without a cell,
// and a breakpoint width with other columns and other rows. One generator feeds the fast unit test
// and the browser walkthroughs so they judge the same grids.
import { PINNED_FONT_ID, parseId, type CellRectangle, type Document, type GridCell, type LayoutGrid, type Node } from "@layouthero/core";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";

export interface RandomFrameGrid {
  trial: number;
  document: Document;
  rectangle: CellRectangle;
  names: string[];
  layout: LayoutGrid;
}

export function randomFrameGrids(total: number, seed: number): RandomFrameGrid[] {
  let state = seed;
  const next = () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648; };
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
  const kinds = ["px", "fr", "auto", "hug"] as const;
  const track = () => { const kind = pick(kinds); return kind === "px" ? { kind, value: 40 + Math.floor(next() * 60) } : kind === "fr" && next() < 0.5 ? { kind, value: 2 } : { kind }; };
  const grids: RandomFrameGrid[] = [];
  for (let trial = 0; trial < total; trial += 1) {
    const columns = 2 + Math.floor(next() * 3);
    const rows = 1 + Math.floor(next() * 3);
    const gap = pick([0, 8, 16]);
    const rowGap = pick([0, 8, 16]);
    const padding = pick([{ top: 0, right: 0, bottom: 0, left: 0 }, { top: 16, right: 16, bottom: 16, left: 16 }, { top: 24, right: 24, bottom: 24, left: 24 }]);
    const layout: LayoutGrid = { kind: "grid", columns, gap, row_gap: rowGap, padding, align: "start", column_tracks: Array.from({ length: columns }, track), row_tracks: Array.from({ length: rows }, track) };
    // A breakpoint width with other columns (one more, so the rectangle still fits) and other rows.
    const phoneLayout: LayoutGrid = { ...layout, columns: columns + 1, gap: pick([0, 8, 16]), column_tracks: Array.from({ length: columns + 1 }, track), row_tracks: Array.from({ length: rows + 1 }, track) };
    const count = 4 + Math.floor(next() * 5);
    const names: string[] = [];
    const children: Node[] = [];
    for (let index = 0; index < count; index += 1) {
      const name = `c${index}`;
      names.push(name);
      const hasCell = next() < 0.75;
      const cellColumn = 1 + Math.floor(next() * columns);
      const cellRow = 1 + Math.floor(next() * rows);
      const alignment = pick([undefined, "stretch", "center", "end"] as const);
      const cell: GridCell | undefined = hasCell
        ? { column: cellColumn, row: cellRow, ...(next() < 0.3 ? { rows: 1 + Math.floor(next() * 2) } : {}), ...(alignment ? { justify: alignment, align: alignment } : {}) }
        : undefined;
      const span = next() < 0.25 && cellColumn < columns ? { columns: 2 } : undefined;
      const isText = next() < 0.3;
      const mode = pick([["fixed", "fixed"], ["fill", "fill"], ["fill", "hug"], ["fixed", "hug"]] as const);
      const geometry = { x: 0, y: 0, width: 40 + Math.floor(next() * 120), height: 30 + Math.floor(next() * 90), rotation: 0 };
      children.push(boxNode(name, "board", [], {
        kind: isText ? "text" : "rect",
        geometry,
        size_mode: isText ? ["fill", "hug"] : [...mode],
        ...(isText ? { text: { characters: pick(["short", "a longer line of text", "two\nlines", "words words words"]), font_size: 16, font_id: PINNED_FONT_ID } } : {}),
        ...(cell ? { grid_cell: cell } : {}),
        ...(span ? { grid_span: span } : {}),
        paint: { kind: "solid", r: 90, g: 100, b: 175, a: 255 },
      } as Partial<Node>));
    }
    const board = boxNode("board", null, names, { geometry: { x: 0, y: 0, width: 720, height: 480, rotation: 0 }, layout, paint: { kind: "solid", r: 226, g: 232, b: 244, a: 255 } });
    board.width_overrides = [{ range_ids: [parseId("phone")], set: { layout: phoneLayout } }];
    const nodes = [board, ...children];
    const document = boxDocument(nodes);
    document.manifest.document_id = parseId(`doc-frame-rand-${trial}`);
    document.manifest.project_id = parseId(`proj-frame-rand-${trial}`);
    document.manifest.breakpoints = [{ id: parseId("phone"), name: "Phone", min_width: 0, max_width: 500 }];
    document.manifest.pages[0]!.ordered_root_ids = [board.id];
    const fromColumn = 1 + Math.floor(next() * columns);
    const rectangle: CellRectangle = { column: fromColumn, row: 1 + Math.floor(next() * rows), columns: 1 + Math.floor(next() * (columns - fromColumn + 1)), rows: 1 + Math.floor(next() * rows) };
    grids.push({ trial, document, rectangle, names, layout });
  }
  return grids;
}