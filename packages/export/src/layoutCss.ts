// Auto Layout -> CSS flex/grid. The engine (benchmarks/native/layout) is the reference: a row,
// column, wrap or grid frame lays its visible children out in flow; a `none` frame positions
// them absolutely from their authored x/y; hidden children take no space.
import {
  cellAlignment,
  effectiveArtworkTheme,
  effectiveSpan,
  isTrackedGrid,
  layoutAxes,
  nodeUsesGridPlace,
  resolveNodeLayout,
  type Alignment,
  type AxisAnchor,
  type AxisLayout,
  type CellAlignment,
  type Document,
  type GridTrack,
  type Layout,
  type LayoutGrid,
  type Node,
} from "@layouthero/core";

export type CssMap = Record<string, string>;

/** The maximum the HTML export drops as "no limit"; a Fill axis at or above it is unclamped. */
const NO_LIMIT = 100_000;

const num = (value: number): string => String(Number(value.toFixed(4)));
const px = (value: number): string => `${num(value)}px`;

type FlowLayout = Exclude<Layout, { kind: "none" }>;

/** The frame lays its children out itself (row, column, wrap, or grid with a usable column count). */
export function isFlowLayout(layout: Layout | undefined): layout is FlowLayout {
  if (!layout) return false;
  if (layout.kind === "row" || layout.kind === "column" || layout.kind === "wrap") return true;
  if (layout.kind === "grid") return Number.isInteger(layout.columns) && layout.columns >= 1;
  return false;
}

/** Layout kinds the exporter writes as CSS (a grid without a column count is malformed). */
export function isExportableLayout(layout: Layout | undefined): boolean {
  return !layout || layout.kind === "none" || isFlowLayout(layout);
}

/**
 * An out-of-flow child (`layout.out-of-flow.1`): visible, has a parent and a placement. It is pinned to
 * the parent's box with `position:absolute`, in any parent layout.
 */
export function isAnchoredChild(node: Node, parent: Node | null): boolean {
  return parent !== null && node.visible && node.placement != null;
}

/** A child is in flow when its parent lays out and the child is visible and not anchored; hidden ones get display:none. */
export function isFlowChild(node: Node, parent: Node | null): boolean {
  return parent !== null && node.visible && node.placement == null && isFlowLayout(parent.layout);
}

// `align` places both axes of a row/column/wrap frame unless `distribute` takes the main one. Overflow clamps the
// offset to zero rather than going negative, which is what the `safe` keyword does.
function mainAlign(layout: AxisLayout): string {
  switch (layoutAxes(layout).main) {
    case "center":
      return "safe center";
    case "end":
      return "safe flex-end";
    case "between":
      return "space-between";
    default:
      return "flex-start";
  }
}

function crossAlign(align: Alignment): string {
  switch (align) {
    case "center":
      return "safe center";
    case "end":
      return "safe flex-end";
    default:
      return "flex-start";
  }
}

function padding(layout: FlowLayout): string | null {
  const p = layout.padding;
  if (!p || (p.top === 0 && p.right === 0 && p.bottom === 0 && p.left === 0)) return null;
  return `${px(p.top)} ${px(p.right)} ${px(p.bottom)} ${px(p.left)}`;
}

/** A track as CSS says it. A share starts from nothing, as the equal columns do. */
function trackSize(track: GridTrack): string {
  switch (track.kind) {
    case "px":
      return px(track.value ?? 0);
    case "fr":
      return `minmax(0, ${num(track.value ?? 1)}fr)`;
    case "hug":
      return "max-content";
    default:
      return "auto";
  }
}

const cellGrids = new WeakMap<Document, Set<string>>();

/** Whether a layer of `grid` has a cell, a row span or an alignment of its own, at any width. */
export function hasGridCells(document: Document, grid: Node): boolean {
  let found = cellGrids.get(document);
  if (!found) {
    const nodes = document.manifest.pages.flatMap((page) => page.nodes);
    found = new Set(nodes.flatMap((node) => (node.parent_id && nodeUsesGridPlace(node as unknown as Record<string, unknown>) ? [node.parent_id.value] : [])));
    cellGrids.set(document, found);
  }
  return found.has(grid.id.value);
}

