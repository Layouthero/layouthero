// The geometry of gradient handles (A064) and of reversing and turning a gradient (A066). A gradient is measured in
// fractions of the box of its layer, `u` across and `v` down, as the engine samples it.
import { sampleGradient, type Gradient, type GradientStop } from "@layouthero/core";

export type HandleId = "start" | "end" | "center" | "radius" | "angle" | `stop:${string}`;

export interface Point {
  u: number;
  v: number;
}

export interface Handle extends Point {
  id: HandleId;
}

export interface Size {
  width: number;
  height: number;
}

export interface MoveOptions {
  /** The box of the layer in px: snapping is judged in px, as a person sees it. */
  size: Size;
  /** Points to the edges and the center of the box, stops to halves. */
  snap: boolean;
  /** Directions to steps of 15 degrees (Shift). */
  angles?: boolean;
}

/** How far from the center the angle of a cone is held, in fractions of the box. */
const CONE_REACH = 0.35;
const LEAST_RADIUS = 0.001;
const SNAP_PX = 8;
const SNAP_DEGREES = 15;

const round = (value: number): number => Number(value.toFixed(4)) + 0;
const clamp = (value: number): number => Math.min(1, Math.max(0, value));
const turn = (degrees: number): number => round(((degrees % 360) + 360) % 360);
const radians = (degrees: number): number => (degrees * Math.PI) / 180;
const degreesOf = (du: number, dv: number): number => (Math.atan2(dv, du) * 180) / Math.PI;

/** Where a stop stands on the handles. */
function stopPoint(gradient: Gradient, offset: number): Point {
  if (gradient.kind === "linear") return { u: gradient.x0 + (gradient.x1 - gradient.x0) * offset, v: gradient.y0 + (gradient.y1 - gradient.y0) * offset };
  if (gradient.kind === "radial") return { u: gradient.cx + gradient.r * offset, v: gradient.cy };
  const angle = radians(gradient.rotation + offset * 360);
  return { u: gradient.cx + CONE_REACH * Math.cos(angle), v: gradient.cy + CONE_REACH * Math.sin(angle) };
}

export function handlePoints(gradient: Gradient): Handle[] {
  const own: Handle[] =
    gradient.kind === "linear"
      ? [{ id: "start", u: gradient.x0, v: gradient.y0 }, { id: "end", u: gradient.x1, v: gradient.y1 }]
      : gradient.kind === "radial"
        ? [{ id: "center", u: gradient.cx, v: gradient.cy }, { id: "radius", u: gradient.cx + gradient.r, v: gradient.cy }]
        : [
            { id: "center", u: gradient.cx, v: gradient.cy },
            // Past the ring of stops, so that it is not covered by the stop of offset 0.
            { id: "angle", u: gradient.cx + CONE_REACH * 1.35 * Math.cos(radians(gradient.rotation)), v: gradient.cy + CONE_REACH * 1.35 * Math.sin(radians(gradient.rotation)) },
          ];
  return [...own, ...gradient.stops.map((stop): Handle => ({ id: `stop:${stop.id}`, ...stopPoint(gradient, stop.offset) }))];
}

const withStop = (gradient: Gradient, id: string, offset: number): Gradient => ({
  ...gradient,
  stops: gradient.stops.map((stop) => (stop.id === id ? { ...stop, offset: round(clamp(offset)) } : stop)),
});

/** An edge or the middle of the box, when the point is within a few px of it. */
function onGuide(value: number, length: number): number {
  return [0, 0.5, 1].find((guide) => Math.abs(value - guide) * length <= SNAP_PX) ?? value;
}

const snapPoint = (point: Point, { size, snap }: MoveOptions): Point =>
  snap ? { u: onGuide(point.u, size.width), v: onGuide(point.v, size.height) } : point;

/** The other end of a line stays; the moved one goes to a step of 15 degrees as seen, at the length it had. */
function snapLine(from: Point, to: Point, size: Size): Point {
  const [dx, dy] = [(to.u - from.u) * size.width, (to.v - from.v) * size.height];
  const length = Math.hypot(dx, dy);
  const angle = radians(Math.round(degreesOf(dx, dy) / SNAP_DEGREES) * SNAP_DEGREES);
  if (!(size.width > 0) || !(size.height > 0)) return to;
  return { u: from.u + (length * Math.cos(angle)) / size.width, v: from.v + (length * Math.sin(angle)) / size.height };
}

/** The offset of a stop dragged to `point`. */
function offsetAt(gradient: Gradient, stop: GradientStop, point: Point): number {
  if (gradient.kind === "linear") {
    const [du, dv] = [gradient.x1 - gradient.x0, gradient.y1 - gradient.y0];
    const length = du * du + dv * dv;
    return length === 0 ? stop.offset : ((point.u - gradient.x0) * du + (point.v - gradient.y0) * dv) / length;
  }
  if (gradient.kind === "radial") return gradient.r === 0 ? stop.offset : (point.u - gradient.cx) / gradient.r;
  const share = turn(degreesOf(point.u - gradient.cx, point.v - gradient.cy) - gradient.rotation) / 360;
  // 0 and 1 are the same direction: the stop keeps to the end it is near.
  return Math.abs(share - stop.offset) > 0.5 ? (stop.offset > 0.5 ? 1 : 0) : share;
}

