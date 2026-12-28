// V5-F14: one small design for each row of the SVG table (DESIGN-0.4.1.md section 2), in the words of the file
// format. Each is a frame `root` of 200 x 140 with layers in it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fromJson, type Document } from "@layouthero/core";

type Json = Record<string, unknown>;
type Box = [number, number, number, number];
type Rgb = [number, number, number, number?];

const here = path.dirname(fileURLToPath(import.meta.url));
const base = fs.readFileSync(path.resolve(here, "../../../../benchmarks/native/adapter/fixtures/m1-04-rects.json"), "utf8");

/** The picture the image fixtures paint with; `SHA` is filled in by the test. */
export const IMAGE = "IMAGE";

const color = ([r, g, b, a = 255]: Rgb) => ({ r, g, b, a });
const solid = (rgb: Rgb) => ({ solid: color(rgb) });

function node(id: string, kind: string, parent: string, [x, y, width, height]: Box, paint: unknown = "none", more: Json = {}): Json {
  return {
    id, kind, name: id, parent_id: parent || null, children: [], visible: true, locked: false,
    geometry: { x, y, width, height, rotation: 0 }, min: [0, 0], max: [10000, 10000],
    layout: "none", size_mode: ["fixed", "fixed"], paint, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    ...more,
  };
}

const turned = (item: Json, rotation: number): Json => ({ ...item, geometry: { ...(item.geometry as Json), rotation } });
const rect = (id: string, box: Box, rgb: Rgb | null, surface?: Json, parent = "root", more: Json = {}) =>
  node(id, "rect", parent, box, rgb ? solid(rgb) : "none", { ...(surface ? { surface } : {}), ...more });
const ellipse = (id: string, box: Box, rgb: Rgb, surface?: Json, parent = "root") => node(id, "ellipse", parent, box, solid(rgb), surface ? { surface } : {});
export const text = (id: string, box: Box, characters: string, size: number, rgb: Rgb, more: Json = {}, surface?: Json) =>
  node(id, "text", "root", box, solid(rgb), { text: { characters, font_size: size, font_id: "inter-regular-4.0", ...more }, ...(surface ? { surface } : {}) });

const corners = (radii: number | number[], smooth = 0) => ({ radii: typeof radii === "number" ? [radii, radii, radii, radii] : radii, smooth, proportion_lock: false });
const stops = (...list: Rgb[]) => list.map((item, at) => ({ id: `s${at}`, offset: at / (list.length - 1), color: color(item) }));
const fill = (paint: Json, opacity = 1, blend = "normal", id = "f") => ({ id, visible: true, opacity, blend, paint });
const linear = (x0: number, y0: number, x1: number, y1: number, list: Rgb[]) => ({ kind: "gradient", gradient: { kind: "linear", x0, y0, x1, y1, stops: stops(...list) } });
const radial = (cx: number, cy: number, r: number, list: Rgb[]) => ({ kind: "gradient", gradient: { kind: "radial", cx, cy, r, stops: stops(...list) } });
const angular = (list: Rgb[]) => ({ kind: "gradient", gradient: { kind: "angular", cx: 0.5, cy: 0.5, rotation: 30, stops: stops(...list) } });
const paintColor = (rgb: Rgb) => ({ kind: "solid", color: color(rgb) });
const stroke = (align: string, thickness: number, rgb: Rgb, more: Json = {}) => ({ id: "s", visible: true, thickness, align, cap: "butt", join: "miter", dash: [], color: color(rgb), ...more });
const shadow = (kind: string, blur: number, more: Json = {}) => ({ id: "h", visible: true, kind, blur, spread: 0, offset_x: 6, offset_y: 6, color: color([0, 0, 0, 140]), ...more });
const curve = (id: string, p: number[]) => ({ id, p0: { x: p[0], y: p[1] }, c1: { x: p[2], y: p[3] }, c2: { x: p[4], y: p[5] }, p1: { x: p[6], y: p[7] } });
const blob = (s: number) => [
  curve("a", [0, s / 2, 0, 0, s / 2, 0, s / 2, s / 4].map(Number)),
  curve("b", [s / 2, s / 4, s / 2, 0, s, 0, s, s / 2]),
  curve("c", [s, s / 2, s, s * 0.75, s / 2, s, s / 2, s]),
  curve("d", [s / 2, s, s / 2, s, 0, s * 0.75, 0, s / 2]),
];

