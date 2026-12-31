import {
  MAX_COORDINATE,
  MAX_GRID_COLUMNS,
  type Alignment,
  type Document,
  type Layout,
  type Node,
  type Padding,
  type SizeMode,
} from "./index";
import { distributionError } from "./distribution";
import { takesPlaceInFlow } from "./layoutItem";
import { gridOrderDifference, normalizedGridCell, placeAsk, placeItems, readsInAnotherOrder } from "./gridPlace";
import { gridTracksError, isTrackedGrid } from "./gridTracks";
import { alignContentError } from "./layoutSpace";
import { paddingWithStrokeRoom, strokesTakeSpaceError } from "./strokeRoom";
import { percentOfHugSentence, percentsOfHug } from "./percentOfHug";
import { reverseError, stackingError } from "./layoutOrder";
import { isAnchored } from "./placement";
import { activeRange, documentForRange, type BreakpointRange } from "./widthOverrides";
import { effectiveArtworkTheme, resolveNodeLayout } from "./tokens";
import { boundsInParent, turnedBounds } from "./turnedBox";

export type LayoutConstraintDiagnosticCode =
  | "INVALID_CONSTRAINT"
  | "PADDING_EXCEEDS_SIZE"
  | "CHILD_MIN_EXCEEDS_CONTAINER"
  | "FILL_IN_HUG_PARENT"
  | "PERCENT_OF_HUG"
  | "GRID_SPAN_CLAMPED"
  | "GRID_SPAN_IGNORED"
  | "GRID_CELL_IGNORED"
  | "GRID_CELL_FLOWS"
  | "GRID_ORDER_DIFFERS"
  | "OVERFLOW_HORIZONTAL"
  | "OVERFLOW_VERTICAL"
  | "OVERFLOW_BOTH";

export interface LayoutConstraintDiagnostic {
  code: LayoutConstraintDiagnosticCode;
  nodeId: string;
  message: string;
}

export interface ProjectedLayoutBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Turn on the page in degrees, about the box's centre; left out when upright. */
  rotation?: number;
}

const VALID_SIZE_MODES = new Set<SizeMode>(["fixed", "fill", "hug"]);
const VALID_ALIGNMENTS = new Set<Alignment>(["start", "center", "end", "justify"]);

function checkNonNegativeScalar(label: string, value: number): string | null {
  if (!Number.isFinite(value)) {
    return `${label} must be a finite number.`;
  }
  if (value < 0) {
    return `${label} cannot be negative.`;
  }
  if (value > MAX_COORDINATE) {
    return `${label} exceeds the coordinate limit (${MAX_COORDINATE}).`;
  }
  return null;
}

/** A gap below zero down to -1000 (`layout.space.1`); a grid refuses it. */
function checkGapScalar(label: string, value: number, isGrid: boolean): string | null {
  if (!Number.isFinite(value)) return `${label} must be a finite number.`;
  if (isGrid && value < 0) return `${label} cannot be negative in a grid.`;
  if (value < -1000) return `${label} cannot be below -1000.`;
  if (value > MAX_COORDINATE) return `${label} exceeds the coordinate limit (${MAX_COORDINATE}).`;
  return null;
}

