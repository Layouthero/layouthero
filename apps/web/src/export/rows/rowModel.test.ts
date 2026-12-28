import { describe, expect, it } from "vitest";
import { nextRow, offeredSuffix, withField } from "./rowModel.ts";

describe("export rows in the inspector", () => {
  it("adds a 1x row first, then the sizes that are not there, with their suffix", () => {
    expect(nextRow([])).toEqual({});
    expect(nextRow([{}])).toEqual({ size: { by: "scale", value: 2 }, suffix: "@2x" });
    expect(nextRow([{}, { size: { by: "scale", value: 2 } }])).toEqual({ size: { by: "scale", value: 3 }, suffix: "@3x" });
    expect(nextRow([{}, { size: { by: "scale", value: 2 } }, { size: { by: "scale", value: 3 } }])).toEqual({});
  });

  it("an SVG row has no size, and takes none of the sizes of the other rows", () => {
    expect(withField({ size: { by: "scale", value: 2 }, suffix: "@2x" }, { format: "svg" })).toEqual({ format: "svg", suffix: "@2x" });
    expect(withField({ format: "webp", lossless: true, quality: 40 }, { format: "svg" })).toEqual({ format: "svg" });
    expect(nextRow([{ format: "svg" }])).toEqual({});
    expect(offeredSuffix({ format: "svg" })).toBeNull();
  });

  it("offers a suffix for a scale other than 1 while there is none", () => {
    expect(offeredSuffix({ size: { by: "scale", value: 2 } })).toBe("@2x");
    expect(offeredSuffix({ size: { by: "scale", value: 1.5 } })).toBe("@1.5x");
    expect(offeredSuffix({ size: { by: "scale", value: 2 }, suffix: "-big" })).toBeNull();
    expect(offeredSuffix({})).toBeNull();
    expect(offeredSuffix({ size: { by: "width", value: 640 } })).toBeNull();
  });

  it("takes a changed field and leaves the row as a file keeps it", () => {
    expect(withField({ suffix: "a" }, { suffix: "" })).toEqual({});
    expect(withField({}, { format: "jpg" })).toEqual({ format: "jpg" });
    // A JPG cannot stay see-through: its background goes back to the default, which is white.
    expect(withField({ background: "transparent", format: "png" }, { format: "jpg" })).toEqual({ format: "jpg" });
    expect(withField({ format: "jpg", background: { r: 0, g: 0, b: 0 } }, { format: "png" })).toEqual({ background: { r: 0, g: 0, b: 0 } });
    expect(withField({ format: "webp", lossless: true }, { format: "png" })).toEqual({});
  });
});
