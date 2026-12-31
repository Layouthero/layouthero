// Auto Layout -> CSS flex/grid. The engine (benchmarks/native/layout) is the reference: a row,
// column, wrap or grid frame lays its visible children out in flow; a `none` frame positions
// them absolutely from their authored x/y; hidden children take no space.
import { boxFollowsAtSomeWidth } from "./boxFollows";
import { roomBeside } from "./strokeRoomCss";
import {
  cellAlignment,
  effectiveArtworkTheme,
  effectiveSpan,
  isTrackedGrid,
  layoutAxes,
  nodeUsesGridPlace,
  paddingWithStrokeRoom,
  resolveNodeLayout,
  strokeRoom,
  type AlignContent,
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

export type FlowLayout = Exclude<Layout, { kind: "none" }>;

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

/** A hidden layer with `keeps_space` keeps its room. A private or confidential layer never does. */
export const keepsSpace = (node: Node): boolean =>
  node.keeps_space === true && node.semantic_role !== "private" && node.semantic_role !== "confidential";

/**
 * A child is in flow when its parent lays out and the child is visible and not anchored; hidden
 * ones get display:none. A hidden child that keeps its space is in flow too: it is made invisible
 * instead.
 */
export function isFlowChild(node: Node, parent: Node | null): boolean {
  return parent !== null && (node.visible || keepsSpace(node)) && node.placement == null && isFlowLayout(parent.layout);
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
    case "around":
      return "space-around";
    case "evenly":
      return "space-evenly";
    default:
      return "flex-start";
  }
}

