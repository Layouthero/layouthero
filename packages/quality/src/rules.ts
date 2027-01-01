// Quality rule checks — M4-01.
// Pure checks over Document: layout overflow, contrast, token validity, dimensions.
import {
  analyzeNodeLayoutDiagnostics,
  validateLayoutInput,
  validateSizingInput,
  missingVariantCombinations,
  projectedRangeId,
  widthOverrideFor,
  textValuesOf,
  nodeForRange,
  boundsInParent,
  centreOf,
  controlRole,
  componentsInUse,
  withShownElements,
  withHiddenCopies,
  placedInParent,
  turnedBounds,
  turnedCorners,
  turnedOverlap,
  percentOfHugSentence,
  percentsOfHug,
  uprightPoint,
  type Document,
  type Id,
  type Node,
  type TurnedBox,
  type UprightRect,
  TOKEN_BINDING_PROPERTIES,
  shownAccessibility,
} from "@layouthero/core";
import {
  contrastRatio,
  layerOpacity,
  resolveNodePaint,
  type Paint,
  resolveNodeTypography,
  withBoundValues,
  explainTokenResolution,
  bundledFace,
  drawnFace,
  projectFaceOfId,
  sampleGradient,
  styleFace,
  textAlignOf,
  type ColorValue,
} from "@layouthero/core";
import { designValues } from "./designSystem";
import { hashCanonicalValue } from "./prototype";
import { DEFAULT_NODE_BATCH, pauseNow, throwIfAborted, type AsyncAuditControls } from "./asyncWork";
import { inactiveLayers } from "./inactiveControls";
import {
  contrastFailSeverity,
  defaultOptions,
  makeEvidence,
  snapshotHashesMatch,
  QUALITY_RULE_VERSION,
  type ContrastEvidence,
  type DesignFinding,
  type LayoutProjection,
  type ManualReviewReason,
  type QualityIssue,
  type QualityOptions,
  type QualityReport,
  type QualityRuleId,
  type QualitySeverity,
  type RuleScopeFilter,
} from "./types";

export type { RuleScopeFilter };

const WHITE: ColorValue = { r: 255, g: 255, b: 255, a: 255 };

function inNodeScope(scope: RuleScopeFilter | undefined, id: string): boolean {
  return scope?.nodeIds === undefined || scope.nodeIds.has(id);
}

function inTokenScope(scope: RuleScopeFilter | undefined, id: string): boolean {
  return scope?.tokenIds === undefined || scope.tokenIds.has(id);
}

function inComponentScope(scope: RuleScopeFilter | undefined, id: string): boolean {
  return scope?.componentIds === undefined || scope.componentIds.has(id);
}

function layoutCodeToRule(code: string): QualityRuleId | null {
  switch (code) {
    case "OVERFLOW_HORIZONTAL": return "OVERFLOW_HORIZONTAL";
    case "OVERFLOW_VERTICAL": return "OVERFLOW_VERTICAL";
    case "OVERFLOW_BOTH": return "OVERFLOW_BOTH";
    case "FILL_IN_HUG_PARENT": return "FILL_IN_HUG_PARENT";
    case "PERCENT_OF_HUG": return "PERCENT_OF_HUG";
    case "INVALID_CONSTRAINT": return "INVALID_CONSTRAINT";
    case "CHILD_MIN_EXCEEDS_CONTAINER": return "CHILD_MIN_EXCEEDS_CONTAINER";
    case "PADDING_EXCEEDS_SIZE": return "PADDING_EXCEEDS_SIZE";
    case "GRID_ORDER_DIFFERS": return "GRID_ORDER_DIFFERS";
    default: return null;
  }
}

function layoutSeverity(code: string): QualitySeverity {
  if (code === "OVERFLOW_BOTH" || code === "INVALID_CONSTRAINT") return "error";
  if (code === "OVERFLOW_HORIZONTAL" || code === "OVERFLOW_VERTICAL") return "warning";
  return "warning";
}

/**
 * The part of a page that decides a node's layout diagnostics: its root frame's subtree and the boxes
 * of it. `analyzeNodeLayoutDiagnostics` indexes what it is given on every call, so giving it the whole
 * page made the check quadratic.
 */
function rootFrames(
  document: Document,
  page: Document["manifest"]["pages"][number],
  byId: ReadonlyMap<string, Node>,
  views: ReadonlyArray<LayoutProjection | null>,
) {
  const rootIds = new Map<string, string>();
  const rootId = (node: Node): string => {
    let current = node;
    const path: string[] = [];
    const seen = new Set<string>();
    while (current.parent_id && !rootIds.has(current.id.value) && !seen.has(current.id.value)) {
      seen.add(current.id.value);
      path.push(current.id.value);
      const parent = byId.get(current.parent_id.value);
      if (!parent) break;
      current = parent;
    }
    const root = rootIds.get(current.id.value) ?? current.id.value;
    for (const id of path) rootIds.set(id, root);
    return root;
  };
  const members = new Map<string, Node[]>();
  for (const node of page.nodes) {
    const root = rootId(node);
    const list = members.get(root);
    if (list) list.push(node);
    else members.set(root, [node]);
  }
  const indexes = views.map((view) => (view ? boxIndex(view) : null));
  const frames = new Map<string, { document: Document; boxes: (view: LayoutProjection) => LayoutBox[] }>();
  return (node: Node) => {
    const root = rootId(node);
    let frame = frames.get(root);
    if (!frame) {
      const nodes = members.get(root)!;
      const boxes = indexes.map((index) =>
        index ? nodes.flatMap((item) => index.get(item.id.value) ?? []) : [],
      );
      frame = {
        document: { ...document, manifest: { ...document.manifest, pages: [{ ...page, nodes }] } },
        boxes: (view) => boxes[views.indexOf(view)]!,
      };
      frames.set(root, frame);
    }
    return frame;
  };
}

type LayoutBox = LayoutProjection["boxes"][number];
type BoxIndex = ReadonlyMap<string, LayoutBox> | undefined;

/** Boxes of one preview width by layer id; the first entry of an id wins, as `find` did. */
function boxIndex(view: LayoutProjection): Map<string, LayoutBox> {
  const index = new Map<string, LayoutBox>();
  for (const box of view.boxes) if (!index.has(box.id)) index.set(box.id, box);
  return index;
}

/** The layers as they are shown: with the record a copy is shown with, and hidden where its main layer is. */
const judgedLayers = (stored: Document): Document => withHiddenCopies(withShownElements(stored, componentsInUse(stored)));

function* checkLayoutOverflowSteps(
  stored: Document,
  evidence: { revision: number; snapshotHash: string },
  issues: QualityIssue[],
  scope?: RuleScopeFilter,
  projections?: readonly LayoutProjection[],
  nodeBatch = Infinity,
): Generator<void> {
  const document = judgedLayers(stored);
  const views: Array<LayoutProjection | null> = projections && projections.length > 0 ? [...projections] : [null];
  for (const page of document.manifest.pages) {
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    const rootFrame = rootFrames(document, page, byId, views);
    let processed = 0;
    for (const node of page.nodes) {
      if ((processed += 1) % nodeBatch === 0) yield;
      if (!inNodeScope(scope, node.id.value)) continue;
      const parentId = node.parent_id;
      if (!parentId) continue;
      const parent = byId.get(parentId.value);
      // A parent without a layout decides nothing about a child, except what a percent of it is.
      if (!parent || (parent.layout.kind === "none" && !node.size_rel)) continue;
      const frame = rootFrame(node);
      // One issue per node and code; the message names every preview width that triggers it.
      const byCode = new Map<string, { message: string; widths: number[] }>();
      for (const view of views) {
        const diags = analyzeNodeLayoutDiagnostics(
          frame.document,
          page.id.value,
          node.id.value,
          view ? frame.boxes(view) : null,
        );
        for (const d of diags) {
          if (parent.layout.kind === "none" && d.code !== "PERCENT_OF_HUG") continue;
          const hit = byCode.get(d.code);
          if (hit) {
            if (view) hit.widths.push(view.width);
          } else {
            byCode.set(d.code, { message: d.message, widths: view ? [view.width] : [] });
          }
        }
      }
      for (const [code, { message, widths }] of byCode) {
        const ruleId = layoutCodeToRule(code);
        if (!ruleId) continue;
        issues.push({
          ruleId,
          severity: layoutSeverity(code),
          nodeId: node.id,
          message: widths.length > 0 ? `${message} (${widths.join(", ")} px)` : message,
          evidence,
        });
      }
    }
    // A grid that stands alone has no parent to be judged through, so its own order is checked here.
    // `analyzeNodeLayoutDiagnostics` only says so when a placed layer is seen out of order.
    for (const node of page.nodes) {
      if (node.parent_id || node.layout.kind !== "grid" || !inNodeScope(scope, node.id.value)) continue;
      const frame = rootFrame(node);
      for (const view of views) {
        const diag = analyzeNodeLayoutDiagnostics(frame.document, page.id.value, node.id.value, view ? frame.boxes(view) : null)
          .find((item) => item.code === "GRID_ORDER_DIFFERS");
        if (diag) {
          issues.push({
            ruleId: "GRID_ORDER_DIFFERS",
            severity: layoutSeverity(diag.code),
            nodeId: node.id,
            message: view ? `${diag.message} (${view.width} px)` : diag.message,
            evidence,
          });
          break;
        }
      }
    }
    yield;
  }
  // Percent-of-hug inside a component definition: the export expands every instance, so the
  // finding would repeat per copy. Say it once per component, with a count, naming no private layer.
  for (const component of document.components ?? []) {
    if (!component.root_node_id || !component.nodes) continue;
    if (!inComponentScope(scope, component.id.value)) continue;
    const byId = new Map(component.nodes.map((item) => [item.id.value, item]));
    let first: string | null = null;
    let count = 0;
    for (const item of component.nodes) {
      if (!item.parent_id) continue;
      const parent = byId.get(item.parent_id.value);
      if (!parent) continue;
      let main = parent;
      while (main.parent_id) main = byId.get(main.parent_id.value) ?? main;
      const hits = percentsOfHug(item, parent, main);
      if (hits.length > 0) {
        count += 1;
        first ??= percentOfHugSentence(hits[0]!);
      }
    }
    if (first) {
      issues.push({
        ruleId: "PERCENT_OF_HUG",
        severity: "warning",
        // No `nodeId`: the layer stands on no page, so there is no place on the canvas to show.
        message: `Component "${component.name}" (layers: ${count}): ${first}`,
        evidence,
      });
    }
  }
  yield;
}

