// V5-F14: what the V4.1 features draw and the acceptance sets do not hold, one design per kind, each a frame
// `root` of 200 x 140 as in svgPicture.fixtures.test.util.ts.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Document } from "@layouthero/core";
import { EMOJI_FONT_FILE } from "@layouthero/core/src/emojiFont.ts";
import { design, IMAGE, text } from "./svgPicture.fixtures.test.util.ts";

type Json = Record<string, unknown>;
type Box = [number, number, number, number];
type Rgb = [number, number, number, number?];

const color = ([r, g, b, a = 255]: Rgb) => ({ r, g, b, a });
const fill = (paint: Json, id = "f") => ({ id, visible: true, opacity: 1, blend: "normal", paint });
const solidPaint = (rgb: Rgb) => ({ kind: "solid", color: color(rgb) });
const gradient = (list: Rgb[]) => ({ kind: "gradient", gradient: { kind: "linear", x0: 0, y0: 0, x1: 1, y1: 0, stops: list.map((item, at) => ({ id: `s${at}`, offset: at / (list.length - 1), color: color(item) })) } });
const image = { kind: "image", asset_ref: IMAGE, status: "ok" };
const stroke = (align: string, thickness: number, rgb: Rgb, more: Json = {}) => ({ id: "s", visible: true, thickness, align, cap: "butt", join: "miter", dash: [], color: color(rgb), ...more });
const shadow = (kind: string, blur: number, more: Json = {}) => ({ id: "h", visible: true, kind, blur, spread: 0, offset_x: 5, offset_y: 5, color: color([0, 0, 0, 160]), ...more });

const layer = (id: string, [x, y, width, height]: Box, surface: Json, rgb: Rgb | null = null): Json => ({
  id, kind: "rect", name: id, parent_id: "root", children: [], visible: true, locked: false,
  geometry: { x, y, width, height, rotation: 0 }, min: [0, 0], max: [10000, 10000],
  layout: "none", size_mode: ["fixed", "fixed"], paint: rgb ? { solid: color(rgb) } : "none", asset_ref: null, component_ref: null, overrides: {}, semantic_role: null, surface,
});

/** A straight side as a curve. */
const side = (id: string, [ax, ay]: number[], [bx, by]: number[]) => ({ id, p0: { x: ax, y: ay }, c1: { x: ax! + (bx! - ax!) / 3, y: ay! + (by! - ay!) / 3 }, c2: { x: ax! + ((bx! - ax!) * 2) / 3, y: ay! + ((by! - ay!) * 2) / 3 }, p1: { x: bx, y: by } });
/** A square of four sides, clockwise or the other way round. */
const square = (name: string, x: number, y: number, s: number, back = false) => {
  const corners = [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];
  if (back) corners.reverse();
  return corners.map((from, at) => side(`${name}${at}`, from, corners[(at + 1) % 4]!));
};
/** A frame with a hole, as an icon draws one: the inner outline runs the other way. */
const holed = (s: number) => [...square("out", 0, 0, s), ...square("in", s / 4, s / 4, s / 2, true)];

/** Stripes behind, so that what is see-through or blurred shows. */
const behind = () => [0, 1, 2, 3, 4].map((at) => layer(`stripe${at}`, [at * 40, 0, 20, 140], {}, [230, 90, 40]));

/**
 * A browser and the engine smooth an edge each their own way. Painted letters have so much edge that
 * the two are more than 32 levels apart in 2.9 % of the pixels at 1x (an icon in WebKit in 0.58 %).
 * Drawn 8 times as large and made smaller, both are apart nowhere by that much (mean 0.4 levels): the
 * file has the right shapes. Such a design is compared that way, its edges; inside them it is compared
 * at its own size as every other.
 */

/** The emoji font is not in Git: without it a design with emoji cannot be drawn (node scripts/fonts/fetch-emoji-font.mts). */
export const HAS_EMOJI_FONT = fs.existsSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../public/fonts", EMOJI_FONT_FILE));

export interface Feature {
  name: string;
  /** Its edges are compared 8 times as large and made smaller, in every browser or in one, see above. */
  smoothed?: "always" | "webkit";
  emoji?: true;
  document: () => Document;
}