/** Validate a Layout value before constructing a SetLayout or UpdateNode command. */
export function validateLayoutInput(layout: Layout): string | null {
  if (layout.kind === "none") return null;
  if (
    layout.kind !== "row" &&
    layout.kind !== "column" &&
    layout.kind !== "wrap" &&
    layout.kind !== "grid"
  ) {
    return `Unsupported layout kind "${String((layout as { kind?: unknown }).kind)}".`;
  }
  const gapErr = checkGapScalar("layout.gap", layout.gap, layout.kind === "grid");
  if (gapErr) return gapErr;
  if (layout.kind === "wrap" || layout.kind === "grid") {
    const rowGapErr = checkGapScalar("layout.row_gap", layout.row_gap, layout.kind === "grid");
    if (rowGapErr) return rowGapErr;
  }
  if (layout.kind === "grid") {
    if (
      !Number.isFinite(layout.columns) ||
      !Number.isInteger(layout.columns) ||
      layout.columns < 1 ||
      layout.columns > MAX_GRID_COLUMNS
    ) {
      return `layout.columns must be an integer between 1 and ${MAX_GRID_COLUMNS}.`;
    }
  }
  if (!VALID_ALIGNMENTS.has(layout.align)) {
    return `Invalid layout alignment "${String(layout.align)}".`;
  }
  if (layout.baseline !== undefined && layout.baseline !== true && layout.baseline !== false) {
    return "layout.baseline must be true.";
  }
  const strokesErr = strokesTakeSpaceError(layout, "layout");
  if (strokesErr) return strokesErr;
  const distributionErr = distributionError(layout, "layout");
  if (distributionErr) return distributionErr;
  const tracksErr = gridTracksError(layout, "layout");
  if (tracksErr) return tracksErr;
  const alignContentErr = alignContentError(layout, "layout");
  if (alignContentErr) return alignContentErr;
  const reverseErr = reverseError(layout, "layout");
  if (reverseErr) return reverseErr;
  const stackingErr = stackingError(layout, "layout");
  if (stackingErr) return stackingErr;
  const padding: Padding = layout.padding;
  if (typeof padding !== "object" || padding === null) return "layout.padding must be {top, right, bottom, left}.";
  for (const side of ["top", "right", "bottom", "left"] as const) {
    const padErr = checkNonNegativeScalar(`layout.padding.${side}`, padding[side]);
    if (padErr) return padErr;
  }
  return null;
}

/** Validate size_mode, min, and max bounds (checking min <= max against current node state). */
export function validateSizingInput(
  input: {
    size_mode?: [SizeMode, SizeMode];
    min?: [number, number];
    max?: [number, number];
  },
  current?: Pick<Node, "min" | "max">,
): string | null {
  if (input.size_mode !== undefined) {
    if (
      !Array.isArray(input.size_mode) ||
      input.size_mode.length !== 2 ||
      !VALID_SIZE_MODES.has(input.size_mode[0]) ||
      !VALID_SIZE_MODES.has(input.size_mode[1])
    ) {
      return "size_mode must be a [fixed|fill|hug, fixed|fill|hug] tuple.";
    }
  }
  if (input.min !== undefined) {
    if (!Array.isArray(input.min) || input.min.length !== 2) {
      return "min must be a [width, height] tuple.";
    }
    const errW = checkNonNegativeScalar("min[0]", input.min[0]);
    if (errW) return errW;
    const errH = checkNonNegativeScalar("min[1]", input.min[1]);
    if (errH) return errH;
  }
  if (input.max !== undefined) {
    if (!Array.isArray(input.max) || input.max.length !== 2) {
      return "max must be a [width, height] tuple.";
    }
    const errW = checkNonNegativeScalar("max[0]", input.max[0]);
    if (errW) return errW;
    const errH = checkNonNegativeScalar("max[1]", input.max[1]);
    if (errH) return errH;
  }

  const effectiveMin: [number, number] = input.min ?? current?.min ?? [0, 0];
  const effectiveMax: [number, number] = input.max ?? current?.max ?? [MAX_COORDINATE, MAX_COORDINATE];
  if (effectiveMin[0] > effectiveMax[0]) {
    return `Impossible width constraint: min (${effectiveMin[0]}) exceeds max (${effectiveMax[0]}).`;
  }
  if (effectiveMin[1] > effectiveMax[1]) {
    return `Impossible height constraint: min (${effectiveMin[1]}) exceeds max (${effectiveMax[1]}).`;
  }
  return null;
}

/**
 * The range the engine draws a top frame with. The width of its base values decides: of a fixed frame the stored one
 * within its limits, else the one it was drawn with.
 */
export function rangeOfRoot(root: Node, drawnWidth: number | undefined, breakpoints: readonly BreakpointRange[]): BreakpointRange | null {
  const width = root.size_mode[0] === "fixed"
    ? Math.min(Math.max(root.geometry.width, root.min[0]), Math.max(root.max[0], root.min[0]))
    : (drawnWidth ?? root.geometry.width);
  return activeRange(breakpoints, width);
}

/** The breakpoint range of the root frame above `nodeId` (its base width decides), or null. */
export function projectedRangeId(
  document: Document,
  pageId: string,
  nodeId: string,
  projectedBoxes?: readonly ProjectedLayoutBox[] | null,
): string | null {
  const breakpoints = document.manifest.breakpoints;
  if (!breakpoints?.length) return null;
  const nodes = document.manifest.pages.find((p) => p.id.value === pageId)?.nodes ?? [];
  const byId = new Map(nodes.map((n) => [n.id.value, n]));
  let root = byId.get(nodeId);
  while (root?.parent_id) root = byId.get(root.parent_id.value);
  if (!root) return null;
  const projected = projectedBoxes?.find((box) => box.id === root.id.value);
  return rangeOfRoot(root, projected?.width, breakpoints)?.id.value ?? null;
}