export function moveHandle(gradient: Gradient, id: HandleId, pointer: Point, options: MoveOptions): Gradient {
  if (id.startsWith("stop:")) {
    const stop = gradient.stops.find((item) => `stop:${item.id}` === id);
    if (!stop) return gradient;
    let offset = offsetAt(gradient, stop, pointer);
    if (options.snap) offset = [0, 0.5, 1].find((guide) => Math.abs(offset - guide) <= 0.05) ?? offset;
    return withStop(gradient, stop.id, offset);
  }
  if (gradient.kind === "linear" && (id === "start" || id === "end")) {
    const other = id === "start" ? { u: gradient.x1, v: gradient.y1 } : { u: gradient.x0, v: gradient.y0 };
    let point = snapPoint(pointer, options);
    // Where no guide holds it, the direction does.
    if (options.angles && point.u === pointer.u && point.v === pointer.v) point = snapLine(other, pointer, options.size);
    return id === "start"
      ? { ...gradient, x0: round(point.u), y0: round(point.v) }
      : { ...gradient, x1: round(point.u), y1: round(point.v) };
  }
  if (gradient.kind !== "linear" && id === "center") {
    const point = snapPoint(pointer, options);
    return { ...gradient, cx: round(point.u), cy: round(point.v) };
  }
  if (gradient.kind === "radial" && id === "radius") {
    return { ...gradient, r: Math.max(LEAST_RADIUS, round(Math.hypot(pointer.u - gradient.cx, pointer.v - gradient.cy))) };
  }
  if (gradient.kind === "angular" && id === "angle") {
    let degrees = degreesOf(pointer.u - gradient.cx, pointer.v - gradient.cy);
    if (options.angles) degrees = Math.round(degrees / SNAP_DEGREES) * SNAP_DEGREES;
    return { ...gradient, rotation: turn(degrees) };
  }
  return gradient;
}

/**
 * The arrows on a focused handle: `dx` and `dy` are steps of 1 or 10. A point moves that many px; a stop that many
 * percent, the angle of a cone that many degrees.
 */
export function nudgeHandle(gradient: Gradient, id: HandleId, dx: number, dy: number, size: Size): Gradient {
  const step = dx || dy;
  if (id.startsWith("stop:")) {
    const stop = gradient.stops.find((item) => `stop:${item.id}` === id);
    return stop ? withStop(gradient, stop.id, stop.offset + step / 100) : gradient;
  }
  if (gradient.kind === "angular" && id === "angle") return { ...gradient, rotation: turn(gradient.rotation + step) };
  const [du, dv] = [size.width > 0 ? dx / size.width : 0, size.height > 0 ? dy / size.height : 0];
  if (gradient.kind === "radial" && id === "radius") {
    return { ...gradient, r: Math.max(LEAST_RADIUS, round(gradient.r + (du || dv))) };
  }
  if (gradient.kind === "linear") {
    if (id === "start") return { ...gradient, x0: round(gradient.x0 + du), y0: round(gradient.y0 + dv) };
    return { ...gradient, x1: round(gradient.x1 + du), y1: round(gradient.y1 + dv) };
  }
  return { ...gradient, cx: round(gradient.cx + du), cy: round(gradient.cy + dv) };
}

/** A stop halfway to the next one (after the last: to the one before), of the color the gradient has there. */
export function addStopAfter(gradient: Gradient, stopId: string): { gradient: Gradient; added: string } | null {
  const sorted = [...gradient.stops].sort((a, b) => a.offset - b.offset);
  const index = sorted.findIndex((stop) => stop.id === stopId);
  if (index < 0 || sorted.length < 2) return null;
  const [one, two] = index === sorted.length - 1 ? [sorted[index - 1]!, sorted[index]!] : [sorted[index]!, sorted[index + 1]!];
  const offset = round((one.offset + two.offset) / 2);
  const between = { kind: "linear" as const, x0: 0, y0: 0, x1: 1, y1: 0, stops: sorted };
  const color = sampleGradient(between, offset, 0);
  let number = gradient.stops.length + 1;
  while (gradient.stops.some((stop) => stop.id === `s${number}`)) number += 1;
  const added = `s${number}`;
  const stops = [...gradient.stops, { id: added, offset, color }].sort((a, b) => a.offset - b.offset);
  return { gradient: { ...gradient, stops }, added };
}

export function reverseGradient<T extends Gradient>(gradient: T): T {
  return { ...gradient, stops: gradient.stops.map((stop) => ({ ...stop, offset: round(1 - stop.offset) })).reverse() };
}

/** A quarter turn clockwise, or null where a turn changes nothing. */
export function rotateGradient(gradient: Gradient): Gradient | null {
  if (gradient.kind === "radial") return null;
  if (gradient.kind === "angular") return { ...gradient, rotation: turn(gradient.rotation + 90) };
  const about = (u: number, v: number): [number, number] => [round(0.5 - (v - 0.5)), round(0.5 + (u - 0.5))];
  const [x0, y0] = about(gradient.x0, gradient.y0);
  const [x1, y1] = about(gradient.x1, gradient.y1);
  return { ...gradient, x0, y0, x1, y1 };
}
