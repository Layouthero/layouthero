import { describe, expect, it } from "vitest";
import { cornerWorldPoint, resolveBackingStore } from "./backingStore.ts";

describe("PF19 monitor backing store", () => {
  it("keeps the same world corner at 1x and 2x without a document input", () => {
    const camera = { x: 12, y: 8, zoom: 2 };
    const at1 = cornerWorldPoint(camera, 20, 10);
    const at2 = cornerWorldPoint(camera, 20, 10);
    expect(at1).toEqual(at2);
    expect(at1).toEqual({ x: 22, y: 13 });
    const low = resolveBackingStore(200, 100, 1);
    const high = resolveBackingStore(200, 100, 2);
    const back = resolveBackingStore(200, 100, 1);
    expect(low.backingWidth).toBe(200);
    expect(high.backingWidth).toBe(400);
    expect(high.backingHeight).toBe(200);
    expect(back).toEqual(low);
    expect(low.paused).toBe(false);
  });

  it("pauses rendering while the CSS width is zero and resumes afterwards", () => {
    const paused = resolveBackingStore(0, 100, 2);
    expect(paused.paused).toBe(true);
    expect(paused.backingWidth).toBe(0);
    const resumed = resolveBackingStore(180, 100, 2);
    expect(resumed.paused).toBe(false);
    expect(resumed.backingWidth).toBe(360);
  });
});