/**
 * Analyze a node for impossible auto-layout constraints and overflow diagnostics.
 * Uses projected scene boxes when available, falling back to authored geometry.
 */
export function analyzeNodeLayoutDiagnostics(
  document: Document,
  pageId: string,
  nodeId: string,
  projectedBoxes?: readonly ProjectedLayoutBox[] | null,
): LayoutConstraintDiagnostic[] {
  // Judge the values that are on screen: those of the range the projected root frame is in.
  document = documentForRange(document, projectedRangeId(document, pageId, nodeId, projectedBoxes));
  const page = document.manifest.pages.find((p) => p.id.value === pageId);
  if (!page) return [];
  const byId = new Map(page.nodes.map((n) => [n.id.value, n]));
  const node = byId.get(nodeId);
  if (!node) return [];

  const boxMap = new Map<string, ProjectedLayoutBox>();
  if (projectedBoxes) {
    for (const box of projectedBoxes) {
      boxMap.set(box.id, box);
    }
  }

  const boxOf = (target: Node): ProjectedLayoutBox => {
    const projected = boxMap.get(target.id.value);
    if (projected) return projected;
    return {
      id: target.id.value,
      x: target.geometry.x,
      y: target.geometry.y,
      width: target.geometry.width,
      height: target.geometry.height,
    };
  };

  const diagnostics: LayoutConstraintDiagnostic[] = [];
  if (node.min[0] > node.max[0] || node.min[1] > node.max[1]) {
    diagnostics.push({
      code: "INVALID_CONSTRAINT",
      nodeId,
      message: `min (${node.min[0]}×${node.min[1]}) is larger than max (${node.max[0]}×${node.max[1]}).`,
    });
  }

  const span = node.grid_span?.columns ?? 1;
  if (node.visible && span > 1) {
    const container = node.parent_id ? byId.get(node.parent_id.value) : undefined;
    const containerLayout = container ? resolveNodeLayout(document, container, effectiveArtworkTheme(document)) : null;
    if (containerLayout?.kind !== "grid" || node.placement != null) {
      diagnostics.push({
        code: "GRID_SPAN_IGNORED",
        nodeId,
        message: `The layer spans ${span} columns but is not placed in a grid, so this setting has no effect.`,
      });
    } else if (span > containerLayout.columns) {
      diagnostics.push({
        code: "GRID_SPAN_CLAMPED",
        nodeId,
        message: `The layer spans ${span} columns and the grid has ${containerLayout.columns}; ${containerLayout.columns} are used.`,
      });
    }
  }

  const cell = normalizedGridCell(node.grid_cell);
  if (node.visible && cell) {
    const container = node.parent_id ? byId.get(node.parent_id.value) : undefined;
    const containerLayout = container ? resolveNodeLayout(document, container, effectiveArtworkTheme(document)) : null;
    if (containerLayout?.kind !== "grid" || node.placement != null) {
      diagnostics.push({
        code: "GRID_CELL_IGNORED",
        nodeId,
        message: "The layer has a cell, a row span or an alignment of its own but is not placed by a grid, so they have no effect.",
      });
    } else if (cell.column !== undefined && cell.column > containerLayout.columns) {
      diagnostics.push({
        code: "GRID_CELL_FLOWS",
        nodeId,
        message: `The layer is put in column ${cell.column} and the grid has ${containerLayout.columns}; it flows with the other layers.`,
      });
    }
  }

  if (node.parent_id) {
    const parent = byId.get(node.parent_id.value);
    let main = parent;
    for (let left = byId.size; main?.parent_id && left > 0; left -= 1) main = byId.get(main.parent_id.value) ?? main;
    for (const found of percentsOfHug(node, parent, main)) {
      diagnostics.push({ code: "PERCENT_OF_HUG", nodeId, message: percentOfHugSentence(found) });
    }
    // An out-of-flow child neither takes part in nor depends on its parent's sizing (stretch derives from the parent box).
    if (parent && parent.layout.kind !== "none" && !isAnchored(node)) {
      if (node.size_mode[0] === "fill" && parent.size_mode[0] === "hug" && node.min[0] === 0) {
        diagnostics.push({
          code: "FILL_IN_HUG_PARENT",
          nodeId,
          message: "Fill mode (width) inside a Hug parent can shrink the layer to 0 px without Min W.",
        });
      }
      if (node.size_mode[1] === "fill" && parent.size_mode[1] === "hug" && node.min[1] === 0) {
        diagnostics.push({
          code: "FILL_IN_HUG_PARENT",
          nodeId,
          message: "Fill mode (height) inside a Hug parent can shrink the layer to 0 px without Min H.",
        });
      }
      // Transitive: fill inside fill inside hug collapses to 0 at the hug boundary.
      if (node.size_mode[0] === "fill" && node.min[0] === 0 && hasHugAncestorWithFillChain(byId, node.parent_id.value, 0)) {
        diagnostics.push({
          code: "FILL_IN_HUG_PARENT",
          nodeId,
          message: "Fill mode (width) in a Fill chain inside a Hug ancestor can shrink the layer to 0 px without Min W.",
        });
      }
      if (node.size_mode[1] === "fill" && node.min[1] === 0 && hasHugAncestorWithFillChain(byId, node.parent_id.value, 1)) {
        diagnostics.push({
          code: "FILL_IN_HUG_PARENT",
          nodeId,
          message: "Fill mode (height) in a Fill chain inside a Hug ancestor can shrink the layer to 0 px without Min H.",
        });
      }
    }
  }

  const theme = effectiveArtworkTheme(document);
  const layout = resolveNodeLayout(document, node, theme);
  const nodeBox = boxOf(node);

  if (layout.kind === "none") {
    let overflowX = false;
    let overflowY = false;
    for (const childId of node.children) {
      const child = byId.get(childId.value);
      if (!child || !child.visible || isAnchored(child)) continue; // out of flow: hidden, or pinned to this box
      const inNode =
        boxMap.has(child.id.value) && boxMap.has(node.id.value)
          ? boundsInParent(boxOf(child), nodeBox)
          : turnedBounds(child.geometry);
      if (inNode.x < -0.01 || inNode.x + inNode.width > nodeBox.width + 0.01) {
        overflowX = true;
      }
      if (inNode.y < -0.01 || inNode.y + inNode.height > nodeBox.height + 0.01) {
        overflowY = true;
      }
    }
    pushOverflowDiagnostic(diagnostics, node, overflowX, overflowY);
    return diagnostics;
  }

  const pad = paddingWithStrokeRoom(layout, node);
  const padH = pad.left + pad.right;
  const padV = pad.top + pad.bottom;
  if (padH > nodeBox.width + 0.01 || padV > nodeBox.height + 0.01) {
    diagnostics.push({
      code: "PADDING_EXCEEDS_SIZE",
      nodeId,
      message: `Padding (${padH}×${padV} px) is larger than the container (${Math.round(nodeBox.width)}×${Math.round(nodeBox.height)} px).`,
    });
  }

  // A hidden layer that does not keep its space takes no place, so it cannot make its container overflow.
  const children = node.children
    .map((cid) => byId.get(cid.value))
    .filter((child): child is Node => child !== undefined && takesPlaceInFlow(child));
  const gapTotal = layout.gap * Math.max(0, children.length - 1);

  if (layout.kind === "grid" && readsInAnotherOrder(children, Math.max(1, layout.columns))) {
    const [seenFirst, seenSecond] = gridOrderDifference(children, Math.max(1, layout.columns)) ?? ["", ""];
    diagnostics.push({
      code: "GRID_ORDER_DIFFERS",
      nodeId,
      message: `The layers of “${node.name}” are seen in another order than they are read. “${seenFirst}” is seen before “${seenSecond}”.`,
    });
  }

  if (layout.kind === "row") {
    const minMain = children.reduce((acc, c) => acc + (c.size_mode[0] === "fixed" ? c.geometry.width : c.min[0]), 0) + gapTotal;
    if (minMain + padH > node.max[0] + 0.01) {
      diagnostics.push({
        code: "CHILD_MIN_EXCEEDS_CONTAINER",
        nodeId,
        message: `The sum of the minimum widths of the children and the gaps (${Math.round(minMain + padH)} px) exceeds Max W (${node.max[0]} px).`,
      });
    }
    const contentW = children.reduce((acc, c) => acc + boxOf(c).width, 0) + gapTotal;
    const maxChildH = children.reduce((acc, c) => Math.max(acc, boxOf(c).height), 0);
    const innerW = nodeBox.width - padH;
    const innerH = nodeBox.height - padV;
    pushOverflowDiagnostic(diagnostics, node, contentW > innerW + 0.01, maxChildH > innerH + 0.01);
  } else if (layout.kind === "column") {
    const minMain = children.reduce((acc, c) => acc + (c.size_mode[1] === "fixed" ? c.geometry.height : c.min[1]), 0) + gapTotal;
    if (minMain + padV > node.max[1] + 0.01) {
      diagnostics.push({
        code: "CHILD_MIN_EXCEEDS_CONTAINER",
        nodeId,
        message: `The sum of the minimum heights of the children and the gaps (${Math.round(minMain + padV)} px) exceeds Max H (${node.max[1]} px).`,
      });
    }
    const maxChildW = children.reduce((acc, c) => Math.max(acc, boxOf(c).width), 0);
    const contentH = children.reduce((acc, c) => acc + boxOf(c).height, 0) + gapTotal;
    const innerW = nodeBox.width - padH;
    const innerH = nodeBox.height - padV;
    pushOverflowDiagnostic(diagnostics, node, maxChildW > innerW + 0.01, contentH > innerH + 0.01);
  } else {
    const maxChildMinW = children.reduce(
      (acc, c) => Math.max(acc, c.size_mode[0] === "fixed" ? c.geometry.width : c.min[0]),
      0,
    );
    if (layout.kind === "wrap") {
      if (maxChildMinW + padH > node.max[0] + 0.01) {
        diagnostics.push({
          code: "CHILD_MIN_EXCEEDS_CONTAINER",
          nodeId,
          message: `The minimum width of a child (${Math.round(maxChildMinW + padH)} px) exceeds Max W (${node.max[0]} px).`,
        });
      }
    } else {
      const gridMinColsGap = layout.gap * Math.max(0, layout.columns - 1);
      if (children.length > 0 && padH + gridMinColsGap > node.max[0] + 0.01) {
        diagnostics.push({
          code: "CHILD_MIN_EXCEEDS_CONTAINER",
          nodeId,
          message: `The sum of the column gaps and padding (${Math.round(padH + gridMinColsGap)} px) exceeds Max W (${node.max[0]} px).`,
        });
      } else if (maxChildMinW + padH > node.max[0] + 0.01) {
        diagnostics.push({
          code: "CHILD_MIN_EXCEEDS_CONTAINER",
          nodeId,
          message: `The minimum width of a child (${Math.round(maxChildMinW + padH)} px) exceeds Max W (${node.max[0]} px).`,
        });
      }
    }

    const innerL = layout.padding.left;
    const innerT = layout.padding.top;
    const innerR = nodeBox.width - layout.padding.right;
    const innerB = nodeBox.height - layout.padding.bottom;
    const haveProjectedBounds = boxMap.has(node.id.value) && children.every((c) => boxMap.has(c.id.value));
    if (haveProjectedBounds) {
      let overflowX = false;
      let overflowY = false;
      for (const child of children) {
        if (!child.visible) continue;
        const cBox = boxOf(child);
        const relX = cBox.x - nodeBox.x;
        const relY = cBox.y - nodeBox.y;
        if (relX < innerL - 0.01 || relX + cBox.width > innerR + 0.01) {
          overflowX = true;
        }
        if (relY < innerT - 0.01 || relY + cBox.height > innerB + 0.01) {
          overflowY = true;
        }
      }
      pushOverflowDiagnostic(diagnostics, node, overflowX, overflowY);
    } else {
      const innerW = Math.max(0, nodeBox.width - padH);
      const innerH = Math.max(0, nodeBox.height - padV);
      if (layout.kind === "wrap") {
        let usedW = 0;
        let lineH = 0;
        let totalH = 0;
        let lineItems = 0;
        let maxChildW = 0;
        for (const child of children) {
          const cb = boxOf(child);
          maxChildW = Math.max(maxChildW, cb.width);
          const gapBefore = lineItems === 0 ? 0 : layout.gap;
          if (lineItems > 0 && usedW + gapBefore + cb.width > innerW + 0.01) {
            totalH += (totalH > 0 ? layout.row_gap : 0) + lineH;
            usedW = cb.width;
            lineH = cb.height;
            lineItems = 1;
          } else {
            usedW += gapBefore + cb.width;
            lineH = Math.max(lineH, cb.height);
            lineItems += 1;
          }
        }
        if (lineItems > 0) {
          totalH += (totalH > 0 ? layout.row_gap : 0) + lineH;
        }
        pushOverflowDiagnostic(diagnostics, node, maxChildW > innerW + 0.01, totalH > innerH + 0.01);
      } else if (!isTrackedGrid(layout) && !children.some((child) => normalizedGridCell(child.grid_cell))) {
        // Sizes of its own depend on the content: only the engine's boxes say what overflows.
        const cols = Math.max(1, layout.columns);
        const track = Math.max(0, (innerW - layout.gap * Math.max(0, cols - 1)) / cols);
        let overflowX = false;
        const cells = placeItems(children.map(placeAsk), cols);
        const rowHeights: number[] = [];
        cells.forEach((cell, index) => {
          const cb = boxOf(children[index]!);
          const cellX = cell.column * (track + layout.gap);
          const placedW = layout.align === "justify" ? cell.columns * track + (cell.columns - 1) * layout.gap : cb.width;
          if (cellX + placedW > innerW + 0.01) {
            overflowX = true;
          }
          rowHeights[cell.row] = Math.max(rowHeights[cell.row] ?? 0, cb.height);
        });
        const totalH = rowHeights.reduce((sum, h) => sum + h, 0) + layout.row_gap * Math.max(0, rowHeights.length - 1);
        pushOverflowDiagnostic(diagnostics, node, overflowX, totalH > innerH + 0.01);
      }
    }
  }

  return diagnostics;
}

