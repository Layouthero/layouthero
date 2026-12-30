// 0.5.2 "Arrange a new width": pure rules proposing ordinary width overrides (`WidthOverrideSet`)
// when narrowing a screen to `width`, and building one-batch `SetWidthOverride` operations.

import type { Operation } from "./commands";
import { resolveInstance } from "./components";
import { axesFields, distributionField, layoutAxes } from "./distribution";
import { columnTracksOf } from "./gridTracks";
import type { Document, Id, Layout, LayoutColumn, LayoutGrid, LayoutWrap, Node } from "./index";
import { takesPlaceInFlow } from "./layoutItem";
import { alignContentField } from "./layoutSpace";
import { reverseField, stackingField } from "./layoutOrder";
import { instanceSizeMode, instanceSizeRel, ownsSide } from "./ownSize";
import { isAnchored } from "./placement";
import { marginWithStrokeRoom, paddingWithStrokeRoom, strokesTakeSpaceField } from "./strokeRoom";
import { MIN_LINE_HEIGHT, textLineHeightOf } from "./textParagraph";
import { boundTokenId, effectiveArtworkTheme, resolveNodeLayout, resolveNodeTypography } from "./tokens";
import type { UprightRect } from "./turnedBox";
import { boundNode, type ResolvedValues } from "./variables";
import { instanceForWidth, widthSets } from "./widthVariant";
import {
  nodeForRange,
  setOverrideValues,
  textValuesOf,
  widthOverrideFor,
  type WidthOverrideSet,
  type WidthTextSet,
} from "./widthOverrides";

export type ArrangeKind = "wrap" | "column" | "columns" | "fill" | "hug" | "padding" | "gap" | "text";

export interface ArrangeItem {
  /** Stable: node id + kind. */
  key: string;
  node_id: Id;
  kind: ArrangeKind;
  /** What a person sees before and after: a number of columns, a size in px, or null for a direction. */
  from: number | null;
  to: number | null;
  /** The variable the value came from, when the layer is bound: the range value stands over it. */
  token_id?: Id;
}

export type ArrangeSkip = "no_auto_layout" | "locked" | "instance" | "has_own_value";

export interface ArrangeProposal {
  items: ArrangeItem[];
  skipped: { node_id: Id; reason: ArrangeSkip }[];
}

const MAX_PADDING_AND_GAP = 24;
const TARGET_PADDING_AND_GAP = 16;
const MAX_FONT_SIZE = 32;
const MIN_TEXT_SIZE = 24;
const MIN_COLUMN_WIDTH = 160;
const DEFAULT_FILL_MIN = 160;
const EPS = 0.01;

/** The size a large text gets in a narrow width. */
const smallerText = (size: number): number => Math.max(MIN_TEXT_SIZE, Math.round(size * 0.75));

const idText = (id: Id | string): string => (typeof id === "string" ? id : id.value);
const makeId = (value: string): Id => ({ value });

function cloneLayout(layout: Layout): Layout {
  if (layout.kind === "none") return { kind: "none" };
  const padding = {
    top: layout.padding.top,
    right: layout.padding.right,
    bottom: layout.padding.bottom,
    left: layout.padding.left,
  };
  const baseline = layout.baseline === true ? { baseline: true as const } : {};
  const space = strokesTakeSpaceField(layout);
  if (layout.kind === "grid") {
    const out: LayoutGrid = {
      kind: "grid",
      columns: layout.columns,
      gap: layout.gap,
      row_gap: layout.row_gap,
      padding,
      align: layout.align,
      ...stackingField(layout),
      ...baseline,
      ...space,
    };
    if (layout.column_tracks) out.column_tracks = layout.column_tracks.map((track) => ({ ...track }));
    if (layout.row_tracks) out.row_tracks = layout.row_tracks.map((track) => ({ ...track }));
    return out;
  }
  if (layout.kind === "wrap") {
    return {
      kind: "wrap",
      gap: layout.gap,
      row_gap: layout.row_gap,
      padding,
      align: layout.align,
      ...distributionField(layout),
      ...alignContentField(layout),
      ...reverseField(layout),
      ...stackingField(layout),
      ...baseline,
      ...space,
    };
  }
  return {
    kind: layout.kind,
    gap: layout.gap,
    padding,
    align: layout.align,
    ...distributionField(layout),
    ...reverseField(layout),
    ...stackingField(layout),
    ...baseline,
    ...space,
  };
}

function componentRootOf(componentsById: ReadonlyMap<string, Document["components"][number]>, node: Node): Node | undefined {
  if (node.kind !== "instance" || !node.component_ref) return undefined;
  const comp = componentsById.get(node.component_ref.value);
  return comp?.nodes.find((item) => item.id.value === comp.root_node_id.value);
}

/** Width the screen has by itself before width overrides at `width` take effect. */
function ownScreenWidth(
  document: Document,
  root: Node,
  componentsById: ReadonlyMap<string, Document["components"][number]>,
  theme: ReturnType<typeof effectiveArtworkTheme>,
  cache: ResolvedValues,
): number {
  const bound = boundNode(document, root, theme, cache);
  const template = componentRootOf(componentsById, bound);
  const raw = bound.geometry.width > 0 || !template ? bound.geometry.width : template.geometry.width;
  const limits = template && !ownsSide(bound, 0) ? template : bound;
  const maxW = Math.max(limits.min[0], limits.max[0]);
  return Math.min(Math.max(raw, limits.min[0]), maxW);
}

