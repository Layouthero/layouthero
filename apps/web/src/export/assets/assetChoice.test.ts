// V5-F14: the choice of format and size in "Assets", and which browsers give a file for a drag.
import { describe, expect, it } from "vitest";
import { exportRowsError } from "@layouthero/core";
import { ASSET_FORMATS, ASSET_SCALES, assetType, canDragFiles, choiceRows, NO_CHOICE } from "./assetChoice.ts";

const AGENTS = {
  chrome: "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
  firefox: "Mozilla/5.0 (Macintosh; rv:140.0) Gecko/20100101 Firefox/140.0",
  safari: "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
  iosChrome: "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1",
  androidChrome: "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36",
};

describe("the choice of an asset", () => {
  it("leaves an item as it is until a format is chosen, and every choice is a row the design would accept", () => {
    expect(choiceRows(NO_CHOICE)).toBeNull();
    expect(choiceRows({ format: "png", scale: 1 })).toEqual([{ format: "png" }]);
    expect(choiceRows({ format: "svg", scale: 2 })).toEqual([{ format: "svg" }]);
    for (const format of ASSET_FORMATS) for (const scale of ASSET_SCALES) expect(exportRowsError(choiceRows({ format, scale })!)).toBeNull();
  });

  it("offers dragging only where the browser gives a file for it", () => {
    expect(canDragFiles(AGENTS.chrome, false)).toBe(true);
    expect(canDragFiles(AGENTS.chrome, true)).toBe(false);
    for (const agent of [AGENTS.firefox, AGENTS.safari, AGENTS.iosChrome, AGENTS.androidChrome]) expect(canDragFiles(agent, false)).toBe(false);
  });

  it("knows the type of each file it hands out", () => {
    expect(assetType("icons/a.SVG")).toBe("image/svg+xml");
    expect(assetType("pictures/a.jpg")).toBe("image/jpeg");
  });
});
