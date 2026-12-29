import type { Page } from "@layouthero/core";
import { snapToPixel } from "@layouthero/renderer";
import type { Rect, SceneBox } from "./types.ts";

export const DEFAULT_SNAP_THRESHOLD_PX = 6;

export type SnapHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export interface SnapBox extends Rect {
  id: string;
  /** A grid line or column: its edges attract, its middle does not. */
  edgesOnly?: boolean;
  /** A guide: one line, at `x` (upright) or at `y` (level). Its box gives only how far the line reaches. */
  line?: "x" | "y";
  /** A square grid: a line every `step` px of the box, counted from its top left corner. */
  step?: number;
  /** Attracts only what lies over this box. */
  over?: Rect;
}

export interface SnapGuide {
  axis: "x" | "y";
  value: number;
  from: number;
  to: number;
}

export interface SnapResult {
  rect: Rect;
  guides: SnapGuide[];
}

export interface SnapOptions {
  thresholdPx?: number;
  disabled?: boolean;
  /** Snap moved/resized/created edges to document pixel boundaries without altering off-mode decimals. */
  pixelSnap?: boolean;
  /** The move along one axis that makes distances equal (equalSpacing.ts); only for moves. */
  equal?: (axis: "x" | "y", moved: Rect, thresholdWorld: number) => { delta: number } | null;
}

interface TargetLine {
  id: string;
  value: number;
  from: number;
  to: number;
  kind: "edge" | "center";
  /** Among equally near lines the smallest wins: a guide, a layer, a grid. */
  rank: number;
}

const GUIDE_RANK = 0;
const LAYER_RANK = 1;
const GRID_RANK = 2;
const CENTER_RANK = 3;

interface CandidateLine {
  value: number;
  kind: "edge" | "center";
}

interface AxisSnapMatch {
  delta: number;
  guide: SnapGuide;
  rank: number;
}

/** An equal distance attracts after a guide and a layer's edge that are as near, before a grid line and a middle. */
function preferEqual(line: AxisSnapMatch | null, equal: { delta: number } | null): equal is { delta: number } {
  if (!equal) return false;
  if (!line) return true;
  const [near, far] = [Math.abs(equal.delta), Math.abs(line.delta)];
  return near < far - 1e-6 || (near <= far + 1e-6 && line.rank > LAYER_RANK);
}