export function design(layers: Json[], components: Json[] = []): Document {
  const nodes = [node("root", "frame", "", [0, 0, 200, 140], solid([255, 255, 255])), ...layers];
  for (const item of nodes) item.children = nodes.filter((other) => other.parent_id === item.id).map((other) => other.id);
  const raw = JSON.parse(base) as { tokens: unknown[]; components: unknown[]; manifest: { pages: { id: unknown; nodes: unknown; ordered_root_ids: unknown }[] } };
  raw.tokens = [];
  raw.components = components;
  raw.manifest.pages = [{ ...raw.manifest.pages[0]!, nodes, ordered_root_ids: ["root"] }];
  return fromJson(JSON.stringify(raw));
}

export interface Fixture {
  name: string;
  /** How close the SVG must come: the table of the design. A picture inside is held to `near`. */
  kind: "exact" | "near";
  document: () => Document;
  /**
   * How WebKit is measured where it draws otherwise than the other browsers, as svgBrowsers.browser.test.ts shows
   * with SVGs of no design of ours: 8 times as large and made smaller, and `inside` for the difference it may have.
   */
  webkit?: { smoothed: true; inside?: number };
}

const image = (more: Json = {}) => ({ kind: "image", asset_ref: IMAGE, status: "ok", ...more });
const box = (id: string, at: Box, paint: Json, more: Json = {}) => rect(id, at, null, { fills: [fill(paint)], ...more });

