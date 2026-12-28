import {
  computeColumnGridMetrics,
  type FrameLayoutGrid,
  type Node,
  type Page,
} from "@layouthero/core";
import { worldToScreen } from "./camera.ts";
import type { Camera, Rect, SceneBox } from "./types.ts";

export interface ColumnTrack {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The turn of a frame, around its middle, on the canvas. */
export interface Turn {
  degrees: number;
  x: number;
  y: number;
}

export function turnOf(box: Rect, degrees: number | undefined): Turn | null {
  return degrees ? { degrees, x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
}

/** Turns a layer of the canvas overlay with its frame. */
export function turnStyle(turn: Turn | undefined, camera: Camera): { transform: string; transformOrigin: string } | undefined {
  if (!turn) return undefined;
  const middle = worldToScreen(camera, turn.x, turn.y);
  return { transform: `rotate(${turn.degrees}deg)`, transformOrigin: `${middle.x}px ${middle.y}px` };
}

export interface FrameColumnGridOverlay {
  nodeId: string;
  gridId: string;
  columnWidth: number;
  tracks: ColumnTrack[];
  /** Absent when the frame stands upright. */
  turn?: Turn;
}

export function validateLayoutGridForFrame(
  frameWidth: number,
  grid: Pick<FrameLayoutGrid, "count" | "margin" | "gutter">,
): { ok: true; columnWidth: number } | { ok: false; columnWidth: number; message: string } {
  const res = computeColumnGridMetrics(frameWidth, grid);
  if (!res.ok) {
    return { ok: false, columnWidth: res.columnWidth, message: res.error };
  }
  return { ok: true, columnWidth: res.columnWidth };
}

export function computeFrameColumnTracks(frameBox: Rect, grid: FrameLayoutGrid): ColumnTrack[] {
  if (!grid.visible || !Number.isFinite(frameBox.height) || frameBox.height <= 0) {
    return [];
  }
  const metrics = computeColumnGridMetrics(frameBox.width, grid);
  if (!metrics.ok) return [];
  const tracks: ColumnTrack[] = [];
  for (let i = 0; i < grid.count; i += 1) {
    tracks.push({
      index: i,
      x: frameBox.x + grid.margin + i * (metrics.columnWidth + grid.gutter),
      y: frameBox.y,
      width: metrics.columnWidth,
      height: frameBox.height,
    });
  }
  return tracks;
}

function isNodeEffectivelyVisible(
  byId: ReadonlyMap<string, Node>,
  node: Node,
  cache: Map<string, boolean>,
): boolean {
  const cached = cache.get(node.id.value);
  if (cached !== undefined) return cached;
  const seen = new Set<string>();
  let current: Node | undefined = node;
  let visible = true;
  while (current) {
    if (seen.has(current.id.value)) break;
    seen.add(current.id.value);
    if (!current.visible) {
      visible = false;
      break;
    }
    current = current.parent_id ? byId.get(current.parent_id.value) : undefined;
  }
  cache.set(node.id.value, visible);
  return visible;
}

export function collectVisibleLayoutGrids(
  page: Page,
  sceneNodes: readonly SceneBox[] | null,
  rectOverride?: (nodeId: string) => Rect | null,
  rotationOverride?: (nodeId: string) => number,
): FrameColumnGridOverlay[] {
  // K07 stage 4: this runs on every render of the viewport (every pointer move of a drag). Most
  // pages have no column grid at all, so look before indexing the whole page.
  if (!page.nodes.some((node) => node.kind === "frame" && node.layout_grids && node.layout_grids.length > 0)) {
    return [];
  }
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const sceneById = new Map((sceneNodes ?? []).map((node) => [node.id, node]));
  const visibleCache = new Map<string, boolean>();
  const overlays: FrameColumnGridOverlay[] = [];
  const visited = new Set<string>();

  const walk = (id: string) => {
    if (visited.has(id)) return;
    visited.add(id);
    const node = byId.get(id);
    if (!node || !isNodeEffectivelyVisible(byId, node, visibleCache)) return;
    if (node.kind === "frame" && node.layout_grids && node.layout_grids.length > 0) {
      const scene = sceneById.get(id);
      const box = rectOverride?.(id) ?? scene ?? node.geometry;
      const turn = turnOf(box, rotationOverride?.(id) ?? (scene ? scene.rotation : node.geometry.rotation));
      for (const grid of node.layout_grids) {
        if (!grid.visible) continue;
        const metrics = computeColumnGridMetrics(box.width, grid);
        if (!metrics.ok) continue;
        const tracks = computeFrameColumnTracks(box, grid);
        if (tracks.length > 0) {
          overlays.push({
            nodeId: id,
            gridId: grid.id.value,
            columnWidth: metrics.columnWidth,
            tracks,
            ...(turn ? { turn } : {}),
          });
        }
      }
    }
    for (const child of node.children) {
      walk(child.value);
    }
  };

  for (const root of page.ordered_root_ids) {
    walk(root.value);
  }
  return overlays;
}

export function nextLayoutGridId(existing: readonly FrameLayoutGrid[] | null | undefined): string {
  const used = new Set((existing ?? []).map((grid) => grid.id.value));
  let idx = (existing?.length ?? 0) + 1;
  while (used.has(`grid-${idx}`)) idx += 1;
  return `grid-${idx}`;
}
