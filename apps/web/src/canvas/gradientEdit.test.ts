// A064 and A066: handles of a gradient on the canvas, and reversing and turning it.
import { describe, expect, it } from "vitest";
import type { AngularGradient, Gradient, LinearGradient, RadialGradient } from "@layouthero/core";
import { addStopAfter, handlePoints, moveHandle, nudgeHandle, reverseGradient, rotateGradient, type MoveOptions } from "./gradientEdit.ts";

const color = (r: number, a = 255) => ({ r, g: 0, b: 0, a });
const stops = [{ id: "a", offset: 0, color: color(0) }, { id: "b", offset: 0.25, color: color(80) }, { id: "c", offset: 1, color: color(200) }];
const linear: LinearGradient = { kind: "linear", x0: 0, y0: 0.5, x1: 1, y1: 0.5, stops };
const radial: RadialGradient = { kind: "radial", cx: 0.5, cy: 0.5, r: 0.5, stops };
const conic: AngularGradient = { kind: "angular", cx: 0.5, cy: 0.5, rotation: 0, stops };

/** A box twice as wide as high, and 8 px of snapping. */
const free: MoveOptions = { size: { width: 200, height: 100 }, snap: false };
const snapped: MoveOptions = { ...free, snap: true, angles: true };
const at = (gradient: Gradient, id: string) => handlePoints(gradient).find((point) => point.id === id)!;