export const FIXTURES: readonly Fixture[] = [
  {
    name: "solid fills, round corners, ellipse",
    kind: "exact",
    document: () => design([rect("a", [10, 10, 60, 40], [200, 20, 30]), rect("b", [80, 10, 60, 40], [20, 90, 200, 128], { corners: corners([16, 4, 24, 0]) }), ellipse("c", [20.5, 60.5, 90, 60], [0, 150, 80])]),
  },
  { name: "smooth corners", kind: "near", document: () => design([rect("a", [20, 20, 160, 100], [120, 40, 180], { corners: corners(40, 0.8) })]) },
  {
    name: "linear and radial gradients with alpha",
    kind: "exact",
    // WebKit draws gradients with noise of up to 2 levels; large and made smaller it is within 0.5.
    webkit: { smoothed: true },
    document: () =>
      design([
        box("a", [10, 10, 85, 120], linear(0, 0, 1, 1, [[255, 0, 0], [0, 200, 0, 128], [0, 0, 255]])),
        box("b", [105, 10, 85, 60], radial(0.5, 0.5, 0.5, [[255, 220, 0], [120, 0, 160]])),
        box("c", [105, 75, 85, 55], linear(0.2, 0, 0.8, 0, [[0, 0, 0, 0], [0, 0, 0]])),
      ]),
  },
  { name: "angular gradient", kind: "near", document: () => design([box("a", [30, 20, 100, 100], angular([[255, 0, 0], [0, 0, 255]]), { corners: corners(20) })]) },
  // Open, not within the design's limits (measured 2026-12-26, Chromium and Firefox alike): a browser enlarges an
  // image with a filter of 1/16 steps, so a strong edge comes out up to 10 levels off, and it does not filter across
  // the edge of a tile as the engine does (2.8 % of pixels off at 2x). At its own size an image matches.
  {
    // One pixel of the picture to one of the page at 1x: nothing is resampled there.
    name: "image fills at their own size",
    kind: "exact",
    // At 2x the picture is enlarged, where WebKit is up to 2.75 levels off a straight mix; here 1.5 from 8x.
    webkit: { smoothed: true },
    document: () => design([box("a", [10, 10, 24, 16], image()), box("b", [50, 10, 24, 16], image(), { image_adjust: { exposure: 0.4, saturation: -1, contrast: 0.2, decode: "ok" } })]),
  },
  {
    name: "image fills enlarged: fill, fit, crop, adjustments, turned",
    kind: "exact",
    // WebKit enlarges a picture up to 2.75 levels off a straight mix of its pixels, the others 0.9; here 2.8.
    webkit: { smoothed: true, inside: 3 },
    document: () =>
      design([
        box("a", [6, 6, 60, 60], image()),
        box("b", [72, 6, 60, 60], image({ scale_mode: "fit" })),
        box("d", [6, 72, 90, 60], image(), { image_adjust: { exposure: 0.4, saturation: -1, contrast: 0.2, decode: "ok" } }),
        turned(box("e", [120, 80, 60, 45], image()), 20),
      ]),
  },
  { name: "tiled image fill", kind: "exact", document: () => design([box("c", [20, 20, 96, 80], image({ scale_mode: "tile", tile_scale: 1 }))]) },
  {
    name: "blend modes of fills and layers",
    kind: "near",
    document: () =>
      design([
        rect("under", [0, 0, 200, 70], [90, 160, 210]),
        ...["multiply", "screen", "overlay", "difference"].map((mode, at) => rect(mode, [8 + at * 48, 20, 40, 40], [220, 120, 40], { blend: { mode, isolated: false } })),
        rect("fills", [20, 80, 80, 50], null, { fills: [fill(paintColor([200, 200, 60])), fill(paintColor([60, 90, 200]), 1, "multiply", "g")] }),
        rect("dodge", [110, 80, 70, 50], [120, 120, 120], { blend: { mode: "color-dodge", isolated: false } }),
      ]),
  },
  {
    name: "strokes, caps and joins",
    kind: "exact",
    document: () =>
      design([
        rect("a", [14, 14, 50, 40], [230, 230, 230], { strokes: [stroke("inner", 6, [20, 20, 20])] }),
        rect("b", [80, 14, 50, 40], null, { strokes: [stroke("center", 8, [200, 0, 0, 128], { join: "round" })] }),
        rect("c", [148, 14, 40, 40], null, { strokes: [stroke("outer", 6, [0, 80, 200], { join: "bevel" })] }),
        ellipse("d", [14, 70, 70, 55], [240, 200, 0], { strokes: [stroke("outer", 5, [0, 0, 0])] }),
        rect("e", [100, 74, 80, 50], null, { corners: corners(18), strokes: [stroke("inner", 7, [0, 120, 60], { paint: linear(0, 0, 1, 0, [[255, 0, 0], [0, 0, 255]]) })] }),
      ]),
  },
  {
    name: "sides, dashes and fitted dashes",
    kind: "exact",
    document: () =>
      design([
        rect("a", [14, 14, 70, 50], [240, 240, 240], { strokes: [stroke("inner", 6, [20, 20, 20], { sides: ["top", "left"] })] }),
        rect("b", [110, 14, 70, 50], null, { strokes: [stroke("center", 3, [200, 0, 0], { dash: [10, 6] })] }),
        rect("c", [14, 80, 70, 50], null, { corners: corners(14), strokes: [stroke("inner", 4, [0, 80, 200], { dash: [12, 8], dash_fit: "corners" })] }),
        ellipse("d", [110, 80, 70, 50], [255, 255, 255], { strokes: [stroke("center", 3, [0, 0, 0], { dash: [6, 5], cap: "round" })] }),
      ]),
  },
  {
    name: "frame clips and turns",
    kind: "exact",
    document: () =>
      design([
        node("round", "frame", "root", [10, 10, 80, 80], solid([230, 230, 250]), { clip_content: true, surface: { corners: corners(30) } }),
        rect("inside", [40, 40, 80, 80], [200, 40, 40], undefined, "round"),
        turned(node("tilt", "frame", "root", [110, 30, 70, 60], solid([220, 250, 220]), { clip_content: true }), 25),
        rect("cut", [30, 20, 80, 60], [40, 40, 200], undefined, "tilt"),
        turned(rect("alone", [20, 105, 60, 20], [0, 0, 0]), -12),
      ]),
  },
  {
    name: "layer opacity with children",
    kind: "exact",
    document: () =>
      design([
        rect("under", [0, 50, 200, 40], [30, 30, 30]),
        node("group", "frame", "root", [20, 20, 160, 100], solid([200, 60, 60]), { opacity: 0.5 }),
        rect("one", [20, 20, 70, 60], [0, 0, 255], undefined, "group"),
        rect("two", [60, 40, 70, 50], [0, 255, 0], undefined, "group"),
      ]),
  },
  {
    name: "alpha and vector masks",
    kind: "exact",
    document: () =>
      design([
        ellipse("m", [20, 20, 90, 90], [0, 0, 0, 128]),
        rect("a", [20, 20, 90, 90], [200, 30, 30], { mask: { kind: "alpha", mask_id: "m" } }),
        ellipse("v", [100, 40, 80, 80], [0, 0, 0, 60]),
        rect("b", [110, 30, 80, 80], [30, 90, 200], { mask: { kind: "vector", mask_id: "v" } }),
      ]),
  },
  {
    name: "boolean shapes",
    kind: "near",
    document: () =>
      design(
        ["union", "subtract", "intersect", "xor"].flatMap((op, at) => [
          node(op, "group", "root", [8 + at * 48, 40, 44, 34], solid([40, 90, 160]), { surface: { boolean: { op, argument_ids: [`${op}-a`, `${op}-b`] } } }),
          rect(`${op}-a`, [0, 0, 28, 28], [0, 0, 0], undefined, op),
          ellipse(`${op}-b`, [14, 6, 28, 28], [0, 0, 0], undefined, op),
        ]),
      ),
  },
  {
    name: "drawn paths, networks and their shadows",
    kind: "exact",
    document: () =>
      design([
        rect("a", [14, 14, 70, 70], null, { curves: blob(70), fills: [fill(paintColor([230, 120, 20]))], strokes: [stroke("center", 4, [40, 20, 0], { join: "round" })] }),
        rect("open", [100, 14, 80, 60], null, { curves: [curve("a", [0, 40, 20, -10, 60, 90, 80, 20])], strokes: [stroke("center", 6, [20, 60, 160], { cap: "round" })] }),
        rect("cast", [20, 95, 36, 36], null, { curves: blob(36), fills: [fill(paintColor([80, 160, 80]))], shadows: [shadow("outer", 0)] }),
        rect("net", [100, 85, 60, 40], null, {
          network: {
            vertices: [{ id: "1", x: 0, y: 0 }, { id: "2", x: 60, y: 0 }, { id: "3", x: 30, y: 40 }, { id: "4", x: 80, y: 40 }],
            edges: [{ id: "e", a: "1", b: "2" }, { id: "f", a: "2", b: "3" }, { id: "g", a: "3", b: "1" }, { id: "h", a: "3", b: "4" }],
            regions: [{ id: "r", edge_ids: ["e", "f", "g"], open: false }],
          },
          fills: [fill(paintColor([240, 210, 250]))],
          strokes: [stroke("center", 3, [90, 0, 120])],
        }),
      ]),
  },
  {
    name: "hard shadows",
    kind: "exact",
    document: () =>
      design([
        rect("a", [14, 14, 60, 40], null, { fills: [fill(paintColor([255, 255, 255]))], shadows: [shadow("outer", 0)] }),
        rect("b", [100, 14, 60, 40], null, { corners: corners(12), fills: [fill(paintColor([250, 250, 210]))], shadows: [shadow("inner", 0)] }),
        rect("c", [20, 80, 60, 40], null, { fills: [fill(paintColor([0, 90, 200, 90]))], shadows: [shadow("outer", 0, { spread: 4 })] }),
        ellipse("d", [100, 76, 70, 48], [200, 60, 60], { shadows: [shadow("outer", 0, { behind: true })] }),
      ]),
  },
  {
    name: "soft shadows",
    kind: "near",
    document: () =>
      design([
        rect("a", [20, 20, 60, 40], null, { fills: [fill(paintColor([255, 255, 255]))], shadows: [shadow("outer", 12)] }),
        rect("b", [110, 20, 60, 40], null, { corners: corners(10), fills: [fill(paintColor([250, 250, 210]))], shadows: [shadow("inner", 10)] }),
        rect("c", [30, 80, 60, 40], null, { fills: [fill(paintColor([0, 90, 200, 90]))], shadows: [shadow("outer", 16, { spread: 3 })] }),
        ellipse("d", [110, 76, 70, 48], [200, 60, 60], { shadows: [shadow("outer", 6)] }),
      ]),
  },
  {
    name: "layer blurs",
    kind: "near",
    document: () =>
      design([
        rect("a", [20, 20, 60, 40], [200, 30, 30], { blur: { kind: "layer", radius: 6 } }),
        rect("b", [110, 20, 60, 40], [30, 30, 200], { blur: { kind: "layer", radius: 4 }, more_blur: [{ kind: "layer", radius: 3 }] }),
        rect("c", [30, 80, 140, 40], [20, 120, 60], { blur: { kind: "layer", radius: 8, progressive: { x0: 0, y0: 0.5, x1: 1, y1: 0.5, start: 0 } } }),
      ]),
  },
  {
    name: "background blur",
    kind: "near",
    document: () =>
      design([
        rect("one", [20, 20, 60, 100], [230, 40, 40]),
        rect("two", [80, 20, 60, 100], [40, 60, 230]),
        rect("glass", [40, 40, 120, 60], [255, 255, 255, 90], { corners: corners(14), blur: { kind: "background", radius: 10 } }),
      ]),
  },
  {
    name: "text, runs and lines",
    kind: "exact",
    document: () =>
      design([
        text("a", [8, 6, 184, 34], "Quick brown fox, 1234!", 20, [20, 20, 20]),
        text("b", [8, 44, 184, 60], "Styled runs of text\nand a second line here", 15, [20, 60, 120], {
          align: "center",
          runs: [
            { start: 0, end: 6, color: color([200, 0, 0]), underline: true },
            { start: 7, end: 11, font_size: 22 },
            { start: 24, end: 30, strikethrough: true },
          ],
        }),
        turned(text("c", [30, 108, 140, 24], "Turned words", 16, [0, 110, 60]), -6),
      ]),
  },
  {
    name: "lists and paragraphs",
    kind: "exact",
    document: () =>
      design([
        text("a", [8, 8, 184, 124], "First item of a list\nSecond item\nA paragraph after them that wraps onto the next line of its box", 14, [20, 20, 20], {
          list_items: [{ paragraph: 0, kind: "bullet" }, { paragraph: 1, kind: "number" }],
          paragraph_spacing: 6,
        }),
      ]),
  },
  // In Chromium at 2x just over the limits (9 levels for 6, 0.503 % for 0.5 %, at the soft shadow and the edges of
  // large letters); within them in Firefox.
  {
    name: "fills, strokes and shadows on letters",
    kind: "near",
    document: () =>
      design([
        text("a", [8, 6, 184, 50], "Gradient", 40, [0, 0, 0], {}, { on_content: true, fills: [fill(linear(0, 0, 1, 0, [[220, 0, 90], [0, 90, 220]]))] }),
        text("b", [8, 50, 184, 40], "Outlined", 32, [255, 220, 0], {}, { on_content: true, strokes: [stroke("outer", 2, [0, 0, 0])] }),
        text("c", [8, 94, 90, 40], "Hard", 30, [30, 30, 30], {}, { on_content: true, shadows: [shadow("outer", 0, { offset_x: 3, offset_y: 3, color: color([200, 0, 0, 200]) })] }),
        text("d", [104, 94, 90, 40], "Soft", 30, [30, 30, 30], {}, { on_content: true, shadows: [shadow("outer", 6, { offset_x: 3, offset_y: 3 })] }),
      ]),
  },
  {
    name: "instances and overrides",
    kind: "exact",
    document: () =>
      design(
        [
          node("one", "instance", "root", [20, 20, 70, 60], "none", { component_ref: "comp" }),
          node("two", "instance", "root", [110, 60, 70, 60], "none", { component_ref: "comp", overrides: { "dot.paint": solid([0, 160, 90]) } }),
        ],
        [
          {
            id: "comp",
            name: "Card",
            root_node_id: "card",
            overrides_whitelist: ["dot.paint"],
            nodes: [
              node("card", "frame", "", [0, 0, 70, 60], solid([220, 230, 245]), { children: ["dot"], surface: { corners: corners(10) } }),
              node("dot", "ellipse", "card", [15, 10, 40, 40], solid([200, 60, 60])),
            ],
          },
        ],
      ),
  },
];
