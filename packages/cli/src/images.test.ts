import { describe, expect, it } from "vitest";
import { fromJson } from "@layouthero/core";
import { imagesNotDrawn, imageType } from "./images";

const node = (id: string, kind: string, more: object = {}) => ({
  id, kind, name: id, parent_id: null, children: [], visible: true, locked: false, geometry: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
  layout: "none", size_mode: ["fixed", "fixed"], min: [0, 0], max: [1000, 1000], paint: "none", asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, ...more,
});
const fill = (ref: string, visible = true) => ({ surface: { fills: [{ id: "f", visible, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: ref, status: "ok" } }] } });

describe("images a picture cannot contain", () => {
  it("names layers, image fills and layers inside instances, and leaves out what is hidden", () => {
    const document = fromJson(JSON.stringify({
      manifest: {
        format_version: 1, document_id: "d", project_id: "p", title: "T", created_at: "0", updated_at: "0", artwork_theme: "light", active_branch: null, revision: 1,
        pages: [{ id: "page", name: "Page", ordered_root_ids: ["Screen"], nodes: [
          node("Screen", "frame", { children: ["Logo", "Card", "Wall", "Hidden", "Off", "Fine"] }),
          node("Logo", "image", { parent_id: "Screen", asset_ref: "bad" }),
          node("Card", "instance", { parent_id: "Screen", component_ref: "k" }),
          node("Wall", "rect", { parent_id: "Screen", ...fill("bad") }),
          node("Hidden", "image", { parent_id: "Screen", asset_ref: "bad", visible: false }),
          node("Off", "rect", { parent_id: "Screen", ...fill("bad", false) }),
          node("Fine", "image", { parent_id: "Screen", asset_ref: "good" }),
        ] }],
      },
      tokens: [],
      components: [{ id: "k", name: "Card", group: "g", root_node_id: "kr", overrides_whitelist: [], variant_axes: [], variants: [], nodes: [node("kr", "frame", { children: ["Photo"] }), node("Photo", "image", { parent_id: "kr", asset_ref: "bad" })] }],
    }));
    const found = imagesNotDrawn(document, (ref) => (ref === "bad" ? "why" : null));
    expect(found.map((image) => image.layer)).toEqual(["Logo", "Card / Photo", "Wall"]);
    expect(found[0]).toEqual({ page: "Page", frame: "Screen", layer: "Logo", reason: "why" });
  });

  it("names the picture of a stroke, and the fills of a text only when they paint its letters", () => {
    const paint = { kind: "image", asset_ref: "bad", status: "ok" };
    const stroke = (visible: boolean) => ({ surface: { strokes: [{ id: "s", visible, color: { r: 0, g: 0, b: 0, a: 255 }, thickness: 2, align: "inner", cap: "butt", join: "miter", dash: [], paint }] } });
    const painted = (on: boolean) => ({ text: { characters: "A", font_id: "inter", font_size: 12, font_weight: 400, line_height: 16, letter_spacing: 0, align: "left" }, surface: { ...fill("bad").surface, ...(on ? { on_content: true } : {}) } });
    const document = fromJson(JSON.stringify({
      manifest: {
        format_version: 1, document_id: "d", project_id: "p", title: "T", created_at: "0", updated_at: "0", artwork_theme: "light", active_branch: null, revision: 1,
        pages: [{ id: "page", name: "Page", ordered_root_ids: ["Screen"], nodes: [
          node("Screen", "frame", { children: ["Edge", "Gone", "Letters", "Quiet"] }),
          node("Edge", "rect", { parent_id: "Screen", ...stroke(true) }),
          node("Gone", "rect", { parent_id: "Screen", ...stroke(false) }),
          node("Letters", "text", { parent_id: "Screen", ...painted(true) }),
          node("Quiet", "text", { parent_id: "Screen", ...painted(false) }),
        ] }],
      },
      tokens: [], components: [],
    }));
    expect(imagesNotDrawn(document, () => "why").map((image) => image.layer)).toEqual(["Edge", "Letters"]);
  });

  it("tells the type of an image from its bytes", () => {
    const text = (value: string) => new TextEncoder().encode(value);
    expect(imageType(text('\ufeff<?xml version="1.0"?>\n<!-- a --><svg xmlns="x"/>'))).toBe("image/svg+xml");
    expect(imageType(text("<html><svg/></html>"))).toBeNull();
    expect(imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    expect(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(imageType(text("RIFF1234WEBPVP8 "))).toBe("image/webp");
    expect(imageType(new Uint8Array(0))).toBeNull();
  });
});
