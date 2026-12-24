import { describe, expect, it } from "vitest";
import { engineFontFamily } from "./engineFaces.ts";

describe("the faces of the text editor", () => {
  it("follow the chain of the engine, with the chosen fallback before the others", () => {
    const names = (family: string) => family.split(", ").map((name) => name.replaceAll('"', ""));
    expect(names(engineFontFamily())).toEqual(["LayoutHero Inter", "LayoutHero Noto Sans Hebrew", "LayoutHero Amiri", "Inter", "sans-serif"]);
    expect(names(engineFontFamily("inter-regular-4.0", "amiri-regular-1.001")).slice(0, 3)).toEqual(["LayoutHero Inter", "LayoutHero Amiri", "LayoutHero Noto Sans Hebrew"]);
    expect(names(engineFontFamily("unknown", null))[0]).toBe("LayoutHero Inter");
    // A weight is a face of the same family; the page picks it by font-weight.
    expect(engineFontFamily("inter-bold-4.0")).toBe(engineFontFamily("inter-regular-4.0"));
  });
});