describe("handles", () => {
  it("stand at the ends, center, radius, angle and stops", () => {
    expect(handlePoints(linear).map((point) => point.id)).toEqual(["start", "end", "stop:a", "stop:b", "stop:c"]);
    expect(at(linear, "start")).toMatchObject({ u: 0, v: 0.5 });
    expect(at(linear, "stop:b")).toMatchObject({ u: 0.25, v: 0.5 });
    expect(handlePoints(radial).map((point) => point.id)).toEqual(["center", "radius", "stop:a", "stop:b", "stop:c"]);
    expect(at(radial, "radius")).toMatchObject({ u: 1, v: 0.5 });
    expect(at(radial, "stop:b")).toMatchObject({ u: 0.625, v: 0.5 });
    expect(handlePoints(conic).map((point) => point.id)).toEqual(["center", "angle", "stop:a", "stop:b", "stop:c"]);
    expect(at(conic, "angle").u).toBeGreaterThan(0.5);
    // A quarter turn of the box is downwards on the screen.
    expect(at(conic, "stop:b")).toMatchObject({ u: 0.5 });
    expect(at(conic, "stop:b").v).toBeGreaterThan(0.5);
  });

  it("move an end, a center and a radius to the pointer", () => {
    expect(moveHandle(linear, "end", { u: 0.3, v: 0.9 }, free)).toMatchObject({ x0: 0, y0: 0.5, x1: 0.3, y1: 0.9 });
    expect(moveHandle(radial, "center", { u: 0.2, v: 0.3 }, free)).toMatchObject({ cx: 0.2, cy: 0.3, r: 0.5 });
    expect(moveHandle(radial, "radius", { u: 0.5, v: 0.8 }, free)).toMatchObject({ r: 0.3 });
    expect(moveHandle(radial, "radius", { u: 0.5, v: 0.5 }, free)).toMatchObject({ r: 0.001 });
    expect(moveHandle(conic, "angle", { u: 0.5, v: 0.9 }, free)).toMatchObject({ rotation: 90 });
    expect(moveHandle(conic, "angle", { u: 0.5, v: 0.1 }, free)).toMatchObject({ rotation: 270 });
  });

  it("move a stop along the line or around the center, and keep it between 0 and 1", () => {
    const offset = (gradient: Gradient, id: string) => gradient.stops.find((stop) => stop.id === id)!.offset;
    expect(offset(moveHandle(linear, "stop:b", { u: 0.6, v: 0.1 }, free), "b")).toBe(0.6);
    expect(offset(moveHandle(linear, "stop:b", { u: 3, v: 0.5 }, free), "b")).toBe(1);
    expect(offset(moveHandle(radial, "stop:b", { u: 0.75, v: 0.5 }, free), "b")).toBe(0.5);
    expect(offset(moveHandle(conic, "stop:b", { u: 0.1, v: 0.5 }, free), "b")).toBe(0.5);
    // Past the end of the turn it stays at the end it came from.
    expect(offset(moveHandle(conic, "stop:c", { u: 0.9, v: 0.52 }, free), "c")).toBeGreaterThan(0.9);
    expect(offset(moveHandle(conic, "stop:a", { u: 0.9, v: 0.48 }, free), "a")).toBeLessThan(0.1);
  });

  it("snap points to edges and center and stops to halves, and angles to 15 degrees only with Shift", () => {
    const unturned: MoveOptions = { ...free, snap: true };
    expect(moveHandle(linear, "end", { u: 0.146, v: 0.773 }, unturned)).toMatchObject({ x1: 0.146, y1: 0.773 });
    expect(moveHandle(conic, "angle", { u: 0.9, v: 0.72 }, unturned)).not.toMatchObject({ rotation: 30 });
    // 200 x 100 px: 40 px from (0, 50 px) at 43 degrees of the screen, near no edge, goes to 45.
    const turned = moveHandle(linear, "end", { u: 0.146, v: 0.773 }, snapped) as LinearGradient;
    const angle = (Math.atan2((turned.y1 - turned.y0) * 100, (turned.x1 - turned.x0) * 200) * 180) / Math.PI;
    expect(angle).toBeCloseTo(45, 1);
    expect(moveHandle(radial, "center", { u: 0.52, v: 0.04 }, snapped)).toMatchObject({ cx: 0.5, cy: 0 });
    expect(moveHandle(conic, "angle", { u: 0.9, v: 0.72 }, snapped)).toMatchObject({ rotation: 30 });
    expect(moveHandle(linear, "stop:b", { u: 0.52, v: 0.5 }, snapped).stops[1]!.offset).toBe(0.5);
  });

  it("move by the arrows: a point by pixels, a stop by percent", () => {
    expect(nudgeHandle(linear, "end", -10, 1, free.size)).toMatchObject({ x1: 0.95, y1: 0.51 });
    expect(nudgeHandle(radial, "radius", 10, 0, free.size)).toMatchObject({ r: 0.55 });
    expect(nudgeHandle(conic, "angle", 1, 0, free.size)).toMatchObject({ rotation: 1 });
    expect(nudgeHandle(conic, "angle", -10, 0, free.size)).toMatchObject({ rotation: 350 });
    expect(nudgeHandle(linear, "stop:b", 10, 0, free.size).stops[1]!.offset).toBe(0.35);
    expect(nudgeHandle(linear, "stop:a", -1, 0, free.size).stops[0]!.offset).toBe(0);
  });

  it("add a stop between a stop and the next, of the color that is there", () => {
    const more = addStopAfter(linear, "b")!;
    expect(more.gradient.stops).toHaveLength(4);
    expect(more.gradient.stops.find((stop) => stop.id === more.added)).toMatchObject({ offset: 0.625, color: color(140) });
    // After the last one: between it and the one before.
    const last = addStopAfter(linear, "c")!;
    expect(last.gradient.stops.find((stop) => stop.id === last.added)!.offset).toBe(0.625);
    expect(new Set(addStopAfter(more.gradient, "b")!.gradient.stops.map((stop) => stop.id)).size).toBe(5);
  });
});

describe("reverse and rotate", () => {
  it("mirrors the stops", () => {
    expect(reverseGradient(linear).stops.map((stop) => [stop.id, stop.offset])).toEqual([["c", 0], ["b", 0.75], ["a", 1]]);
    expect(reverseGradient(reverseGradient(radial)).stops).toEqual(stops);
  });

  it("turns a line by 90 degrees about the middle of the box and a cone by 90, and has nothing to turn in a circle", () => {
    expect(rotateGradient(linear)).toMatchObject({ x0: 0.5, y0: 0, x1: 0.5, y1: 1 });
    expect(rotateGradient(rotateGradient(rotateGradient(rotateGradient(linear)!)!)!)).toEqual(linear);
    expect(rotateGradient({ ...conic, rotation: 300 })).toMatchObject({ rotation: 30 });
    expect(rotateGradient(radial)).toBeNull();
  });
});