/** Whether `nodeId` or any ancestor along `parent_id` is locked, matching `ensureUnlocked`. */
function isNodeLocked(
  byId: ReadonlyMap<string, Node>,
  nodeId: string,
  cache: Map<string, boolean>,
): boolean {
  const cached = cache.get(nodeId);
  if (cached !== undefined) return cached;
  const path: string[] = [];
  const seen = new Set<string>();
  let locked = false;
  let current = byId.get(nodeId);
  while (current && !seen.has(current.id.value)) {
    const id = current.id.value;
    const known = cache.get(id);
    if (known !== undefined) {
      locked = known;
      break;
    }
    path.push(id);
    seen.add(id);
    if (current.locked) {
      locked = true;
      break;
    }
    current = current.parent_id ? byId.get(current.parent_id.value) : undefined;
  }
  if (locked) {
    for (const id of path) cache.set(id, true);
  } else {
    for (const id of path) cache.set(id, false);
  }
  return locked;
}

function effectiveModesOf(
  node: Node,
  componentsById: ReadonlyMap<string, Document["components"][number]>,
): Node["size_mode"] {
  const template = componentRootOf(componentsById, node);
  return template ? instanceSizeMode(template, node) : node.size_mode;
}

function effectiveSizeRelOf(
  node: Node,
  componentsById: ReadonlyMap<string, Document["components"][number]>,
): Node["size_rel"] {
  const template = componentRootOf(componentsById, node);
  return template ? instanceSizeRel(template, node) : node.size_rel;
}

function drawnTypography(
  document: Document,
  rangedNode: Node,
  bound: Node,
  theme: ReturnType<typeof effectiveArtworkTheme>,
): { font_size: number; line_height?: number } | null {
  if (rangedNode.kind !== "text" || !rangedNode.text) return null;
  const style = resolveNodeTypography(document, rangedNode, theme);
  if (style) return { font_size: style.font_size, line_height: style.line_height };
  if (!bound.text) return null;
  return {
    font_size: bound.text.font_size,
    line_height: textLineHeightOf(bound.text),
  };
}

function gridColumnWidths(
  layout: LayoutGrid,
  innerW: number,
  children: readonly { node: Node; box: UprightRect | undefined }[],
): number[] {
  const cols = Math.max(1, layout.columns);
  const gapTotal = layout.gap * (cols - 1);
  if (!layout.column_tracks) {
    const w = Math.max(0, (innerW - gapTotal) / cols);
    return Array.from({ length: cols }, () => w);
  }
  const tracks = columnTracksOf(layout);
  const widths = Array.from({ length: cols }, () => 0);
  let fixedSum = 0;
  let totalFr = 0;
  for (let i = 0; i < cols; i += 1) {
    const track = tracks[i]!;
    if (track.kind === "px") {
      widths[i] = track.value ?? 0;
      fixedSum += widths[i]!;
    } else if (track.kind === "auto" || track.kind === "hug") {
      let maxChild = 0;
      for (let idx = 0; idx < children.length; idx += 1) {
        if (idx % cols === i && (children[idx]!.node.grid_span?.columns ?? 1) === 1) {
          maxChild = Math.max(maxChild, children[idx]!.box?.width ?? 0);
        }
      }
      widths[i] = maxChild;
      fixedSum += maxChild;
    } else {
      totalFr += track.value ?? 1;
    }
  }
  const remaining = Math.max(0, innerW - gapTotal - fixedSum);
  for (let i = 0; i < cols; i += 1) {
    const track = tracks[i]!;
    if (track.kind === "fr") {
      const share = track.value ?? 1;
      widths[i] = totalFr > 0 ? (remaining * share) / totalFr : 0;
    }
  }
  return widths;
}

function reachesOutOfBox(child: UprightRect, parent: UprightRect): boolean {
  return (
    child.x < parent.x - EPS ||
    child.x + child.width > parent.x + parent.width + EPS ||
    child.y < parent.y - EPS ||
    child.y + child.height > parent.y + parent.height + EPS
  );
}

function instanceHasInternalOverflow(
  document: Document,
  rangedInstance: Node,
  instBox: UprightRect,
  rangeId: string,
  theme: ReturnType<typeof effectiveArtworkTheme>,
): boolean {
  // A set that follows the width draws another variant here.
  const rangeName = document.manifest.breakpoints?.find((range) => range.id.value === rangeId)?.name;
  const sets = rangeName === undefined ? [] : widthSets(document);
  const drawn = sets.length > 0 ? (instanceForWidth(document, sets, rangedInstance, rangeName!, [])?.node ?? rangedInstance) : rangedInstance;
  const resolved = resolveInstance(document, drawn, theme);
  if (resolved.resolved_nodes.length === 0) return false;
  const rangedNodes = resolved.resolved_nodes.map((item) => nodeForRange(item.node, rangeId));
  const byId = new Map(rangedNodes.map((n) => [n.id.value, n]));
  const comp = document.components.find((c) => c.id.value === drawn.component_ref?.value);
  const compRoot = comp ? byId.get(comp.root_node_id.value) : rangedNodes[0];
  if (!compRoot) return false;

  const rootLayout = resolveNodeLayout(document, compRoot, theme);
  const children = compRoot.children
    .map((cid) => byId.get(cid.value))
    .filter((c): c is Node => c !== undefined && takesPlaceInFlow(c));

  if (rootLayout.kind === "none") {
    for (const child of children) {
      if (!child.visible) continue;
      if (
        child.geometry.x < -EPS ||
        child.geometry.x + child.geometry.width > instBox.width + EPS ||
        child.geometry.y < -EPS ||
        child.geometry.y + child.geometry.height > instBox.height + EPS
      ) {
        return true;
      }
    }
    return false;
  }

  const pad = paddingWithStrokeRoom(rootLayout, compRoot);
  const innerW = Math.max(0, instBox.width - pad.left - pad.right);
  let rowSum = 0;
  for (const child of children) {
    const childW = child.size_mode[0] === "fixed" ? child.geometry.width : child.min[0];
    if (childW > innerW + EPS) return true;
    rowSum += child.size_mode[0] === "fill" ? child.min[0] : child.geometry.width;
  }
  if (rootLayout.kind === "row" && children.length > 0) {
    const gaps = rootLayout.gap * Math.max(0, children.length - 1);
    if (rowSum + gaps > innerW + EPS) return true;
  }
  return false;
}