function roundSnapValue(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function isHiddenWithAncestors(byId: ReadonlyMap<string, Page["nodes"][number]>, nodeId: string): boolean {
  const seen = new Set<string>();
  let currentId: string | null = nodeId;
  while (currentId) {
    if (seen.has(currentId)) break;
    seen.add(currentId);
    const node = byId.get(currentId);
    if (!node || !node.visible) return true;
    currentId = node.parent_id?.value ?? null;
  }
  return false;
}

function expandExcludedSubtrees(
  byId: ReadonlyMap<string, Page["nodes"][number]>,
  excludeIds: readonly string[],
): Set<string> {
  const excluded = new Set<string>(excludeIds);
  const stack = [...excludeIds];
  while (stack.length > 0) {
    const id = stack.pop()!;
    const node = byId.get(id);
    if (!node) continue;
    for (const child of node.children) {
      if (!excluded.has(child.value)) {
        excluded.add(child.value);
        stack.push(child.value);
      }
    }
  }
  return excluded;
}

/**
 * Collect visible non-excluded geometry targets for magnetic snapping.
 * Prefers fresh scene bounds from the renderer and falls back to document geometry.
 */
export function collectSnapTargets(
  page: Page,
  sceneNodes: readonly SceneBox[] | null,
  excludeIds: readonly string[] = [],
): SnapBox[] {
  // K07 stage 4: a drag asks for the same targets on every pointer move (same page, same scene,
  // same excluded layer). Pages and scenes are immutable snapshots, so the last answer is reused
  // while all three inputs are the same; callers only read the list.
  const key = excludeIds.join("\u0000");
  const last = lastSnapTargets;
  if (last && last.page === page && last.sceneNodes === sceneNodes && last.key === key) return last.targets;
  const targets = computeSnapTargets(page, sceneNodes, excludeIds);
  lastSnapTargets = { page, sceneNodes, key, targets };
  return targets;
}

let lastSnapTargets: { page: Page; sceneNodes: readonly SceneBox[] | null; key: string; targets: SnapBox[] } | null =
  null;

function computeSnapTargets(
  page: Page,
  sceneNodes: readonly SceneBox[] | null,
  excludeIds: readonly string[],
): SnapBox[] {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const excluded = expandExcludedSubtrees(byId, excludeIds);
  const sceneById = new Map((sceneNodes ?? []).map((node) => [node.id, node]));
  const targets: SnapBox[] = [];

  for (const node of page.nodes) {
    const id = node.id.value;
    if (excluded.has(id) || isHiddenWithAncestors(byId, id)) continue;
    const box = sceneById.get(id) ?? node.geometry;
    if (
      !Number.isFinite(box.x) ||
      !Number.isFinite(box.y) ||
      !Number.isFinite(box.width) ||
      !Number.isFinite(box.height) ||
      box.width <= 0 ||
      box.height <= 0
    ) {
      continue;
    }
    targets.push({ id, x: box.x, y: box.y, width: box.width, height: box.height });
  }
  return targets;
}

function findBestAxisSnap(
  axis: "x" | "y",
  candidates: readonly CandidateLine[],
  targets: readonly TargetLine[],
  perpFrom: number,
  perpTo: number,
  thresholdWorld: number,
): AxisSnapMatch | null {
  let bestDist = thresholdWorld + 1e-6;
  let bestRank = Infinity;
  let bestDelta = 0;
  let bestTarget: TargetLine | null = null;

  for (const candidate of candidates) {
    for (const target of targets) {
      const delta = target.value - candidate.value;
      const dist = Math.abs(delta);
      if (dist > thresholdWorld) continue;
      const rank = target.rank === GUIDE_RANK || (candidate.kind === "edge" && target.kind === "edge") ? target.rank : CENTER_RANK;
      const better =
        dist < bestDist - 1e-6 ||
        (Math.abs(dist - bestDist) <= 1e-6 &&
          (rank < bestRank ||
            (rank === bestRank &&
              bestTarget !== null &&
              (target.value < bestTarget.value ||
                (target.value === bestTarget.value && target.id < bestTarget.id)))));
      if (better) {
        bestDist = dist;
        bestRank = rank;
        bestDelta = delta;
        bestTarget = target;
      }
    }
  }

  if (!bestTarget) return null;
  let from = Math.min(perpFrom, bestTarget.from);
  let to = Math.max(perpTo, bestTarget.to);
  for (const target of targets) {
    if (Math.abs(target.value - bestTarget.value) <= 1e-6) {
      from = Math.min(from, target.from);
      to = Math.max(to, target.to);
    }
  }
  return {
    delta: bestDelta,
    guide: { axis, value: bestTarget.value, from, to },
    rank: bestRank,
  };
}

interface TargetLines {
  xLines: TargetLine[];
  yLines: TargetLine[];
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y;
}

/** The line of a square grid nearest to `value`, among those of `size` px from `start` for `length` px. */
function nearestStep(value: number, start: number, length: number, size: number): number {
  const last = Math.floor(length / size);
  return start + Math.min(last, Math.max(0, Math.round((value - start) / size))) * size;
}

/**
 * The lines the targets give to what is moved, resized or drawn (`moved`, with the values that look for a line on
 * each axis). A square grid can have thousands of lines, so only the nearest one to each value is built.
 */
function buildTargetLines(
  targets: readonly SnapBox[],
  moved: Rect,
  xCandidates: readonly CandidateLine[],
  yCandidates: readonly CandidateLine[],
): TargetLines {
  const xLines: TargetLine[] = [];
  const yLines: TargetLine[] = [];
  for (const t of targets) {
    if (t.over && !overlaps(moved, t.over)) continue;
    const xEnd = t.x + t.width;
    const yEnd = t.y + t.height;
    if (t.line) {
      // A line of no length (a guide of the page) adds nothing to the length of the line drawn for the snap.
      if (t.line === "x") xLines.push({ id: t.id, value: t.x, from: t.height > 0 ? t.y : Infinity, to: t.height > 0 ? yEnd : -Infinity, kind: "edge", rank: GUIDE_RANK });
      else yLines.push({ id: t.id, value: t.y, from: t.width > 0 ? t.x : Infinity, to: t.width > 0 ? xEnd : -Infinity, kind: "edge", rank: GUIDE_RANK });
      continue;
    }
    if (t.step) {
      for (const { value } of xCandidates) {
        xLines.push({ id: t.id, value: nearestStep(value, t.x, t.width, t.step), from: t.y, to: yEnd, kind: "edge", rank: GRID_RANK });
      }
      for (const { value } of yCandidates) {
        yLines.push({ id: t.id, value: nearestStep(value, t.y, t.height, t.step), from: t.x, to: xEnd, kind: "edge", rank: GRID_RANK });
      }
      continue;
    }
    const rank = t.edgesOnly ? GRID_RANK : LAYER_RANK;
    xLines.push({ id: t.id, value: t.x, from: t.y, to: yEnd, kind: "edge", rank });
    xLines.push({ id: t.id, value: xEnd, from: t.y, to: yEnd, kind: "edge", rank });
    yLines.push({ id: t.id, value: t.y, from: t.x, to: xEnd, kind: "edge", rank });
    yLines.push({ id: t.id, value: yEnd, from: t.x, to: xEnd, kind: "edge", rank });
    if (!t.edgesOnly) {
      xLines.push({ id: t.id, value: t.x + t.width / 2, from: t.y, to: yEnd, kind: "center", rank });
      yLines.push({ id: t.id, value: t.y + t.height / 2, from: t.x, to: xEnd, kind: "center", rank });
    }
  }
  return { xLines, yLines };
}

/** The values of a box that look for a line along one axis: its two edges and its middle. */
function boxCandidates(start: number, size: number): CandidateLine[] {
  return [
    { value: start, kind: "edge" },
    { value: start + size / 2, kind: "center" },
    { value: start + size, kind: "edge" },
  ];
}

function thresholdWorldFor(zoom: number, options?: SnapOptions): number {
  const px = options?.thresholdPx ?? DEFAULT_SNAP_THRESHOLD_PX;
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return px / safeZoom;
}

/**
 * Snap a moved rectangle's edges and center to target edges and centers.
 * Computes from the unsnapped candidate so drag delta never accumulates snap jitter.
 */
function snapMoveEdgeToPixel(origin: number, span: number): number {
  const leftSnapped = snapToPixel(origin);
  const leftDelta = Math.abs(leftSnapped - origin);
  const right = origin + span;
  const rightSnapped = snapToPixel(right);
  const rightDelta = Math.abs(rightSnapped - right);
  return leftDelta <= rightDelta ? leftSnapped : roundSnapValue(rightSnapped - span);
}

/**
 * Snap a moved rectangle by left/center/right and top/middle/bottom within screen-space threshold.
 */
export function snapMoveRect(
  candidate: Rect,
  targets: readonly SnapBox[],
  zoom: number,
  options?: SnapOptions,
): SnapResult {
  const pixelSnap = Boolean(options?.pixelSnap);
  if (options?.disabled || (targets.length === 0 && !pixelSnap && !options?.equal)) {
    return { rect: candidate, guides: [] };
  }
  const threshold = thresholdWorldFor(zoom, options);
  const xCandidates = boxCandidates(candidate.x, candidate.width);
  const yCandidates = boxCandidates(candidate.y, candidate.height);
  const { xLines, yLines } = buildTargetLines(targets, candidate, xCandidates, yCandidates);

  const xMatch =
    xLines.length > 0
      ? findBestAxisSnap(
          "x",
          xCandidates,
          xLines,
          candidate.y,
          candidate.y + candidate.height,
          threshold,
        )
      : null;
  const xEqual = options?.equal?.("x", candidate, threshold) ?? null;
  const xByEqual = preferEqual(xMatch, xEqual);
  const nextX = xByEqual
    ? roundSnapValue(candidate.x + xEqual.delta)
    : xMatch
      ? roundSnapValue(candidate.x + xMatch.delta)
      : pixelSnap
        ? snapMoveEdgeToPixel(candidate.x, candidate.width)
        : candidate.x;

  const yMatch =
    yLines.length > 0
      ? findBestAxisSnap(
          "y",
          yCandidates,
          yLines,
          nextX,
          nextX + candidate.width,
          threshold,
        )
      : null;
  const yEqual = options?.equal?.("y", { ...candidate, x: nextX }, threshold) ?? null;
  const yByEqual = preferEqual(yMatch, yEqual);
  const nextY = yByEqual
    ? roundSnapValue(candidate.y + yEqual.delta)
    : yMatch
      ? roundSnapValue(candidate.y + yMatch.delta)
      : pixelSnap
        ? snapMoveEdgeToPixel(candidate.y, candidate.height)
        : candidate.y;

  const guides: SnapGuide[] = [];
  if (xMatch && !xByEqual) {
    guides.push({
      ...xMatch.guide,
      from: Math.min(xMatch.guide.from, nextY),
      to: Math.max(xMatch.guide.to, nextY + candidate.height),
    });
  }
  if (yMatch && !yByEqual) {
    guides.push({
      ...yMatch.guide,
      from: Math.min(yMatch.guide.from, nextX),
      to: Math.max(yMatch.guide.to, nextX + candidate.width),
    });
  }

  return {
    rect: { x: nextX, y: nextY, width: candidate.width, height: candidate.height },
    guides,
  };
}

/**
 * Snap only the active edge(s) of a resize handle while preserving a 1 CSS px minimum size.
 */
export function snapResizeRect(
  candidate: Rect,
  handle: SnapHandle,
  targets: readonly SnapBox[],
  zoom: number,
  options?: SnapOptions,
): SnapResult {
  const pixelSnap = Boolean(options?.pixelSnap);
  if (options?.disabled || (targets.length === 0 && !pixelSnap)) {
    return { rect: candidate, guides: [] };
  }
  const threshold = thresholdWorldFor(zoom, options);
  const { xLines, yLines } = buildTargetLines(
    targets,
    candidate,
    [{ value: handle.includes("w") ? candidate.x : candidate.x + candidate.width, kind: "edge" }],
    [{ value: handle.includes("n") ? candidate.y : candidate.y + candidate.height, kind: "edge" }],
  );

  let { x, y, width, height } = candidate;
  const guides: SnapGuide[] = [];

  const hasW = handle.includes("w");
  const hasE = handle.includes("e");
  const hasN = handle.includes("n");
  const hasS = handle.includes("s");

  if (hasW) {
    const right = x + width;
    const match =
      xLines.length > 0
        ? findBestAxisSnap("x", [{ value: x, kind: "edge" }], xLines, y, y + height, threshold)
        : null;
    if (match) {
      const snappedX = Math.min(right - 1, roundSnapValue(x + match.delta));
      width = roundSnapValue(right - snappedX);
      x = snappedX;
      guides.push(match.guide);
    } else if (pixelSnap) {
      const snappedX = Math.min(right - 1, snapToPixel(x));
      width = roundSnapValue(right - snappedX);
      x = snappedX;
    }
  } else if (hasE) {
    const match =
      xLines.length > 0
        ? findBestAxisSnap(
            "x",
            [{ value: x + width, kind: "edge" }],
            xLines,
            y,
            y + height,
            threshold,
          )
        : null;
    if (match) {
      width = Math.max(1, roundSnapValue(width + match.delta));
      guides.push(match.guide);
    } else if (pixelSnap) {
      const snappedRight = Math.max(x + 1, snapToPixel(x + width));
      width = roundSnapValue(snappedRight - x);
    }
  }

  if (hasN) {
    const bottom = y + height;
    const match =
      yLines.length > 0
        ? findBestAxisSnap("y", [{ value: y, kind: "edge" }], yLines, x, x + width, threshold)
        : null;
    if (match) {
      const snappedY = Math.min(bottom - 1, roundSnapValue(y + match.delta));
      height = roundSnapValue(bottom - snappedY);
      y = snappedY;
      guides.push(match.guide);
    } else if (pixelSnap) {
      const snappedY = Math.min(bottom - 1, snapToPixel(y));
      height = roundSnapValue(bottom - snappedY);
      y = snappedY;
    }
  } else if (hasS) {
    const match =
      yLines.length > 0
        ? findBestAxisSnap(
            "y",
            [{ value: y + height, kind: "edge" }],
            yLines,
            x,
            x + width,
            threshold,
          )
        : null;
    if (match) {
      height = Math.max(1, roundSnapValue(height + match.delta));
      guides.push(match.guide);
    } else if (pixelSnap) {
      const snappedBottom = Math.max(y + 1, snapToPixel(y + height));
      height = roundSnapValue(snappedBottom - y);
    }
  }

  return { rect: { x, y, width, height }, guides };
}

/**
 * Snap a single point (such as a creation drag corner) to target edges and centers.
 */
export function snapPoint(
  point: { x: number; y: number },
  targets: readonly SnapBox[],
  zoom: number,
  options?: SnapOptions,
): { x: number; y: number; guides: SnapGuide[] } {
  const pixelSnap = Boolean(options?.pixelSnap);
  if (options?.disabled || (targets.length === 0 && !pixelSnap)) {
    return { x: point.x, y: point.y, guides: [] };
  }
  const threshold = thresholdWorldFor(zoom, options);
  const { xLines, yLines } = buildTargetLines(
    targets,
    { x: point.x, y: point.y, width: 0, height: 0 },
    [{ value: point.x, kind: "edge" }],
    [{ value: point.y, kind: "edge" }],
  );
  const xMatch =
    xLines.length > 0
      ? findBestAxisSnap("x", [{ value: point.x, kind: "edge" }], xLines, point.y, point.y, threshold)
      : null;
  const nextX = xMatch
    ? roundSnapValue(point.x + xMatch.delta)
    : pixelSnap
      ? snapToPixel(point.x)
      : point.x;
  const yMatch =
    yLines.length > 0
      ? findBestAxisSnap("y", [{ value: point.y, kind: "edge" }], yLines, nextX, nextX, threshold)
      : null;
  const nextY = yMatch
    ? roundSnapValue(point.y + yMatch.delta)
    : pixelSnap
      ? snapToPixel(point.y)
      : point.y;

  const guides: SnapGuide[] = [];
  if (xMatch) guides.push(xMatch.guide);
  if (yMatch) guides.push(yMatch.guide);
  return { x: nextX, y: nextY, guides };
}

/**
 * UX06: the snap-override modifier is Mod (Ctrl, or Cmd on macOS) held during a drag/resize/draw.
 * Alt is no longer a snap override: it duplicates on move-drag (Figma-like) and shows measurements on hover.
 */
export function isSnapOverride(event: { ctrlKey: boolean; metaKey: boolean }): boolean {
  return event.ctrlKey || event.metaKey;
}
