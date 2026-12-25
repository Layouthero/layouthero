// V5-F04: the picture that paints a stroke is loaded like the picture of a fill.
import { describe, expect, it } from "vitest";
import type { StrokeLayer } from "@layouthero/core";
import { collectImageFills, documentImageFillAssets } from "./imageFills.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";

const SHA = "a".repeat(64);
const stroke = (visible: boolean): StrokeLayer => ({
  id: "s", visible, color: { r: 0, g: 0, b: 0, a: 255 }, thickness: 4, align: "outer", cap: "butt", join: "miter", dash: [],
  paint: { kind: "image", asset_ref: SHA, status: "ok" },
});

describe("pictures of strokes", () => {
  it("are collected for drawing and counted as used", () => {
    const document = makeSurfaceDocument([makeSurfaceNode("edged", { surface: { strokes: [stroke(true)] } })]);
    expect([...documentImageFillAssets(document)]).toEqual([SHA]);
    expect(collectImageFills(document.manifest.pages[0]!, null).map((fill) => [fill.nodeId, fill.sha256])).toEqual([["edged", SHA]]);
  });

  it("are not loaded for a hidden stroke", () => {
    const document = makeSurfaceDocument([makeSurfaceNode("edged", { surface: { strokes: [stroke(false)] } })]);
    expect(collectImageFills(document.manifest.pages[0]!, null)).toEqual([]);
  });
});
