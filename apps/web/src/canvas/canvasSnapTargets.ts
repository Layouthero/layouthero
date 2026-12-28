// M6-10.03: what a layer snaps to on the canvas — the other layers and the grids that are shown.
import type { Document, Page } from "@layouthero/core";
import { collectVisibleBaselineGrids } from "./baselineGrid.ts";
import { collectVisibleLayoutGrids } from "./layoutGrid.ts";
import { collectSnapTargets, type SnapBox } from "./snap.ts";
import type { SceneBox } from "./types.ts";

export function canvasSnapTargets(
  document: Document,
  page: Page,
  sceneNodes: readonly SceneBox[] | null,
  excludeIds: readonly string[] = [],
): SnapBox[] {
  const layers = collectSnapTargets(page, sceneNodes, excludeIds);
  // A grid of a hidden or dragged frame is not a target.
  const frames = new Set(layers.map((box) => box.id));
  const grids: SnapBox[] = [];
  for (const grid of collectVisibleLayoutGrids(page, sceneNodes)) {
    // The grids of a turned frame are drawn turned; a layer's box has no edge to lay along them.
    if (!frames.has(grid.nodeId) || grid.turn) continue;
    for (const { index, x, y, width, height } of grid.tracks) {
      grids.push({ id: `${grid.nodeId}:${grid.gridId}:${index}`, x, y, width, height, edgesOnly: true });
    }
  }
  for (const grid of collectVisibleBaselineGrids(document, page, sceneNodes)) {
    if (!frames.has(grid.nodeId) || grid.turn) continue;
    for (const line of grid.lines) {
      grids.push({ id: `${grid.nodeId}:baseline:${line.index}`, x: grid.x, y: line.worldY, width: grid.width, height: 0, edgesOnly: true });
    }
  }
  return grids.length > 0 ? [...layers, ...grids] : layers;
}