function buildPatchForNode(
  document: Document,
  baseNode: Node,
  rangeId: string,
  nodeItems: readonly ArrangeItem[],
  componentsById: ReadonlyMap<string, Document["components"][number]>,
  theme: ReturnType<typeof effectiveArtworkTheme>,
  tokenCache: ResolvedValues,
  height: "hug" | "fixed" | undefined,
): WidthOverrideSet | null {
  const rangedNode = nodeForRange(baseNode, rangeId);
  const bound = boundNode(document, rangedNode, theme, tokenCache);
  const existingSet = widthOverrideFor(baseNode, rangeId)?.set;
  const set: WidthOverrideSet = {};

  const wantsPadding = nodeItems.some((item) => item.kind === "padding");
  const wantsGap = nodeItems.some((item) => item.kind === "gap");
  const columnsItem = nodeItems.find((item) => item.kind === "columns");
  const wantsColumn = nodeItems.some((item) => item.kind === "column");
  const wantsWrap = nodeItems.some((item) => item.kind === "wrap");
  const wantsFill = nodeItems.some((item) => item.kind === "fill");
  const textItem = nodeItems.find((item) => item.kind === "text");

  if (wantsPadding || wantsGap || columnsItem || wantsColumn || wantsWrap) {
    let nextLayout = cloneLayout(resolveNodeLayout(document, rangedNode, theme));
    if (nextLayout.kind !== "none") {
      if (wantsPadding) {
        for (const side of ["top", "right", "bottom", "left"] as const) {
          if (nextLayout.padding[side] > MAX_PADDING_AND_GAP) {
            nextLayout.padding[side] = TARGET_PADDING_AND_GAP;
          }
        }
      }
      if (wantsGap) {
        if (nextLayout.kind === "row" || nextLayout.kind === "column") {
          if (layoutAxes(nextLayout).main !== "between" && nextLayout.gap > MAX_PADDING_AND_GAP) {
            nextLayout.gap = TARGET_PADDING_AND_GAP;
          }
        } else if (nextLayout.kind === "wrap") {
          if (layoutAxes(nextLayout).main !== "between" && nextLayout.gap > MAX_PADDING_AND_GAP) {
            nextLayout.gap = TARGET_PADDING_AND_GAP;
          }
          if (nextLayout.align_content !== "between" && nextLayout.row_gap > MAX_PADDING_AND_GAP) {
            nextLayout.row_gap = TARGET_PADDING_AND_GAP;
          }
        } else {
          if (nextLayout.gap > MAX_PADDING_AND_GAP) nextLayout.gap = TARGET_PADDING_AND_GAP;
          if (nextLayout.row_gap > MAX_PADDING_AND_GAP) nextLayout.row_gap = TARGET_PADDING_AND_GAP;
        }
      }
      if (columnsItem && nextLayout.kind === "grid" && columnsItem.to !== null) {
        nextLayout.columns = Math.max(1, columnsItem.to);
        delete nextLayout.column_tracks;
      }
      if (wantsColumn && nextLayout.kind === "row") {
        // Each axis keeps its meaning: what stood in the middle from top to bottom does not move to the middle
        // from left to right. The equal spaces of a row have no width to share out in a column.
        const { main, cross } = layoutAxes(nextLayout);
        const col: LayoutColumn = {
          kind: "column",
          gap: nextLayout.gap,
          padding: nextLayout.padding,
          ...axesFields(cross, main === "center" || main === "end" ? main : "start"),
          ...reverseField(nextLayout),
          ...stackingField(nextLayout),
          ...strokesTakeSpaceField(nextLayout),
        };
        nextLayout = col;
      } else if (wantsWrap && nextLayout.kind === "row") {
        const wrap: LayoutWrap = {
          kind: "wrap",
          gap: nextLayout.gap,
          row_gap: nextLayout.gap,
          padding: nextLayout.padding,
          align: nextLayout.align,
          ...distributionField(nextLayout),
          ...reverseField(nextLayout),
          ...stackingField(nextLayout),
          ...(nextLayout.baseline === true ? { baseline: true } : {}),
          ...strokesTakeSpaceField(nextLayout),
        };
        nextLayout = wrap;
      }
      set.layout = nextLayout;
    }
  }

  const heightMode = nodeItems.some((item) => item.kind === "hug") ? "hug" : height;
  if (wantsFill || heightMode) {
    const currentModes = effectiveModesOf(rangedNode, componentsById);
    // A text that gets narrower gets more lines: a fixed height would cut them.
    const own = wantsFill && baseNode.kind === "text" && currentModes[1] === "fixed" ? "hug" : currentModes[1];
    set.size_mode = [wantsFill ? "fill" : currentModes[0], heightMode ?? own];
  }

  if (textItem && baseNode.kind === "text" && baseNode.text) {
    const drawn = drawnTypography(document, rangedNode, bound, theme);
    if (drawn && textItem.to !== null) {
      const existingText = textValuesOf(existingSet?.text);
      const textPatch: WidthTextSet = { font_size: textItem.to };
      if (drawn.line_height !== undefined && existingText?.line_height === undefined) {
        const ratio = drawn.font_size > 0 ? textItem.to / drawn.font_size : 0.75;
        textPatch.line_height = Math.max(MIN_LINE_HEIGHT, Math.round(drawn.line_height * ratio));
      }
      set.text = textPatch;
    }
  }

  return Object.keys(set).length > 0 ? set : null;
}

