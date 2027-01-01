/**
 * V5-F07, A008: the on-canvas handles of a shape, without the DOM. Places are screen px inside the box of the
 * layer as it stands upright; a turned layer turns them in the component.
 */
import { MAX_ARC_INNER, MAX_SHAPE_CORNERS, MAX_SHAPE_RADIUS, MIN_SHAPE_CORNERS, MIN_STAR_RATIO, type ArcShape, type LayerShape } from "@layouthero/core";

export type ShapeHandleId = "sides" | "points" | "radius" | "ratio" | "start" | "sweep" | "inner";

interface Point {
  x: number;
  y: number;
}
interface Size {
  width: number;
  height: number;
}

export interface HandleDrag {
  /** Where the handle was taken and where it is now, both as places of the handle. */
  from: Point;
  to: Point;
  /** The box on the screen. */
  size: Size;
  zoom: number;
  /** How far a handle stands from the edge, so that it does not lie on a resize handle. */
  inset: number;
  /** Shift: angles go in steps of 15°. */
  snap: boolean;
}

/** Screen px of a drag for one side or point more. */
const COUNT_STEP_PX = 8;
const ANGLE_STEP = 15;
/** A plain ellipse as the arc a drag starts from. */
const WHOLE: ArcShape = { kind: "arc", start: 0, sweep: 360, inner: 0 };

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const hundredth = (value: number): number => Math.round(value * 100) / 100;
const radians = (degrees: number): number => (degrees * Math.PI) / 180;
/** 0 to 360, without 360. */
const turn = (degrees: number): number => ((degrees % 360) + 360) % 360;
/** -180 to 180, with 180. */
const half = (degrees: number): number => {
  const value = turn(degrees);
  return value > 180 ? value - 360 : value;
};

/** A place in the box as a part of the half sides, from the middle: the space in which the shape is round. */
const unit = (at: Point, size: Size): Point => ({ x: (at.x - size.width / 2) / (size.width / 2 || 1), y: (at.y - size.height / 2) / (size.height / 2 || 1) });
const angleOf = (at: Point, size: Size): number => {
  const { x, y } = unit(at, size);
  return (Math.atan2(y, x) * 180) / Math.PI;
};
const onEllipse = (size: Size, degrees: number, reach: number): Point => ({
  x: size.width / 2 + (size.width / 2) * reach * Math.cos(radians(degrees)),
  y: size.height / 2 + (size.height / 2) * reach * Math.sin(radians(degrees)),
});
/** A place moved towards the middle by so many px. */
const inward = (at: Point, size: Size, by: number): Point => {
  const [dx, dy] = [at.x - size.width / 2, at.y - size.height / 2];
  const length = Math.hypot(dx, dy);
  const part = length === 0 ? 0 : Math.max(0, length - by) / length;
  return { x: size.width / 2 + dx * part, y: size.height / 2 + dy * part };
};
/** The first inner corner of a star stands half a step after the top. */
const innerCorner = (points: number): number => -90 + 180 / points;

export function shapeHandleSpots(shape: LayerShape | null, size: Size, zoom: number, inset: number): Array<{ id: ShapeHandleId } & Point> {
  const side: Point = { x: size.width - inset, y: size.height / 2 };
  if (shape?.kind === "polygon" || shape?.kind === "star") {
    const radius = { id: "radius" as const, x: size.width / 2, y: clamp(inset + (shape.radius ?? 0) * zoom, 0, size.height / 2) };
    if (shape.kind === "polygon") return [{ id: "sides", ...side }, radius];
    return [{ id: "points", ...side }, { id: "ratio", ...onEllipse(size, innerCorner(shape.points), shape.ratio) }, radius];
  }
  const arc = shape ?? WHOLE;
  const spots: Array<{ id: ShapeHandleId } & Point> = [{ id: "sweep", ...inward(onEllipse(size, arc.start + arc.sweep, 1), size, inset) }];
  if (!shape) return spots;
  // Near a full turn the two ends are one place.
  if (arc.sweep <= 345) spots.push({ id: "start", ...inward(onEllipse(size, arc.start, 1), size, inset) });
  spots.push({ id: "inner", ...onEllipse(size, arc.start + arc.sweep / 2, arc.inner) });
  return spots;
}

/**
 * Where a handle is drawn: never within `clear` of the middle, where a press is meant to move the layer. It is pushed
 * out its own way, or up when it is the middle itself. A drag still starts from the handle's own place, so no value
 * jumps. The hole of an ellipse is the exception: at none it is the middle.
 */
export function clearOfMiddle(spot: { id: ShapeHandleId } & Point, size: Size, clear: number): Point {
  const [dx, dy] = [spot.x - size.width / 2, spot.y - size.height / 2];
  const away = Math.hypot(dx, dy);
  if (spot.id === "inner" || away >= clear) return { x: spot.x, y: spot.y };
  const [ux, uy] = away === 0 ? [0, -1] : [dx / away, dy / away];
  return { x: size.width / 2 + ux * clear, y: size.height / 2 + uy * clear };
}

/**
 * The places the handles of one shape are drawn at. The inner corner of a star can come to lie on another of its
 * handles, more so the more points there are: it then goes further out along its own way, until the middle of each
 * handle is `reach` from it and can be pressed.
 */
