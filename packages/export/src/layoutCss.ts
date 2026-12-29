// Auto Layout -> CSS flex/grid. The engine (benchmarks/native/layout) is the reference: a row,
// column, wrap or grid frame lays its visible children out in flow; a `none` frame positions
// them absolutely from their authored x/y; hidden children take no space.
import { effectiveSpan, layoutAxes, type Alignment, type AxisAnchor, type AxisLayout, type Layout, type Node } from "@layouthero/core";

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

/** Container side: how a frame places its own children. */
export function containerCss(node: Node): CssMap {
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
    out.gridTemplateColumns = `repeat(${layout.columns}, minmax(0, 1fr))`;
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
 * Item side: how a child takes part in its parent's flow. Fixed keeps its size and never shrinks,
 * Hug is its content, Fill shares the free main-axis space (basis 0, so min/max water-fill like
 * the engine). On the cross axis Fill stretches and everything else keeps its own size.
 */
export function flowItemCss(node: Node, parent: Node): CssMap {
  const layout = parent.layout as FlowLayout;
  const out: CssMap = { ...minMax(node) };
  const [wMode, hMode] = node.size_mode;
  const { width, height } = node.geometry;

  if (layout.kind === "grid") {
    // Clamped like the engine; CSS would add implicit columns for a larger span.
    const span = effectiveSpan(node, layout.columns);
    if (span > 1) out.gridColumn = `span ${span}`;
    const justify = layout.align === "justify";
    // A Fill axis with a real maximum: stretching clamps to the maximum and the browser then puts
    // the item at the start of the cell, while the engine keeps the cell alignment. Take the
    // alignment and a 100% size instead; the minimum and maximum already written clamp it, and
    // `safe` keeps a minimum larger than the cell at the start, as the engine's clamped offset does.
    // Start, justify and a Fill axis without a real maximum keep `stretch`, byte for byte.
    const cellAlign = layout.align === "center" ? "safe center" : layout.align === "end" ? "safe end" : null;
    if (justify) out.justifySelf = "stretch";
    else if (wMode === "fill" && cellAlign && node.max[0] < NO_LIMIT) {
      out.justifySelf = cellAlign;
      out.width = "100%";
    } else if (wMode === "fill") out.justifySelf = "stretch";
    else if (wMode === "fixed") out.width = px(width);
    else out.width = "max-content";
    if (hMode === "fixed") out.height = px(height);
    else if (hMode === "fill" && cellAlign && node.max[1] < NO_LIMIT) {
      out.alignSelf = cellAlign;
      out.height = "100%";
    } else if (hMode === "fill") out.alignSelf = "stretch";
    return out;
  }

  const mainIsWidth = layout.kind !== "column";
  const mainMode = mainIsWidth ? wMode : hMode;
  const crossMode = mainIsWidth ? hMode : wMode;
  const mainProp = mainIsWidth ? "width" : "height";
  const crossProp = mainIsWidth ? "height" : "width";
  const mainSize = mainIsWidth ? width : height;
  const crossSize = mainIsWidth ? height : width;
  const mainMin = mainIsWidth ? node.min[0] : node.min[1];

  if (mainMode === "fixed") {
    out[mainProp] = px(mainSize);
    out.flex = "0 0 auto";
  } else if (mainMode === "hug") {
    out.flex = "0 0 auto";
  } else {
    // A wrapping line breaks on the Fill child's minimum, then the child grows into the line.
    out.flex = layout.kind === "wrap" ? `1 1 ${px(mainMin)}` : "1 1 0px";
  }
  if (crossMode === "fixed") out[crossProp] = px(crossSize);
  else if (crossMode === "fill") out.alignSelf = "stretch";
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
 * lets auto margins centre the sized box; the offset shifts the pair (`o` / `-o`).
 */
function anchorEdges(anchor: AxisAnchor, start: "left" | "top", end: "right" | "bottom"): CssMap {
  switch (anchor.kind) {
    case "start":
      return { [start]: px(anchor.offset) };
    case "end":
      return { [end]: px(anchor.offset) };
    case "center":
      return {
        [start]: px(anchor.offset),
        [end]: px(-anchor.offset),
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
export function anchoredItemCss(node: Node): CssMap {
  const placement = node.placement!;
  const out: CssMap = { ...minMax(node), position: "absolute" };
  const axes = [
    ["width", node.geometry.width, node.size_mode[0], placement.x, "left", "right"],
    ["height", node.geometry.height, node.size_mode[1], placement.y, "top", "bottom"],
  ] as const;
  for (const [prop, size, mode, anchor, start, end] of axes) {
    Object.assign(out, anchorEdges(anchor, start, end));
    if (anchor.kind === "stretch") continue;
    if (mode === "hug") {
      if (anchor.kind === "center") out[prop] = "max-content";
    } else {
      out[prop] = px(size);
    }
  }
  return out;
}
