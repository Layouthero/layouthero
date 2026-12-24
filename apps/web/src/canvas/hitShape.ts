import type { NodeHitShape } from "@layouthero/renderer";

function windingNumber(ring: ReadonlyArray<readonly [number, number]>, x: number, y: number): number {
  let wind = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const [ax, ay] = ring[i]!;
    const [bx, by] = ring[(i + 1) % ring.length]!;
    const cross = (bx - ax) * (y - ay) - (x - ax) * (by - ay);
    if (ay <= y) {
      if (by > y && cross > 0) wind += 1;
    } else if (by <= y && cross < 0) {
      wind -= 1;
    }
  }
  return wind;
}

/** Point inside a convex polygon of either orientation (edges count as inside). */
function convexContains(poly: ReadonlyArray<readonly [number, number]>, x: number, y: number): boolean {
  let pos = false;
  let neg = false;
  for (let i = 0; i < poly.length; i += 1) {
    const [ax, ay] = poly[i]!;
    const [bx, by] = poly[(i + 1) % poly.length]!;
    const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    pos ||= cross > 0;
    neg ||= cross < 0;
  }
  return !(pos && neg);
}

/**
 * Point test against an engine-built hit shape: inside a filled region, a
 * stroke polygon or a stroke disc. The points are already rotated, placed and
 * widened by caps and joins by the engine, so this holds no transform math.
 */
export function hitShapeContains(shape: NodeHitShape, x: number, y: number): boolean {
  if (shape.regions.some((ring) => windingNumber(ring, x, y) !== 0)) return true;
  if (shape.polys.some((poly) => convexContains(poly, x, y))) return true;
  return shape.discs.some(([cx, cy, r]) => Math.hypot(x - cx, y - cy) <= r);
}