export function drawnHandles(spots: Array<{ id: ShapeHandleId } & Point>, size: Size, clear: number, reach: number): Array<{ id: ShapeHandleId } & Point> {
  const drawn = spots.map((spot) => ({ id: spot.id, ...clearOfMiddle(spot, size, clear) }));
  if (drawn.some((spot) => spot.id === "sweep")) return apart(drawn, size, clear, reach);
  const corner = drawn.find((spot) => spot.id === "ratio");
  if (!corner) return drawn;
  const [dx, dy] = [corner.x - size.width / 2, corner.y - size.height / 2];
  const away = Math.hypot(dx, dy);
  if (away === 0) return drawn;
  const others = drawn.filter((spot) => spot !== corner);
  for (let further = away; further <= away + 2 * reach; further += 1) {
    const at = { x: size.width / 2 + (dx / away) * further, y: size.height / 2 + (dy / away) * further };
    if (others.some((other) => Math.hypot(other.x - at.x, other.y - at.y) < reach)) continue;
    Object.assign(corner, at);
    break;
  }
  return drawn;
}

/**
 * The handles of an arc, each `reach` from the others: on a very thin one the two ends and the hole are one place.
 * One that lies on another goes to the nearest free place inside the box, the start by preference back against the
 * sweep and the hole towards the middle. The values stay where they are; only the handle stands beside its place.
 */
function apart(drawn: Array<{ id: ShapeHandleId } & Point>, size: Size, clear: number, reach: number): Array<{ id: ShapeHandleId } & Point> {
  const placed: Point[] = [];
  return drawn.map((spot) => {
    const free = ({ x, y }: Point): boolean =>
      x >= 0 && x <= size.width && y >= 0 && y <= size.height && placed.every((other) => Math.hypot(other.x - x, other.y - y) >= reach);
    let at: Point = { x: spot.x, y: spot.y };
    if (!free(at)) {
      const outward = Math.atan2(spot.y - size.height / 2, spot.x - size.width / 2);
      const first = outward + (spot.id === "inner" ? Math.PI : -Math.PI / 2);
      search: for (let away = 1; away <= 4 * reach; away += 1) {
        for (let step = 0; step < 24; step += 1) {
          // 0, then 15° to one side and the other, and so on round.
          const angle = first + radians(15 * Math.ceil(step / 2) * (step % 2 === 0 ? 1 : -1));
          const next = { x: spot.x + away * Math.cos(angle), y: spot.y + away * Math.sin(angle) };
          if (!free(next) || (spot.id !== "inner" && Math.hypot(next.x - size.width / 2, next.y - size.height / 2) < clear)) continue;
          at = next;
          break search;
        }
      }
    }
    placed.push(at);
    return { id: spot.id, ...at };
  });
}

/** The values after a drag of one handle from where it was taken. `shape` is the one the drag began with. */
export function draggedShape(shape: LayerShape | null, id: ShapeHandleId, drag: HandleDrag, previous: LayerShape | null = shape): LayerShape {
  const { from, to, size, zoom, inset, snap } = drag;
  const base = shape ?? WHOLE;
  const step = (value: number) => (snap ? Math.round(value / ANGLE_STEP) * ANGLE_STEP : Math.round(value));
  if (base.kind !== "arc") {
    if (id === "radius") return { ...base, radius: clamp(Math.round((to.y - inset) / zoom), 0, MAX_SHAPE_RADIUS) };
    if (id === "ratio" && base.kind === "star") {
      const angle = radians(innerCorner(base.points));
      const at = unit(to, size);
      return { ...base, ratio: clamp(hundredth(at.x * Math.cos(angle) + at.y * Math.sin(angle)), MIN_STAR_RATIO, 1) };
    }
    const more = Math.round((from.y - to.y) / COUNT_STEP_PX);
    return base.kind === "polygon"
      ? { ...base, sides: clamp(base.sides + more, MIN_SHAPE_CORNERS, MAX_SHAPE_CORNERS) }
      : { ...base, points: clamp(base.points + more, MIN_SHAPE_CORNERS, MAX_SHAPE_CORNERS) };
  }
  if (id === "inner") {
    const at = unit(to, size);
    return { ...base, inner: clamp(hundredth(Math.hypot(at.x, at.y)), 0, MAX_ARC_INNER) };
  }
  if (id === "start") return { ...base, start: half(step(angleOf(to, size))) };
  const last = previous?.kind === "arc" ? previous.sweep : WHOLE.sweep;
  let sweep = turn(angleOf(to, size) - base.start);
  // The pointer passing the start must not jump from a whole turn to nothing, or back.
  if (last >= 270 && sweep < 90) sweep = 360;
  else if (last <= 90 && sweep > 270) sweep = 0;
  return { ...base, sweep: clamp(step(sweep), 1, 360) };
}

/** One value one step up or down, as an arrow key does it. */
export function nudgedShape(shape: LayerShape | null, id: ShapeHandleId, direction: 1 | -1, large: boolean): LayerShape {
  const base = shape ?? WHOLE;
  const by = direction * (large ? 10 : 1);
  if (base.kind !== "arc") {
    if (id === "radius") return { ...base, radius: clamp((base.radius ?? 0) + by, 0, MAX_SHAPE_RADIUS) };
    if (id === "ratio" && base.kind === "star") return { ...base, ratio: clamp(hundredth(base.ratio + by / 100), MIN_STAR_RATIO, 1) };
    return base.kind === "polygon"
      ? { ...base, sides: clamp(base.sides + by, MIN_SHAPE_CORNERS, MAX_SHAPE_CORNERS) }
      : { ...base, points: clamp(base.points + by, MIN_SHAPE_CORNERS, MAX_SHAPE_CORNERS) };
  }
  const degrees = direction * (large ? ANGLE_STEP : 1);
  if (id === "inner") return { ...base, inner: clamp(hundredth(base.inner + by / 100), 0, MAX_ARC_INNER) };
  if (id === "start") return { ...base, start: half(base.start + degrees) };
  return { ...base, sweep: clamp(base.sweep + degrees, 1, 360) };
}
