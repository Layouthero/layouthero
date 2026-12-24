/**
 * Boxes as the engine reports them: an upright box that the picture shows turned by `rotation`
 * degrees about its centre. The turn of the layers around it is already in both.
 */
export interface UprightRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TurnedBox extends UprightRect {
  rotation?: number;
}

interface Point {
  x: number;
  y: number;
}

const isUpright = (box: TurnedBox): boolean => {
  const rotation = box.rotation ?? 0;
  return !Number.isFinite(rotation) || rotation % 360 === 0;
};

/** Turn a point about a centre, clockwise on screen. */
export function turnPoint(point: Point, centre: Point, degrees: number): Point {
  if (!Number.isFinite(degrees) || degrees % 360 === 0) return point;
  const radians = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
  const [dx, dy] = [point.x - centre.x, point.y - centre.y];
  return { x: centre.x + dx * cos - dy * sin, y: centre.y + dx * sin + dy * cos };
}

export const centreOf = (box: UprightRect): Point => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

/** The point as seen from the box before it was turned. */
export function uprightPoint(box: TurnedBox, x: number, y: number): Point {
  return turnPoint({ x, y }, centreOf(box), -(box.rotation ?? 0));
}

export function turnedCorners(box: TurnedBox): Point[] {
  const { x, y, width, height } = box;
  return [
    { x, y },
    { x: x + width, y },
    { x: x + width, y: y + height },
    { x, y: y + height },
  ].map((corner) => turnPoint(corner, centreOf(box), box.rotation ?? 0));
}

function boundsOf(points: readonly Point[]): UprightRect {
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** The upright rectangle around the turned box. */
export function turnedBounds(box: TurnedBox): UprightRect {
  return isUpright(box) ? box : boundsOf(turnedCorners(box));
}

/** The rectangle around `box` as `parent` counts it: from the parent's corner, before the parent's turn. */
export function boundsInParent(box: TurnedBox, parent: TurnedBox): UprightRect {
  const bounds = isUpright(parent)
    ? turnedBounds(box)
    : boundsOf(turnedCorners(box).map((corner) => uprightPoint(parent, corner.x, corner.y)));
  return { x: bounds.x - parent.x, y: bounds.y - parent.y, width: bounds.width, height: bounds.height };
}

/** Where a layer with this authored geometry shows on the page when its free parent shows at `parent`. */
export function placedInParent(geometry: TurnedBox, parent: TurnedBox): TurnedBox {
  const box = { x: parent.x + geometry.x, y: parent.y + geometry.y, width: geometry.width, height: geometry.height };
  const rotation = (parent.rotation ?? 0) + (geometry.rotation ?? 0);
  if (isUpright(parent)) return { ...box, rotation };
  const centre = turnPoint(centreOf(box), centreOf(parent), parent.rotation!);
  return { ...box, x: centre.x - box.width / 2, y: centre.y - box.height / 2, rotation };
}

/** Less than this in either direction is rounding of the turn, not an overlap. */
const TOUCH = 0.01;

/** The rectangle around the area both boxes cover as they are shown; null when they share none. */
export function turnedOverlap(a: TurnedBox, b: TurnedBox): UprightRect | null {
  if (isUpright(a) && isUpright(b)) {
    const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
    const width = Math.min(a.x + a.width, b.x + b.width) - x;
    const height = Math.min(a.y + a.height, b.y + b.height) - y;
    return width > 0 && height > 0 ? { x, y, width, height } : null;
  }
  // Cut `a` by each side of `b`, seen from `b` before its turn.
  let area = turnedCorners(a).map((corner) => uprightPoint(b, corner.x, corner.y));
  const sides: Array<(p: Point) => number> = [
    (p) => p.x - b.x,
    (p) => b.x + b.width - p.x,
    (p) => p.y - b.y,
    (p) => b.y + b.height - p.y,
  ];
  for (const inside of sides) {
    area = area.flatMap((from, i) => {
      const to = area[(i + 1) % area.length]!;
      const [d0, d1] = [inside(from), inside(to)];
      const kept = d0 >= 0 ? [from] : [];
      if (d0 >= 0 === d1 >= 0) return kept;
      const t = d0 / (d0 - d1);
      return [...kept, { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }];
    });
    if (area.length === 0) return null;
  }
  const own = boundsOf(area);
  if (own.width <= TOUCH || own.height <= TOUCH) return null;
  return boundsOf(area.map((p) => turnPoint(p, centreOf(b), b.rotation ?? 0)));
}
