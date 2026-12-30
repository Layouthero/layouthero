// The values of one layer, in the code view's colours and units: one row per
// colour or length of the layer's own declarations, nothing every layer has.
import { describe, expect, it } from "vitest";
import type { NodeCssLine } from "@layouthero/export";
import type { CodeUnitsPreference } from "../canvas/codeUnits";
import { layerValues } from "./layerValues";

const dp2: CodeUnitsPreference = { color: "android", unit: "dp", scale: 2 };
const line = (property: string, value: string, extra: Partial<NodeCssLine> = {}): NodeCssLine => ({
  property,
  value,
  source: "layer",
  ...extra,
});

describe("layerValues", () => {
  it("converts colours and lengths, sp for text sizes, one row for a shorthand", () => {
    const rows = layerValues(
      [
        line("width", "120px"),
        line("font-size", "20px"),
        line("padding", "8px 16px"),
        line("background", "#ff0080"),
        line("border-radius", "16px"),
      ],
      dp2,
    );
    expect(rows).toEqual([
      { property: "width", value: "60dp" },
      { property: "font-size", value: "10sp" },
      { property: "padding", value: "4dp 8dp" },
      { property: "background", value: "0xFFFF0080" },
      { property: "border-radius", value: "8dp" },
    ]);
  });

  it("takes only the colour of a shadow", () => {
    expect(layerValues([line("box-shadow", "0px 2px 4px #00000080")], dp2)).toEqual([
      { property: "box-shadow", value: "0x80000000" },
    ]);
  });

  it("leaves out ordinary, zero, auto, none, percent and unitless values", () => {
    const rows = layerValues(
      [
        line("box-sizing", "border-box"),
        line("margin", "0"),
        line("width", "50%"),
        line("height", "auto"),
        line("border", "none"),
        line("line-height", "1.5"),
        line("font-family", '"Inter", sans-serif'),
        line("gap", "0px"),
        line("--brand", "#ff0080"),
      ],
      dp2,
    );
    expect(rows).toEqual([]);
  });

  it("keeps the last of repeated properties and the token id of a bound value", () => {
    const rows = layerValues(
      [
        line("width", "100px"),
        line("color", "var(--lh-token-x1)", { source: "token", tokenId: "x1", plain: "#112233" }),
        line("width", "120px"),
      ],
      dp2,
    );
    expect(rows).toEqual([
      { property: "color", value: "0xFF112233", tokenId: "x1" },
      { property: "width", value: "60dp" },
    ]);
  });
});