function alignContentCss(align_content: AlignContent | undefined): string {
  switch (align_content) {
    case "center":
      return "center";
    case "end":
      return "flex-end";
    case "between":
      return "space-between";
    case "around":
      return "space-around";
    case "evenly":
      return "space-evenly";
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

/**
 * How much a negative gap adds to the start padding across (`width`) or down (`height`), and so
 * takes from the box a percent is taken of.
 */
function overlap(layout: Layout, axis: "width" | "height"): number {
  if (layout.kind === "row") return axis === "width" ? Math.max(0, -layout.gap) : 0;
  if (layout.kind === "column") return axis === "height" ? Math.max(0, -layout.gap) : 0;
  if (layout.kind === "wrap") return Math.max(0, -(axis === "width" ? layout.gap : layout.row_gap));
  return 0;
}

function padding(layout: FlowLayout): string | null {
  const p = layout.padding;
  // CSS has no negative gap: a negative gap is written as a negative start margin on every
  // item, and the start padding grows by the same amount so the first item stays put. With
  // `reverse` the start is the far side, so the growth goes to the other side too.
  const reversed = layout.kind !== "grid" && "reverse" in layout && layout.reverse === true;
  const horizontal = overlap(layout, "width");
  const vertical = layout.kind === "column" ? overlap(layout, "height") : 0;
  const left = p.left + (reversed ? 0 : horizontal);
  const right = p.right + (reversed ? horizontal : 0);
  const top = p.top + (reversed ? 0 : vertical) + (layout.kind === "wrap" ? overlap(layout, "height") : 0);
  const bottom = p.bottom + (reversed ? vertical : 0);
  if (!p || (top === 0 && right === 0 && bottom === 0 && left === 0)) return null;
  return `${px(top)} ${px(right)} ${px(bottom)} ${px(left)}`;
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
function gridItemCss(node: Node, layout: LayoutGrid, rel: RelSizes): CssMap {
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
  // alignment: it takes the alignment and the whole room beside its margins, which its minimum and maximum clamp.
  const filled = (at: CellAlignment, max: number) => ((at === "center" || at === "end") && max < NO_LIMIT ? CELL_ALIGNMENT[at] : null);
  const across = wMode === "fill" ? filled(justify, node.max[0]) : null;
  const down = hMode === "fill" ? filled(align, node.max[1]) : null;
  // A `size_rel` axis is a percent of the cell and leaves nothing to stretch.
  if (rel.width) {
    out.width = rel.width;
    if (cell.justify) out.justifySelf = CELL_ALIGNMENT[justify === "stretch" ? "start" : justify];
  } else if (across) {
    out.justifySelf = across;
    out.width = roomBeside(node, layout, "width");
  } else if (justify === "stretch" || wMode === "fill") out.justifySelf = "stretch";
  else {
    out.width = wMode === "fixed" ? px(node.geometry.width) : "max-content";
    if (cell.justify) out.justifySelf = CELL_ALIGNMENT[justify];
  }
  if (rel.height) {
    out.height = rel.height;
    if (cell.align) out.alignSelf = CELL_ALIGNMENT[align === "stretch" ? "start" : align];
  } else if (down) {
    out.alignSelf = down;
    out.height = roomBeside(node, layout, "height");
  } else if (align === "stretch" || hMode === "fill") out.alignSelf = "stretch";
  else {
    if (hMode === "fixed") out.height = px(node.geometry.height);
    if (cell.align) out.alignSelf = CELL_ALIGNMENT[align];
  }
  return out;
}

/** The CSS gap for one axis: zero when negative, where a start margin does the work instead. */
const cssGap = (value: number): string => px(Math.max(0, value));

/** Whether a side of the layer is a percent of its main frame. */
export const asksMainFrame = (node: Pick<Node, "size_rel">): boolean => node.size_rel?.width?.of === "main_frame" || node.size_rel?.height?.of === "main_frame";

/** The CSS of the `size_rel` axes of a layer; an axis without one is written by its size mode. */
type RelSizes = { width?: string; height?: string };

/**
 * The CSS for the `size_rel` axes of a layer under `parent`, with `frame` as its main frame. An
 * axis stays out where the engine keeps its size mode instead (`size_rel_cycle`): the basis hugs
 * that axis, or the layer is the main frame and has no basis at all. A percent written there
 * would be answered by the browser in its own way (`cqh` without a size container is the height
 * of the window).
 */
function relSizes(node: Node, parent: Node | null, frame: Node | undefined): RelSizes {
  const out: RelSizes = {};
  for (const [axis, index] of [["width", 0], ["height", 1]] as const) {
    const rel = node.size_rel?.[axis];
    if (!rel || !parent) continue;
    const basis = rel.of === "parent" ? parent : frame;
    if (!basis || basis.size_mode[index] === "hug") continue;
    // The engine takes the percent of the box without the overlap of a negative gap.
    const added = overlap(basis.layout, axis);
    const of = (unit: string): string =>
      added === 0 ? `${num(rel.percent)}${unit}` : `calc((100${unit} + ${px(added)}) * ${num(rel.percent / 100)})`;
    if (rel.of === "parent") out[axis] = of("%");
    else if (basis.size_mode[0] !== "hug") out[axis] = of(axis === "width" ? "cqw" : "cqh");
    else if (axis === "height") {
      // A main frame that hugs its width cannot be a size container. Its height does not come
      // from its content (Fixed, or Fill at its stored size, within min and max), so the percent
      // of it is a number.
      const height = basis.size_mode[1] === "fill" ? Math.min(basis.max[1], Math.max(basis.min[1], basis.geometry.height)) : basis.geometry.height;
      const room = isFlowLayout(basis.layout) && basis.layout.strokes_take_space ? strokeRoom(basis).inner : { top: 0, bottom: 0 };
      const pad = isFlowLayout(basis.layout) ? basis.layout.padding.top + basis.layout.padding.bottom + room.top + room.bottom : 0;
      out[axis] = px((Math.max(0, height - pad) * rel.percent) / 100);
    }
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
  const inside = paddingWithStrokeRoom(node.layout, node);
  const sides = inside.left + inside.right;
  // The maximum of the grid may leave less than that: then the width only counts for the columns.
  return parent.max[0] < NO_LIMIT ? { contain: "inline-size", containIntrinsicInlineSize: px(Math.max(0, own - sides)) } : { minWidth: px(own) };
}

/**
 * Container side: how a frame places its own children. `cells` says that a layer of this grid has a
 * cell, a row span or an alignment of its own; its rows are then as high as their content, as the
 * editor draws them. `children` decides whether a child carries `stack_order`; without them only
 * `stacking` is known. `containerType` marks the main frame.
 */
export function containerCss(node: Node, cells = false, children?: readonly Node[], containerType?: "size" | "inline-size"): CssMap {
  const layout = node.layout;
  if (!isFlowLayout(layout)) {
    const out: CssMap = { display: "block" };
    if (containerType) out.containerType = containerType;
    return out;
  }
  const out: CssMap = {};
  if (containerType) out.containerType = containerType;
  const pad = padding(layout);
  if (pad) out.padding = pad;
  // `z-index` on the items needs an isolated parent, so the blend mode of a child does not
  // reach what lies behind the frame, as the canvas draws it.
  if (layout.stacking === "first_on_top" || children?.some((child) => child.stack_order !== undefined)) {
    out.isolation = "isolate";
  }
  const reversed = "reverse" in layout && layout.reverse === true;
  if (layout.kind === "row" || layout.kind === "column") {
    out.display = "flex";
    out.flexDirection = reversed ? `${layout.kind}-reverse` : layout.kind;
    out.gap = cssGap(layout.gap ?? 0);
    // A row stands its items on a common first baseline; a column keeps the flag without effect.
    out.alignItems = layout.kind === "row" && layout.baseline === true ? "baseline" : crossAlign(layout.align);
    out.justifyContent = mainAlign(layout);
  } else if (layout.kind === "wrap") {
    out.display = "flex";
    out.flexDirection = reversed ? "row-reverse" : "row";
    out.flexWrap = "wrap";
    out.columnGap = cssGap(layout.gap ?? 0);
    out.rowGap = cssGap(layout.row_gap ?? 0);
    out.alignItems = layout.baseline === true ? "baseline" : crossAlign(layout.align);
    out.alignContent = alignContentCss(layout.align_content);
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

const places = new WeakMap<Node["children"], Map<string, number>>();

/** Where each child stands in the layer order of `parent`, made once for one list of children. */
function placesIn(parent: Node): ReadonlyMap<string, number> {
  let found = places.get(parent.children);
  if (!found) {
    found = new Map(parent.children.map((child, index) => [child.value, index]));
    places.set(parent.children, found);
  }
  return found;
}

/**
 * The `z-index` that puts an item where `siblingDrawOrder` draws it. With `first_on_top` every
 * item takes a value on one scale, `(stack_order ?? 0) * length + (length - index)`: the
 * `stack_order` decides first, then the layer order turned round, and the second term stays
 * inside one `stack_order` step, so an item with `stack_order: 1` cannot land at the bottom
 * beside bare `length - index` values. Without `first_on_top` a bare `stack_order` is enough:
 * the implicit `0` of the other items sits between the negative and the positive values, and
 * `auto` keeps their layer order. `undefined` writes nothing.
 */
function drawZIndex(node: Node, parent: Node, layout: FlowLayout): string | undefined {
  if (layout.stacking !== "first_on_top") return node.stack_order !== undefined ? String(node.stack_order) : undefined;
  const index = placesIn(parent).get(node.id.value);
  if (index === undefined) return undefined;
  const length = parent.children.length;
  return String((node.stack_order ?? 0) * length + (length - index));
}

type Side = "top" | "right" | "bottom" | "left";
const marginProp = (side: Side): string => `margin${side[0]!.toUpperCase()}${side.slice(1)}`;

/**
 * The margins of a flow item: its own and, for a negative gap, the overlap as a start margin on every
 * item (with `reverse` the start is the far side). Both use the same properties, so they add up.
 */
function marginCss(node: Node, layout: FlowLayout): CssMap {
  const overlap: Partial<Record<Side, number>> = {};
  if (layout.kind !== "grid") {
    const reversed = "reverse" in layout && layout.reverse === true;
    if (layout.kind === "column") {
      if (layout.gap < 0) overlap[reversed ? "bottom" : "top"] = layout.gap;
    } else {
      if (layout.gap < 0) overlap[reversed ? "right" : "left"] = layout.gap;
      if (layout.kind === "wrap" && layout.row_gap < 0) overlap.top = layout.row_gap;
    }
  }
  const own = node.margin ?? {};
  const sides = (["top", "right", "bottom", "left"] as const).filter((side) => own[side] !== undefined || overlap[side] !== undefined);
  const value = (side: Side): string => px((own[side] ?? 0) + (overlap[side] ?? 0));
  if (node.margin && Object.keys(overlap).length === 0 && sides.length > 1) {
    return { margin: `${value("top")} ${value("right")} ${value("bottom")} ${value("left")}` };
  }
  return Object.fromEntries(sides.map((side) => [marginProp(side), value(side)]));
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
      const paddings = [own, ...sets.flatMap((set) => (set.layout ? [set.layout] : []))].map((layout) => (layout.kind === "none" ? null : paddingWithStrokeRoom(layout, node)));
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
export function flowItemCss(node: Node, parent: Node, document: Document, frame?: Node): CssMap {
  const layout = parent.layout as FlowLayout;
  const out: CssMap = { ...minMax(node) };
  Object.assign(out, marginCss(node, layout));
  const rel = relSizes(node, parent, frame);
  const [wMode, hMode] = node.size_mode;
  const { width, height } = node.geometry;

  if (layout.kind === "grid") {
    Object.assign(out, gridItemCss(node, layout, rel), rel.width || hasGridCells(document, parent) ? {} : columnWidthCss(node, parent, layout));
    const z = drawZIndex(node, parent, layout);
    if (z !== undefined) out.zIndex = z;
    return out;
  }

  // Drawing order: `z-index` on the one scale of `drawZIndex`.
  const z = drawZIndex(node, parent, layout);
  if (z !== undefined) out.zIndex = z;
  const mainIsWidth = layout.kind !== "column";
  const mainMode = mainIsWidth ? wMode : hMode;
  const crossMode = mainIsWidth ? hMode : wMode;
  const mainProp = mainIsWidth ? "width" : "height";
  const crossProp = mainIsWidth ? "height" : "width";
  const mainSize = mainIsWidth ? width : height;
  const crossSize = mainIsWidth ? height : width;

  const relMain = rel[mainProp];
  const relCross = rel[crossProp];
  if (relMain) {
    out[mainProp] = relMain;
    out.flex = "0 0 auto";
  } else if (mainMode === "fixed") {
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
  if (relCross) out[crossProp] = relCross;
  else if (crossMode === "fixed") out[crossProp] = px(crossSize);
  else if (!mainIsWidth) Object.assign(out, hugGridCss(node));
  if (crossMode === "fill" && !relCross) {
    // A percent size replaces the fill, and the layer then stands at its `align_self` like any sized one. A fill is
    // stretched, but up to a real maximum only, and then the engine stands it at its alignment while a browser puts it
    // at the start. As in a grid, a share of the whole room keeps the alignment. The height of a row that follows its
    // content, or of a wrapping line, is no base for a share.
    const align = node.align_self && node.align_self !== "baseline" ? node.align_self : layout.align;
    const cellAlign = align === "center" ? "safe center" : align === "end" ? "safe flex-end" : null;
    if (cellAlign && node.max[mainIsWidth ? 1 : 0] < NO_LIMIT && layout.kind !== "wrap" && !(mainIsWidth && parent.size_mode[1] === "hug")) {
      out.alignSelf = cellAlign;
      out[crossProp] = roomBeside(node, layout, crossProp);
    } else out.alignSelf = "stretch";
  } else if (node.align_self) {
    // Baseline is written only where the engine lines baselines up: a row or a wrap.
    if (node.align_self === "baseline") {
      if (layout.kind === "row" || layout.kind === "wrap") out.alignSelf = "baseline";
    } else {
      // Like the alignment of the frame, it never pushes the layer out at the start.
      out.alignSelf = crossAlign(node.align_self);
    }
  }
  return out;
}

/**
 * A grid of equal columns that hugs them is as wide as they are, also where its parent is narrower: a browser would
 * squeeze it to the room there is, because such columns may be as narrow as nothing.
 */
function hugGridCss(node: Node): CssMap {
  return node.layout.kind === "grid" && node.size_mode[0] === "hug" ? { width: "max-content" } : {};
}

/** Positioned by the parent's x/y (root frames and children of a `none` frame). */
export function absoluteItemCss(node: Node, parent: Node | null = null, frame?: Node): CssMap {
  const { size_mode, geometry, min, max } = node;
  const out: CssMap = {};
  const dims: Array<["width" | "height", number, number, number, "minWidth" | "minHeight", "maxWidth" | "maxHeight"]> = [
    ["width", geometry.width, min[0], max[0], "minWidth", "maxWidth"],
    ["height", geometry.height, min[1], max[1], "minHeight", "maxHeight"],
  ];
  const rel = relSizes(node, parent, frame);
  dims.forEach(([prop, size, lo, hi, minProp, maxProp], axis) => {
    const mode = size_mode[axis]!;
    if (rel[prop]) out[prop] = rel[prop]!;
    // Fill asks a layout for its room. In a frame without one the engine draws the stored size, so that is written.
    else if (mode === "fixed" || (mode === "fill" && parent)) out[prop] = px(size);
    else if (mode === "fill") out[prop] = "100%";
    else if (prop === "width") Object.assign(out, hugGridCss(node));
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

/** Whether a layer is on the page as large as it is stored: not when it fills, hugs, stretches or is a percent. */
function keepsStoredSize(node: Node, parent: Node | null | undefined, prop: "width" | "height"): boolean {
  if (boxFollowsAtSomeWidth(node)) return false;
  if (!parent || node.placement != null || parent.layout.kind !== "grid") return true;
  const { justify, align } = cellAlignment(node, parent.layout.align);
  return (prop === "width" ? justify : align) !== "stretch";
}

/**
 * Anchored item side: `position:absolute` with offsets from the parent. A stretch axis sets no size
 * (both edges are pinned); fixed keeps its size; hug is its content (explicit on a centred axis, where
 * both edges are set and auto would stretch).
 */
export function anchoredItemCss(node: Node, parent: Node, grandparent?: Node | null): CssMap {
  const placement = node.placement!;
  const out: CssMap = { ...minMax(node), position: "absolute" };
  const axes = [
    ["width", node.geometry.width, node.size_mode[0], placement.x, "left", "right"],
    ["height", node.geometry.height, node.size_mode[1], placement.y, "top", "bottom"],
  ] as const;
  for (const [prop, size, mode, anchor, start, end] of axes) {
    const beyond = size > parent.geometry[prop] || !keepsStoredSize(parent, grandparent, prop) ? Math.ceil(size) : 0;
    Object.assign(out, anchorEdges(anchor, start, end, beyond));
    if (anchor.kind === "stretch") continue;
    if (mode === "hug") {
      if (anchor.kind === "center") out[prop] = "max-content";
      else if (prop === "width") Object.assign(out, hugGridCss(node));
    } else {
      out[prop] = px(size);
    }
  }
  // It is a sibling like the others: the editor draws the children of an auto layout in one order.
  if (isFlowLayout(parent.layout)) {
    const z = drawZIndex(node, parent, parent.layout);
    if (z !== undefined) out.zIndex = z;
  }
  return out;
}
