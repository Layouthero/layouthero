import { describe, expect, it } from "vitest";
import type { ProjectFont } from "@layouthero/core";
import { faceInProject, familyOfFace, isPlainStyle, isSlanted, ownFamilyOfFace, styleWeight } from "./installedFaces.ts";

describe("the style names of installed fonts", () => {
  it.each([
    ["Regular", 400, "Box"],
    ["", 400, "Box"],
    ["Italic", 400, "Box"],
    ["Bold Italic", 700, "Box"],
    ["Light Oblique", 300, "Box"],
    ["ExtraLight", 200, "Box"],
    ["DemiLight", 350, "Box"],
    ["Demi Bold", 600, "Box"],
    ["Ultra-Bold", 800, "Box"],
    ["Extra Black", 950, "Box"],
    ["W6", null, "Box"],
    ["55 Roman", 400, "Box"],
    ["Condensed", 400, "Box Condensed"],
    ["Condensed Bold", 700, "Box Condensed"],
    ["BoldCondensed", 700, "Box Condensed"],
    ["Extra Condensed Bold Italic", 700, "Box Extra Condensed"],
    ["Semi Condensed Medium", 500, "Box Semi Condensed"],
  ])("reads %j as weight %s in the family %s", (style, weight, family) => {
    expect(styleWeight(style)).toBe(weight);
    expect(familyOfFace("Box", style)).toBe(family);
  });

  it("does not say the same word twice, and keeps the slant out of the family", () => {
    expect(familyOfFace("Box Narrow", "Narrow Bold")).toBe("Box Narrow");
    expect(ownFamilyOfFace("Box", "Book Italic")).toBe("Box Book");
    expect(ownFamilyOfFace("Box", "Oblique")).toBe("Box Regular");
    expect(["Roman", "Oblique", "", "Regular Italic", "Book", "Book Oblique", "Condensed"].map(isPlainStyle)).toEqual([true, true, true, true, false, false, false]);
    expect([isSlanted("Bold Italic"), isSlanted("Oblique"), isSlanted("Bold")]).toEqual([true, true, false]);
  });

  it("knows a style by its file, by its weight, and by the range of a variable file", () => {
    const font = (extra: Partial<ProjectFont>): ProjectFont => ({ sha256: "ab".repeat(32), family: "Box", name: "picked.ttf", weight: 400, license: "x", source: { kind: "file" }, ...extra });
    const face = (style: string) => ({ style, fullName: `Box ${style}`, postscriptName: `Box-${style.replace(" ", "")}` });
    const family = { name: "Box", faces: ["Regular", "Book", "Bold", "Condensed Bold"].map(face) };
    const has = (fonts: ProjectFont[]) => family.faces.filter((entry) => faceInProject(fonts, family, entry)).map((entry) => entry.style);
    expect(has([])).toEqual([]);
    expect(has([font({ name: "Box Regular.ttf" })])).toEqual(["Regular"]);
    expect(has([font({ name: "Box Book.ttf", family: "Box Book" })])).toEqual(["Book"]);
    expect(has([font({ weight: 700 })])).toEqual(["Bold"]);
    expect(has([font({ weight: 700, family: "Box Condensed" })])).toEqual(["Condensed Bold"]);
    expect(has([font({ name: "Box Regular.ttf", weight_range: [100, 900] })])).toEqual(["Regular", "Book", "Bold"]);
  });
});
