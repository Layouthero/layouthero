import { describe, expect, it } from "vitest";
import type { Component, Document, Node, Page } from "@layouthero/core";
import type { ImageAdjust } from "@layouthero/core";
import { adjustRgbaPixels, assetDataUrl, collectImageLayers, collectInstanceImageLayers, documentImageLayerAssets, imageLayerEdges } from "./assetLayers.ts";
import { documentImageFillAssets } from "./imageFills.ts";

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

describe("pictures that stand only in an instance", () => {
  const picture = (id: string, asset: string | null, extra: Partial<Node> = {}): Node => node(id, "image", { asset_ref: asset, geometry: { x: 0, y: 0, width: 300, height: 200, rotation: 0 }, ...extra });
  const component = (id: string, nodes: Node[], extra: Partial<Component> = {}): Component => ({ id: { value: id }, name: id, root_node_id: nodes[0]!.id, nodes, overrides_whitelist: [], ...extra });
  const instance = (id: string, of: string, overrides: Record<string, unknown> = {}): Node => ({ ...node(id, "instance"), component_ref: { value: of }, overrides: overrides as Node["overrides"] });
  const documentOf = (nodes: Node[], components: Component[]): Document => ({
    manifest: { pages: [{ id: { value: "page" }, name: "Page", nodes, ordered_root_ids: nodes.map(({ id }) => id) }] },
    tokens: [], components,
  }) as unknown as Document;
  const shown = (document: Document) => {
    const page = document.manifest.pages[0]!;
    const layers = collectInstanceImageLayers(document, page, page.nodes.map(({ id }) => ({ id: id.value, kind: "instance", x: 0, y: 0, width: 10, height: 10, painted: true })));
    expect(new Set(layers.map(({ nodeId }) => nodeId)).size).toBe(layers.length);
    return layers.map(({ nodeId, sha256 }) => `${nodeId}=${sha256}`);
  };
  const card = component("card", [node("card-root", "frame", { children: [{ value: "photo" }] }), picture("photo", "own")]);

  it("loads the picture an instance has in place of the one of its component", () => {
    const document = documentOf([instance("a", "card"), instance("b", "card", { "photo.asset_ref": "other" }), instance("c", "card", { "photo.asset_ref": null })], [card]);
    expect(shown(document)).toEqual(["a/photo=own", "b/photo=other"]);
    expect([...documentImageLayerAssets(document)].sort()).toEqual(["other", "own"]);
    expect(imageLayerEdges(document).get("other")).toBe(300);
  });

  it("follows the picture into a component inside, set there or from outside, and onto a root that is a picture", () => {
    const shelf = component("shelf", [node("shelf-root", "frame"), instance("left", "card", { "photo.asset_ref": "left" }), instance("logo", "sign")]);
    const sign = component("sign", [picture("sign-root", null)]);
    const document = documentOf([instance("a", "shelf"), instance("b", "shelf", { "left/photo.asset_ref": "outer", "logo/sign-root.asset_ref": "mark" }), instance("c", "sign", { asset_ref: "alone" })], [card, shelf, sign]);
    expect(shown(document)).toEqual(["a/left/photo=left", "b/left/photo=outer", "b/logo/sign-root=mark", "c/sign-root=alone"]);
    expect([...documentImageLayerAssets(document)].sort()).toEqual(["alone", "left", "mark", "outer", "own"]);
  });

  it("lists the pictures of the variants beside the one of the layer, and those of a component swapped in", () => {
    const states = component("states", [node("states-root", "frame"), picture("photo-2", "day")], { variants: [{ combination: { at: "night" }, properties: { "photo-2.asset_ref": "night" } }] });
    const slot = component("slot", [node("slot-root", "frame"), instance("part", "card")], { properties: [{ id: "swap", name: "Part", type: "instance", default: "card", target: "part.component" }] as Component["properties"] });
    const document = documentOf([instance("a", "states"), instance("b", "slot", { swap: "states" })], [card, states, slot]);
    expect(shown(document)).toEqual(["a/photo-2=day", "a/photo-2#1=night", "b/part/photo-2=day", "b/part/photo-2#1=night"]);
    expect([...documentImageLayerAssets(document)].sort()).toEqual(["day", "night", "own"]);
  });

  it("finds a picture that only a fill of an instance, a variant or a saved style has", () => {
    const fill = (asset: string) => [{ id: "f", visible: true, opacity: 1, paint: { kind: "image", asset_ref: asset, status: "ok" } }];
    const box = component("box", [node("box-root", "rect")], { variants: [{ combination: { at: "hover" }, properties: { "surface.fills": fill("hover") } }] });
    const document = { ...documentOf([instance("a", "box", { "surface.fills": fill("mine") }), instance("b", "box", { style: "st" })], [box]), styles: [{ id: { value: "st" }, name: "S", kind: "appearance", fills: fill("saved") }] } as unknown as Document;
    expect([...documentImageFillAssets(document)].sort()).toEqual(["hover", "mine", "saved"]);
  });
});