/**
 * In a column a height of "Fill" shares out what is left, and in a column that hugs nothing is left: the layer
 * would have no height. What such a layer becomes when its row turns into a column.
 */
function heightInColumn(document: Document, ranged: Node, componentsById: ReadonlyMap<string, Document["components"][number]>, theme: ReturnType<typeof effectiveArtworkTheme>): "hug" | "fixed" | undefined {
  if (effectiveModesOf(ranged, componentsById)[1] !== "fill" || effectiveSizeRelOf(ranged, componentsById)?.height) return undefined;
  const template = componentRootOf(componentsById, ranged);
  return ranged.kind === "text" || resolveNodeLayout(document, template ?? ranged, theme).kind !== "none" ? "hug" : "fixed";
}

/** The override sets the items make, by layer; a row that becomes a column brings its layers with "Fill" in height. */
function patchesFor(
  document: Document,
  nodeOf: (id: string) => Node | undefined,
  rangeId: string,
  items: readonly ArrangeItem[],
  componentsById: ReadonlyMap<string, Document["components"][number]>,
  theme: ReturnType<typeof effectiveArtworkTheme>,
): Map<string, WidthOverrideSet> {
  const grouped = new Map<string, ArrangeItem[]>();
  const add = (id: string, item?: ArrangeItem): void => {
    const list = grouped.get(id) ?? [];
    if (item && !list.some((other) => other.key === item.key)) list.push(item);
    grouped.set(id, list);
  };
  for (const item of items) add(item.node_id.value, item);
  const heights = new Map<string, "hug" | "fixed">();
  for (const item of items) {
    if (item.kind !== "column") continue;
    for (const childId of nodeOf(item.node_id.value)?.children ?? []) {
      const child = nodeOf(childId.value);
      if (!child) continue;
      const ranged = nodeForRange(child, rangeId);
      const height = isAnchored(ranged) ? undefined : heightInColumn(document, ranged, componentsById, theme);
      if (!height) continue;
      heights.set(childId.value, height);
      add(childId.value);
    }
  }
  const tokenCache: ResolvedValues = new Map();
  const out = new Map<string, WidthOverrideSet>();
  for (const [id, nodeItems] of grouped) {
    const node = nodeOf(id);
    const set = node && buildPatchForNode(document, node, rangeId, nodeItems, componentsById, theme, tokenCache, heights.get(id));
    if (set) out.set(id, set);
  }
  return out;
}

function applyStepToWorkingDoc(
  document: Document,
  pageIndex: number,
  nodeIndexById: ReadonlyMap<string, number>,
  rangeId: string,
  stepItems: readonly ArrangeItem[],
  componentsById: ReadonlyMap<string, Document["components"][number]>,
  theme: ReturnType<typeof effectiveArtworkTheme>,
): Document {
  if (stepItems.length === 0) return document;
  const page = document.manifest.pages[pageIndex]!;
  const nextNodes = page.nodes.slice();
  const rangeIds = [makeId(rangeId)];
  const nodeOf = (id: string) => page.nodes[nodeIndexById.get(id) ?? -1];
  for (const [nodeId, patch] of patchesFor(document, nodeOf, rangeId, stepItems, componentsById, theme)) {
    const idx = nodeIndexById.get(nodeId)!;
    const baseNode = nextNodes[idx]!;
    const nextOverrides = setOverrideValues(baseNode.width_overrides, rangeIds, patch);
    const updated: Node = { ...baseNode };
    if (nextOverrides) updated.width_overrides = nextOverrides;
    else delete updated.width_overrides;
    nextNodes[idx] = updated;
  }
  const nextPages = document.manifest.pages.slice();
  nextPages[pageIndex] = { ...page, nodes: nextNodes };
  return {
    ...document,
    manifest: {
      ...document.manifest,
      pages: nextPages,
    },
  };
}

