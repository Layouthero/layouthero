// V5-F04: what the inspector shows and marks for text and pictures (`paint.on-content.1`).
import { describe, expect, it } from "vitest";
import { newSolidFill, newStroke, shownSurface, withContentPaint } from "./surfaceEdit.ts";

const fill = newSolidFill([]);
const stroke = newStroke([]);

describe("paint on the content of a layer", () => {
  it("does not show what an old file holds on a text that is not painted", () => {
    expect(shownSurface({ kind: "text", surface: { fills: [fill], strokes: [stroke] } })).toEqual({});
    // A further blur goes with the first one; left alone it would make the next edit of the layer invalid.
    const blur = { kind: "layer" as const, radius: 4 };
    expect(shownSurface({ kind: "text", surface: { blur, more_blur: [blur] } })).toEqual({});
    expect(shownSurface({ kind: "text", surface: { fills: [fill], on_content: true } }).fills).toEqual([fill]);
    expect(shownSurface({ kind: "rect", surface: { fills: [fill] } }).fills).toEqual([fill]);
  });

  it("marks a text, and a picture that gets its first fill", () => {
    expect(withContentPaint({ kind: "text" }, { fills: [fill] }).on_content).toBe(true);
    expect(withContentPaint({ kind: "image" }, { fills: [fill] }).on_content).toBe(true);
    expect(withContentPaint({ kind: "image" }, { strokes: [stroke] }).on_content).toBeUndefined();
    expect(withContentPaint({ kind: "image", surface: { fills: [fill] } }, { fills: [fill] }).on_content).toBeUndefined();
    expect(withContentPaint({ kind: "image", surface: { fills: [fill], on_content: true } }, { fills: [], on_content: true }).on_content).toBeUndefined();
    expect(withContentPaint({ kind: "rect" }, { fills: [fill] }).on_content).toBeUndefined();
  });
});
