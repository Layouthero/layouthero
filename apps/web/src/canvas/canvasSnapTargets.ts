// M6-10.03: what a layer snaps to on the canvas — the other layers, and the grids and guides that are shown.
import type { Document, Node, Page } from "@layouthero/core";
import { collectVisibleBaselineGrids } from "./baselineGrid.ts";
import { collectGuideLines } from "./guideLines.ts";
import { collectVisibleLayoutGrids, squareGridShows } from "./layoutGrid.ts";
import { collectSnapTargets, type SnapBox } from "./snap.ts";
import { turnedBounds } from "./turnedBox.ts";
import type { Rect, SceneBox } from "./types.ts";

/** Which helps are on the screen: hidden ones attract nothing. */
export interface SnapHelps {
  guides: boolean;
  grids: boolean;
  /** The zoom of the view: a square grid too fine to be drawn attracts nothing. */
  zoom?: number;
}

const ALL_HELPS: SnapHelps = { guides: true, grids: true };

// A drag asks for the same targets on every pointer move, so the last answer is kept while nothing changed.
let last: { inputs: readonly unknown[]; targets: SnapBox[] } | null = null;

export function canvasSnapTargets(
  document: Document,
  page: Page,
  sceneNodes: readonly SceneBox[] | null,
  excludeIds: readonly string[] = [],
  helps: SnapHelps = ALL_HELPS,
): SnapBox[] {
  const inputs = [document, page, sceneNodes, excludeIds.join("\u0000"), helps.guides, helps.grids, helps.zoom] as const;
  if (last && inputs.every((input, index) => input === last!.inputs[index])) return last.targets;
  const targets = computeTargets(document, page, sceneNodes, excludeIds, helps);
  last = { inputs, targets };
  return targets;
}

function computeTargets(
  document: Document,
  page: Page,
  sceneNodes: readonly SceneBox[] | null,
  excludeIds: readonly string[],
  helps: SnapHelps,
): SnapBox[] {
  const layers = collectSnapTargets(page, sceneNodes, excludeIds);
  // A grid or guide of a hidden or dragged frame is not a target.
  const frames = new Map(layers.map((box) => [box.id, box]));
  const extra: SnapBox[] = [];
  if (helps.grids) {
    for (const grid of collectVisibleLayoutGrids(page, sceneNodes)) {
      const frame = frames.get(grid.nodeId);
      // The grids of a turned frame are drawn turned; a layer's box has no edge to lay along them.
      if (!frame || grid.turn) continue;
      const id = `${grid.nodeId}:${grid.gridId}`;
      if (grid.kind === "square") {
        if (helps.zoom !== undefined && !squareGridShows(grid.size, helps.zoom)) continue;
        extra.push({ id, ...grid.box, edgesOnly: true, step: grid.size, over: grid.box });
        continue;
      }
      for (const { index, x, y, width, height } of grid.tracks) {
        extra.push({ id: `${id}:${index}`, x, y, width, height, edgesOnly: true });
      }
    }
    for (const grid of collectVisibleBaselineGrids(document, page, sceneNodes)) {
      if (!frames.has(grid.nodeId) || grid.turn) continue;
      for (const line of grid.lines) {
        extra.push({ id: `${grid.nodeId}:baseline:${line.index}`, x: grid.x, y: line.worldY, width: grid.width, height: 0, edgesOnly: true });
      }
    }
  }
  if (helps.guides) {
    for (const guide of collectGuideLines(page, sceneNodes)) {
      // The guides of a turned frame are drawn turned; a layer's box has no edge to lay along them.
      if (guide.turn) continue;
      const frame = guide.owner === null ? null : frames.get(guide.owner);
      if (guide.owner !== null && !frame) continue;
      const upright = guide.axis === "x";
      const [from, to] = guide.span ?? [0, 0];
      extra.push({
        id: `${guide.owner ?? ""}:guide:${guide.id}`,
        x: upright ? guide.position : from,
        y: upright ? from : guide.position,
        width: upright ? 0 : to - from,
        height: upright ? to - from : 0,
        edgesOnly: true,
        line: guide.axis,
        ...(frame ? { over: { x: frame.x, y: frame.y, width: frame.width, height: frame.height } } : {}),
      });
    }
  }
  return extra.length > 0 ? [...layers, ...extra] : layers;
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * The layers beside which a moved one can stand: those of the same parent that are on the screen (in `view`, and not
 * cut away by their frame), as their boxes look.
 */
export function siblingBoxes(page: Page, sceneNodes: readonly SceneBox[] | null, parentId: string | null, excluded: readonly string[], view: Rect | null): Rect[] {
  const moved = new Set(excluded);
  const drawn = new Map((sceneNodes ?? []).map((node) => [node.id, node]));
  const looks = (box: SceneBox | Node["geometry"]) => turnedBounds({ x: box.x, y: box.y, width: box.width, height: box.height, rotation: box.rotation });
  const parent = page.nodes.find((node) => node.id.value === parentId);
  const frame = parent?.kind === "frame" ? drawn.get(parent.id.value) : undefined;
  const windows = [view, frame ? looks(frame) : null].filter((rect): rect is Rect => rect !== null);
  return page.nodes.flatMap((node) => {
    const id = node.id.value;
    if (!node.visible || moved.has(id) || (node.parent_id?.value ?? null) !== parentId) return [];
    // A position in the file counts from the parent; only a layer of the page is where the file says.
    const box = drawn.get(id) ?? (parentId === null ? node.geometry : undefined);
    if (!box || box.width <= 0 || box.height <= 0) return [];
    const shown = looks(box);
    return windows.every((rect) => overlaps(shown, rect)) ? [shown] : [];
  });
}
