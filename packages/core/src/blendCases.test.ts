// V5-F04: both cores mix the same colors. The Rust core reads the same table, written from the formulas of the W3C
// compositing model; multiply and screen keep their whole-number arithmetic.
import { describe, expect, it } from "vitest";
import cases from "./__fixtures__/blend-cases.json";
import { blendColor, isKnownBlend, KNOWN_BLEND_MODES } from "./surface";

const rgb = ([r, g, b]: number[]) => ({ r: r!, g: g!, b: b! });

describe("blend modes, the same in both cores", () => {
  it("has a row for every mode but normal", () => {
    expect(new Set(cases.map((row) => row.mode))).toEqual(new Set(KNOWN_BLEND_MODES.filter((mode) => mode !== "normal")));
  });

  it.each(cases)("$mode of $src over $dst", ({ mode, src, dst, out }) => {
    expect(isKnownBlend(mode)).toBe(true);
    expect(blendColor(mode, rgb(src), rgb(dst))).toEqual(rgb(out));
  });

  it("knows no other word", () => {
    expect(blendColor("vivid-light", rgb([1, 2, 3]), rgb([4, 5, 6]))).toBeNull();
    expect(blendColor("normal", rgb([1, 2, 3]), rgb([4, 5, 6]))).toEqual(rgb([1, 2, 3]));
  });
});
