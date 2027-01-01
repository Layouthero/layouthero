// V5-F07 "Pencil", `paint.path-box.1`: `surface.path_box` is the size the points of a path were written for. They
// are drawn times box/path_box, so a resize stretches the path and nothing rewrites its points. Stroke widths and
// heads keep their size. The Rust core (`path_box.rs`) does the same; the cases are shared.
import { MAX_COORDINATE, type Node } from "./index";
import type { NodeSurface, Vec2 } from "./surface";

export const PATH_BOX_FEATURE = "paint.path-box.1";

export interface PathBoxSize {
  width: number;
  height: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const side = (value: unknown): boolean => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_COORDINATE;

/** Why a stored surface's `path_box` is refused, or null. */
export function pathBoxError(surface: { path_box?: unknown; drawing_box?: unknown }): string | null {
  const value = surface.path_box;
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) return "path_box must be an object";
  const unknown = Object.keys(value).find((key) => key !== "width" && key !== "height");
  if (unknown !== undefined) return `path_box has an unknown field "${unknown}"`;
  if (!side(value.width) || !side(value.height)) return `path_box.width and path_box.height must be from 0 to ${MAX_COORDINATE}`;
  // An icon's grid fits its curves into the box itself.
  if (surface.drawing_box !== undefined && surface.drawing_box !== null) return "path_box cannot be used together with drawing_box";
  return null;
}

/** Whether a raw layer needs `paint.path-box.1`. */
export function nodeUsesPathBox(node: Record<string, unknown>): boolean {
  return isRecord(node.surface) && node.surface.path_box !== undefined && node.surface.path_box !== null;
}

/**
 * The surface with its points as they are drawn in a box of `width` by `height`, without `path_box`. The same
 * object when the surface has none.
 */
export function stretchedSurface(surface: NodeSurface, width: number, height: number): NodeSurface {
  if (!surface.path_box) return surface;
  const { path_box: box, ...out } = surface;
  // Multiply before dividing, so the box the points were written for gives them back exactly.
  const x = (value: number): number => (box.width > 0 ? (value * width) / box.width : value);
  const y = (value: number): number => (box.height > 0 ? (value * height) / box.height : value);
  const at = (point: Vec2): Vec2 => ({ x: x(point.x), y: y(point.y) });
  if (out.curves) out.curves = out.curves.map((curve) => ({ id: curve.id, p0: at(curve.p0), c1: at(curve.c1), c2: at(curve.c2), p1: at(curve.p1) }));
  if (out.network) out.network = { ...out.network, vertices: out.network.vertices.map((vertex) => ({ ...vertex, x: x(vertex.x), y: y(vertex.y) })) };
  return out;
}

/** The layer as it is drawn in its own box: points stretched and `path_box` gone. The same layer without one. */
export function stretchedNode<T extends Pick<Node, "surface" | "geometry">>(node: T): T {
  if (!node.surface?.path_box) return node;
  return { ...node, surface: stretchedSurface(node.surface, node.geometry.width, node.geometry.height) };
}

/** A surface that holds points of its own: curves, or a network with a corner. */
export function hasPathPoints(surface: NodeSurface | null | undefined): boolean {
  return (surface?.curves?.length ?? 0) > 0 || (surface?.network?.vertices.length ?? 0) > 0;
}

const points = (surface: NodeSurface | null | undefined): string => JSON.stringify([surface?.curves ?? [], surface?.network ?? null]);

type Sized = Pick<Node, "geometry" | "size_mode" | "placement" | "surface">;

/**
 * For a path made before `path_box`: the command that changes its size, size mode or placement writes down the
 * size it had. A command that brings new points says itself what they are written for. `resized` is for a change
 * that leaves the layer's own fields alone, such as a size for one width range.
 */
export function holdPathBox(before: Sized, node: Node, resized = false): void {
  const surface = node.surface;
  if (!surface || surface.path_box || surface.drawing_box || node.shape || !hasPathPoints(surface)) return;
  const changed =
    resized ||
    before.geometry.width !== node.geometry.width ||
    before.geometry.height !== node.geometry.height ||
    JSON.stringify(before.size_mode) !== JSON.stringify(node.size_mode) ||
    JSON.stringify(before.placement ?? null) !== JSON.stringify(node.placement ?? null);
  if (!changed || points(before.surface) !== points(surface)) return;
  const { width, height } = before.geometry;
  node.surface = { ...surface, path_box: before.surface?.path_box ?? { width, height } };
}
