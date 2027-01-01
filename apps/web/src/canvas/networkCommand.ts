// ED30: canvas-side glue for vector networks: which layers the canvas can edit, where they sit in
// the world, and the ONE UpdateNode batch (surface, plus the box when the network outgrew it).

import type { CubicCurve, Document, Node, NodeSurface, Page, Vec2, VectorNetwork } from "@layouthero/core";
import { hasNetwork, hitTarget, networkFromCurves, shiftNetwork, surfaceAsNetwork, type NetworkTarget } from "./networkEdit.ts";
import { boxAfter } from "./drawnPath.ts";
import { hitSegment, refitBox } from "./pathEdit.ts";
import { selectionBlock, worldToLocalRect } from "./selection.ts";
import { buildSurfaceCommand, cloneSurface, type SurfaceBuild } from "./surfaceEdit.ts";
import type { Rect, SceneBox } from "./types.ts";

/** The canvas maps points by offset only, so a rotated layer or parent is left to the inspector. */
export function isPlain(page: Page, node: Node): boolean {
  if (!selectionBlock(page, node.id.value).ok) return false;
  const seen = new Set<string>();
  for (let item: Node | undefined = node; item && !seen.has(item.id.value); ) {
    if (item.geometry.rotation !== 0) return false;
    seen.add(item.id.value);
    const parent: string | undefined = item.parent_id?.value;
    item = parent ? page.nodes.find((candidate) => candidate.id.value === parent) : undefined;
  }
  return true;
}

export function worldOrigin(node: Node, sceneNodes: readonly SceneBox[] | null): Vec2 {
  const scene = sceneNodes?.find((item) => item.id === node.id.value);
  return scene ? { x: scene.x, y: scene.y } : { x: node.geometry.x, y: node.geometry.y };
}

/** The surface with a network in it: the stored one, or a straight path read as a network. */
export function networkSurface(node: Node): NodeSurface | null {
  if (!node.surface) return null;
  return hasNetwork(node) ? cloneSurface(node.surface) : surfaceAsNetwork(node.surface);
}

/** One batch that stores `world` (world coordinates) on the node; the box grows when needed. */
export function buildNetworkCommand(
  document: Document,
  page: Page,
  sceneNodes: readonly SceneBox[] | null,
  node: Node,
  surface: NodeSurface,
  world: VectorNetwork,
): SurfaceBuild {
  const origin = worldOrigin(node, sceneNodes);
  // A surface with a `path_box` came in the px of that box (see `drawnPath`).
  const drawn = surface.path_box ?? null;
  const oldBox: Rect = { x: origin.x, y: origin.y, width: drawn?.width ?? node.geometry.width, height: drawn?.height ?? node.geometry.height };
  const dots: CubicCurve[] = world.vertices.map((v) => ({ id: v.id, p0: v, c1: v, c2: v, p1: v }));
  const box = refitBox(dots, oldBox);
  const next: NodeSurface = { ...surface, network: shiftNetwork(world, -box.x, -box.y) };
  const dx = oldBox.x - box.x;
  const dy = oldBox.y - box.y;
  if (next.curves && (dx !== 0 || dy !== 0)) {
    const move = (p: Vec2): Vec2 => ({ x: p.x + dx, y: p.y + dy });
    next.curves = next.curves.map((c) => ({ id: c.id, p0: move(c.p0), c1: move(c.c1), c2: move(c.c2), p1: move(c.p1) }));
  }
  if (drawn) next.path_box = boxAfter(node, drawn, box);
  const built = buildSurfaceCommand(document, node.id.value, next);
  if (!built.ok) return built;
  if (dx === 0 && dy === 0 && box.width === oldBox.width && box.height === oldBox.height) return built;
  const { rect } = worldToLocalRect(page, sceneNodes, node.id.value, box);
  return {
    ok: true,
    batch: {
      ...built.batch,
      operations: built.batch.operations.map((op) =>
        op.kind === "UpdateNode" ? { ...op, patch: { ...op.patch, geometry: { ...node.geometry, ...rect } } } : op,
      ),
    },
  };
}

export type PenHit = { kind: "target"; nodeId: string; target: NetworkTarget } | { kind: "curved"; nodeId: string };

/** What the pen would join at `point`, topmost layer first. `curved`: a path whose handles rule it out. */
export function penTargetAt(
  page: Page | null,
  sceneNodes: readonly SceneBox[] | null,
  point: Vec2,
  vertexRadius: number,
  edgeTolerance: number,
): PenHit | null {
  if (!page) return null;
  let curved: PenHit | null = null;
  for (const node of [...page.nodes].reverse()) {
    if (!hasNetwork(node) && (node.surface?.curves?.length ?? 0) === 0) continue;
    // The curves of an icon are on its grid, not where they are drawn, and are not joined to.
    if (node.surface?.drawing_box || !isPlain(page, node)) continue;
    const origin = worldOrigin(node, sceneNodes);
    const local = { x: point.x - origin.x, y: point.y - origin.y };
    const network = hasNetwork(node) ? node.surface!.network! : networkFromCurves(node.surface!);
    if (!network) {
      if (!curved && hitSegment(node.surface!.curves!, local, edgeTolerance)) curved = { kind: "curved", nodeId: node.id.value };
      continue;
    }
    const target = hitTarget(network, local, vertexRadius, edgeTolerance);
    if (target) {
      return { kind: "target", nodeId: node.id.value, target: { ...target, point: { x: target.point.x + origin.x, y: target.point.y + origin.y } } };
    }
  }
  return curved;
}
