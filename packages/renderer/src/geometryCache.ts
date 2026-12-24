import {
  applyMatrix,
  boundsOfPoints,
  canonicalPathJson,
  flattenPath,
  type Bounds,
  type Matrix2D,
  type Vec2,
  type VectorPath,
} from "./precision.ts";

export const DEFAULT_GEOMETRY_CACHE_MAX_ENTRIES = 256;

export interface LocalTessellatedGeometry {
  key: string;
  points: readonly Vec2[];
  localBounds: Bounds;
}

export interface GeometryCacheStats {
  hits: number;
  misses: number;
  tessellations: number;
  evictions: number;
  entries: number;
  maxEntries: number;
}

export interface TransformedGeometryResult {
  points: Vec2[];
  bounds: Bounds;
  cacheHit: boolean;
  key: string;
}

/**
 * Canonical cache key for local vector curve geometry only (excludes path id and transform).
 */
export function localGeometryCacheKey(path: VectorPath, tolerance = 0.01): string {
  const normalized: VectorPath = {
    id: "",
    closed: path.closed,
    anchors: path.anchors,
  };
  return `${tolerance}:${canonicalPathJson(normalized)}`;
}

/**
 * Bounded LRU cache mapping local vector curve geometry (independent of `Matrix2D`)
 * to flattened polyline vertices. Translating/scaling/rotating via `Matrix2D` reuses
 * cached local vertices without rebuilding curves.
 */
export class GeometryCache {
  private readonly maxEntries: number;
  private readonly entries = new Map<string, LocalTessellatedGeometry>();
  private hits = 0;
  private misses = 0;
  private tessellations = 0;
  private evictions = 0;

  constructor(maxEntries = DEFAULT_GEOMETRY_CACHE_MAX_ENTRIES) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
  }

  getOrFlatten(
    path: VectorPath,
    tolerance = 0.01,
  ): { geometry: LocalTessellatedGeometry; hit: boolean } {
    const key = localGeometryCacheKey(path, tolerance);
    const existing = this.entries.get(key);
    if (existing) {
      // Refresh LRU position.
      this.entries.delete(key);
      this.entries.set(key, existing);
      this.hits += 1;
      return { geometry: existing, hit: true };
    }

    this.misses += 1;
    if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
        this.evictions += 1;
      }
    }

    const points = flattenPath(path, tolerance);
    const geometry: LocalTessellatedGeometry = {
      key,
      points,
      localBounds: boundsOfPoints(points),
    };
    this.tessellations += 1;
    this.entries.set(key, geometry);
    return { geometry, hit: false };
  }

  transform(
    path: VectorPath,
    matrix: Matrix2D,
    tolerance = 0.01,
  ): TransformedGeometryResult {
    const { geometry, hit } = this.getOrFlatten(path, tolerance);
    const points = geometry.points.map((pt) => applyMatrix(matrix, pt));
    return {
      points,
      bounds: boundsOfPoints(points),
      cacheHit: hit,
      key: geometry.key,
    };
  }

  invalidate(path: VectorPath, tolerance = 0.01): boolean {
    return this.entries.delete(localGeometryCacheKey(path, tolerance));
  }

  clear(): void {
    this.entries.clear();
    this.hits = 0;
    this.misses = 0;
    this.tessellations = 0;
    this.evictions = 0;
  }

  stats(): GeometryCacheStats {
    return {
      hits: this.hits,
      misses: this.misses,
      tessellations: this.tessellations,
      evictions: this.evictions,
      entries: this.entries.size,
      maxEntries: this.maxEntries,
    };
  }
}