/** The tracks of a grid. Without sizes of its own its columns are equal and its rows are CSS's. */
function trackCss(node: Node, layout: LayoutGrid): CssMap {
  const out: CssMap = {
    gridTemplateColumns: layout.column_tracks
      ? layout.column_tracks.map(trackSize).join(" ")
      : `repeat(${layout.columns}, minmax(0, 1fr))`,
  };
  if (!isTrackedGrid(layout)) return out;
  if (layout.row_tracks) {
    // In a grid that follows its content only up to a maximum, Firefox and newer Safari squeeze an `auto` row to its
    // minimum, while Chromium and the editor keep it as high as its content.
    const capped = node.size_mode[1] === "hug" && node.max[1] < NO_LIMIT && !layout.row_tracks.some((track) => track.kind === "fr");
    out.gridTemplateRows = layout.row_tracks.map((track) => (capped && track.kind === "auto" ? "max-content" : trackSize(track))).join(" ");
  }
  // Rows past the named ones are as high as their content, as the editor draws them.
  out.gridAutoRows = "max-content";
  return out;
}

/** A layer's own alignment in its cell. Like the grid's own, it never pushes the layer out at the start. */
const CELL_ALIGNMENT: Record<Exclude<CellAlignment, "stretch">, string> = { start: "start", center: "safe center", end: "safe end" };

/**
 * A child of a grid: its cell, its spans and how it stands in the cell. A cell past the last column is
 * left out, so that the layer flows as in the editor; a span never reaches past the last column.
 */
function gridItemCss(node: Node, layout: LayoutGrid): CssMap {
  const out: CssMap = {};
  const cell = node.grid_cell ?? {};
  const [wMode, hMode] = node.size_mode;
  const column = cell.column !== undefined && cell.row !== undefined && cell.column <= layout.columns ? cell.column : null;
  // Clamped like the engine; CSS would add implicit columns for a larger span.
  const span = column === null ? effectiveSpan(node, layout.columns) : Math.min(effectiveSpan(node, layout.columns), layout.columns - column + 1);
  const rows = cell.rows ?? 1;
  const line = (start: number | null, count: number) => (start === null ? (count > 1 ? `span ${count}` : null) : count > 1 ? `${start} / span ${count}` : `${start}`);
  const gridColumn = line(column, span);
  const gridRow = line(column === null ? null : cell.row!, rows);
  if (gridColumn) out.gridColumn = gridColumn;
  if (gridRow) out.gridRow = gridRow;
  const { justify, align } = cellAlignment(node, layout.align);
  // A layer that fills its cell across or down has no size of its own to stand with. One with a real maximum
  // stretches only so far, and a browser then puts it at the start of the cell, while the engine keeps the
  // alignment: it takes the alignment and a size of 100%, which its minimum and maximum clamp.
  const filled = (at: CellAlignment, max: number) => ((at === "center" || at === "end") && max < NO_LIMIT ? CELL_ALIGNMENT[at] : null);
  const across = wMode === "fill" ? filled(justify, node.max[0]) : null;
  const down = hMode === "fill" ? filled(align, node.max[1]) : null;
  if (across) {
    out.justifySelf = across;
    out.width = "100%";
  } else if (justify === "stretch" || wMode === "fill") out.justifySelf = "stretch";
  else {
    out.width = wMode === "fixed" ? px(node.geometry.width) : "max-content";
    if (cell.justify) out.justifySelf = CELL_ALIGNMENT[justify];
  }
  if (down) {
    out.alignSelf = down;
    out.height = "100%";
  } else if (align === "stretch" || hMode === "fill") out.alignSelf = "stretch";
  else {
    if (hMode === "fixed") out.height = px(node.geometry.height);
    if (cell.align) out.alignSelf = CELL_ALIGNMENT[align];
  }
  return out;
}

/**
 * The width a layer gives to the equal columns of a justified grid that follows its content. A stretched layer has none
 * to give on a page, so it is said beside the stretching.
 */
function columnWidthCss(node: Node, parent: Node, layout: LayoutGrid): CssMap {
  if (layout.align !== "justify" || isTrackedGrid(layout) || node.size_mode[0] !== "fixed" || parent.size_mode[0] !== "hug") return {};
  const own = Math.max(node.min[0], Math.min(node.geometry.width, node.max[0]));
  const sides = node.layout.kind === "none" ? 0 : node.layout.padding.left + node.layout.padding.right;
  // The maximum of the grid may leave less than that: then the width only counts for the columns.
  return parent.max[0] < NO_LIMIT ? { contain: "inline-size", containIntrinsicInlineSize: px(Math.max(0, own - sides)) } : { minWidth: px(own) };
}

/**
 * Container side: how a frame places its own children. `cells` says that a layer of this grid has a
 * cell, a row span or an alignment of its own; its rows are then as high as their content, as the
 * editor draws them.
 */