const emoji = (layers: Json[]): Document => ({ ...design(layers), script_fonts: { emoji: true } }) as Document;

export const FEATURES: readonly Feature[] = [
  {
    name: "holes of a path with a nonzero fill rule",
    document: () =>
      design([
        layer("ring", [10, 10, 80, 80], { curves: holed(80), fill_rule: "nonzero", fills: [fill(solidPaint([20, 90, 160]))] }),
        layer("lined", [110, 10, 70, 70], { curves: holed(70), fill_rule: "nonzero", fills: [fill(solidPaint([240, 200, 60]))], strokes: [stroke("inner", 5, [20, 20, 20])] }),
        layer("around", [110, 92, 40, 40], { curves: holed(40), fill_rule: "nonzero", fills: [fill(solidPaint([0, 150, 80]))], strokes: [stroke("outer", 3, [200, 0, 0])] }),
        layer("dashes", [20, 96, 40, 40], { curves: holed(40), fill_rule: "nonzero", fills: [fill(solidPaint([200, 200, 230]))], strokes: [stroke("inner", 4, [20, 20, 20], { dash: [7, 4] })] }),
      ]),
  },
  {
    name: "outlines of a path without a fill rule lie over each other",
    document: () =>
      design([
        layer("two", [20, 20, 120, 100], { curves: [...square("a", 0, 0, 70), ...square("b", 40, 30, 70, true)], fills: [fill(solidPaint([20, 90, 160, 180]))], strokes: [stroke("outer", 4, [20, 20, 20])] }),
      ]),
  },
  {
    name: "shadows of a path",
    document: () =>
      design([
        layer("drop", [10, 10, 70, 50], { curves: square("a", 0, 0, 50), fills: [fill(solidPaint([250, 220, 120]))], shadows: [shadow("outer", 8)] }),
        layer("inner", [90, 10, 60, 60], { curves: square("a", 0, 0, 60), fills: [fill(solidPaint([250, 250, 250]))], shadows: [shadow("inner", 8)] }),
        layer("hard", [160, 12, 30, 30], { curves: square("a", 0, 0, 30), fills: [fill(solidPaint([100, 180, 250]))], shadows: [shadow("inner", 0)] }),
        layer("hole", [20, 75, 60, 60], { curves: holed(60), fill_rule: "nonzero", fills: [fill(solidPaint([20, 90, 160]))], shadows: [shadow("outer", 4, { spread: 2 })] }),
        layer("glass", [110, 80, 60, 50], { curves: square("a", 0, 0, 50), fills: [fill(solidPaint([80, 80, 80, 80]))], shadows: [shadow("outer", 0, { spread: 3 })] }),
      ]),
  },
  {
    name: "blurs of a path",
    document: () =>
      design([
        layer("soft", [20, 30, 60, 60], { curves: square("a", 0, 0, 60), fills: [fill(solidPaint([200, 30, 30]))], blur: { kind: "layer", radius: 6 } }),
        layer("two", [120, 30, 60, 60], { curves: holed(60), fill_rule: "nonzero", fills: [fill(solidPaint([30, 30, 200]))], blur: { kind: "layer", radius: 3 }, more_blur: [{ kind: "layer", radius: 2 }] }),
      ]),
  },
  {
    name: "background blur of a path",
    document: () =>
      design([
        ...behind(),
        layer("glass", [20, 20, 70, 90], { curves: [side("a", [35, 0], [70, 90]), side("b", [70, 90], [0, 90]), side("c", [0, 90], [35, 0])], fills: [fill(solidPaint([255, 255, 255, 90]))], blur: { kind: "background", radius: 10 } }),
        layer("ring", [110, 30, 70, 70], { curves: holed(70), fill_rule: "nonzero", fills: [fill(solidPaint([255, 255, 255, 60]))], blur: { kind: "background", radius: 8 } }),
      ]),
  },
  {
    name: "an icon on its grid, with effects of its own",
    smoothed: "webkit",
    document: () =>
      design([
        ...behind(),
        layer("icon", [10, 10, 96, 96], { curves: holed(24), drawing_box: { width: 24, height: 24 }, fill_rule: "nonzero", fills: [fill(solidPaint([20, 40, 90]))], shadows: [shadow("outer", 6), shadow("inner", 4, { id: "i" })] }),
        layer("line", [120, 10, 64, 64], { curves: square("a", 4, 4, 16), drawing_box: { width: 24, height: 24 }, strokes: [stroke("center", 2, [20, 20, 20], { cap: "round", join: "round" })], shadows: [shadow("outer", 0)] }),
        layer("frosted", [120, 84, 48, 48], { curves: holed(24), drawing_box: { width: 24, height: 24 }, fill_rule: "nonzero", fills: [fill(solidPaint([255, 255, 255, 120]))], blur: { kind: "background", radius: 6 } }),
      ]),
  },
  {
    name: "gradients on letters",
    document: () => design([text("a", [8, 4, 184, 46], "Gradient", 38, [0, 0, 0], {}, { on_content: true, fills: [fill(gradient([[220, 0, 90], [0, 90, 220]]))] })]),
  },
  {
    name: "pictures and strokes on letters",
    smoothed: "always",
    document: () =>
      design([
        text("b", [8, 48, 184, 46], "Picture", 38, [0, 0, 0], {}, { on_content: true, fills: [fill(image)] }),
        text("c", [8, 94, 184, 44], "Lines", 38, [250, 230, 120], {}, { on_content: true, strokes: [stroke("outer", 2, [0, 0, 0]), stroke("inner", 1, [200, 0, 0], { id: "t" })] }),
      ]),
  },
  {
    name: "soft and inner shadows on letters",
    document: () =>
      design([
        text("a", [8, 6, 184, 50], "Shadow", 40, [240, 240, 240], {}, { on_content: true, shadows: [shadow("outer", 6, { offset_x: 3, offset_y: 3 })] }),
        text("b", [8, 56, 184, 50], "Inside", 44, [90, 160, 230], {}, { on_content: true, shadows: [shadow("inner", 3, { offset_x: 2, offset_y: 2 })] }),
        text("c", [8, 106, 184, 30], "Blurred", 26, [20, 20, 20], {}, { blur: { kind: "layer", radius: 3 } }),
      ]),
  },
  {
    name: "letter spacing, justified lines and places in the box",
    document: () =>
      design([
        text("a", [8, 4, 184, 24], "Spaced letters", 16, [20, 20, 20], { letter_spacing: 4 }),
        text("b", [8, 30, 120, 70], "Words that are justified over several lines of this box, the last one not", 13, [20, 60, 120], { justify: true }),
        text("c", [134, 30, 60, 70], "In the middle", 13, [0, 100, 60], { vertical_align: "middle" }),
        text("d", [8, 104, 90, 34], "bottom caps", 13, [120, 0, 0], { vertical_align: "bottom", trim: "cap", text_case: "upper" }),
        text("e", [104, 104, 90, 34], "Tight and spaced", 13, [0, 0, 0], { letter_spacing: -0.5, line_height: 22 }),
      ]),
  },
  {
    name: "lists with marks and cut lines with an ellipsis",
    document: () =>
      design([
        text("a", [20, 6, 100, 90], "First item of a list\nSecond item\nThird", 13, [20, 20, 20], { list_items: [{ paragraph: 0, kind: "bullet" }, { paragraph: 1, kind: "number" }, { paragraph: 2, kind: "number", level: 1 }], hanging_bullets: true, list_spacing: 3 }),
        text("b", [128, 6, 66, 40], "A long text that is cut after its second line with a sign", 13, [20, 60, 120], { line_limit: 2 }),
        text("c", [128, 52, 66, 40], "Cut and centred text that goes on", 13, [0, 100, 60], { line_limit: 1, align: "center" }),
        text("d", [8, 100, 184, 36], "Painted and cut, a long line of letters that does not fit at all", 14, [0, 0, 0], { line_limit: 1 }, { on_content: true, fills: [fill(gradient([[220, 0, 90], [0, 90, 220]]))] }),
      ]),
  },
  {
    name: "emoji",
    emoji: true,
    document: () =>
      emoji([
        text("a", [8, 4, 184, 34], "Fresh 😀 bread ❤️ 🇵🇱", 20, [20, 20, 20]),
        text("b", [8, 40, 184, 46], "👩‍👧 👍🏽 1️⃣ ✅", 32, [20, 60, 120]),
        text("c", [8, 90, 90, 44], "Cut 😀😀😀😀😀😀😀😀 here", 16, [0, 0, 0], { line_limit: 1 }),
        text("d", [104, 90, 90, 44], "Big 🎉", 30, [0, 0, 0], {}, { shadows: [shadow("outer", 4)] }),
      ]),
  },
  {
    name: "emoji in painted letters",
    emoji: true,
    document: () =>
      emoji([
        text("a", [8, 10, 184, 46], "Sale 😀 now", 30, [0, 0, 0], {}, { on_content: true, fills: [fill(gradient([[220, 0, 90], [0, 90, 220]]))] }),
        text("b", [8, 70, 184, 46], "Sale 🎉 now", 30, [250, 230, 120], {}, { on_content: true, strokes: [stroke("outer", 2, [0, 0, 0])] }),
      ]),
  },
  {
    name: "arrow heads: see-through, dashed, aligned and with shadows",
    document: () =>
      design([
        layer("see", [20, 10, 140, 20], { curves: [side("a", [0, 10], [140, 10])], path_open: true, strokes: [stroke("center", 6, [20, 90, 160, 140], { start_head: "circle", end_head: "arrow" })] }),
        layer("dash", [20, 40, 140, 20], { curves: [side("a", [0, 10], [140, 10])], path_open: true, strokes: [stroke("center", 4, [0, 0, 0], { dash: [9, 5], start_head: "bar", end_head: "triangle" })] }),
        layer("cast", [20, 72, 60, 20], { curves: [side("a", [0, 10], [60, 10])], path_open: true, strokes: [stroke("center", 5, [200, 40, 40], { end_head: "diamond" })], shadows: [shadow("outer", 0, { spread: 3, offset_x: 8, offset_y: 12 })] }),
        layer("thin", [110, 72, 60, 20], { curves: [side("a", [0, 10], [60, 10])], path_open: true, strokes: [stroke("center", 6, [0, 120, 80], { end_head: "triangle" })], shadows: [shadow("inner", 0, { spread: 1, offset_x: 2, offset_y: 2, color: color([255, 255, 255, 220]) })] }),
        layer("painted", [20, 112, 150, 20], { curves: [side("a", [0, 10], [150, 10])], path_open: true, strokes: [stroke("center", 6, [0, 0, 0], { start_head: "arrow", end_head: "arrow", paint: gradient([[220, 0, 90], [0, 90, 220]]) })] }),
      ]),
  },
  {
    name: "a path written for another size, with soft shadows",
    document: () =>
      design([
        layer("wide", [10, 10, 170, 50], { curves: square("a", 0, 0, 40), path_box: { width: 40, height: 40 }, fills: [fill(solidPaint([250, 220, 120]))], strokes: [stroke("outer", 3, [20, 20, 20])], shadows: [shadow("outer", 8)] }),
        layer("tall", [20, 74, 60, 56], { curves: square("a", 0, 0, 200), path_box: { width: 200, height: 200 }, fills: [fill(solidPaint([200, 220, 250]))], shadows: [shadow("inner", 8)] }),
        layer("line", [100, 80, 80, 40], { curves: [side("a", [0, 0], [20, 20])], path_box: { width: 20, height: 20 }, path_open: true, strokes: [stroke("center", 4, [0, 0, 0], { end_head: "arrow" })], shadows: [shadow("outer", 6)] }),
      ]),
  },
  {
    name: "a path written for another size, blurring what is behind it",
    document: () =>
      design([
        ...behind(),
        layer("glass", [10, 20, 180, 100], { curves: square("a", 0, 0, 40), path_box: { width: 40, height: 40 }, fills: [fill(solidPaint([255, 255, 255, 60]))], blur: { kind: "background", radius: 6 } }),
      ]),
  },
];
