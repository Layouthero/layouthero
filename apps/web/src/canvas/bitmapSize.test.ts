import { describe, expect, it } from "vitest";
import { bitmapAttrSize } from "./bitmapSize.ts";

describe("K07 bitmapAttrSize", () => {
  const painted = { width: 2560, height: 2304 };

  it("follows the active scene", () => {
    expect(bitmapAttrSize({ width: 1440, height: 810 }, true, painted)).toEqual({ width: 1440, height: 810 });
  });

  it("keeps the painted size while a stale scene is dropped for one render (the bitmap is kept)", () => {
    expect(bitmapAttrSize(null, true, painted)).toEqual(painted);
  });

  it("falls back to the surface size when there is no scene and no painted bitmap", () => {
    expect(bitmapAttrSize(null, false, painted)).toBeNull();
    expect(bitmapAttrSize(null, true, null)).toBeNull();
  });
});