export function containerCss(node: Node, cells = false): CssMap {
  const layout = node.layout;
  if (!isFlowLayout(layout)) return { display: "block" };
  const out: CssMap = {};
  const pad = padding(layout);
  if (pad) out.padding = pad;
  if (layout.kind === "row" || layout.kind === "column") {
    out.display = "flex";
    out.flexDirection = layout.kind;
    out.gap = px(layout.gap ?? 0);
    out.alignItems = crossAlign(layout.align);
    out.justifyContent = mainAlign(layout);
  } else if (layout.kind === "wrap") {
    out.display = "flex";
    out.flexDirection = "row";
    out.flexWrap = "wrap";
    out.columnGap = px(layout.gap ?? 0);
    out.rowGap = px(layout.row_gap ?? 0);
    out.alignItems = crossAlign(layout.align);
    out.alignContent = "flex-start";
    out.justifyContent = mainAlign(layout);
  } else {
    out.display = "grid";
    Object.assign(out, trackCss(node, layout));
    // In a grid whose height does not follow its content, or only up to a maximum, a browser may squeeze the rows
    // below their content, so that the layers lie over each other. The editor keeps the rows and the frame cuts them.
    if (cells || node.size_mode[1] !== "hug" || node.max[1] < NO_LIMIT) out.gridAutoRows = "max-content";
    out.columnGap = px(layout.gap ?? 0);
    out.rowGap = px(layout.row_gap ?? 0);
    out.alignContent = "start";
    out.justifyContent = "start";
    // Justify stretches a cell's child to the track; the other alignments place it in the cell.
    const cell = layout.align === "justify" ? "flex-start" : crossAlign(layout.align);
    out.alignItems = cell.replace("flex-", "");
    out.justifyItems = layout.align === "justify" ? "stretch" : cell.replace("flex-", "");
  }
  return out;
}

function minMax(node: Node): CssMap {
  return {
    minWidth: px(node.min[0]),
    maxWidth: px(node.max[0]),
    minHeight: px(node.min[1]),
    maxHeight: px(node.max[1]),
  };
}

/**
 * How much of a row (width) or a column (height) every Fill child starts with, by the id of the parent.
 *
 * An element is never smaller than its padding, so a browser gives a child with more padding more room before it
 * shares out the rest, while the editor gives all the same. Starting all of them with the largest padding among them
 * makes the shares equal again. Paddings and sizes of the width ranges count too: one start holds for every range.
 */
const startsOf = new WeakMap<Document, Map<string, readonly [width: number, height: number]>>();

function fillStart(document: Document, parent: Node): readonly [width: number, height: number] {
  let starts = startsOf.get(document);
  if (!starts) {
    const theme = effectiveArtworkTheme(document);
    const found = new Map<string, [Set<number>, Set<number>]>();
    for (const node of document.manifest.pages.flatMap((page) => page.nodes)) {
      if (!node.parent_id || node.placement != null) continue;
      const sets = (node.width_overrides ?? []).map((override) => override.set);
      if (!node.visible && !sets.some((set) => set.visible)) continue;
      const own = resolveNodeLayout(document, node, theme);
      const paddings = [own, ...sets.flatMap((set) => (set.layout ? [set.layout] : []))].map((layout) => (layout.kind === "none" ? null : layout.padding));
      const modes = [node.size_mode, ...sets.flatMap((set) => (set.size_mode ? [set.size_mode] : []))];
      const at = found.get(node.parent_id.value) ?? [new Set<number>(), new Set<number>()];
      found.set(node.parent_id.value, at);
      for (const padding of paddings) {
        if (modes.some((mode) => mode[0] === "fill")) at[0].add(padding ? padding.left + padding.right : 0);
        if (modes.some((mode) => mode[1] === "fill")) at[1].add(padding ? padding.top + padding.bottom : 0);
      }
    }
    starts = new Map([...found].map(([id, axes]) => [id, axes.map((all) => (all.size > 1 ? Math.max(...all) : 0)) as [number, number]]));
    startsOf.set(document, starts);
  }
  return starts.get(parent.id.value) ?? [0, 0];
}

/**
 * Item side: how a child takes part in its parent's flow. Fixed keeps its size and never shrinks,
 * Hug is its content, Fill shares the free main-axis space (all from the same start, so min/max
 * water-fill like the engine). On the cross axis Fill stretches and everything else keeps its own size.
 */
