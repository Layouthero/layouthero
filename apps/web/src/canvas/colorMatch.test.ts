// V5-F05 (0.3.1): which variables are offered for a picked color.
import { describe, expect, it } from "vitest";
import { colorMatches, type ColorVariableOffer } from "./colorMatch.ts";

const offer = (name: string, r: number, g: number, b: number, a = 255): ColorVariableOffer => ({ id: name, name, color: { r, g, b, a } });

describe("the variables like a picked color", () => {
  it("puts the same color first, then near ones with the difference, and leaves far ones out", () => {
    const offers = [offer("far", 200, 20, 20), offer("near", 24, 100, 232), offer("faint", 20, 96, 224, 128), offer("same", 20, 96, 224)];
    expect(colorMatches({ r: 20, g: 96, b: 224 }, offers).map((match) => [match.name, match.differs])).toEqual([
      ["same", 0],
      ["faint", 0],
      ["near", 2],
    ]);
  });

  it("offers at most five, the nearest ones", () => {
    const offers = Array.from({ length: 9 }, (_, index) => offer(`grey-${index}`, 128 + index, 128 + index, 128 + index));
    expect(colorMatches({ r: 128, g: 128, b: 128 }, offers).map((match) => match.name)).toEqual(["grey-0", "grey-1", "grey-2", "grey-3", "grey-4"]);
  });

  it("calls no color near when there is none", () => {
    expect(colorMatches({ r: 0, g: 0, b: 0 }, [offer("white", 255, 255, 255)])).toEqual([]);
  });
});