export function arrangeWidth(input: {
  document: Document;
  page_id: Id | string;
  root_id: Id | string;
  range_id: Id | string;
  width: number;
  /** Boxes of the screen `root_id` of this document at `width`, from the engine. */
  solve: (document: Document) => ReadonlyMap<string, UprightRect>;
}): ArrangeProposal {
  const pageId = idText(input.page_id);
  const rootId = idText(input.root_id);
  const rangeId = idText(input.range_id);
  const pageIndex = input.document.manifest.pages.findIndex((p) => p.id.value === pageId);
  if (pageIndex < 0) return { items: [], skipped: [] };

  const page = input.document.manifest.pages[pageIndex]!;
  const origById = new Map<string, Node>();
  const nodeIndexById = new Map<string, number>();
  for (let i = 0; i < page.nodes.length; i += 1) {
    const node = page.nodes[i]!;
    origById.set(node.id.value, node);
    nodeIndexById.set(node.id.value, i);
  }
  const root = origById.get(rootId);
  if (!root) return { items: [], skipped: [] };

  const componentsById = new Map(input.document.components.map((c) => [c.id.value, c]));
  const theme = effectiveArtworkTheme(input.document);
  const initTokenCache: ResolvedValues = new Map();

  if (!Number.isFinite(input.width) || input.width <= 0) return { items: [], skipped: [] };
  const screenWidth = ownScreenWidth(input.document, root, componentsById, theme, initTokenCache);
  if (!(input.width < screenWidth)) return { items: [], skipped: [] };

  // Pre-order top-down document traversal; hidden layers and insides of instances are left alone.
  const orderedIds: string[] = [];
  /** The same layers by how deep they lie: the screen, what stands in it, and so on. */
  const levels: string[][] = [];
  const visited = new Set<string>();
  const visit = (id: string, depth: number): void => {
    if (visited.has(id)) return;
    visited.add(id);
    const base = origById.get(id);
    if (!base) return;
    const ranged = nodeForRange(base, rangeId);
    const bound = boundNode(input.document, ranged, theme, initTokenCache);
    if (!bound.visible) return;
    orderedIds.push(id);
    (levels[depth] ??= []).push(id);
    if (base.kind === "instance") return;
    for (const childId of base.children) visit(childId.value, depth + 1);
  };
  visit(rootId, 0);
  if (orderedIds.length === 0) return { items: [], skipped: [] };

  const lockedCache = new Map<string, boolean>();
  const isLocked = (id: string) => isNodeLocked(origById, id, lockedCache);

  const skippedMap = new Map<string, ArrangeSkip>();
  const recordSkip = (id: string, reason: ArrangeSkip): void => {
    if (!skippedMap.has(id)) skippedMap.set(id, reason);
  };
  const origOverrideSet = (id: string): WidthOverrideSet | undefined => widthOverrideFor(origById.get(id)!, rangeId)?.set;

  const items: ArrangeItem[] = [];
  let workingDoc = input.document;
  let boxes = input.solve(workingDoc);

  const contextForStep = (doc: Document) => {
    const stepPage = doc.manifest.pages[pageIndex]!;
    const byId = new Map(stepPage.nodes.map((n) => [n.id.value, n]));
    const tokenCache: ResolvedValues = new Map();
    const effective = (id: string) => {
      const base = byId.get(id)!;
      const ranged = nodeForRange(base, rangeId);
      const bound = boundNode(doc, ranged, theme, tokenCache);
      return { base, ranged, bound };
    };
    return { byId, effective };
  };

  // Step a: Padding and gap
  {
    const { effective } = contextForStep(workingDoc);
    const stepItems: ArrangeItem[] = [];
    for (const id of orderedIds) {
      const { base, ranged, bound } = effective(id);
      if (base.kind === "instance") continue;
      const layout = resolveNodeLayout(workingDoc, ranged, theme);
      if (layout.kind === "none") continue;

      const padSides = [
        ["top", layout.padding.top],
        ["right", layout.padding.right],
        ["bottom", layout.padding.bottom],
        ["left", layout.padding.left],
      ] as const;
      let maxPad = 0;
      let maxPadSide: (typeof padSides)[number][0] = "top";
      for (const [side, val] of padSides) {
        if (val > MAX_PADDING_AND_GAP && val > maxPad) {
          maxPad = val;
          maxPadSide = side;
        }
      }

      const mainDist = layoutAxes(layout).main;
      const mainGapOver = mainDist !== "between" && layout.gap > MAX_PADDING_AND_GAP;
      const rowGapOver =
        (layout.kind === "wrap" && layout.align_content !== "between" && layout.row_gap > MAX_PADDING_AND_GAP) ||
        (layout.kind === "grid" && layout.row_gap > MAX_PADDING_AND_GAP);
      const maxGap = Math.max(
        mainGapOver ? layout.gap : -Infinity,
        rowGapOver && (layout.kind === "wrap" || layout.kind === "grid") ? layout.row_gap : -Infinity,
      );

      if (maxPad <= MAX_PADDING_AND_GAP && !(maxGap > MAX_PADDING_AND_GAP)) continue;
      if (isLocked(id)) {
        recordSkip(id, "locked");
        continue;
      }
      if (origOverrideSet(id)?.layout !== undefined) {
        recordSkip(id, "has_own_value");
        continue;
      }

      if (maxPad > MAX_PADDING_AND_GAP) {
        const tid = boundTokenId(ranged, `padding_${maxPadSide}`) ?? boundTokenId(ranged, "padding");
        stepItems.push({
          key: `${id}:padding`,
          node_id: makeId(id),
          kind: "padding",
          from: maxPad,
          to: TARGET_PADDING_AND_GAP,
          ...(tid ? { token_id: { value: tid.value } } : {}),
        });
      }
      if (maxGap > MAX_PADDING_AND_GAP) {
        const gapTid = mainGapOver && (!rowGapOver || layout.gap >= (layout as LayoutGrid).row_gap)
          ? boundTokenId(ranged, "gap")
          : boundTokenId(ranged, "row_gap") ?? boundTokenId(ranged, "gap");
        stepItems.push({
          key: `${id}:gap`,
          node_id: makeId(id),
          kind: "gap",
          from: maxGap,
          to: TARGET_PADDING_AND_GAP,
          ...(gapTid ? { token_id: { value: gapTid.value } } : {}),
        });
      }
      void bound;
    }
    if (stepItems.length > 0) {
      items.push(...stepItems);
      workingDoc = applyStepToWorkingDoc(workingDoc, pageIndex, nodeIndexById, rangeId, stepItems, componentsById, theme);
      boxes = input.solve(workingDoc);
    }
  }

  // Step b: Text
  {
    const { effective } = contextForStep(workingDoc);
    const stepItems: ArrangeItem[] = [];
    for (const id of orderedIds) {
      const { base, ranged, bound } = effective(id);
      if (base.kind !== "text") continue;
      const drawn = drawnTypography(workingDoc, ranged, bound, theme);
      if (!drawn || !(drawn.font_size > MAX_FONT_SIZE)) continue;

      const hasOwn = typeof textValuesOf(origOverrideSet(id)?.text)?.font_size === "number";
      // An own size no larger than the one these rules would set is arranged already, though it may still be large.
      const unranged = hasOwn ? drawnTypography(workingDoc, base, boundNode(workingDoc, base, theme), theme) : null;
      if (unranged && drawn.font_size <= smallerText(unranged.font_size) + EPS) continue;
      if (isLocked(id)) {
        recordSkip(id, "locked");
        continue;
      }
      if (hasOwn) {
        recordSkip(id, "has_own_value");
        continue;
      }

      const toSize = smallerText(drawn.font_size);
      const tid = boundTokenId(ranged, "font_size") ?? boundTokenId(ranged, "typography");
      stepItems.push({
        key: `${id}:text`,
        node_id: makeId(id),
        kind: "text",
        from: drawn.font_size,
        to: toSize,
        ...(tid ? { token_id: { value: tid.value } } : {}),
      });
    }
    if (stepItems.length > 0) {
      items.push(...stepItems);
      workingDoc = applyStepToWorkingDoc(workingDoc, pageIndex, nodeIndexById, rangeId, stepItems, componentsById, theme);
      boxes = input.solve(workingDoc);
    }
  }

  // Steps c to e go from the outside in, and the screen is laid out again after each level that changed: a row in a
  // row that becomes a column has more room than before, and what it holds may fit as it is.
  let context = contextForStep(workingDoc);
  let stale = false;
  const layOut = (): void => {
    if (stale) boxes = input.solve(workingDoc);
    stale = false;
  };
  const take = (stepItems: readonly ArrangeItem[]): void => {
    if (stepItems.length === 0) return;
    items.push(...stepItems);
    workingDoc = applyStepToWorkingDoc(workingDoc, pageIndex, nodeIndexById, rangeId, stepItems, componentsById, theme);
    stale = true;
    context = contextForStep(workingDoc);
  };
  const beforeLevels = items.length;
  for (let depth = 0; depth < levels.length; depth += 1) {
    layOut();
    // Step c: a width in this layer that does not fit -> Fill. A fixed one, and one that hugs its content: a line of
    // text, or a frame around one, is as wide as its words and would stay so.
    {
      const { effective } = context;
      const stepItems: ArrangeItem[] = [];
      for (const id of levels[depth + 1] ?? []) {
        const { base, ranged, bound } = effective(id);
        if (!base.parent_id || ranged.placement != null) continue;
        const modes = effectiveModesOf(ranged, componentsById);
        const rel = effectiveSizeRelOf(ranged, componentsById);

        const parent = effective(base.parent_id.value);
        const parentLayout = resolveNodeLayout(workingDoc, parent.ranged, theme);
        if (parentLayout.kind === "none") continue;
        const parentBox = boxes.get(parent.base.id.value);
        if (!parentBox) continue;
        const parentPad = paddingWithStrokeRoom(parentLayout, parent.bound);
        const room = Math.max(0, parentBox.width - parentPad.left - parentPad.right);
        const ownBox = boxes.get(id);
        const fixedWidth = ownBox ? ownBox.width : Math.min(Math.max(bound.geometry.width, bound.min[0]), Math.max(bound.max[0], bound.min[0]));
        if (!(fixedWidth > room + EPS)) continue;
        const hugs = modes[0] === "hug" && (base.kind === "text" || base.kind === "instance" || resolveNodeLayout(workingDoc, ranged, theme).kind !== "none");
        // One with "Fill" or a percentage follows its parent by itself.
        if (rel?.width || !(modes[0] === "fixed" || hugs)) continue;

        if (isLocked(id)) {
          recordSkip(id, "locked");
          continue;
        }
        const own = origOverrideSet(id);
        if (own?.size_mode !== undefined || own?.size?.width !== undefined) {
          recordSkip(id, "has_own_value");
          continue;
        }

        const tid = modes[0] === "fixed" ? boundTokenId(ranged, "width") : null;
        stepItems.push({
          key: `${id}:fill`,
          node_id: makeId(id),
          kind: "fill",
          from: fixedWidth,
          to: null,
          ...(tid ? { token_id: { value: tid.value } } : {}),
        });
      }
      take(stepItems);
    }

    // Step d: this layer is a grid
    {
      const { effective } = context;
      const stepItems: ArrangeItem[] = [];
      for (const id of levels[depth]!) {
        const { base, ranged, bound } = effective(id);
        if (base.kind === "instance") continue;
        const layout = resolveNodeLayout(workingDoc, ranged, theme);
        if (layout.kind !== "grid") continue;
        // A column as wide as its content follows what step c did to that content. No other step of a level reads a
        // width that the level itself changed.
        if (layout.column_tracks) layOut();
        const gridBox = boxes.get(id);
        if (!gridBox) continue;

        const pad = paddingWithStrokeRoom(layout, bound);
        const innerW = Math.max(0, gridBox.width - pad.left - pad.right);
        const inFlow = base.children
          .map((cid) => effective(cid.value))
          .filter((item) => takesPlaceInFlow(item.bound))
          .map((item) => ({ node: item.bound, box: boxes.get(item.base.id.value) }));

        const colWidths = gridColumnWidths(layout, innerW, inFlow);
        const hasNarrow = colWidths.some((w) => w < MIN_COLUMN_WIDTH - EPS);
        if (!hasNarrow) continue;

        const cols = Math.max(1, layout.columns);
        const maxFit = Math.max(1, Math.floor((innerW + layout.gap + EPS) / (MIN_COLUMN_WIDTH + layout.gap)));
        const nextCols = Math.min(cols, maxFit);
        if (nextCols >= cols && !layout.column_tracks) continue;

        if (isLocked(id)) {
          recordSkip(id, "locked");
          continue;
        }
        if (origOverrideSet(id)?.layout !== undefined) {
          recordSkip(id, "has_own_value");
          continue;
        }

        stepItems.push({
          key: `${id}:columns`,
          node_id: makeId(id),
          kind: "columns",
          from: cols,
          to: nextCols,
        });
      }
      take(stepItems);
    }

    // Step e: this layer is a row -> column or wrap
    {
      const stepItems: ArrangeItem[] = [];
      const { effective } = context;
      for (const id of levels[depth]!) {
        const { base, ranged, bound } = effective(id);
        if (base.kind === "instance") continue;
        const layout = resolveNodeLayout(workingDoc, ranged, theme);
        if (layout.kind !== "row") continue;
        const rowBox = boxes.get(id);
        if (!rowBox) continue;

        const inFlow = base.children
          .map((cid) => effective(cid.value))
          .filter((item) => takesPlaceInFlow(item.bound));
        if (inFlow.length === 0) continue;

        const pad = paddingWithStrokeRoom(layout, bound);
        const roomInside = Math.max(0, rowBox.width - pad.left - pad.right);
        let itemsNeedSum = 0;
        let anySingleTooWide = false;
        let anyFill = false;

        for (const item of inFlow) {
          const modes = effectiveModesOf(item.ranged, componentsById);
          const rel = effectiveSizeRelOf(item.ranged, componentsById);
          const isFill = modes[0] === "fill" && !rel?.width;
          const margin = marginWithStrokeRoom(item.bound.margin, item.bound, layout);
          const itemNeedBase = isFill
            ? item.bound.min[0] > 0
              ? item.bound.min[0]
              : DEFAULT_FILL_MIN
            : (boxes.get(item.base.id.value)?.width ?? item.bound.geometry.width);
          const itemNeed = itemNeedBase + margin.left + margin.right;
          itemsNeedSum += itemNeed;
          if (itemNeed > roomInside + EPS) anySingleTooWide = true;
          if (isFill) anyFill = true;
        }

        const totalNeeded = itemsNeedSum + layout.gap * Math.max(0, inFlow.length - 1) + pad.left + pad.right;
        if (!(totalNeeded > rowBox.width + EPS)) continue;

        if (isLocked(id)) {
          recordSkip(id, "locked");
          continue;
        }
        if (origOverrideSet(id)?.layout !== undefined) {
          recordSkip(id, "has_own_value");
          continue;
        }

        // In `flow.rs` (`wrap_flow`), Fill items use `min_w` (usually 0) during line breaking so they stay on one line
        // instead of wrapping onto separate lines; therefore rows with Fill items stack into a column.
        const kind: ArrangeKind = anySingleTooWide || anyFill ? "column" : "wrap";
        if (kind === "column") {
          // Layers that would lose their height are changed with the row; one that may not be changed keeps the row.
          const tall = inFlow.filter((item) => heightInColumn(workingDoc, item.ranged, componentsById, theme));
          const kept = tall.flatMap((item): [string, ArrangeSkip][] => {
            const childId = item.base.id.value;
            return isLocked(childId) ? [[childId, "locked"]] : origOverrideSet(childId)?.size_mode !== undefined ? [[childId, "has_own_value"]] : [];
          });
          for (const [childId, reason] of kept) recordSkip(childId, reason);
          if (kept.length > 0) continue;
        }
        stepItems.push({
          key: `${id}:${kind}`,
          node_id: makeId(id),
          kind,
          from: null,
          to: null,
        });
      }
      take(stepItems);
    }
  }
  layOut();
  // The list is told by kind and from top to bottom, whatever the order it was found in.
  {
    const kinds: ArrangeKind[] = ["fill", "columns", "column", "wrap"];
    const place = new Map(orderedIds.map((id, index) => [id, index]));
    const step = (item: ArrangeItem) => Math.min(kinds.indexOf(item.kind), 2);
    items.push(...items.splice(beforeLevels).sort((a, b) => step(a) - step(b) || place.get(a.node_id.value)! - place.get(b.node_id.value)!));
  }

  // Step f: a fixed height whose content now reaches below it -> hug. From the inside out, so that a layer that
  // grows is counted in the one around it.
  {
    const { effective } = contextForStep(workingDoc);
    const stepItems: ArrangeItem[] = [];
    const grown = new Map<string, number>();
    for (const id of [...orderedIds].reverse()) {
      const { base, ranged, bound } = effective(id);
      const layout = resolveNodeLayout(workingDoc, ranged, theme);
      const box = boxes.get(id);
      if (base.kind === "instance" || layout.kind === "none" || !box) continue;
      const pad = paddingWithStrokeRoom(layout, bound);
      let bottom = 0;
      let sum = 0;
      let most = 0;
      for (const childId of base.children) {
        const child = effective(childId.value);
        const childBox = boxes.get(childId.value);
        if (!childBox || !takesPlaceInFlow(child.bound)) continue;
        bottom = Math.max(bottom, childBox.y + childBox.height + marginWithStrokeRoom(child.bound.margin, child.bound, layout).bottom - box.y);
        const more = grown.get(childId.value) ?? 0;
        sum += more;
        most = Math.max(most, more);
      }
      const more = layout.kind === "column" ? sum : most;
      const mode = effectiveModesOf(ranged, componentsById)[1];
      if (mode === "hug") {
        if (more > 0) grown.set(id, more);
        continue;
      }
      const over = bottom + more + pad.bottom - box.height;
      if (mode !== "fixed" || effectiveSizeRelOf(ranged, componentsById)?.height || !(over > EPS)) continue;
      if (isLocked(id)) {
        recordSkip(id, "locked");
        continue;
      }
      const own = origOverrideSet(id);
      if (own?.size_mode !== undefined || own?.size?.height !== undefined) {
        recordSkip(id, "has_own_value");
        continue;
      }
      grown.set(id, over);
      const tid = boundTokenId(ranged, "height");
      stepItems.push({ key: `${id}:hug`, node_id: makeId(id), kind: "hug", from: box.height, to: null, ...(tid ? { token_id: { value: tid.value } } : {}) });
    }
    items.push(...stepItems.reverse());
  }

  // Final pass for `no_auto_layout` and `instance` skip reasons using the latest layout boxes.
  {
    const { effective } = contextForStep(workingDoc);
    const hasFinalChecks = orderedIds.some((id) => {
      if (skippedMap.has(id)) return false;
      const { base, ranged } = effective(id);
      return base.kind === "instance" || ((base.kind === "frame" || base.kind === "group") && resolveNodeLayout(workingDoc, ranged, theme).kind === "none");
    });
    if (hasFinalChecks) {
      for (const id of orderedIds) {
        if (skippedMap.has(id)) continue;
        const { base, ranged } = effective(id);
        const ownBox = boxes.get(id);
        if (!ownBox) continue;

        if (base.kind === "instance") {
          const childOverflows = base.children.some((cid) => {
            const child = origById.get(cid.value);
            if (!child) return false;
            const cBound = effective(cid.value).bound;
            if (!cBound.visible) return false;
            const cBox = boxes.get(cid.value);
            return cBox ? reachesOutOfBox(cBox, ownBox) : false;
          });
          if (childOverflows || instanceHasInternalOverflow(workingDoc, ranged, ownBox, rangeId, theme)) {
            recordSkip(id, "instance");
          }
          continue;
        }

        if (base.kind === "frame" || base.kind === "group") {
          const layout = resolveNodeLayout(workingDoc, ranged, theme);
          if (layout.kind === "none") {
            const overflows = base.children.some((cid) => {
              const child = origById.get(cid.value);
              if (!child) return false;
              const cBound = effective(cid.value).bound;
              if (!cBound.visible) return false;
              const cBox = boxes.get(cid.value);
              return cBox ? reachesOutOfBox(cBox, ownBox) : false;
            });
            if (overflows) recordSkip(id, "no_auto_layout");
          }
        }
      }
    }
  }

  const skipped = orderedIds.flatMap((id) => {
    const reason = skippedMap.get(id);
    return reason ? [{ node_id: makeId(id), reason }] : [];
  });

  return { items, skipped };
}

/** The overrides the chosen items make, as operations for one batch. */
export function arrangeOperations(document: Document, range_id: Id | string, items: readonly ArrangeItem[]): Operation[] {
  if (items.length === 0) return [];
  const rangeId = idText(range_id);
  const byId = new Map<string, Node>();
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) byId.set(node.id.value, node);
  }
  const componentsById = new Map(document.components.map((c) => [c.id.value, c]));
  const theme = effectiveArtworkTheme(document);
  const range = makeId(rangeId);
  const operations: Operation[] = [...patchesFor(document, (id) => byId.get(id), rangeId, items, componentsById, theme)].map(([nodeId, set]) => ({
    kind: "SetWidthOverride",
    id: makeId(nodeId),
    range_ids: [{ value: range.value }],
    set,
  }));
  return operations;
}
