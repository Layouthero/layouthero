import { describe, expect, it } from "vitest";
import { documentOf, layer } from "../test/realDoc.ts";
import { coloursOf, fromHsv, hexOf, parseColour, toHsv } from "./colour.ts";

describe("colour codes", () => {
  it("reads what people paste and keeps the opacity a code does not name", () => {
    const blue = { r: 20, g: 40, b: 200, a: 128 };
    for (const text of ["#1428C8", "1428c8", " #1428c8 ", "rgb(20, 40, 200)", "rgb(20 40 200)"]) expect(parseColour(text, 128), text).toEqual(blue);
    expect(parseColour("#14c", 255)).toEqual({ r: 17, g: 68, b: 204, a: 255 });
    expect(parseColour("#1428c880", 255)).toEqual(blue);
    expect(parseColour("rgba(20, 40, 200, 0.5)", 255)).toEqual(blue);
    expect(parseColour("rgb(20 40 200 / 50%)", 255)).toEqual(blue);
    for (const text of ["", "blue", "#12", "#12345", "#1234567", "rgb(1, 2)", "rgb(300, 0, 0)", "rgba(1, 2, 3, 4)"]) expect(parseColour(text, 255), text).toBeNull();
  });

  it("goes to hue, saturation and brightness and back without a change", () => {
    for (const code of ["#000000", "#FFFFFF", "#808080", "#FF0000", "#00FF00", "#0000FF", "#1428C8", "#5849D5", "#FE0102", "#0A0B0C"]) {
      expect(hexOf(fromHsv(toHsv(parseColour(code, 255)!))), code).toBe(code);
    }
    expect(toHsv({ r: 0, g: 255, b: 255 })).toEqual({ h: 180, s: 1, v: 1 });
  });

  it("offers the colours of the project, the most used first", () => {
    const red: [number, number, number] = [200, 0, 0];
    const document = documentOf("Colours", [[layer("rect", "A", [0, 0, 1, 1], { rgb: [0, 0, 200] }), layer("rect", "B", [0, 0, 1, 1], { rgb: red }), layer("rect", "C", [0, 0, 1, 1], { rgb: red }), layer("group", "D", [0, 0, 1, 1])]]);
    expect(coloursOf(document).used.map(({ colour }) => hexOf(colour))).toEqual(["#C80000", "#0000C8"]);
  });
});
