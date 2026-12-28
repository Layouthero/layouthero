import { describe, expect, it } from "vitest";
import { MAX_SIDE, parts, patches } from "./motionPatches.ts";

const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });

describe("the parts of a screen that move", () => {
  it("keeps pictures far apart in patches of their own", () => {
    expect(patches([box(0, 0, 100, 100), box(5000, 0, 5100, 100)])).toHaveLength(2);
  });
  it("joins boxes that touch, also through a third one", () => {
    expect(patches([box(0, 0, 100, 100), box(180, 0, 300, 100), box(90, 10, 200, 50)])).toEqual([box(0, 0, 300, 100)]);
  });
  it("covers a patch wider than one drawing without a gap, and never asks for more than the engine draws", () => {
    const whole = box(0, 0, 5120, 2880);
    const all = parts(whole, whole, 60);
    expect(all.map(({ part }) => part)).toEqual([box(0, 0, 3976, 2880), box(3976, 0, 5120, 2880)]);
    for (const { read } of all) expect(read.right - read.left).toBeLessThanOrEqual(MAX_SIDE);
    expect(all[1]!.read.left).toBe(3916);
  });
});
