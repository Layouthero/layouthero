// V5-F08, 0.4.8: the order of the frames for the next and previous frame, and where the view goes.
import { describe, expect, it } from "vitest";
import { frameToShow, jumpCamera, readingOrder } from "./frameOrder.ts";

const at = (id: string, x: number, y: number, width = 100, height = 100) => ({ id, box: { x, y, width, height } });
const ids = (frames: readonly { id: string }[]) => frames.map((frame) => frame.id);

describe("readingOrder", () => {
  it("goes row by row, left to right, whatever the order of the layers", () => {
    expect(ids(readingOrder([at("d", 200, 300), at("b", 200, 0), at("c", 0, 300), at("a", 0, 0)]))).toEqual(["a", "b", "c", "d"]);
  });

  it("keeps frames that stand a little higher or lower in one row", () => {
    expect(ids(readingOrder([at("c", 240, 30), at("a", 0, 10), at("b", 120, 0)]))).toEqual(["a", "b", "c"]);
  });

  it("begins a new row where a frame overlaps the one above by less than half", () => {
    expect(ids(readingOrder([at("low", 0, 60), at("high", 500, 0)]))).toEqual(["high", "low"]);
  });

  it("does not let a tall frame take the rows below it into its own", () => {
    expect(ids(readingOrder([at("tall", 0, 0, 100, 1000), at("below", 200, 400), at("beside", 200, 0)]))).toEqual(["tall", "beside", "below"]);
  });

  it("has one order for frames that lie on each other", () => {
    expect(ids(readingOrder([at("b", 0, 0), at("a", 0, 0)]))).toEqual(["a", "b"]);
  });
});

describe("frameToShow", () => {
  const order = [at("a", 0, 0), at("b", 200, 0), at("c", 400, 0)];

  it("goes on from the frame of the selection and wraps round", () => {
    expect(frameToShow(order, "a", 1, { x: 0, y: 0 })).toEqual({ id: "b", at: 2 });
    expect(frameToShow(order, "c", 1, { x: 0, y: 0 })).toEqual({ id: "a", at: 1 });
    expect(frameToShow(order, "a", -1, { x: 0, y: 0 })).toEqual({ id: "c", at: 3 });
  });

  it("begins with the frame nearest the middle of the view when none is chosen", () => {
    expect(frameToShow(order, null, 1, { x: 260, y: 40 })).toEqual({ id: "b", at: 2 });
    expect(frameToShow(order, "a-layer-outside-frames", -1, { x: 900, y: 0 })).toEqual({ id: "c", at: 3 });
  });

  it("is nothing on a page without frames", () => {
    expect(frameToShow([], null, 1, { x: 0, y: 0 })).toBeNull();
  });
});

describe("jumpCamera", () => {
  const view = { width: 800, height: 600 };
  const none = { top: 0, bottom: 0 };

  it("keeps the zoom when the frame fits, and brings the frame to the middle", () => {
    expect(jumpCamera({ x: 0, y: 0, zoom: 2 }, view, { x: 1000, y: 500, width: 200, height: 100 }, 40, none)).toEqual({ zoom: 2, x: 900, y: 400 });
  });

  it("takes the middle of the part of the view that the tools leave free", () => {
    expect(jumpCamera({ x: 0, y: 0, zoom: 1 }, view, { x: 0, y: 0, width: 100, height: 100 }, 40, { top: 100, bottom: 100 })).toEqual({ zoom: 1, x: -350, y: -250 });
  });

  it("fits a frame that does not fit at this zoom, and never past 100 %", () => {
    expect(jumpCamera({ x: 0, y: 0, zoom: 4 }, view, { x: 0, y: 0, width: 400, height: 200 }, 40, none).zoom).toBe(1);
    expect(jumpCamera({ x: 0, y: 0, zoom: 1 }, view, { x: 0, y: 0, width: 1440, height: 900 }, 40, none).zoom).toBeCloseTo(0.5, 3);
  });
});
