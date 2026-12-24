import { describe, expect, it } from "vitest";
import type { Node, Page } from "@layouthero/core";
import type { ImageAdjust } from "@layouthero/core";
import { adjustRgbaPixels, assetDataUrl, collectImageLayers } from "./assetLayers.ts";

function node(
  id: string,
  kind: Node["kind"],
  extra: Partial<Node> = {},
): Node {
  return {
    id: { value: id },
    kind,
    name: extra.name ?? id,
    parent_id: extra.parent_id ?? null,
    children: extra.children ?? [],
    visible: extra.visible ?? true,
    locked: false,
    geometry: extra.geometry ?? { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [1000, 1000],
    paint: { kind: "none" },
    asset_ref: extra.asset_ref ?? null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

describe("PF20 image layer resolution", () => {
  it("collects visible image layers with projected scene boxes and skips hidden layers", () => {
    const frame = node("frame", "frame", {
      name: "Frame",
      children: [{ value: "logo" }, { value: "hidden-image" }],
      geometry: { x: 10, y: 20, width: 200, height: 100, rotation: 0 },
    });
    const image = node("logo", "image", {
      name: "Logo",
      parent_id: { value: "frame" },
      asset_ref: "a".repeat(64),
      geometry: { x: 0, y: 0, width: 96, height: 32, rotation: 0 },
    });
    const hidden = node("hidden-image", "image", {
      name: "Hidden",
      parent_id: { value: "frame" },
      visible: false,
      asset_ref: "b".repeat(64),
    });
    const page: Page = {
      id: { value: "page" },
      name: "Page",
      nodes: [frame, image, hidden],
      ordered_root_ids: [{ value: "frame" }],
    };
    const layers = collectImageLayers(page, [
      { id: "frame", kind: "frame", x: 10, y: 20, width: 200, height: 100, painted: true },
      { id: "logo", kind: "image", x: 22, y: 34, width: 96, height: 32, painted: false },
      { id: "hidden-image", kind: "image", x: 0, y: 0, width: 10, height: 10, painted: false },
    ]);
    expect(layers).toEqual([
      {
        nodeId: "logo",
        name: "Logo",
        sha256: "a".repeat(64),
        x: 22,
        y: 34,
        width: 96,
        height: 32,
      },
    ]);
  });

  it("builds safe data URLs from stored asset bytes", () => {
    const url = assetDataUrl("image/svg+xml", new TextEncoder().encode("<svg/>"));
    expect(url.startsWith("data:image/svg+xml;base64,")).toBe(true);
    expect(atob(url.split(",")[1]!)).toBe("<svg/>");
  });
});

describe("ED32 image layer adjustment", () => {
  const adjust = (over: Partial<ImageAdjust>): ImageAdjust => ({
    exposure: 0,
    saturation: 0,
    contrast: 0,
    decode: "ok",
    last_good: null,
    ...over,
  });

  it("corrects pixels with the core formula, keeps alpha, and leaves a neutral adjustment unchanged", () => {
    const source = new Uint8ClampedArray([255, 0, 0, 200, 10, 20, 30, 255]);
    const gray = new Uint8ClampedArray(source);
    adjustRgbaPixels(gray, adjust({ saturation: -1 }));
    expect(Array.from(gray)).toEqual([54, 54, 54, 200, 19, 19, 19, 255]);
    const neutral = new Uint8ClampedArray(source);
    adjustRgbaPixels(neutral, adjust({}));
    expect(Array.from(neutral)).toEqual(Array.from(source));
  });

  it("an interrupted decode paints last_good and keeps source alpha", () => {
    const data = new Uint8ClampedArray([255, 0, 0, 120]);
    adjustRgbaPixels(data, adjust({ decode: "interrupted", saturation: -1, last_good: { r: 8, g: 8, b: 8, a: 255 } }));
    expect(Array.from(data)).toEqual([8, 8, 8, 120]);
  });

  it("collectImageLayers carries the adjustment only for corrected layers", () => {
    const corrected = node("a", "image", { asset_ref: "a".repeat(64) });
    corrected.surface = { image_adjust: adjust({ exposure: 1 }) };
    const plain = node("b", "image", { asset_ref: "b".repeat(64) });
    const neutral = node("c", "image", { asset_ref: "c".repeat(64) });
    neutral.surface = { image_adjust: adjust({}) };
    const page: Page = {
      id: { value: "p" },
      name: "P",
      nodes: [corrected, plain, neutral],
      ordered_root_ids: [{ value: "a" }, { value: "b" }, { value: "c" }],
    };
    const layers = collectImageLayers(page, null);
    expect(layers.map((l) => [l.nodeId, l.adjust?.exposure ?? null])).toEqual([["a", 1], ["b", null], ["c", null]]);
  });
});