export function checkLayoutOverflow(
  document: Document,
  evidence: { revision: number; snapshotHash: string },
  scope?: RuleScopeFilter,
  projections?: readonly LayoutProjection[]
): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const _step of checkLayoutOverflowSteps(document, evidence, issues, scope, projections)) {}
  return issues;
}

// D18: contrast is judged where the user can see it. Text is compared with the colour actually
// painted under it (alpha-composited, painter's order) using the WCAG AA thresholds; filled shapes
// are only judged when the model says they carry meaning (button/link role). Decorative fills
// are never flagged, nor is a variant drawn for a control that cannot be used. Finding code stays CONTRAST_LOW.
const LARGE_TEXT_MIN_RATIO = 3;
const NON_TEXT_MIN_RATIO = 3;
const LARGE_TEXT_PX = 24; // 18pt
const LARGE_BOLD_TEXT_PX = 18.66; // 14pt bold
const BOLD_WEIGHT = 700;

interface PaintedBox {
  node: Node;
  /** Page-space box from authored geometry. null inside auto-layout (computed boxes are not stored). */
  rect: TurnedBox | null;
  ancestors: Set<string>;
  hidden: boolean;
  /** How opaque the layer shows: its own opacity times that of the layers around it. */
  opacity: number;
}

function paintOrder(page: Document["manifest"]["pages"][number]): PaintedBox[] {
  const byId = new Map(page.nodes.map((n) => [n.id.value, n]));
  const out: PaintedBox[] = [];
  const seen = new Set<string>();
  const walk = (
    node: Node,
    parent: TurnedBox | null,
    ancestors: string[],
    hidden: boolean,
    around: number,
  ) => {
    if (seen.has(node.id.value)) return;
    seen.add(node.id.value);
    const g = node.geometry;
    const rect = parent ? placedInParent(g, parent) : null;
    const isHidden = hidden || !node.visible;
    const opacity = around * layerOpacity(node);
    out.push({ node, rect, ancestors: new Set(ancestors), hidden: isHidden, opacity });
    // Children of an auto-layout parent have no stored box; children of a free frame do.
    const childParent = node.layout.kind === "none" ? rect : null;
    for (const childId of node.children) {
      const child = byId.get(childId.value);
      if (child) walk(child, childParent, [...ancestors, node.id.value], isHidden, opacity);
    }
  };
  for (const rootId of page.ordered_root_ids) {
    const root = byId.get(rootId.value);
    if (root) walk(root, { x: 0, y: 0, width: 0, height: 0 }, [], false, 1);
  }
  return out;
}

type PaintLayer = ColorValue | "image";

function isUniformGradient(stops: ReadonlyArray<{ color: ColorValue }>): boolean {
  const first = stops[0]?.color;
  return !first || stops.every((s) => s.color.r === first.r && s.color.g === first.g && s.color.b === first.b && s.color.a === first.a);
}

interface LayerResult {
  layers: PaintLayer[];
  /** A gradient whose colour depends on where the text sits was sampled. */
  positional: boolean;
  /** A positional gradient exists but there is no box to sample it at. */
  unlocatable: boolean;
  /** Stable description of what was painted, for the manual-review fingerprint. */
  trace: unknown[];
}

/** Colour a node lays down, or "image" when it paints something we cannot sample. */
function paintedLayers(
  document: Document,
  node: Node,
  rect: PaintedBox["rect"],
  at: { x: number; y: number } | null,
): LayerResult {
  const layers: PaintLayer[] = [];
  const trace: unknown[] = [];
  let positional = false;
  let unlocatable = false;
  const base = resolveNodePaint(document, node, "light");
  if (base.kind === "solid") {
    layers.push({ r: base.r, g: base.g, b: base.b, a: base.a });
    trace.push(["paint", base.r, base.g, base.b, base.a]);
  }
  if (node.kind === "image" || node.asset_ref) {
    layers.push("image");
    trace.push(["image", node.asset_ref]);
  }
  for (const fill of node.surface?.fills ?? []) {
    if (!fill.visible || fill.opacity <= 0) continue;
    if (fill.paint.kind === "solid") {
      layers.push({ ...fill.paint.color, a: Math.round(fill.paint.color.a * fill.opacity) });
      trace.push(["fill", fill.paint.color, fill.opacity]);
    } else if (fill.paint.kind === "gradient") {
      trace.push(["gradient", fill.paint.gradient, fill.opacity]);
      if (!isUniformGradient(fill.paint.gradient.stops)) positional = true;
      if (positional && !(rect && at)) unlocatable = true;
      const own = rect && at ? uprightPoint(rect, at.x, at.y) : null;
      const u = rect && own && rect.width > 0 ? (own.x - rect.x) / rect.width : 0.5;
      const v = rect && own && rect.height > 0 ? (own.y - rect.y) / rect.height : 0.5;
      const c = sampleGradient(fill.paint.gradient, Math.min(1, Math.max(0, u)), Math.min(1, Math.max(0, v)));
      layers.push({ ...c, a: Math.round(c.a * fill.opacity) });
    } else {
      layers.push("image");
      trace.push(["image-fill", fill.paint.kind, (fill.paint as { asset_ref?: string }).asset_ref ?? null, fill.opacity]);
    }
  }
  return { layers, positional, unlocatable, trace };
}

function compositeOver(top: ColorValue, below: ColorValue): ColorValue {
  const a = top.a / 255;
  const mix = (t: number, b: number) => Math.round(t * a + b * (1 - a));
  return { r: mix(top.r, below.r), g: mix(top.g, below.g), b: mix(top.b, below.b), a: 255 };
}

type Backdrop =
  | { kind: "color"; color: ColorValue; positional: boolean; trace: unknown[] }
  | { kind: "manual"; reason: ManualReviewReason; trace: unknown[] };

/**
 * The opaque colour painted under `target`: ancestors that contain it plus earlier layers whose box
 * overlaps it, composited bottom-up over a white page, sampled at `at`. An image underneath, or a
 * position-dependent gradient with no box to sample, is "manual": not decidable from the model.
 */
function backdropOf(
  document: Document,
  boxes: PaintedBox[],
  index: number,
  at: { x: number; y: number } | null,
): Backdrop {
  const target = boxes[index]!;
  let acc: ColorValue = { ...WHITE };
  let positional = false;
  const trace: unknown[] = [];
  let manual: ManualReviewReason | null = null;
  for (let i = 0; i < index; i += 1) {
    const below = boxes[i]!;
    // Text paint is glyph ink, not a box behind other content.
    if (below.hidden || below.node.kind === "text") continue;
    const contains = target.ancestors.has(below.node.id.value);
    if (!contains) {
      if (!target.rect || !below.rect || !turnedOverlap(target.rect, below.rect)) continue;
    }
    const result = paintedLayers(document, below.node, below.rect, at);
    trace.push([below.node.id.value, result.trace]);
    // A faded layer shows as one picture with what is in it: only a person can judge the colours.
    if (below.opacity < 1 && result.layers.length > 0) {
      manual ??= "layer_opacity";
      trace.push(["opacity", below.opacity]);
    }
    positional ||= result.positional;
    for (const layer of result.layers) {
      if (layer === "image") manual ??= "image_background";
      else acc = compositeOver(layer, acc);
    }
    if (result.unlocatable) manual ??= "gradient_background";
  }
  if (manual) return { kind: "manual", reason: manual, trace };
  return { kind: "color", color: acc, positional, trace };
}

