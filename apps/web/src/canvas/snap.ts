import type { Page } from "@layouthero/core";
import { snapToPixel } from "@layouthero/renderer";
import type { Rect, SceneBox } from "./types.ts";

export const DEFAULT_SNAP_THRESHOLD_PX = 6;

export type SnapHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export interface SnapBox extends Rect {
  id: string;
  /** A grid line or column: its edges attract, its middle does not. */
  edgesOnly?: boolean;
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
}

interface TargetLine {
  id: string;
  value: number;
  from: number;
  to: number;
  kind: "edge" | "center";
}

interface CandidateLine {
  value: number;
  kind: "edge" | "center";
}

interface AxisSnapMatch {
  delta: number;
  guide: SnapGuide;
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
  let bestKindRank = 2;
  let bestDelta = 0;
  let bestTarget: TargetLine | null = null;

  for (const candidate of candidates) {
    for (const target of targets) {
      const delta = target.value - candidate.value;
      const dist = Math.abs(delta);
      if (dist > thresholdWorld) continue;
      const kindRank = candidate.kind === "edge" && target.kind === "edge" ? 0 : 1;
      const better =
        dist < bestDist - 1e-6 ||
        (Math.abs(dist - bestDist) <= 1e-6 &&
          (kindRank < bestKindRank ||
            (kindRank === bestKindRank &&
              bestTarget !== null &&
              (target.value < bestTarget.value ||
                (target.value === bestTarget.value && target.id < bestTarget.id)))));
      if (better) {
        bestDist = dist;
        bestKindRank = kindRank;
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
  };
}

function buildTargetLines(targets: readonly SnapBox[], includeCenters: boolean): {
  xLines: TargetLine[];
  yLines: TargetLine[];
} {
  const xLines: TargetLine[] = [];
  const yLines: TargetLine[] = [];
  for (const t of targets) {
    const xEnd = t.x + t.width;
    const yEnd = t.y + t.height;
    xLines.push({ id: t.id, value: t.x, from: t.y, to: yEnd, kind: "edge" });
    xLines.push({ id: t.id, value: xEnd, from: t.y, to: yEnd, kind: "edge" });
    yLines.push({ id: t.id, value: t.y, from: t.x, to: xEnd, kind: "edge" });
    yLines.push({ id: t.id, value: yEnd, from: t.x, to: xEnd, kind: "edge" });
    if (includeCenters && !t.edgesOnly) {
      xLines.push({ id: t.id, value: t.x + t.width / 2, from: t.y, to: yEnd, kind: "center" });
      yLines.push({ id: t.id, value: t.y + t.height / 2, from: t.x, to: xEnd, kind: "center" });
    }
  }
  return { xLines, yLines };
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
  if (options?.disabled || (targets.length === 0 && !pixelSnap)) {
    return { rect: candidate, guides: [] };
  }
  const threshold = thresholdWorldFor(zoom, options);
  const { xLines, yLines } = targets.length > 0 ? buildTargetLines(targets, true) : { xLines: [], yLines: [] };

  const xMatch =
    xLines.length > 0
      ? findBestAxisSnap(
          "x",
          [
            { value: candidate.x, kind: "edge" },
            { value: candidate.x + candidate.width / 2, kind: "center" },
            { value: candidate.x + candidate.width, kind: "edge" },
          ],
          xLines,
          candidate.y,
          candidate.y + candidate.height,
          threshold,
        )
      : null;
  const nextX = xMatch
    ? roundSnapValue(candidate.x + xMatch.delta)
    : pixelSnap
      ? snapMoveEdgeToPixel(candidate.x, candidate.width)
      : candidate.x;

  const yMatch =
    yLines.length > 0
      ? findBestAxisSnap(
          "y",
          [
            { value: candidate.y, kind: "edge" },
            { value: candidate.y + candidate.height / 2, kind: "center" },
            { value: candidate.y + candidate.height, kind: "edge" },
          ],
          yLines,
          nextX,
          nextX + candidate.width,
          threshold,
        )
      : null;
  const nextY = yMatch
    ? roundSnapValue(candidate.y + yMatch.delta)
    : pixelSnap
      ? snapMoveEdgeToPixel(candidate.y, candidate.height)
      : candidate.y;

  const guides: SnapGuide[] = [];
  if (xMatch) {
    guides.push({
      ...xMatch.guide,
      from: Math.min(xMatch.guide.from, nextY),
      to: Math.max(xMatch.guide.to, nextY + candidate.height),
    });
  }
  if (yMatch) {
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
  const { xLines, yLines } = targets.length > 0 ? buildTargetLines(targets, true) : { xLines: [], yLines: [] };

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
  const { xLines, yLines } = targets.length > 0 ? buildTargetLines(targets, true) : { xLines: [], yLines: [] };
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