export function flowItemCss(node: Node, parent: Node, document: Document): CssMap {
  const layout = parent.layout as FlowLayout;
  const out: CssMap = { ...minMax(node) };
  const [wMode, hMode] = node.size_mode;
  const { width, height } = node.geometry;

  if (layout.kind === "grid") return Object.assign(out, gridItemCss(node, layout), hasGridCells(document, parent) ? {} : columnWidthCss(node, parent, layout));

  const mainIsWidth = layout.kind !== "column";
  const mainMode = mainIsWidth ? wMode : hMode;
  const crossMode = mainIsWidth ? hMode : wMode;
  const mainProp = mainIsWidth ? "width" : "height";
  const crossProp = mainIsWidth ? "height" : "width";
  const mainSize = mainIsWidth ? width : height;
  const crossSize = mainIsWidth ? height : width;

  if (mainMode === "fixed") {
    out[mainProp] = px(mainSize);
    out.flex = "0 0 auto";
  } else if (mainMode === "hug") {
    out.flex = "0 0 auto";
  } else {
    // A wrapping line breaks on the Fill child's minimum too: the browser counts a start below it as the minimum.
    // A parent that follows its content has no room to share out.
    const start = parent.size_mode[mainIsWidth ? 0 : 1] === "hug" ? 0 : fillStart(document, parent)[mainIsWidth ? 0 : 1];
    out.flex = `1 1 ${px(start)}`;
  }
  const cellAlign = layout.align === "center" ? "safe center" : layout.align === "end" ? "safe flex-end" : null;
  if (crossMode === "fixed") out[crossProp] = px(crossSize);
  else if (crossMode === "fill" && cellAlign && node.max[mainIsWidth ? 1 : 0] < NO_LIMIT && layout.kind !== "wrap" && !(mainIsWidth && parent.size_mode[1] === "hug")) {
    // As in a grid: a stretched child stops at its maximum and then stands at the start. A share of 100% keeps the
    // alignment. The height of a row that follows its content, or of a wrapping line, is no base for a share.
    out.alignSelf = cellAlign;
    out[crossProp] = "100%";
  } else if (crossMode === "fill") out.alignSelf = "stretch";
  return out;
}

/** Positioned by the parent's x/y (root frames and children of a `none` frame). */
export function absoluteItemCss(node: Node): CssMap {
  const { size_mode, geometry, min, max } = node;
  const out: CssMap = {};
  const dims: Array<["width" | "height", number, number, number, "minWidth" | "minHeight", "maxWidth" | "maxHeight"]> = [
    ["width", geometry.width, min[0], max[0], "minWidth", "maxWidth"],
    ["height", geometry.height, min[1], max[1], "minHeight", "maxHeight"],
  ];
  dims.forEach(([prop, size, lo, hi, minProp, maxProp], axis) => {
    const mode = size_mode[axis]!;
    if (mode === "fixed") out[prop] = px(size);
    else if (mode === "fill") out[prop] = "100%";
    out[minProp] = px(lo);
    out[maxProp] = px(hi);
  });
  return out;
}

/**
 * Offsets of one axis of an anchored child. Edges are CSS offsets from the parent's box (a border-less,
 * border-box frame, so the CSS padding box is the engine's border box). `center` pins both edges and
 * lets auto margins centre the sized box; the offset shifts the pair (`o` / `-o`). Auto margins do not go below
 * zero, so a box larger than its parent gets both edges further out by `beyond`, its own size.
 */
function anchorEdges(anchor: AxisAnchor, start: "left" | "top", end: "right" | "bottom", beyond = 0): CssMap {
  switch (anchor.kind) {
    case "start":
      return { [start]: px(anchor.offset) };
    case "end":
      return { [end]: px(anchor.offset) };
    case "center":
      return {
        [start]: px(anchor.offset - beyond),
        [end]: px(-anchor.offset - beyond),
        ...(start === "left" ? { marginLeft: "auto", marginRight: "auto" } : { marginTop: "auto", marginBottom: "auto" }),
      };
    case "stretch":
      return { [start]: px(anchor.start), [end]: px(anchor.end) };
  }
}

/**
 * Anchored item side: `position:absolute` with offsets from the parent. A stretch axis sets no size
 * (both edges are pinned); fixed keeps its size; hug is its content (explicit on a centred axis, where
 * both edges are set and auto would stretch).
 */
export function anchoredItemCss(node: Node, parent: Node): CssMap {
  const placement = node.placement!;
  const out: CssMap = { ...minMax(node), position: "absolute" };
  const axes = [
    ["width", node.geometry.width, node.size_mode[0], placement.x, "left", "right"],
    ["height", node.geometry.height, node.size_mode[1], placement.y, "top", "bottom"],
  ] as const;
  for (const [prop, size, mode, anchor, start, end] of axes) {
    Object.assign(out, anchorEdges(anchor, start, end, size > parent.geometry[prop] ? Math.ceil(size) : 0));
    if (anchor.kind === "stretch") continue;
    if (mode === "hug") {
      if (anchor.kind === "center") out[prop] = "max-content";
    } else {
      out[prop] = px(size);
    }
  }
  return out;
}