/** Whether an excluded layer shows under `target`: a judgment of its contrast would tell how light that layer is. */
function overExcluded(boxes: PaintedBox[], index: number, excluded: ReadonlySet<string> | undefined): boolean {
  if (!excluded || excluded.size === 0) return false;
  const target = boxes[index]!;
  return boxes.slice(0, index).some((below) =>
    !below.hidden && below.node.kind !== "text" && excluded.has(below.node.id.value) &&
    (target.ancestors.has(below.node.id.value) || (target.rect !== null && below.rect !== null && turnedOverlap(target.rect, below.rect))));
}

/** Colors of a gradient between two neighbouring stops that are looked at. */
const GRADIENT_STEPS = 16;

/** Every color a gradient passes through, its stops and what lies between them. */
function gradientColors(stops: ReadonlyArray<{ offset: number; color: ColorValue }>): ColorValue[] {
  const ordered = [...stops].sort((a, b) => a.offset - b.offset);
  return ordered.flatMap(({ color }, index) => {
    const next = ordered[index + 1]?.color;
    if (!next) return [color];
    return Array.from({ length: GRADIENT_STEPS }, (_, step) => {
      const mix = (a: number, b: number) => Math.round(a + ((b - a) * step) / GRADIENT_STEPS);
      return { r: mix(color.r, next.r), g: mix(color.g, next.g), b: mix(color.b, next.b), a: mix(color.a, next.a) };
    });
  });
}

/**
 * The colors the letters of a painted text show (`paint.on-content.1`): the color of the text under
 * its fills. "manual" when they cannot be listed from the model (a picture, a blend, a see-through
 * paint over nothing, an outline); null when the text is not painted.
 */
function letterColors(node: Node, paint: Paint): ColorValue[] | "manual" | null {
  const surface = node.kind === "text" ? node.surface : null;
  if (surface?.on_content !== true) return null;
  if ((surface.strokes ?? []).some((stroke) => stroke.visible && stroke.thickness > 0)) return "manual";
  const fills = (surface.fills ?? []).filter((fill) => fill.visible && fill.opacity > 0);
  if (fills.length === 0) return null;
  let colors: ColorValue[] = paint.kind === "solid" && paint.a > 0 ? [{ r: paint.r, g: paint.g, b: paint.b, a: paint.a }] : [];
  for (const fill of fills) {
    if (fill.blend !== "normal" || fill.paint.kind === "image") return "manual";
    const own = fill.paint.kind === "solid" ? [fill.paint.color] : gradientColors(fill.paint.gradient.stops);
    const laid = own.map((color) => ({ ...color, a: Math.round(color.a * fill.opacity) }));
    if (laid.every((color) => color.a === 255)) {
      colors = laid;
      continue;
    }
    if (colors.length === 0 || colors.some((color) => color.a < 255)) return "manual";
    const mixed = laid.flatMap((top) => colors.map((below) => compositeOver(top, below)));
    colors = [...new Map(mixed.map((color) => [hex(color), color])).values()];
  }
  return colors;
}

/** Sample points across a text box: the centre first, then the four corners. */
function samplePoints(rect: NonNullable<PaintedBox["rect"]>): Array<{ x: number; y: number }> {
  const [topLeft, topRight, bottomRight, bottomLeft] = turnedCorners(rect);
  return [centreOf(rect), topLeft!, topRight!, bottomLeft!, bottomRight!];
}

/** Result of judging one text node: decided (ratio against the worst background) or manual review. */
export type TextContrastVerdict =
  | { status: "pass" | "fail"; ratio: number; min: number; large: boolean; foreground: ColorValue; backgrounds: ColorValue[] }
  | { status: "manual"; reason: ManualReviewReason; fingerprint: string; foreground: ColorValue };

function judgeText(
  document: Document,
  boxes: PaintedBox[],
  index: number,
  normalMin: number,
): TextContrastVerdict | null {
  const box = boxes[index]!;
  const { node } = box;
  const paint = resolveNodePaint(document, node, "light");
  const letters = letterColors(node, paint);
  if (letters === null && paint.kind !== "solid") return null;
  const own: ColorValue = paint.kind === "solid" ? { r: paint.r, g: paint.g, b: paint.b, a: paint.a } : { r: 0, g: 0, b: 0, a: 0 };
  const colors = Array.isArray(letters) ? letters : [own];
  let foreground = colors[0]!;
  const large = isLargeText(document, node);
  const min = large ? Math.min(normalMin, LARGE_TEXT_MIN_RATIO) : normalMin;
  const points = box.rect ? samplePoints(box.rect) : [null];
  const first = backdropOf(document, boxes, index, points[0] ?? null);
  const fingerprintOf = (trace: unknown[]) =>
    hashCanonicalValue({ text: own, large, trace, ...(letters === null ? {} : { fills: node.surface?.fills ?? [], strokes: node.surface?.strokes ?? [] }) });
  if (box.opacity < 1) {
    return { status: "manual", reason: "layer_opacity", fingerprint: fingerprintOf([...first.trace, ["opacity", box.opacity]]), foreground };
  }
  if (first.kind === "manual") {
    return { status: "manual", reason: first.reason, fingerprint: fingerprintOf(first.trace), foreground };
  }
  if (letters === "manual") {
    return { status: "manual", reason: "painted_text", fingerprint: fingerprintOf(first.trace), foreground };
  }
  const backgrounds: ColorValue[] = [first.color];
  if (first.positional) {
    for (const point of points.slice(1)) {
      const next = backdropOf(document, boxes, index, point);
      if (next.kind === "manual") {
        return { status: "manual", reason: next.reason, fingerprint: fingerprintOf(next.trace), foreground };
      }
      backgrounds.push(next.color);
    }
  }
  // A painted text is judged by its worst color.
  const ratios = backgrounds.map((bg) => {
    const worst = colors.reduce((a, b) => (contrastRatio(b, bg) < contrastRatio(a, bg) ? b : a));
    return { worst, ratio: contrastRatio(worst, bg) };
  });
  const failing = ratios.filter((r) => r.ratio < min).length;
  if (failing > 0 && failing < ratios.length) {
    // The gradient crosses the threshold under this text: only a person can say if it reads.
    return { status: "manual", reason: "gradient_background", fingerprint: fingerprintOf(first.trace), foreground };
  }
  const lowest = ratios.reduce((a, b) => (b.ratio < a.ratio ? b : a));
  const ratio = lowest.ratio;
  foreground = lowest.worst;
  return { status: failing > 0 ? "fail" : "pass", ratio, min, large, foreground, backgrounds };
}

const TEXT_REVIEW_MESSAGES: Record<ManualReviewReason, string> = {
  image_background: "Text sits over an image: contrast cannot be computed. Manual review required.",
  gradient_background: "Text sits over a gradient whose color under the text cannot be decided exactly. Manual review required.",
  layer_opacity: "Text or what is behind it is see-through: judge its contrast by eye. Manual review required.",
  painted_text: "The text is painted with a picture, a see-through paint or an outline: judge its contrast by eye. Manual review required.",
};

/** Public: judge one text node of a document (used by the auto-fix to know what a fix must beat). */
export function evaluateTextContrast(
  stored: Document,
  nodeId: string,
  minRatio = defaultOptions().contrastMinRatio,
): TextContrastVerdict | null {
  const document = judgedLayers(stored);
  for (const page of document.manifest.pages) {
    const boxes = paintOrder(page);
    const index = boxes.findIndex((b) => b.node.id.value === nodeId);
    if (index >= 0) {
      const box = boxes[index]!;
      if (box.hidden || box.node.kind !== "text" || inactiveLayers(document).has(nodeId)) return null;
      return judgeText(document, boxes, index, minRatio);
    }
  }
  return null;
}

function hasTextDescendant(boxes: PaintedBox[], id: string): boolean {
  return boxes.some((b) => b.node.kind === "text" && b.ancestors.has(id) && !b.hidden);
}

function isLargeText(document: Document, node: Node): boolean {
  const own = typeof node.text?.font_size === "number" ? node.text.font_size : null;
  if (own === null) return false;
  // Large only if it is large at every width: the smallest size a width range gives counts too.
  const size = Math.min(own, ...(node.width_overrides ?? []).flatMap((entry) => textValuesOf(entry.set.text)?.font_size ?? []));
  const weight = drawnFace(node.text, resolveNodeTypography(document, node, "light"), document.fonts)?.weight ?? 400;
  return size >= LARGE_TEXT_PX || (size >= LARGE_BOLD_TEXT_PX && weight >= BOLD_WEIGHT);
}