function pushOverflowDiagnostic(
  diagnostics: LayoutConstraintDiagnostic[],
  node: Node,
  horizontal: boolean,
  vertical: boolean,
): void {
  // With "Clip content" off, what goes past the edges is drawn: that is what the setting is for.
  if (node.clip_content === false) return;
  const nodeId = node.id.value;
  if (horizontal && vertical) {
    diagnostics.push({
      code: "OVERFLOW_BOTH",
      nodeId,
      message: "Overflow in both directions: the content goes past the edges of the container.",
    });
  } else if (horizontal) {
    diagnostics.push({
      code: "OVERFLOW_HORIZONTAL",
      nodeId,
      message: "Horizontal overflow: the content is wider than the available width.",
    });
  } else if (vertical) {
    diagnostics.push({
      code: "OVERFLOW_VERTICAL",
      nodeId,
      message: "Vertical overflow: the content is taller than the available height.",
    });
  }
}

/** Walk up the ancestor chain: return true if any ancestor is hug-sized on `axis`
 * and all intermediate nodes between the starting parent and that ancestor are
 * fill-sized on `axis`. */
function hasHugAncestorWithFillChain(byId: Map<string, Node>, startParentId: string, axis: 0 | 1): boolean {
  let current: Node | undefined = byId.get(startParentId);
  while (current) {
    if (current.size_mode[axis] === "hug") {
      return true;
    }
    const percent = axis === 0 && current.size_rel?.width?.of === "parent";
    if (current.size_mode[axis] !== "fill" && !percent) {
      return false;
    }
    if (!current.parent_id) return false;
    const parent = byId.get(current.parent_id.value);
    if (axis === 0 && parent && standsInHugColumns(byId, current, parent)) return true;
    current = parent;
  }
  return false;
}

/** Whether every column of the grid that `node` stands in is as wide as its content. */
function standsInHugColumns(byId: Map<string, Node>, node: Node, grid: Node): boolean {
  if (grid.layout.kind !== "grid" || !grid.layout.column_tracks || !takesPlaceInFlow(node)) return false;
  const items = grid.children.flatMap((child) => byId.get(child.value) ?? []).filter(takesPlaceInFlow);
  const area = placeItems(items.map(placeAsk), grid.layout.columns)[items.indexOf(node)];
  return area !== undefined && grid.layout.column_tracks.slice(area.column, area.column + area.columns).every((track) => track.kind === "hug" || track.kind === "auto");
}
