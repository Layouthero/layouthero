import { describe, expect, it } from "vitest";
import { choosePlace } from "./pointBarPlace.ts";

const bar = { left: 12, width: 366, height: 100 };
const at = { top: 66, bottom: 266 };
const shape = (top: number, bottom: number) => ({ left: 100, top, right: 280, bottom });

describe("the place of the bar of the points", () => {
  it("keeps its edge when the shape is clear of it", () => {
    expect(choosePlace({ now: "bottom", shape: shape(130, 250), bar, at })).toBe("bottom");
  });

  it("goes to the other edge when it would lie on the shape and there is room", () => {
    expect(choosePlace({ now: "bottom", shape: shape(180, 340), bar, at })).toBe("top");
    expect(choosePlace({ now: "top", shape: shape(60, 200), bar, at })).toBe("bottom");
  });

  it("stays when the other edge would hide no less", () => {
    expect(choosePlace({ now: "bottom", shape: shape(0, 500), bar, at })).toBe("bottom");
  });
});