const hex = (c: ColorValue): string => `#${[c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** The measured pair: the worst of the sampled backgrounds, with a translucent foreground composited on it. */
function contrastEvidence(foreground: ColorValue, backgrounds: ColorValue[], threshold: number): ContrastEvidence {
  const worst = backgrounds.reduce((a, b) => (contrastRatio(foreground, b) < contrastRatio(foreground, a) ? b : a));
  return {
    foreground: hex(compositeOver(foreground, worst)),
    background: hex(worst),
    ratio: Math.round(contrastRatio(foreground, worst) * 100) / 100,
    threshold,
  };
}

function* checkContrastSteps(
  stored: Document,
  options: Pick<Required<QualityOptions>, "contrastMinRatio" | "maxContrastFailures"> & Pick<QualityOptions, "excluded">,
  evidence: { revision: number; snapshotHash: string },
  issues: QualityIssue[],
  scope?: RuleScopeFilter,
  nodeBatch = Infinity,
): Generator<void> {
  const document = judgedLayers(stored);
  const normalMin = options.contrastMinRatio;
  const inactive = inactiveLayers(document);
  for (const page of document.manifest.pages) {
    const boxes = paintOrder(page);
    for (let index = 0; index < boxes.length; index += 1) {
      if (index > 0 && index % nodeBatch === 0) yield;
      const box = boxes[index]!;
      const { node } = box;
      if (box.hidden || inactive.has(node.id.value) || !inNodeScope(scope, node.id.value)) continue;
      const paint = resolveNodePaint(document, node, "light");
      if (node.kind === "text") {
        if (overExcluded(boxes, index, options.excluded)) continue;
        const verdict = judgeText(document, boxes, index, normalMin);
        if (!verdict) continue;
        if (verdict.status === "manual") {
          issues.push({
            ruleId: "CONTRAST_MANUAL_REVIEW",
            severity: "info",
            nodeId: node.id,
            message: TEXT_REVIEW_MESSAGES[verdict.reason],
            manualReview: { reason: verdict.reason, fingerprint: verdict.fingerprint },
            evidence,
          });
          continue;
        }
        if (verdict.status === "fail") {
          issues.push({
            ruleId: "CONTRAST_LOW",
            severity: contrastFailSeverity(verdict.ratio, verdict.min),
            nodeId: node.id,
            message: `Text contrast ratio ${verdict.ratio.toFixed(2)} against its background is below minimum ${verdict.min} (WCAG AA${verdict.large ? ", large text" : ""}).`,
            contrast: contrastEvidence(verdict.foreground, verdict.backgrounds, verdict.min),
            evidence,
          });
        }
        continue;
      }

      if (paint.kind !== "solid") continue;
      // Non-text: only a control the model marks as button/link whose fill alone identifies it
      // (no label, no stroke) must stand out from what is behind it.
      if (!isControl(node)) continue;
      if (hasTextDescendant(boxes, node.id.value)) continue;
      if ((node.surface?.strokes ?? []).some((stroke) => stroke.visible)) continue;
      if (overExcluded(boxes, index, options.excluded)) continue;
      const centre = box.rect ? { x: box.rect.x + box.rect.width / 2, y: box.rect.y + box.rect.height / 2 } : null;
      const backdrop = backdropOf(document, boxes, index, centre);
      if (box.opacity < 1 || backdrop.kind === "manual") {
        const reason = box.opacity < 1 || backdrop.kind !== "manual" ? "layer_opacity" : backdrop.reason;
        const trace = box.opacity < 1 ? [...backdrop.trace, ["opacity", box.opacity]] : backdrop.trace;
        issues.push({
          ruleId: "CONTRAST_MANUAL_REVIEW",
          severity: "info",
          nodeId: node.id,
          message:
            reason === "layer_opacity"
              ? "Control or what is behind it is see-through: judge its contrast by eye. Manual review required."
              : "Control sits over an image or gradient: contrast cannot be computed. Manual review required.",
          manualReview: { reason, fingerprint: hashCanonicalValue({ control: paint, trace }) },
          evidence,
        });
        continue;
      }
      const ratio = contrastRatio({ r: paint.r, g: paint.g, b: paint.b, a: paint.a }, backdrop.color);
      if (ratio < NON_TEXT_MIN_RATIO) {
        issues.push({
          ruleId: "CONTRAST_LOW",
          severity: "warning",
          nodeId: node.id,
          message: `Control contrast ratio ${ratio.toFixed(2)} against its background is below minimum ${NON_TEXT_MIN_RATIO} (WCAG 1.4.11).`,
          contrast: contrastEvidence({ r: paint.r, g: paint.g, b: paint.b, a: paint.a }, [backdrop.color], NON_TEXT_MIN_RATIO),
          evidence,
        });
      }
    }
    yield;
  }
}

export function checkContrast(
  document: Document,
  options: Pick<Required<QualityOptions>, "contrastMinRatio" | "maxContrastFailures"> & Pick<QualityOptions, "excluded">,
  evidence: { revision: number; snapshotHash: string },
  scope?: RuleScopeFilter
): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const _step of checkContrastSteps(document, options, evidence, issues, scope)) {}
  return issues;
}

function findAliasCycle(
  tokens: Array<{ id: Id; alias: Id | null }>,
  startId: Id,
): boolean {
  const visited = new Set<string>();
  let current: Id | null = startId;
  while (current !== null) {
    const id: Id = current;
    if (visited.has(id.value)) return true;
    visited.add(id.value);
    const t = tokens.find((tk) => tk.id.value === id.value);
    current = t ? t.alias : null;
  }
  return false;
}

export function checkTokenValidity(
  document: Document,
  evidence: { revision: number; snapshotHash: string },
  scope?: RuleScopeFilter
): QualityIssue[] {
  const issues: QualityIssue[] = [];
  const byId = new Map(document.tokens.map((t) => [t.id.value, t]));

  for (const token of document.tokens) {
    if (!inTokenScope(scope, token.id.value)) continue;
    if (token.alias) {
      if (findAliasCycle(document.tokens, token.id)) {
        issues.push({
          ruleId: "TOKEN_ALIAS_CYCLE",
          severity: "error",
          tokenId: token.id,
          message: `Token alias cycle detected starting at ${token.id.value}.`,
          evidence,
        });
      }
      if (!byId.has(token.alias.value)) {
        issues.push({
          ruleId: "TOKEN_UNKNOWN_ALIAS",
          severity: "error",
          tokenId: token.id,
          message: `Token references unknown alias ${token.alias.value}.`,
          evidence,
        });
      }
    }
  }

  return issues;
}

function* checkDimensionsSteps(
  document: Document,
  evidence: { revision: number; snapshotHash: string },
  issues: QualityIssue[],
  scope?: RuleScopeFilter,
  nodeBatch = Infinity,
): Generator<void> {
  for (const page of document.manifest.pages) {
    let processed = 0;
    for (const node of page.nodes) {
      if ((processed += 1) % nodeBatch === 0) yield;
      if (!inNodeScope(scope, node.id.value)) continue;
      const g = node.geometry;
      const checks: Array<[string, number]> = [
        ["x", g.x], ["y", g.y], ["width", g.width], ["height", g.height], ["rotation", g.rotation],
      ];
      for (const [field, value] of checks) {
        if (!Number.isFinite(value) || Math.abs(value) > 1_000_000_000) {
          issues.push({
            ruleId: "COORDINATE_OUT_OF_BOUNDS",
            severity: "error",
            nodeId: node.id,
            message: `${field} ${value} is out of bounds for node ${node.id.value}.`,
            evidence,
          });
        }
      }
      if (node.min[0] > node.max[0] || node.min[1] > node.max[1]) {
        issues.push({
          ruleId: "WIDTH_INVALID",
          severity: "error",
          nodeId: node.id,
          message: `min exceeds max for node ${node.id.value}.`,
          evidence,
        });
      }
      const gErr = validateLayoutInput(node.layout);
      if (gErr) {
        issues.push({
          ruleId: "WIDTH_INVALID",
          severity: "warning",
          nodeId: node.id,
          message: gErr,
          evidence,
        });
      }
      const sErr = validateSizingInput({ size_mode: node.size_mode, min: node.min, max: node.max }, node);
      if (sErr) {
        issues.push({
          ruleId: "WIDTH_INVALID",
          severity: "warning",
          nodeId: node.id,
          message: sErr,
          evidence,
        });
      }
    }
    yield;
  }
}

export function checkDimensions(
  document: Document,
  evidence: { revision: number; snapshotHash: string },
  scope?: RuleScopeFilter
): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const _step of checkDimensionsSteps(document, evidence, issues, scope)) {}
  return issues;
}

function parentHasLayout(parent: Node | undefined): boolean {
  return Boolean(parent && parent.layout.kind !== "none");
}

export function checkUnresolvedBindings(
  document: Document,
  evidence: { revision: number; snapshotHash: string },
  scope?: RuleScopeFilter
): QualityIssue[] {
  const issues: QualityIssue[] = [];
  const tokenIds = new Set(document.tokens.map((t) => t.id.value));
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (!inNodeScope(scope, node.id.value)) continue;
      for (const property of TOKEN_BINDING_PROPERTIES) {
        const bound = node.token_bindings?.[property];
        if (bound && !tokenIds.has(bound.value)) {
          issues.push({
            ruleId: "TOKEN_UNRESOLVED",
            severity: "error",
            nodeId: node.id,
            tokenId: bound,
            message: `Token binding ${property} references unresolved token ${bound.value}.`,
            fix: { description: `Bind ${property} to an existing token or remove binding on ${node.id.value}.`, safe: true, kind: "manual" },
            evidence,
          });
        }
      }
    }
  }
  return issues;
}

const THEMES = ["light", "dark"] as const;

/** The token ids a layer draws with: its bindings, an instance's overridden ones and its baseline grid. */
function boundTokenIds(node: Node): Id[] {
  const ids: Id[] = [];
  for (const property of TOKEN_BINDING_PROPERTIES) {
    const local = (node.overrides[`token_bindings.${property}`] as { token_id?: unknown } | undefined)?.token_id;
    const bound = typeof local === "string" ? { value: local } : node.token_bindings?.[property];
    if (bound) ids.push(bound);
  }
  if (node.baseline_grid?.typography_token_id) ids.push(node.baseline_grid.typography_token_id);
  return ids;
}

/**
 * A token must resolve in both themes, whichever one the artwork shows. A finding is filed on the
 * token where the chain breaks and names every layer that reaches it, directly or through aliases.
 */
export function checkThemeTokens(
  document: Document,
  evidence: { revision: number; snapshotHash: string },
  scope?: RuleScopeFilter
): QualityIssue[] {
  const known = new Map(document.tokens.map((t) => [t.id.value, t]));
  const nodes = [
    ...document.manifest.pages.flatMap((page) => page.nodes.map((node) => ({ node, onPage: true }))),
    ...document.components.flatMap((component) => (component.nodes ?? []).map((node) => ({ node, onPage: false }))),
  ];
  const issues: QualityIssue[] = [];
  for (const theme of THEMES) {
    const broken = new Map<string, { nodes: Map<string, Id>; inMasters: number }>();
    const roots = new Map<string, string | null>();
    const rootOf = (tokenId: Id): string | null => {
      let root = roots.get(tokenId.value);
      if (root === undefined) {
        const report = explainTokenResolution(document.tokens, tokenId, theme);
        root = report.ok ? null : (report.trail.at(-1) ?? tokenId).value;
        roots.set(tokenId.value, root);
      }
      return root;
    };
    const entry = (root: string) => {
      let hit = broken.get(root);
      if (!hit) broken.set(root, (hit = { nodes: new Map(), inMasters: 0 }));
      return hit;
    };
    for (const { node, onPage } of nodes) {
      for (const tokenId of boundTokenIds(node)) {
        if (!known.has(tokenId.value) || !inNodeScope(scope, node.id.value)) continue;
        const root = rootOf(tokenId);
        if (root === null) continue;
        if (onPage) entry(root).nodes.set(node.id.value, node.id);
        else entry(root).inMasters += 1;
      }
    }
    for (const token of document.tokens) {
      if (!inTokenScope(scope, token.id.value)) continue;
      const root = rootOf(token.id);
      if (root !== null) entry(root);
    }
    for (const [root, uses] of broken) {
      const name = known.get(root)?.name ?? root;
      const used = uses.nodes.size + uses.inMasters;
      issues.push({
        ruleId: "TOKEN_UNRESOLVED",
        severity: used > 0 ? "error" : "warning",
        tokenId: { value: root },
        ...(uses.nodes.size > 0 ? { nodeIds: [...uses.nodes.values()] } : {}),
        message:
          `Token "${name}" has no value in the ${theme} theme; used by ${uses.nodes.size} layer(s)` +
          `${uses.inMasters > 0 ? ` and ${uses.inMasters} component master layer(s)` : ""}.`,
        fix: { description: `Give "${name}" a ${theme} value or alias.`, safe: true, kind: "manual" },
        evidence,
      });
    }
  }
  return issues;
}

/** A face the engine does not ship is drawn with a substitute. */
export function checkFonts(
  document: Document,
  evidence: { revision: number; snapshotHash: string },
  scope?: RuleScopeFilter
): QualityIssue[] {
  const missing = new Map<string, { nodes: Map<string, Id>; themes: Set<string> }>();
  const add = (font: string, node: Node, theme: string) => {
    let hit = missing.get(font);
    if (!hit) missing.set(font, (hit = { nodes: new Map(), themes: new Set() }));
    hit.nodes.set(node.id.value, node.id);
    hit.themes.add(theme);
  };
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (!node.text || !inNodeScope(scope, node.id.value)) continue;
      for (const theme of THEMES) {
        if (!bundledFace(node.text.font_id) && !projectFaceOfId(document.fonts, node.text.font_id)) add(node.text.font_id, node, theme);
        const style = resolveNodeTypography(document, node, theme);
        if (style?.font_family.trim() && !styleFace(style, document.fonts)) add(style.font_family.trim(), node, theme);
      }
    }
  }
  return [...missing].map(([font, hit]) => ({
    ruleId: "MISSING_FONT",
    severity: "warning",
    nodeIds: [...hit.nodes.values()],
    message:
      `Font "${font}" is not available (${[...hit.themes].join(" and ")} theme); ` +
      "a substitute is drawn and the text may wrap differently.",
    fix: { description: "Choose an available font.", safe: true, kind: "manual" },
    evidence,
  }));
}

/**
 * Values written by hand where the file has a variable of that kind: one info finding per value, with its
 * places. A finding is accepted while a stored review names its first page place with the fingerprint of
 * the places as they stand now, as a manual-review mark counts while its fingerprint stands.
 */
export function checkDesignValues(
  document: Document,
  evidence: { revision: number; snapshotHash: string },
  options: Pick<QualityOptions, "excluded"> = {},
  scope?: RuleScopeFilter
): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const entry of designValues(document, { excluded: options.excluded }).values) {
    // A place no variable reaches (a border, a shadow, a non-uniform padding) is not a finding: the audit
    // must not ask for what cannot be done. `designValues` keeps those places for the window that shows them.
    const places = entry.places.filter((place) => place.left !== "no_binding");
    if (places.length === 0) continue;
    // A finding is never cut: with a scope it is returned whole when any of its places is in the scope.
    if (scope?.nodeIds !== undefined && !places.some((place) => inNodeScope(scope, place.nodeId))) continue;
    const design: DesignFinding = {
      key: entry.key,
      kind: entry.kind,
      label: entry.label,
      places,
      matches: entry.matches,
      accepted: false,
    };
    // The fingerprint names what a judgement depends on and nothing a rename changes: the value, its places
    // by holder, layer and property, and which variables hold it and where they differ.
    const fingerprint = hashCanonicalValue({
      key: entry.key,
      places: places
        .map((place) => [place.where, place.holderId, place.nodeId, place.property])
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      matches: entry.matches.map((match) => [match.id, match.differsIn ?? null]),
    });
    const anchor = places.find((place) => place.where === "layer") ?? places[0]!;
    // The rule carries the value's key, so two values on the same first layer keep separate marks. A key too
    // long for the operation (512 characters) leaves the finding without a mark to take.
    const rule: `VALUE_NOT_LINKED ${string}` = `VALUE_NOT_LINKED ${entry.key}`;
    if (anchor.where === "layer" && rule.length <= 512) {
      design.review = { rule, node_id: { value: anchor.nodeId }, fingerprint };
      design.accepted = (document.quality_reviews ?? []).some(
        (review) => review.rule === rule && review.node_id.value === anchor.nodeId && review.fingerprint === fingerprint,
      );
    }
    const nodeIds: Id[] = [];
    const seenNodeIds = new Set<string>();
    for (const place of places) if (!seenNodeIds.has(place.nodeId)) { seenNodeIds.add(place.nodeId); nodeIds.push({ value: place.nodeId }); }
    issues.push({
      ruleId: "VALUE_NOT_LINKED",
      severity: "info",
      nodeIds,
      message: `Value ${entry.label} (${entry.key}) is written by hand in ${places.length} place${places.length === 1 ? "" : "s"} instead of taking a variable.`,
      design,
      evidence,
    });
  }
  return issues;
}

export function checkAssets(
  document: Document,
  options: { assetHashes?: string[] },
  evidence: { revision: number; snapshotHash: string },
  scope?: RuleScopeFilter
): QualityIssue[] {
  if (options.assetHashes === undefined) return [];
  const known = new Set(options.assetHashes);
  const issues: QualityIssue[] = [];
  const byAsset = new Map<string, Id[]>();
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (!inNodeScope(scope, node.id.value)) continue;
      if (!node.asset_ref) continue;
      if (known.has(node.asset_ref)) continue;
      const list = byAsset.get(node.asset_ref) ?? [];
      list.push(node.id);
      byAsset.set(node.asset_ref, list);
    }
  }
  for (const [assetRef, nodeIds] of byAsset) {
    issues.push({
      ruleId: "MISSING_ASSET",
      severity: "error",
      nodeIds,
      message: `Asset ${assetRef} is referenced by ${nodeIds.length} node(s) but missing from project storage.`,
      fix: { description: `Restore asset ${assetRef} or replace the reference.`, safe: true, kind: "manual" },
      evidence,
    });
  }
  return issues;
}

/** A page's social picture that names a frame the document no longer holds, a frame of a
 * component, or a private frame (`site.search.1`). Deleting the frame is allowed; the field
 * stays, and this check says so. */
export function checkSiteSearch(
  document: Document,
  evidence: { revision: number; snapshotHash: string },
): QualityIssue[] {
  const byId = new Map(
    document.manifest.pages.flatMap((page) => page.nodes ?? []).map((node) => [node.id.value, node] as const),
  );
  const isPrivate = (node: { id: { value: string }; parent_id?: { value: string } | null; semantic_role?: string | null }): boolean => {
    let current: typeof node | undefined = node;
    const seen = new Set<string>();
    while (current && !seen.has(current.id.value)) {
      seen.add(current.id.value);
      if (current.semantic_role === "private" || current.semantic_role === "confidential") return true;
      current = current.parent_id ? byId.get(current.parent_id.value) : undefined;
    }
    return false;
  };
  return document.manifest.pages.flatMap((page): QualityIssue[] => {
    const image = page.web?.image;
    if (!image || !("node_id" in image)) return [];
    const frame = byId.get(image.node_id.value);
    if (!frame || frame.kind !== "frame") {
      return [{
        ruleId: "SITE_SEARCH_IMAGE_MISSING" as const,
        severity: "warning" as const,
        message: `The social picture of page ${page.name} names frame ${image.node_id.value}, which is no longer in the document.`,
        fix: { description: "Choose another frame, or a picture file.", safe: true, kind: "manual" as const },
        evidence,
      }];
    }
    if (isPrivate(frame)) {
      return [{
        ruleId: "SITE_SEARCH_IMAGE_PRIVATE" as const,
        severity: "warning" as const,
        message: `The social picture of page ${page.name} is a private layer, so the website has none.`,
        fix: { description: "Choose another frame, or a picture file.", safe: true, kind: "manual" as const },
        evidence,
      }];
    }
    return [];
  });
}

const CLIP_EPSILON = 0.01;

/** Computed box when a projection has one for the node; authored geometry otherwise. */
function rectOf(node: Node, index: BoxIndex): TurnedBox {
  return index?.get(node.id.value) ?? node.geometry;
}

function widthsSuffix(widths: number[]): string {
  return widths.length > 0 ? ` at preview width ${widths.join(", ")} px` : "";
}

type ClipEdge = "left" | "top" | "right" | "bottom";

function isControl(node: Node): boolean {
  const role = controlRole(node);
  return role === "button" || role === "link";
}

/** The child's first glyph is already cut: its box begins outside the frame. */
function startsOutside(parent: Node, child: Node, boxes: BoxIndex): boolean {
  const past = edgesOutside(parent, child, boxes);
  const p = rectOf(parent, boxes);
  const g = shownIn(parent, child, boxes);
  return past.some(([edge]) => edge === "left" || edge === "top") || g.x >= p.width || g.y >= p.height;
}

function hasBox(node: Node, boxes: BoxIndex): boolean {
  return boxes?.has(node.id.value) ?? false;
}

/** The rectangle around the area `child` covers, from the corner of `parent` and before the parent's turn. */
function shownIn(parent: Node, child: Node, boxes: BoxIndex): UprightRect {
  const g = rectOf(child, boxes);
  if (hasBox(child, boxes)) return boundsInParent(g, rectOf(parent, boxes));
  // Without computed boxes, a free frame's children are stored relative to the frame.
  const bounds = turnedBounds(g);
  if (!parentHasLayout(parent)) return bounds;
  const p = rectOf(parent, boxes);
  return { ...bounds, x: bounds.x - p.x, y: bounds.y - p.y };
}

/** How far `child` reaches past each edge of `parent`. */
function edgesOutside(parent: Node, child: Node, boxes: BoxIndex): Array<[ClipEdge, number]> {
  const p = rectOf(parent, boxes);
  const g = shownIn(parent, child, boxes);
  const past: Array<[ClipEdge, number]> = [
    ["left", -g.x],
    ["top", -g.y],
    ["right", g.x + g.width - p.width],
    ["bottom", g.y + g.height - p.height],
  ];
  return past.filter(([, by]) => by > CLIP_EPSILON);
}

/** Size of the letters; a text style replaces the layer's own. */
function fontSizeOf(document: Document, node: Node): number {
  return resolveNodeTypography(document, node, "light")?.font_size ?? node.text?.font_size ?? 16;
}

/** The layer with the values of the width range it is drawn in at this view. */
const drawnAt = (document: Document, pageId: string, node: Node, view: LayoutProjection | null): Node =>
  node.width_overrides ? nodeForRange(node, projectedRangeId(document, pageId, node.id.value, view?.boxes)) : node;

const RIGHT_TO_LEFT = /^[^\p{L}]*[\p{Script=Hebrew}\p{Script=Arabic}]/u;

/** Edges of the frame the measured letters cross; null when the text was not measured. */
function lettersOutside(document: Document, parent: Node, node: Node, boxes: BoxIndex): Array<[ClipEdge, number]> | null {
  const box = boxes?.get(node.id.value);
  const frame = boxes?.get(parent.id.value);
  if (!box?.text || !frame || box.rotation || frame.rotation) return null;
  const width = Math.min(box.text.width, box.width);
  const side = textAlignOf(node.text) ?? (RIGHT_TO_LEFT.test(node.text?.characters ?? "") ? "right" : "left");
  const x = box.x - frame.x + (side === "left" ? 0 : (box.width - width) / (side === "center" ? 2 : 1));
  const y = box.y - frame.y;
  // The first and the last line have empty room above and below the letters.
  const room = fontSizeOf(document, node) / 4;
  const past: Array<[ClipEdge, number, number]> = [
    ["left", -x, 1],
    ["top", -y, room],
    ["right", x + width - frame.width, 1],
    ["bottom", y + Math.min(box.text.height, box.height) - frame.height, room],
  ];
  return past.flatMap(([edge, by, allowed]) => (by > allowed ? [[edge, by] as [ClipEdge, number]] : []));
}

/** A text that needs more height than its box has: the lines below the box are not drawn. */
function textCutByItsBox(
  document: Document,
  node: Node,
  views: ReadonlyArray<LayoutProjection | null>,
  indexes: ReadonlyMap<LayoutProjection, ReadonlyMap<string, LayoutBox>>,
  pageId: string,
): Omit<QualityIssue, "evidence"> | null {
  const widths: number[] = [];
  let worst: { needs: number; has: number } | null = null;
  for (const view of views) {
    const box = view ? indexes.get(view)?.get(node.id.value) : undefined;
    if (!view || !box?.text) continue;
    // A little more than half a line: less than that is empty room under the letters.
    const allowed = fontSizeOf(document, drawnAt(document, pageId, node, view)) * 0.6;
    if (box.text.height - box.height <= allowed) continue;
    widths.push(view.width);
    if (!worst || box.text.height - box.height > worst.needs - worst.has) worst = { needs: box.text.height, has: box.height };
  }
  if (!worst) return null;
  return {
    ruleId: "TEXT_TOO_LONG",
    severity: "warning",
    nodeId: node.id,
    message: `Text ${node.id.value} needs ${Math.ceil(worst.needs)} px of height and its box has ${Math.floor(worst.has)} px${widthsSuffix(widths)}.`,
    fix: { description: "Let the height follow the text, or shorten the text.", safe: true, kind: "manual" },
  };
}

/** The smallest side of something to press; the size WCAG 2.2 names in 2.5.8, which also has exceptions. */
export const TARGET_MIN_PX = 24;

/**
 * Things to press that are smaller than 24 by 24 px: layers with the role of a button or a link, and
 * layers a prototype link starts from with a click. Texts are left out, because links in a line of text are allowed
 * to be small, and so is a small part of a target that is large enough.
 */
function* checkTargetSizeSteps(
  stored: Document,
  evidence: { revision: number; snapshotHash: string },
  issues: QualityIssue[],
  scope?: RuleScopeFilter,
  projections?: readonly LayoutProjection[],
  nodeBatch = Infinity,
): Generator<void> {
  const document = judgedLayers(stored);
  const views: Array<LayoutProjection | null> = projections && projections.length > 0 ? [...projections] : [null];
  const indexes = views.map((view) => (view ? boxIndex(view) : undefined));
  for (const page of document.manifest.pages) {
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    const linked = new Set((page.prototype?.links ?? []).flatMap((link) => (link.trigger === "click" ? [link.source_node_id.value] : [])));
    const pressed = (node: Node) => isControl(node) || linked.has(node.id.value);
    let processed = 0;
    for (const node of page.nodes) {
      if ((processed += 1) % nodeBatch === 0) yield;
      if (!inNodeScope(scope, node.id.value) || node.kind === "text" || !pressed(node)) continue;
      const above: Node[] = [];
      for (let at: Node | undefined = node; at && !above.includes(at); at = at.parent_id ? byId.get(at.parent_id.value) : undefined) above.push(at);
      if (above.some((item) => !item.visible) || above.slice(1).some(pressed)) continue;
      const widths: number[] = [];
      let smallest: { width: number; height: number } | null = null;
      views.forEach((view, index) => {
        const box = rectOf(node, indexes[index]);
        if (Math.min(box.width, box.height) >= TARGET_MIN_PX - CLIP_EPSILON) return;
        if (view) widths.push(view.width);
        if (!smallest || Math.min(box.width, box.height) < Math.min(smallest.width, smallest.height)) smallest = { width: box.width, height: box.height };
      });
      if (!smallest) continue;
      const { width, height } = smallest as { width: number; height: number };
      issues.push({
        ruleId: "TARGET_TOO_SMALL",
        severity: "warning",
        nodeId: node.id,
        message: `Target ${node.id.value} is ${Math.round(width * 10) / 10} by ${Math.round(height * 10) / 10} px; at least ${TARGET_MIN_PX} by ${TARGET_MIN_PX} px is easier to press${widthsSuffix(widths)}.`,
        fix: { description: `Make the target at least ${TARGET_MIN_PX} by ${TARGET_MIN_PX} px.`, safe: true, kind: "manual" },
        evidence,
      });
    }
    yield;
  }
}

export function checkTargetSize(
  document: Document,
  evidence: { revision: number; snapshotHash: string },
  scope?: RuleScopeFilter,
  projections?: readonly LayoutProjection[],
): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const _step of checkTargetSizeSteps(document, evidence, issues, scope, projections)) {}
  return issues;
}

/** Whether a layer and all it lies in are shown; a width range may hide or show a layer. */
function shownAt(document: Document, pageId: string, byId: ReadonlyMap<string, Node>, node: Node, view: LayoutProjection | null): boolean {
  let range: string | null | undefined;
  for (let at: Node | undefined = node; at; at = at.parent_id ? byId.get(at.parent_id.value) : undefined) {
    if (at.width_overrides && range === undefined) range = projectedRangeId(document, pageId, node.id.value, view?.boxes);
    const own = range ? widthOverrideFor(at, range)?.set.visible : undefined;
    if (!(own ?? at.visible)) return false;
  }
  return true;
}

function* checkTextOverlapAndClipSteps(
  stored: Document,
  evidence: { revision: number; snapshotHash: string },
  issues: QualityIssue[],
  scope?: RuleScopeFilter,
  projections?: readonly LayoutProjection[],
  nodeBatch = Infinity,
): Generator<void> {
  const document = judgedLayers(stored);
  const views: Array<LayoutProjection | null> = projections && projections.length > 0 ? [...projections] : [null];
  const indexes = new Map(views.flatMap((view) => (view ? [[view, boxIndex(view)] as const] : [])));
  for (const page of document.manifest.pages) {
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    // `null` is the page itself; a layer may well have the id "root".
    const byParent = new Map<string | null, Node[]>();
    for (const node of page.nodes) {
      const key = node.parent_id?.value ?? null;
      const list = byParent.get(key) ?? [];
      list.push(node);
      byParent.set(key, list);
    }
    let processed = 0;
    for (const [parentId, siblings] of byParent) {
      const parentKey = parentId ?? "root";
      const parent = parentId === null ? undefined : byId.get(parentId);
      for (let i = 0; i < siblings.length; i += 1) {
        if ((processed += 1) % nodeBatch === 0) yield;
        const a = siblings[i]!;
        if (a.text) {
          for (let j = i + 1; j < siblings.length; j += 1) {
            const b = siblings[j]!;
            if (!b.text || !a.visible || !b.visible) continue;
            if (!inNodeScope(scope, a.id.value) || !inNodeScope(scope, b.id.value)) continue;
            const widths: number[] = [];
            let first: UprightRect | null = null;
            for (const view of views) {
              const ra = rectOf(a, view ? indexes.get(view) : undefined);
              const rb = rectOf(b, view ? indexes.get(view) : undefined);
              const shared = turnedOverlap(ra, rb);
              if (!shared) continue;
              first ??= shared;
              if (view) widths.push(view.width);
            }
            if (first) {
              issues.push({
                ruleId: "TEXT_OVERLAP",
                severity: "error",
                nodeIds: [a.id, b.id],
                message: `Text nodes ${a.id.value} and ${b.id.value} overlap in frame ${parentKey}${widthsSuffix(widths)}.`,
                overlap: { node_ids: [a.id, b.id], ...first },
                fix: { description: "Increase spacing or resize the text frame.", safe: true, kind: "manual" },
                evidence,
              });
            }
          }
        }
        if (!inNodeScope(scope, a.id.value)) continue;
        if (a.text && a.visible) {
          const cut = textCutByItsBox(document, a, views, indexes, page.id.value);
          if (cut) issues.push({ ...cut, evidence });
        }
        // Frames clip. In a free frame a decoration may bleed out, and a generous text box may too, so
        // only controls (any edge) and text are findings there: text whose letters cross the edge, or,
        // when nobody measured the letters, text that starts outside the frame.
        if (parent && (parentHasLayout(parent) || (parent.kind === "frame" && (isControl(a) || a.text)))) {
          const widths: number[] = [];
          const outside = new Map<ClipEdge, number>();
          for (const view of views) {
            const boxes = view ? indexes.get(view) : undefined;
            // Hidden, always or at this width only: it takes no place, so nothing of it is cut.
            if (!shownAt(document, page.id.value, byId, a, view)) continue;
            const free = !parentHasLayout(parent) && !isControl(a);
            const letters = free ? lettersOutside(document, parent, drawnAt(document, page.id.value, a, view), boxes) : null;
            const past = letters ?? edgesOutside(parent, a, boxes);
            if (past.length === 0) continue;
            if (free && !letters && !startsOutside(parent, a, boxes)) continue;
            for (const [edge, by] of past) outside.set(edge, Math.max(by, outside.get(edge) ?? 0));
            if (view) widths.push(view.width);
          }
          if (outside.size > 0) {
            const clippedEdges = [...outside].map(([edge, by]) => ({ edge, by: Math.round(by * 100) / 100 }));
            const edges = clippedEdges.map((c) => `${c.edge} edge by ${c.by} px`).join(", ");
            issues.push({
              ruleId: "TEXT_CLIPPED",
              severity: "warning",
              nodeId: a.id,
              clippedEdges,
              message: `Node ${a.id.value} extends beyond parent ${parent.id.value} bounds (${edges})${widthsSuffix(widths)}.`,
              fix: { description: "Use fill sizing or reduce the child size.", safe: true, kind: "manual" },
              evidence,
            });
          }
        }
      }
    }
    yield;
  }
}

export function checkTextOverlapAndClip(
  document: Document,
  evidence: { revision: number; snapshotHash: string },
  scope?: RuleScopeFilter,
  projections?: readonly LayoutProjection[]
): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const _step of checkTextOverlapAndClipSteps(document, evidence, issues, scope, projections)) {}
  return issues;
}

export function checkMissingStates(
  document: Document,
  evidence: { revision: number; snapshotHash: string },
  scope?: RuleScopeFilter
): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const component of document.components) {
    if (!inComponentScope(scope, component.id.value)) continue;
    if (!component.variant_axes || component.variant_axes.length === 0) continue;
    const missing = missingVariantCombinations(component);
    if (missing.length > 0) {
      issues.push({
        ruleId: "COMPONENT_MISSING_STATES",
        severity: "warning",
        nodeId: component.id,
        message: `Component ${component.id.value} is missing ${missing.length} variant combination(s).`,
        fix: { description: "Generate missing variant combinations in the component library.", safe: true, kind: "manual" },
        evidence,
      });
    }
  }
  return issues;
}

export function checkControlFocusState(
  document: Document,
  evidence: { revision: number; snapshotHash: string }
): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const set of document.component_sets ?? []) {
    const stated = set.axes.filter((axis) => axis.states !== undefined && Object.keys(axis.states).length > 0);
    if (stated.length === 0) continue;
    if (stated.some((axis) => axis.states?.focus !== undefined)) continue;
    issues.push({
      ruleId: "CONTROL_NO_FOCUS_STATE",
      severity: "warning",
      message: `Set '${set.name}' has states but no focus look.`,
      fix: { description: "Add a focus look to the state axis.", safe: true, kind: "manual" },
      evidence,
    });
  }
  return issues;
}

/**
 * A prototype link whose target frame is gone. The finding sits on the layer the link starts
 * from, so Review can open it. A link whose source is gone is not reported: nothing on the
 * page starts from it any more.
 */
export function checkPrototypeLinks(
  document: Document,
  evidence: { revision: number; snapshotHash: string },
  scope?: RuleScopeFilter
): QualityIssue[] {
  const issues: QualityIssue[] = [];
  for (const page of document.manifest.pages) {
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    for (const link of page.prototype?.links ?? []) {
      const source = byId.get(link.source_node_id.value);
      if (!source || !inNodeScope(scope, source.id.value)) continue;
      if (byId.has(link.target_frame_id.value)) continue;
      issues.push({
        ruleId: "PROTOTYPE_LINK_DANGLING_TARGET",
        severity: "warning",
        nodeId: source.id,
        message: `Link from ${source.name} (${source.id.value}) points to ${link.target_frame_id.value}, which does not exist.`,
        fix: { description: "Point the link at an existing frame, or remove it.", safe: true, kind: "manual" },
        evidence,
      });
    }
  }
  return issues;
}

export function checkKeyboardPath(
  stored: Document,
  evidence: { revision: number; snapshotHash: string },
  scope?: RuleScopeFilter
): QualityIssue[] {
  const document = judgedLayers(stored);
  const issues: QualityIssue[] = [];
  const interactive = new Set(["button", "link", "textbox", "checkbox"]);
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (!inNodeScope(scope, node.id.value)) continue;
      const role = controlRole(node);
      if (!role || !interactive.has(role)) continue;
      // What a screen reader is told names it first (`export.reading.1`).
      const said = shownAccessibility(document, node);
      const name = said?.alt ?? said?.label ?? (node.text && "characters" in node.text ? node.text.characters : node.name);
      if (!name || name.trim().length === 0) {
        issues.push({
          ruleId: "KEYBOARD_PATH_MISSING",
          severity: "error",
          nodeId: node.id,
          message: `Interactive node ${node.id.value} (${role}) has no accessible name for keyboard path.`,
          fix: { description: "Add visible text or an accessible name.", safe: true, kind: "manual" },
          evidence,
        });
      }
    }
  }
  return issues;
}

export interface DismissalRecord {
  ruleId: QualityRuleId;
  nodeKey: string;
  reason: string;
  actor: string;
  dismissedAt: string;
  snapshotHash: string;
  revision: number;
  /** Set for manual-review marks: valid while the judged inputs (text colour, layers under it) are unchanged. */
  contentFingerprint?: string;
}

export class QualityDismissalRegistry {
  private records = new Map<string, DismissalRecord>();

  dismiss(issue: QualityIssue, reason: string, actor: string): DismissalRecord {
    const nodeKey = issue.nodeId?.value ?? issue.nodeIds?.map((id) => id.value).join(",") ?? issue.tokenId?.value ?? "document";
    const record: DismissalRecord = {
      ruleId: issue.ruleId,
      nodeKey,
      reason,
      actor,
      dismissedAt: new Date().toISOString(),
      snapshotHash: issue.evidence.snapshotHash,
      revision: issue.evidence.revision,
      ...(issue.manualReview ? { contentFingerprint: issue.manualReview.fingerprint } : {}),
    };
    this.records.set(`${issue.ruleId}:${nodeKey}`, record);
    return record;
  }

  list(): DismissalRecord[] {
    return Array.from(this.records.values());
  }

  /** The record that currently covers this finding, if any. */
  recordFor(issue: QualityIssue): DismissalRecord | undefined {
    const nodeKey = issue.nodeId?.value ?? issue.nodeIds?.map((id) => id.value).join(",") ?? issue.tokenId?.value ?? "document";
    const record = this.records.get(`${issue.ruleId}:${nodeKey}`);
    if (!record) return undefined;
    if (issue.manualReview) {
      return record.contentFingerprint === issue.manualReview.fingerprint ? record : undefined;
    }
    return snapshotHashesMatch(record.snapshotHash, issue.evidence.snapshotHash) ? record : undefined;
  }

  isDismissed(issue: QualityIssue): boolean {
    return this.recordFor(issue) !== undefined;
  }

  /** Take a mark back (the finding is open again). */
  revoke(issue: QualityIssue): boolean {
    const nodeKey = issue.nodeId?.value ?? issue.nodeIds?.map((id) => id.value).join(",") ?? issue.tokenId?.value ?? "document";
    return this.records.delete(`${issue.ruleId}:${nodeKey}`);
  }

  clear(): void {
    this.records.clear();
  }
}

function* collectAuditIssuesSteps(
  stored: Document,
  opts: ReturnType<typeof defaultOptions>,
  evidence: { revision: number; snapshotHash: string },
  issues: QualityIssue[],
  scope?: RuleScopeFilter,
  nodeBatch = Infinity,
): Generator<void> {
  // Sizes, visibility and text are those that are seen: a variable may give them. The evidence stays
  // that of the stored document.
  const document = withBoundValues(stored);
  yield;
  if (opts.includeLayout) {
    yield* checkLayoutOverflowSteps(document, evidence, issues, scope, opts.layoutProjections, nodeBatch);
  }
  if (opts.includeContrast) {
    yield* checkContrastSteps(document, opts, evidence, issues, scope, nodeBatch);
  }
  if (opts.includeTokens) {
    issues.push(...checkTokenValidity(document, evidence, scope));
    yield;
  }
  if (opts.includeDimensions) {
    yield* checkDimensionsSteps(document, evidence, issues, scope, nodeBatch);
  }
  if (opts.includeTokens) {
    issues.push(...checkUnresolvedBindings(document, evidence, scope));
    yield;
    issues.push(...checkThemeTokens(document, evidence, scope?.wholeDocumentFindings ? undefined : scope));
    yield;
    issues.push(...checkDesignValues(document, evidence, opts, scope?.wholeDocumentFindings ? undefined : scope));
    yield;
  }
  if (opts.includeAssets) {
    // Whole, also for a part: see `isCheckedWhole`.
    issues.push(...checkAssets(document, opts, evidence));
    yield;
  }
  issues.push(...checkSiteSearch(document, evidence));
  yield;
  if (opts.includeTextChecks) {
    issues.push(...checkFonts(document, evidence, scope?.wholeDocumentFindings ? undefined : scope));
    yield;
    yield* checkTextOverlapAndClipSteps(document, evidence, issues, scope, opts.layoutProjections, nodeBatch);
  }
  if (opts.includeStates) {
    issues.push(...checkMissingStates(document, evidence, scope));
    issues.push(...checkControlFocusState(document, evidence));
    yield;
  }
  if (opts.includeKeyboard) {
    issues.push(...checkKeyboardPath(document, evidence, scope));
    yield;
    yield* checkTargetSizeSteps(document, evidence, issues, scope, opts.layoutProjections, nodeBatch);
  }
  if (opts.includePrototype) {
    issues.push(...checkPrototypeLinks(document, evidence, scope));
    yield;
  }
}

function buildQualityReport(document: Document, issues: QualityIssue[]): QualityReport {
  const errors = issues.filter((i: QualityIssue) => i.severity === "error");
  return {
    documentId: document.manifest.document_id,
    revision: document.manifest.revision,
    ruleVersion: QUALITY_RULE_VERSION,
    generatedAt: new Date().toISOString(),
    issues,
    passed: errors.length === 0,
  };
}

export function auditDocument(
  document: Document,
  options: QualityOptions = {}
): QualityReport {
  const opts = { ...defaultOptions(), ...options };
  const evidence = makeEvidence({ revision: document.manifest.revision, document });
  const issues: QualityIssue[] = [];
  for (const _step of collectAuditIssuesSteps(document, opts, evidence, issues)) {}
  return buildQualityReport(document, issues);
}

/** Run only the rules relevant to a scope of changed frames and dependencies. */
export function auditDocumentScoped(
  document: Document,
  options: QualityOptions = {},
  scope?: RuleScopeFilter
): QualityReport {
  const opts = { ...defaultOptions(), ...options };
  const evidence = makeEvidence({ revision: document.manifest.revision, document });
  const issues: QualityIssue[] = [];
  for (const _step of collectAuditIssuesSteps(document, opts, evidence, issues, scope)) {}
  return buildQualityReport(document, issues);
}

/** Cooperative async {@link auditDocument} / {@link auditDocumentScoped} sharing the exact rule logic. */
export async function auditDocumentAsync(
  document: Document,
  options: QualityOptions = {},
  controls?: AsyncAuditControls,
  evidence?: { revision: number; snapshotHash: string },
): Promise<QualityReport> {
  return auditDocumentScopedAsync(document, options, undefined, controls, evidence);
}

export async function auditDocumentScopedAsync(
  document: Document,
  options: QualityOptions = {},
  scope?: RuleScopeFilter,
  controls?: AsyncAuditControls,
  givenEvidence?: { revision: number; snapshotHash: string },
): Promise<QualityReport> {
  throwIfAborted(controls?.signal);
  const opts = { ...defaultOptions(), ...options };
  const evidence = givenEvidence ?? makeEvidence({ revision: document.manifest.revision, document });
  await pauseNow(controls);
  const issues: QualityIssue[] = [];
  const batch = controls?.nodeBatch ?? DEFAULT_NODE_BATCH;
  for (const _step of collectAuditIssuesSteps(document, opts, evidence, issues, scope, batch)) {
    await pauseNow(controls);
  }
  return buildQualityReport(document, issues);
}
