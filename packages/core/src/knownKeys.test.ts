// The engine keeps its own lists of the keys it knows. A key it does not know is dropped, or warned about on the
// canvas as a setting that does not change the drawing. `__fixtures__/known-keys.json` holds every key of these
// types: the type checker makes this file name each one, and the engine's test reads the same sample.
import { describe, expect, it } from "vitest";
import type { TextBody } from "./index";
import type { BlurEffect, FillLayer, NodeSurface, ShadowEffect, StrokeLayer } from "./surface";
import sample from "./__fixtures__/known-keys.json";

/** The keys a type names, without those of an index signature. */
type Named<T> = keyof { [K in keyof T as string extends K ? never : number extends K ? never : K]: true };
type Every<T> = Record<Named<T>, true>;

const TEXT: Every<TextBody> = {
  characters: true, font_size: true, font_id: true, align: true, line_height: true, letter_spacing: true, language: true,
  paragraph_spacing: true, paragraph_indent: true, justify: true, vertical_align: true, trim: true, list_items: true,
  list_spacing: true, hanging_bullets: true, line_limit: true, wrap: true, runs: true,
};
const SURFACE: Every<NodeSurface> = {
  corners: true, fills: true, strokes: true, shadows: true, blur: true, more_blur: true, blend: true, mask: true, boolean: true,
  curves: true, network: true, image_adjust: true, text_composition: true, path_open: true, on_content: true,
  drawing_box: true, fill_rule: true, path_box: true,
};
const STROKE: Every<StrokeLayer> = {
  id: true, visible: true, thickness: true, align: true, cap: true, join: true, dash: true, color: true, sides: true,
  dash_fit: true, paint: true, color_token: true, color_opacity: true, width_token: true, start_head: true, end_head: true,
};
const FILL: Every<FillLayer> = { id: true, visible: true, opacity: true, blend: true, paint: true };
const SHADOW: Every<ShadowEffect> = {
  id: true, visible: true, kind: true, blur: true, spread: true, offset_x: true, offset_y: true, color: true, behind: true,
  color_token: true, color_opacity: true,
};
const BLUR: Every<BlurEffect> = { kind: true, radius: true, progressive: true };

describe("the keys the engine has to know", () => {
  it.each([
    ["text", TEXT],
    ["surface", SURFACE],
    ["stroke", STROKE],
    ["fill", FILL],
    ["shadow", SHADOW],
    ["blur", BLUR],
  ] as const)("are all in the sample of a %s", (name, keys) => {
    expect(Object.keys(sample[name]).sort()).toEqual(Object.keys(keys).sort());
  });
});
