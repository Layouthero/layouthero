import { describe, expect, test } from "vitest";
import { GeometryCache } from "./geometryCache.ts";
import {
  applyMatrix,
  boundsOfPoints,
  flattenPath,
  translateMatrix,
  type VectorPath,
} from "./precision.ts";

function sampleCurvedPath(outX: number): VectorPath {
  return {
    id: "curve-1",
    closed: true,
    anchors: [
      {
        id: "a1",
        x: 0,
        y: 0,
        inHandle: null,
        outHandle: { x: outX, y: -12 },
        type: "corner",
      },
      {
        id: "a2",
        x: 60,
        y: 0,
        inHandle: { x: 45, y: -12 },
        outHandle: { x: 70, y: 20 },
        type: "smooth",
      },
      {
        id: "a3",
        x: 60,
        y: 50,
        inHandle: null,
        outHandle: null,
        type: "corner",
      },
    ],
  };
}

describe("PF10 GeometryCache", () => {
  test("100 translations reuse local curve tessellation and control point change rebuilds once", () => {
    const cache = new GeometryCache(16);
    const localShape = sampleCurvedPath(20);

    for (let i = 0; i < 100; i += 1) {
      const translated = cache.transform(localShape, translateMatrix(i * 3, i * 1.5), 0.05);
      expect(translated.cacheHit).toBe(i > 0);
    }

    const statsAfterTranslate = cache.stats();
    expect(statsAfterTranslate.tessellations).toBe(1);
    expect(statsAfterTranslate.hits).toBe(99);
    expect(statsAfterTranslate.misses).toBe(1);

    const editedShape = sampleCurvedPath(32);
    const edited = cache.transform(editedShape, translateMatrix(12, 8), 0.05);
    expect(edited.cacheHit).toBe(false);
    const uncached = flattenPath(editedShape, 0.05).map((pt) =>
      applyMatrix(translateMatrix(12, 8), pt),
    );
    expect(edited.points).toEqual(uncached);
    expect(cache.stats().tessellations).toBe(2);
  });

  test("negative test: after LRU eviction, recomputed geometry matches uncached exactly", () => {
    const cache = new GeometryCache(2);
    const shapeA = sampleCurvedPath(15);
    const shapeB = sampleCurvedPath(25);
    const shapeC = sampleCurvedPath(35);

    cache.transform(shapeA, translateMatrix(0, 0), 0.05);
    cache.transform(shapeB, translateMatrix(0, 0), 0.05);
    // Evicts shapeA cleanly.
    cache.transform(shapeC, translateMatrix(0, 0), 0.05);

    expect(cache.stats().evictions).toBe(1);
    expect(cache.stats().entries).toBe(2);

    const matrix = translateMatrix(44, -18);
    const recomputed = cache.transform(shapeA, matrix, 0.05);
    const uncachedPoints = flattenPath(shapeA, 0.05).map((pt) => applyMatrix(matrix, pt));
    expect(recomputed.cacheHit).toBe(false);
    expect(recomputed.points).toEqual(uncachedPoints);
    expect(recomputed.bounds).toEqual(boundsOfPoints(uncachedPoints));
    expect(cache.stats().evictions).toBe(2);
    expect(cache.stats().tessellations).toBe(4);
  });
});
