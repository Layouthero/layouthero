// 0.4.10: a style with corners passes through the lists that read its fields by hand.
import { describe, expect, it } from "vitest";
import { parseId, type SavedStyle } from "./index";
import { fitStyles } from "./clipboardLibrary";

const corners = { radii: [8, 8, 8, 8] as [number, number, number, number], smooth: 0.5, proportion_lock: true };

const style = (extra: Partial<SavedStyle> = {}): SavedStyle => ({
  id: parseId("look"), name: "Look", kind: "appearance", fills: [], ...extra,
});

describe("copying a style between projects", () => {
  it("carries its corners into the new project", () => {
    const { creations } = fitStyles({ styles: [] }, [style({ corners })], false, {}, () => false, (name) => `${name} copy`);
    expect(creations).toHaveLength(1);
    expect((creations[0] as { style: SavedStyle }).style.corners).toEqual(corners);
  });

  it("does not take a style with other corners for the same one", () => {
    const { creations } = fitStyles({ styles: [style()] }, [style({ corners })], false, {}, () => false, (name) => `${name} copy`);
    expect(creations).toHaveLength(1);
    expect((creations[0] as { style: SavedStyle }).style.corners).toEqual(corners);
  });
});
