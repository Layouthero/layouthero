/** @vitest-environment node */
// The HTML and React exports next to the engine's own picture, pixel by pixel. A case either looks the
// same (`same`), or differs on purpose (`differs`) and then the export must say so: the list of findings
// is exact in both groups, so neither a difference nor a finding can appear or go away unnoticed.
import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "playwright";
import {
  fromJson,
  parseId,
  sha256Hex,
  toJson,
  type Component,
  type CubicCurve,
  type Document,
  type FillLayer,
  type Node,
  type NodeSurface,
  type Paint,
  type ShadowEffect,
  type StrokeLayer,
  type TextBody,
  type Token,
} from "@layouthero/core";
import { encodePng } from "../test/pngFixture.ts";
import { boxDocument, boxNode, exportAndEngineBoxes } from "./layoutBoxes.test.util.ts";
import { openParityBench, strayPixels, wasmPath, wrongPixels, type ParityBench } from "./pixelParity.test.util.ts";

const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip
const W = 240;
const H = 160;
/** Largest channel difference that counts as equal: rounding of blends and gradients. */
const TOLERANCE = 6;
/** Share of glyph pixels without a counterpart: single tips of strokes thinner than a pixel. Text 2 px off has over 5 times as many. */
const MAX_STRAY_INK = 0.05;

const box = (x: number, y: number, width: number, height: number, rotation = 0) => ({ x, y, width, height, rotation });
const rgba = (r: number, g: number, b: number, a = 255) => ({ r, g, b, a });
const solid = (r: number, g: number, b: number, a = 255): Paint => ({ kind: "solid", r, g, b, a });
const NONE: Paint = { kind: "none" };
const GREY = solid(230, 230, 230);
const RED = solid(200, 0, 0);
const ORANGE = solid(220, 120, 60);
const GREEN = solid(100, 200, 150);
const pad = (n: number) => ({ top: n, right: n, bottom: n, left: n });

const stops = [{ id: "1", offset: 0, color: rgba(255, 0, 0) }, { id: "2", offset: 1, color: rgba(0, 0, 255) }];
const fill = (paint: FillLayer["paint"], over: Partial<FillLayer> = {}): FillLayer => ({ id: "f", visible: true, opacity: 1, blend: "normal", paint, ...over });
const colour = (r: number, g: number, b: number, over: Partial<FillLayer> = {}) => fill({ kind: "solid", color: rgba(r, g, b) }, over);
const linear = { kind: "linear" as const, x0: 0.1, y0: 0, x1: 0.9, y1: 1, stops };
const angular = { kind: "angular" as const, cx: 0.5, cy: 0.5, rotation: 20, stops };
const picture = (over: object = {}, layer: Partial<FillLayer> = {}) => fill({ kind: "image", asset_ref: "img", status: "ok", ...over } as FillLayer["paint"], layer);
const stroke = (over: Partial<StrokeLayer> = {}): StrokeLayer => ({ id: "s", visible: true, thickness: 8, align: "inner", cap: "butt", join: "miter", dash: [], color: rgba(200, 0, 0), ...over });
const shadow = (over: Partial<ShadowEffect> = {}): ShadowEffect => ({ id: "h", visible: true, kind: "outer", blur: 0, spread: 0, offset_x: 10, offset_y: 12, color: rgba(0, 0, 0), ...over });
const round = (...radii: [number, number, number, number]) => ({ radii, smooth: 0, proportion_lock: false });
const blend = (mode: string, isolated = false) => ({ blend: { mode, isolated } }) as NodeSurface;
/** 60 x 20 px, four colours, so that scale, position and repeat show. */
const img = encodePng(60, 20, Array.from({ length: 1200 }, (_, i) => [i % 60 < 30 ? 230 : 20, i < 600 ? 200 : 40, 90, 255]).flat());
/** 40 x 40 px: a blue disc that fades out to nothing at its rim. */
const disc = encodePng(40, 40, Array.from({ length: 1600 }, (_, i) => {
  const away = Math.hypot((i % 40) - 19.5, Math.floor(i / 40) - 19.5);
  return [30, 60, 220, Math.round(255 * Math.min(1, Math.max(0, (18 - away) / 12)))];
}).flat());
/** A layer that shows the stored image, not a fill. */
const photo = (id: string, parent: string | null, over: Partial<Node> = {}) => boxNode(id, parent, [], { kind: "image", asset_ref: "img", paint: NONE, geometry: at, ...over });

/** Layers on a white page frame that fills the picture; a layer whose parent is `root` sits on it. */
const page = (children: Node[], over: Partial<Node> = {}): Document =>
  boxDocument([
    boxNode("root", null, children.filter((n) => n.parent_id?.value === "root").map((n) => n.id.value), { paint: solid(255, 255, 255), geometry: box(0, 0, W, H), ...over }),
    ...children,
  ]);
const at = box(40, 30, 120, 80);
const one = (over: Partial<Node>) => page([boxNode("a", "root", [], { geometry: at, ...over })]);
const styled = (surface: NodeSurface, over: Partial<Node> = {}) => one({ surface, ...over });
/** A layer with one layer inside it. */
const nested = (outer: Partial<Node>, inner: Partial<Node>, over: Partial<Node> = {}) =>
  page([boxNode("a", "root", ["b"], { geometry: at, ...outer }), boxNode("b", "a", [], { geometry: box(20, 10, 60, 40), paint: RED, ...inner })], over);
/** A layer half over an orange one. */
const over = (layer: Partial<Node>, inside: Node[] = []) =>
  page([
    boxNode("z", "root", [], { geometry: box(0, 0, 100, H), paint: ORANGE }),
    boxNode("a", "root", inside.map((n) => n.id.value), { geometry: at, paint: GREEN, ...layer }),
    ...inside,
  ]);
const words = (characters: string, node: Partial<Node> = {}, more: Partial<TextBody> = {}) =>
  one({ kind: "text", text: { characters, font_id: "inter-regular-4.0", font_size: 24, ...more }, paint: solid(0, 0, 0), ...node });

const p = (x: number, y: number) => ({ x, y });
/** Smooth closed or open run through the points. */
const curves = (points: Array<[number, number]>, closed: boolean, id = "c"): CubicCurve[] =>
  points.slice(0, closed ? undefined : -1).map((a, i) => {
    const point = (k: number) => points[closed ? (k + points.length) % points.length : Math.min(points.length - 1, Math.max(0, k))]!;
    const [before, b, after] = [point(i - 1), point(i + 1), point(i + 2)];
    return {
      id: `${id}${i}`,
      p0: p(...a),
      c1: p(a[0] + (b[0] - before[0]) / 6, a[1] + (b[1] - before[1]) / 6),
      c2: p(b[0] - (after[0] - a[0]) / 6, b[1] - (after[1] - a[1]) / 6),
      p1: p(...b),
    };
  });
const BLOB = curves([[10, 40], [60, 5], [110, 40], [60, 75]], true);
const HOLE = curves([[40, 40], [60, 28], [80, 40], [60, 52]], true, "h");
const WAVE = curves([[10, 60], [45, 15], [75, 65], [110, 20]], false);

const component = (id: string, nodes: Node[], more: Partial<Component> = {}): Component =>
  ({ id: parseId(id), name: id, group: "g", root_node_id: nodes[0]!.id, nodes, overrides_whitelist: [], variant_axes: [], variants: [], ...more }) as Component;
/** One instance `i` of the component `k` made of `nodes`; `children` are its slot content. */
function instance(nodes: Node[], node: Partial<Node> = {}, more: Partial<Component> = {}, children: Node[] = [], others: Component[] = []): Document {
  const inst = boxNode("i", "root", children.map((n) => n.id.value), { kind: "instance", component_ref: parseId("k"), paint: NONE, geometry: at, ...node });
  return fromJson(toJson({ ...page([inst, ...children]), components: [component("k", nodes, more), ...others] }));
}
const card = (children: string[], node: Partial<Node> = {}) => boxNode("kr", null, children, { geometry: box(0, 0, 120, 80), paint: GREY, ...node });
const token = (id: string, kind: string, value: unknown, more: object = {}) => ({ id: parseId(id), name: id, kind: { kind }, value, alias: null, ...more }) as unknown as Token;
const withTokens = (document: Document, tokens: Token[], theme: "light" | "dark" = "light") =>
  fromJson(toJson({ ...document, tokens, manifest: { ...document.manifest, artwork_theme: theme } }));

const FONT = ["FONT_NOT_EMBEDDED"];
const IMAGE = ["ASSET_NOT_EMBEDDED"];

/** [what, document, findings of the export] */
type Case = [string, Document, string[]];

const SAME: Case[] = [
  ["a plain layer", one({}), []],
  ["a page frame away from the corner", boxDocument([boxNode("root", null, [], { geometry: box(20, 10, 60, 50) })]), []],
  ["a translucent layer over white", one({ paint: solid(255, 0, 0, 128) }), []],
  ["a layer at half opacity", one({ opacity: 0.5, paint: RED }), []],
  ["a group with overlapping layers at half opacity", page([
    boxNode("g", "root", ["a", "b"], { kind: "group", geometry: at, paint: NONE, opacity: 0.5 }),
    boxNode("a", "g", [], { geometry: box(0, 0, 80, 50), paint: RED }),
    boxNode("b", "g", [], { geometry: box(40, 30, 80, 50), paint: GREEN }),
  ]), []],
  ["a faded layer inside a faded layer", nested({ opacity: 0.5, paint: GREY }, { opacity: 0.5 }), []],
  ["a layer at zero opacity", nested({ opacity: 0, paint: GREY }, {}), []],
  ["text at a lower opacity", words("Partly there", { opacity: 0.8 }), FONT],
  ["an image layer at half opacity", page([photo("a", "root", { opacity: 0.5 })]), IMAGE],
  ["an instance at half opacity", instance([card(["r"]), boxNode("r", "kr", [], { geometry: box(20, 20, 60, 40), paint: RED })], { opacity: 0.5 }), []],
  ["a faded instance of a faded component", instance([card(["r"], { opacity: 0.8 }), boxNode("r", "kr", [], { geometry: box(20, 20, 60, 40), paint: RED })], { opacity: 0.5 }), []],
  ["a faded layer with a stroke and a shadow", styled({ strokes: [stroke()], shadows: [shadow()] }, { opacity: 0.5, paint: GREEN }), []],
  ["a faded layer that multiplies", over({ opacity: 0.5, surface: blend("multiply") }), []],
  ["a faded round frame that clips", nested({ opacity: 0.5, surface: { corners: round(40, 40, 40, 40) }, paint: GREY }, { geometry: box(-20, -10, 100, 60) }), []],
  ["a translucent fill over the layer's colour", styled({ fills: [colour(255, 0, 0, { opacity: 0.4 })] }), []],
  ["linear gradient", styled({ fills: [fill({ kind: "gradient", gradient: linear })] }), []],
  ["radial gradient", styled({ fills: [fill({ kind: "gradient", gradient: { kind: "radial", cx: 0.4, cy: 0.5, r: 0.5, stops } })] }), []],
  ["angular gradient on a wide box", styled({ fills: [fill({ kind: "gradient", gradient: angular })] }), ["SURFACE_GRADIENT_ANGULAR"]],
  ["angular gradient on a square", styled({ fills: [fill({ kind: "gradient", gradient: angular })] }, { geometry: box(40, 30, 100, 100) }), []],
  ["a gradient that fades out", styled({ fills: [fill({ kind: "gradient", gradient: { ...linear, stops: [stops[0]!, { ...stops[1]!, color: rgba(0, 0, 255, 0) }] } })] }, { paint: NONE }), ["SURFACE_GRADIENT_ALPHA"]],
  ...([undefined, "fill", "fit", "crop", "tile"] as const).map((mode): Case => [`image fill, ${mode ?? "default"} mode`, styled({ fills: [picture(mode ? { scale_mode: mode } : {})] }, { paint: NONE }), IMAGE]),
  ["an image layer", page([photo("a", "root")]), IMAGE],
  ["an image layer under a shape", page([photo("a", "root"), boxNode("b", "root", [], { geometry: box(80, 50, 120, 90), paint: GREEN })]), IMAGE],
  ["an image layer over a shape", page([boxNode("b", "root", [], { geometry: box(80, 50, 120, 90), paint: GREEN }), photo("a", "root")]), IMAGE],
  ["an image layer in a round clipping frame", page([boxNode("a", "root", ["b"], { geometry: at, paint: GREY, surface: { corners: round(40, 40, 40, 40) } }), photo("b", "a", { geometry: box(-20, -10, 160, 100) })]), IMAGE],
  ["an image layer with round corners and an inner stroke", page([photo("a", "root", { surface: { corners: round(30, 10, 0, 50), strokes: [stroke()] } })]), IMAGE],
  ["a rotated image layer", page([photo("a", "root", { geometry: { ...at, rotation: 30 } })]), IMAGE],
  ["a transparent PNG over two colours", page([boxNode("z", "root", [], { geometry: box(0, 0, 100, H), paint: ORANGE }), photo("a", "root", { asset_ref: "disc", geometry: box(40, 20, 120, 120) })]), IMAGE],
  ["a transparent PNG over the layer's own colour", page([photo("a", "root", { asset_ref: "disc", geometry: box(40, 20, 120, 120), paint: GREEN })]), IMAGE],
  ["an image layer in a component instance", instance([card(["d"]), photo("d", "kr", { geometry: box(20, 20, 60, 40) })]), IMAGE],
  ["an image layer in a turned component instance", instance([card(["d"]), photo("d", "kr", { geometry: box(20, 20, 60, 40) })], { geometry: { ...at, rotation: 30 } }), IMAGE],
  ["blended fill layers", styled({ fills: [colour(200, 200, 40), colour(100, 220, 200, { id: "g", blend: "multiply" })] }), []],
  ["inner stroke", styled({ strokes: [stroke()] }), []],
  ["centred stroke", styled({ strokes: [stroke({ align: "center", thickness: 4 })] }), []],
  ["outer stroke", styled({ strokes: [stroke({ align: "outer", thickness: 2 })] }), []],
  ["two strokes", styled({ strokes: [stroke(), stroke({ id: "t", thickness: 3, color: rgba(0, 200, 0) })] }), []],
  ["ellipse", one({ kind: "ellipse" }), []],
  ["an ellipse ignores corner radii", styled({ corners: round(10, 10, 10, 10) }, { kind: "ellipse" }), []],
  ["corner radii", styled({ corners: round(30, 10, 0, 50) }), []],
  ["corner radii larger than the box", styled({ corners: round(100, 100, 100, 100) }), []],
  ["hard shadow with spread", styled({ shadows: [shadow({ spread: 6 })] }), []],
  ["two shadows", styled({ shadows: [shadow(), shadow({ id: "2", offset_x: -10, offset_y: 6, color: rgba(200, 0, 0) })] }), []],
  ["inner shadow", styled({ shadows: [shadow({ kind: "inner", spread: 6, offset_x: 0, offset_y: 0 })] }), []],
  ["blend multiply", over({ surface: blend("multiply") }), []],
  ["blend screen", over({ surface: blend("screen") }), []],
  ["blend of a translucent layer", over({ paint: solid(100, 200, 150, 128), surface: blend("multiply") }), []],
  ["an isolated group blends as one", over({ surface: blend("multiply", true) }, [boxNode("b", "a", [], { geometry: box(20, 10, 60, 40), paint: solid(200, 200, 250) })]), []],
  ["a layer blends through its unblended group", nested({ kind: "group", paint: NONE }, { paint: GREEN, surface: blend("multiply") }, { paint: ORANGE }), []],
  ["a frame cuts off its layers", nested({ geometry: box(40, 30, 80, 60), paint: GREY }, { geometry: box(50, 40, 80, 60) }), []],
  ["a frame's own stroke and shadow stay outside the cut", nested({ geometry: box(40, 30, 80, 60), paint: GREY, surface: { strokes: [stroke({ align: "outer", thickness: 2 })], shadows: [shadow()] } }, { geometry: box(50, 40, 80, 60) }), []],
  ["a group does not cut off its layers", nested({ kind: "group", geometry: box(40, 30, 80, 60), paint: GREY }, { geometry: box(50, 40, 80, 60) }), []],
  ["a layer over its frame's stroke", nested({ paint: GREY, surface: { strokes: [stroke()] } }, { geometry: box(0, 0, 40, 30) }), []],
  ["a hidden layer", page([boxNode("a", "root", [], { geometry: at, visible: false }), boxNode("d", "root", [], { geometry: box(130, 30, 30, 20) })]), []],
  ["text of several lines", words("Hello engine\nsecond"), FONT],
  ["text that wraps", words("wrap these words in the box"), FONT],
  ["a word wider than its box", words("Averyveryverylongword"), FONT],
  ["text in a hugging box", words("Hello\nsecond", { size_mode: ["hug", "hug"] }), FONT],
  ["spaces and empty lines", words("a  b   c\n\nd"), FONT],
  ["right-to-left text", words("\u05e9\u05dc\u05d5\u05dd"), FONT],
  ...(["left", "center", "right"] as const).flatMap((align): Case[] => [
    [`text aligned ${align}, line height 24`, words("Hello\nit", {}, { align, line_height: 24 }), FONT],
    [`text aligned ${align}, line height 40`, words("Hello\nit", {}, { align, line_height: 40 }), FONT],
    [`wrapped text aligned ${align}`, words("wrap these words", {}, { align }), FONT],
    [`right-to-left text aligned ${align}`, words("\u05e9\u05dc\u05d5\u05dd \u05e2\u05d5\u05dc\u05dd \u05d8\u05d5\u05d1", {}, { align, line_height: 32 }), FONT],
    [`text aligned ${align} in a box that hugs it`, words("Hello\nit", { size_mode: ["hug", "hug"] }, { align, line_height: 30 }), FONT],
    [`a word wider than its box, aligned ${align}`, words("Averyveryverylongword", {}, { align }), FONT],
    [`right-to-left text wider than its box, aligned ${align}`, words("\u05e9\u05dc\u05d5\u05dd\u05e9\u05dc\u05d5\u05dd\u05e9\u05dc\u05d5\u05dd\u05e9\u05dc\u05d5\u05dd", { geometry: box(90, 30, 90, 80) }, { align }), FONT],
    [`spaces around text aligned ${align}`, words("  a b  \n  c \n \nd ", {}, { align, line_height: 20 }), FONT],
  ]),
  ["a line height smaller than the text", words("Hello\nit", {}, { line_height: 14 }), FONT],
  ["mixed directions, centred", words("abc \u05e9\u05dc\u05d5\u05dd\n\u05e9\u05dc\u05d5\u05dd abc", {}, { align: "center" }), FONT],
  ["text as a button", words("Buy", { semantic_role: "button" }), FONT],
  ["text as a heading", words("Buy", { semantic_role: "heading" }), FONT],
  ["text without content", one({ kind: "text" }), []],
  ["text shows no other surface style", words("Buy", { surface: { fills: [colour(255, 0, 0)], shadows: [shadow()], strokes: [stroke()], blur: { kind: "layer", radius: 6 } } }), [...FONT, "SURFACE_STROKE_TEXT", "SURFACE_SHADOW_TEXT", "SURFACE_TEXT_NOT_EXPORTED"]],
  ["auto layout: a centred row with text and a filling layer", page([
    boxNode("a", "root", ["b", "t", "d"], { geometry: box(10, 10, 220, 100), paint: GREY, layout: { kind: "row", gap: 8, padding: pad(10), align: "center" } }),
    boxNode("b", "a", [], { geometry: box(0, 0, 40, 30) }),
    boxNode("t", "a", [], { kind: "text", text: { characters: "Row", font_id: "inter-regular-4.0", font_size: 24 }, paint: solid(0, 0, 0), size_mode: ["hug", "hug"] }),
    boxNode("d", "a", [], { geometry: box(0, 0, 40, 30), size_mode: ["fill", "fill"], paint: RED }),
  ]), FONT],
  ["auto layout: a button with layers", nested({ semantic_role: "button", paint: GREY, layout: { kind: "row", gap: 8, padding: pad(10), align: "center" } }, { geometry: box(0, 0, 40, 30) }), []],
  ["path: fill and centred stroke", styled({ curves: BLOB, strokes: [stroke({ align: "center" })] }), []],
  ["path: inner stroke", styled({ curves: BLOB, strokes: [stroke()] }), []],
  // Not half translucent: over white that is 127 of 255, the very value `strayPixels` cuts at.
  ["path: outer stroke, translucent", styled({ curves: BLOB, strokes: [stroke({ align: "outer", color: rgba(200, 0, 0, 160) })] }), []],
  ["path: two outlines", styled({ curves: [...BLOB, ...HOLE], strokes: [stroke({ align: "center", thickness: 3 })] }), []],
  ["path: gradient fill", styled({ curves: BLOB, fills: [fill({ kind: "gradient", gradient: linear })] }, { paint: NONE }), []],
  ["path: hard shadow", styled({ curves: BLOB, shadows: [shadow({ color: rgba(0, 0, 0, 100) })] }), []],
  ["path: rotated", styled({ curves: BLOB, strokes: [stroke({ align: "center" })] }, { geometry: { ...at, rotation: 30 } }), []],
  ["open path with round caps", styled({ curves: WAVE, path_open: true, strokes: [stroke({ align: "center", cap: "round", join: "round" })] }), []],
  ["open path with dashes", styled({ curves: WAVE, path_open: true, strokes: [stroke({ align: "center", dash: [14, 9] })] }), []],
  ["a path larger than its frame is not cut off", nested({ kind: "group", paint: NONE }, { surface: { curves: BLOB } }), []],
  ["instance with overrides; its frame cuts off its layers", instance(
    [
      card(["t", "dot"]),
      boxNode("t", "kr", [], { kind: "text", text: { characters: "Base", font_id: "inter-regular-4.0", font_size: 24 }, geometry: box(10, 10, 100, 40), paint: solid(0, 0, 0) }),
      boxNode("dot", "kr", [], { geometry: box(90, 50, 60, 60) }),
    ],
    { overrides: { "t.text.characters": "Over", "dot.paint": { solid: rgba(0, 160, 0) } } },
    { overrides_whitelist: ["t.text.characters", "dot.paint"] },
  ), FONT],
  ["instance that sets alignment and line height", instance(
    [
      card(["t"]),
      boxNode("t", "kr", [], { kind: "text", text: { characters: "Hi\nyou", font_id: "inter-regular-4.0", font_size: 20, align: "right" }, geometry: box(10, 5, 100, 70), paint: solid(0, 0, 0) }),
    ],
    { overrides: { "t.text.align": "center", "t.text.line_height": 34 } },
    { overrides_whitelist: ["t.text.align", "t.text.line_height"] },
  ), FONT],
  ["instance with a refused override", instance([card(["d"]), boxNode("d", "kr", [], { geometry: box(5, 5, 20, 20), paint: RED })], { overrides: { "d.paint": { solid: rgba(0, 160, 0) } } }), ["INSTANCE_OVERRIDE_IGNORED"]],
  ["colour and spacing tokens", withTokens(nested({ layout: { kind: "row", gap: 0, padding: pad(0), align: "start" }, token_bindings: { fill: parseId("tc"), padding: parseId("ts") } }, {}), [token("tc", "color", rgba(0, 160, 0)), token("ts", "spacing", 14)]), []],
  ["alias, dark theme and text style tokens", withTokens(
    nested({ token_bindings: { fill: parseId("al") } }, { kind: "text", text: { characters: "Tok", font_id: "inter-regular-4.0", font_size: 12 }, geometry: box(0, 0, 100, 60), token_bindings: { fill: parseId("th"), typography: parseId("ty") } }),
    [
      token("tc", "color", rgba(0, 160, 0)),
      token("al", "color", rgba(1, 1, 1), { alias: parseId("tc") }),
      token("th", "color", rgba(0, 0, 0), { modes: { dark: rgba(255, 255, 0) } }),
      token("ty", "typography", { font_family: "Inter", font_size: 24, line_height: 1.2, font_weight: 400 }),
    ],
    "dark",
  ), FONT],
  ["the line height of a text style token", withTokens(
    nested({}, { kind: "text", text: { characters: "One two three", font_id: "inter-regular-4.0", font_size: 12 }, geometry: box(0, 0, 70, 80), token_bindings: { typography: parseId("ty") } }),
    [token("ty", "typography", { font_family: "Inter", font_size: 16, line_height: 34, font_weight: 400 })],
  ), FONT],
  ...[3, -1].map((letterSpacing): Case => [`the letter spacing ${letterSpacing} of a text style token`, withTokens(
    nested({}, { kind: "text", text: { characters: "One fi => 3x4 10:30 two", font_id: "inter-regular-4.0", font_size: 12 }, geometry: box(0, 0, 90, 80), token_bindings: { typography: parseId("ty") } }),
    [token("ty", "typography", { font_family: "Inter", font_size: 16, line_height: 20, font_weight: 400, letter_spacing: letterSpacing })],
  ), FONT]),
  ...[-1, 0, 4].map((px): Case => [`the letter spacing ${px} of the layer's own, with Polish letters`, words("Zażółć gęślą => fi jaźń", { geometry: box(10, 10, 200, 140) }, { font_size: 18, letter_spacing: px }), FONT]),
  ["a centred line with letter spacing of the layer's own", words("Żółw", {}, { letter_spacing: 6, align: "center" }), FONT],
  ["the layer's own letter spacing beside a text style that states none", withTokens(
    nested({}, { kind: "text", text: { characters: "One two three", font_id: "inter-regular-4.0", font_size: 12, letter_spacing: 3 }, geometry: box(0, 0, 90, 80), token_bindings: { typography: parseId("ty") } }),
    [token("ty", "typography", { font_family: "Inter", font_size: 16, line_height: 20, font_weight: 400 })],
  ), FONT],
  ...[-1, 4].map((px): Case => [`Arabic with the letter spacing ${px}`, words("مرحبا بالعالم", {}, { letter_spacing: px }), FONT]),
  ...[-1, 4].map((px): Case => [`Arabic with the letter spacing ${px} of a text style token`, withTokens(
    words("مرحبا بالعالم", { token_bindings: { typography: parseId("ty") } }),
    [token("ty", "typography", { font_family: "Inter", font_size: 24, line_height: 32, font_weight: 400, letter_spacing: px })],
  ), FONT]),
  ["a heavier weight of the layer's own", words("Bold 57", {}, { font_id: "inter-bold-4.0" }), FONT],
  ["the weight of a text style token, which the engine has", withTokens(
    nested({}, { kind: "text", text: { characters: "One two three", font_id: "inter-regular-4.0", font_size: 12 }, geometry: box(0, 0, 90, 80), token_bindings: { typography: parseId("ty") } }),
    [token("ty", "typography", { font_family: "Inter", font_size: 18, line_height: 26, font_weight: 600 })],
  ), FONT],
  ["the weight of a text style token, drawn as the nearest", withTokens(
    nested({}, { kind: "text", text: { characters: "One two three", font_id: "inter-regular-4.0", font_size: 12 }, geometry: box(0, 0, 90, 80), token_bindings: { typography: parseId("ty") } }),
    [token("ty", "typography", { font_family: "Inter", font_size: 18, line_height: 26, font_weight: 900 })],
  ), ["TYPOGRAPHY_NOT_EXPORTED", ...FONT]],
  ["alignment next to a text style, whose line height wins", withTokens(
    nested({}, { kind: "text", text: { characters: "One two three", font_id: "inter-regular-4.0", font_size: 12, align: "right", line_height: 60 }, geometry: box(0, 0, 90, 80), token_bindings: { typography: parseId("ty") } }),
    [token("ty", "typography", { font_family: "Inter", font_size: 16, line_height: 34, font_weight: 400 })],
  ), FONT],
  ["a rotated layer", one({ geometry: { ...at, rotation: 30 } }), []],
  ["layers inside a rotated layer", nested({ geometry: { ...at, rotation: 30 } }, {}), []],
  ["layers inside a rotated path", nested({ kind: "group", geometry: { ...at, rotation: 30 }, surface: { curves: BLOB } }, { geometry: box(35, 25, 50, 30) }), []],
  ["a translucent layer inside another", nested({}, { paint: solid(255, 0, 0, 128) }), []],
  ["a translucent fill inside another layer", nested({}, { paint: NONE, surface: { fills: [colour(255, 0, 0, { opacity: 0.5 })] } }), []],
  ["a translucent stroke", styled({ strokes: [stroke({ color: rgba(200, 0, 0, 128) })] }), []],
  ["a translucent shadow on a colour", page([boxNode("a", "root", [], { geometry: at, surface: { shadows: [shadow({ color: rgba(0, 0, 0, 100) })] } })], { paint: ORANGE }), []],
  ["a thick outer stroke", styled({ strokes: [stroke({ align: "outer" })] }), []],
  ["a stroke on an ellipse", styled({ strokes: [stroke()] }, { kind: "ellipse" }), []],
  ["a stroke on round corners", styled({ corners: round(30, 30, 30, 30), strokes: [stroke()] }), []],
  ["a soft shadow", styled({ shadows: [shadow({ blur: 12 })] }), []],
  ["a shadow of round corners", styled({ corners: round(30, 30, 30, 30), shadows: [shadow()] }), []],
  ["a shadow of an ellipse", styled({ shadows: [shadow()] }, { kind: "ellipse" }), []],
  ["an inner shadow with an offset", styled({ shadows: [shadow({ kind: "inner" })] }), []],
  ["layers in a frame with round corners", nested({ paint: GREY, surface: { corners: round(40, 40, 40, 40) } }, { geometry: box(0, 0, 80, 60) }), []],
  ["a hidden layer with visible layers inside", nested({ visible: false }, {}), []],
  ["a rotated layer inside an instance", instance([card(["d"]), boxNode("d", "kr", [], { geometry: box(20, 20, 60, 40, 30) })]), []],
  ["a component with properties", instance([card([])], {}, { properties: [{ name: "label", type: "text", default: "x" }] } as Partial<Component>), []],
  ["surface styles inside an instance", instance([
    card(["d"], { surface: { corners: round(20, 20, 20, 20) } }),
    boxNode("d", "kr", [], { geometry: box(20, 20, 60, 40), surface: { fills: [fill({ kind: "gradient", gradient: angular })] } }),
  ]), ["SURFACE_GRADIENT_ANGULAR"]],
  ["a rotated layer inside a rotated frame that cuts it off", nested({ geometry: { ...at, rotation: 30 }, paint: GREY }, { geometry: box(70, 30, 80, 40, 20) }), []],
  ["a rotated instance", instance([card(["d"]), boxNode("d", "kr", [], { geometry: box(90, 50, 60, 60), paint: RED })], { geometry: { ...at, rotation: 25 } }), []],
  ["a rotated ellipse with a stroke", styled({ strokes: [stroke()] }, { kind: "ellipse", geometry: { ...at, rotation: 30 } }), []],
  ["a rotated ellipse with a soft shadow", styled({ shadows: [shadow({ blur: 16, color: rgba(0, 0, 0, 100) })] }, { kind: "ellipse", geometry: { ...at, rotation: 30 } }), []],
  ["a translucent ellipse over a colour", nested({}, { kind: "ellipse", paint: solid(255, 0, 0, 128) }), []],
  ["a soft shadow of round corners with spread", styled({ corners: round(30, 30, 30, 30), shadows: [shadow({ blur: 16, spread: 6 })] }), []],
  ["a soft inner shadow of round corners", styled({ corners: round(30, 30, 30, 30), shadows: [shadow({ kind: "inner", blur: 12 })] }), []],
  ["layers in an ellipse-round frame in a round frame", page([
    boxNode("a", "root", ["b"], { geometry: at, paint: GREY, surface: { corners: round(40, 40, 40, 40) } }),
    boxNode("b", "a", ["c"], { geometry: box(0, 0, 80, 80), surface: { corners: round(0, 40, 0, 40) } }),
    boxNode("c", "b", [], { geometry: box(0, 0, 200, 200), paint: RED }),
  ]), []],
  ["layers inside a hidden component layer", instance([card(["g"]), boxNode("g", "kr", ["d"], { kind: "group", visible: false, geometry: box(0, 0, 120, 80) }), boxNode("d", "g", [], { geometry: box(20, 20, 60, 40), paint: RED })]), []],
];

const DIFFERS: Case[] = [
  ["blending inside a rotated group", nested({ kind: "group", geometry: { ...at, rotation: 10 }, paint: NONE }, { paint: GREEN, surface: blend("multiply") }, { paint: ORANGE }), ["SURFACE_BLEND_ISOLATED"]],
  ["image tiles at 2x", styled({ fills: [picture({ scale_mode: "tile", tile_scale: 2 })] }, { paint: NONE }), ["SURFACE_FILL_IMAGE_TILE_SCALE", "ASSET_NOT_EMBEDDED"]],
  ["a translucent image fill", styled({ fills: [picture({}, { opacity: 0.5 })] }, { paint: NONE }), ["SURFACE_FILL_IMAGE_OPACITY", "ASSET_NOT_EMBEDDED"]],
  ["a dashed stroke", styled({ strokes: [stroke({ dash: [16, 8] })] }), ["SURFACE_STROKE_DASH_FIT"]],
  ["a thick outer stroke with round joins", styled({ strokes: [stroke({ align: "outer", join: "round" })] }), ["SURFACE_STROKE_JOIN"]],
  ["smooth corners", styled({ corners: { ...round(40, 40, 40, 40), smooth: 1 } }), ["SURFACE_CORNER_SMOOTHING"]],
  ["background blur", over({ paint: NONE, surface: { blur: { kind: "background", radius: 8 } } }), ["SURFACE_BLUR_KERNEL"]],
  ["layer blur", styled({ blur: { kind: "layer", radius: 8 } }), ["SURFACE_BLUR_KERNEL"]],
  ["layer blur with layers inside", nested({ surface: { blur: { kind: "layer", radius: 8 } } }, {}), ["SURFACE_BLUR_KERNEL"]],
  ["a blended group that is not isolated", over({ surface: blend("multiply") }, [boxNode("b", "a", [], { geometry: box(20, 10, 60, 40), paint: solid(200, 200, 250) })]), ["SURFACE_BLEND_GROUP"]],
  ["layers in a frame that is a path", nested({ paint: GREY, surface: { curves: BLOB } }, { geometry: box(80, 40, 80, 60) }), ["EDITOR_CLIP"]],
  ["text that breaks after a hyphen", words("aa bbb-cccc dd"), ["EDITOR_TEXT_BREAK", ...FONT]],
];

withWasm("export vs engine, pixel by pixel", () => {
  let bench: ParityBench;
  beforeAll(async () => {
    bench = await openParityBench();
  }, 60_000);
  afterAll(async () => {
    await bench?.close();
  });

  /** Paints a case and checks what holds for every case: React and Tailwind are HTML's twins, and the findings are exactly these. */
  async function painted(document: Document, findings: string[]) {
    const result = await bench.paint(document, W, H, { img, disc });
    expect(wrongPixels(result.html, result.react, W, 0)).toEqual([]);
    expect(strayPixels(result.html, result.react, W)).toEqual([]);
    expect(result.reactDiagnostics).toEqual(result.htmlDiagnostics);
    // Tailwind is the HTML export with other names for the same declarations.
    expect(wrongPixels(result.html, result.tailwind, W, 0), "tailwind").toEqual([]);
    expect(strayPixels(result.html, result.tailwind, W), "tailwind").toEqual([]);
    expect(result.tailwindDiagnostics.filter((d) => !d.ruleId.startsWith("TAILWIND_"))).toEqual(result.htmlDiagnostics);
    expect(result.htmlDiagnostics.map((d) => d.ruleId)).toEqual(findings);
    return result;
  }

  it.each(SAME)("same: %s", async (_name, document, findings) => {
    const { engine, html } = await painted(document, findings);
    // Glyphs are all edge, and the engine does not smooth them: their shape and place are compared below.
    const stray = strayPixels(engine, html, W);
    if (findings.includes("FONT_NOT_EMBEDDED")) {
      // The page and the layer under the text are no ink: next to them a wrong letter would not count.
      const colours = new Map<string, number>();
      for (let i = 0; i < engine.length; i += 4) colours.set(engine.slice(i, i + 3).join(), (colours.get(engine.slice(i, i + 3).join()) ?? 0) + 1);
      const grounds = [...colours].filter(([, count]) => count > (W * H) / 10).map(([colour]) => colour.split(",").map(Number));
      const inked = Array.from({ length: W * H }, (_, i) => i * 4).filter((i) => grounds.every((ground) => ground.some((value, c) => Math.abs(engine[i + c]! - value) > 128))).length;
      expect(inked, "the engine drew something").toBeGreaterThan(100);
      expect(stray.length / inked, stray.join(" ")).toBeLessThan(MAX_STRAY_INK);
    } else {
      expect(wrongPixels(engine, html, W, TOLERANCE)).toEqual([]);
      expect(stray).toEqual([]);
    }
  });

  it.each(DIFFERS)("differs and says so: %s", async (_name, document, findings) => {
    expect(findings.length).toBeGreaterThan(0);
    const { engine, html } = await painted(document, findings);
    // When this fails the engine and the export agree now: move the case up and drop its finding.
    expect(wrongPixels(engine, html, W, TOLERANCE).length + strayPixels(engine, html, W).length).toBeGreaterThan(0);
  });

  it.each([10, 12, 16, 20, 28, 36, 48])("puts %i px text at most 2 px above the engine's (the browser rounds up to whole pixels)", async (size) => {
    const document = one({ kind: "text", text: { characters: "T", font_id: "inter-regular-4.0", font_size: size }, paint: solid(0, 0, 0) });
    const { engine, html } = await painted(document, FONT);
    const rows = (pixels: Uint8Array) => {
      const inked = Array.from({ length: W * H }, (_, i) => i).filter((i) => pixels[i * 4]! < 128).map((i) => Math.floor(i / W));
      return { top: Math.min(...inked), bottom: Math.max(...inked) };
    };
    for (const edge of ["top", "bottom"] as const) {
      const shift = rows(engine)[edge] - rows(html)[edge];
      expect(shift).toBeGreaterThanOrEqual(-1);
      expect(shift).toBeLessThanOrEqual(2);
    }
  });

  it("draws a project font where the engine does, and the check notices another typeface", async () => {
    const bytes = new Uint8Array(fs.readFileSync(new URL("../../../../benchmarks/native/text/fonts/Amiri-Regular.ttf", import.meta.url)));
    const sha256 = await sha256Hex(bytes);
    const said = "Zażółć gęślą jaźń\nQuick brown fox";
    const own: Document = {
      ...words(said, { geometry: box(10, 10, 220, 140) }, { font_id: `font:${sha256}@400` }),
      fonts: [{ sha256, family: "Own (project)", name: "own.ttf", weight: 400, license: "SIL OFL 1.1", source: { kind: "file" } }],
    };
    const result = await bench.paint(own, W, H, { [sha256]: bytes });
    expect(result.engineCodes).toEqual([]);
    // The one finding says that the file travels with the export.
    expect(result.htmlDiagnostics.map((d) => d.ruleId)).toEqual(["FONT_EMBEDDED"]);
    expect(wrongPixels(result.html, result.react, W, 0)).toEqual([]);
    expect(wrongPixels(result.html, result.tailwind, W, 0)).toEqual([]);
    const inked = Array.from({ length: W * H }, (_, i) => i * 4).filter((i) => result.engine[i]! < 128).length;
    expect(inked, "the engine drew something").toBeGreaterThan(100);
    expect(strayPixels(result.engine, result.html, W).length / inked).toBeLessThan(MAX_STRAY_INK);
    // The same words in Inter, as a page would show them if the file were left behind.
    const other = await bench.paint(words(said, { geometry: box(10, 10, 220, 140) }), W, H);
    expect(strayPixels(result.engine, other.html, W).length / inked).toBeGreaterThan(MAX_STRAY_INK);
  });

  it("the text check notices text in the wrong place", async () => {
    const [here, there] = [
      await bench.paint(words("Hello engine"), W, H),
      await bench.paint(words("Hello engine", { geometry: { ...at, x: at.x + 2 } }), W, H),
    ];
    const inked = Array.from({ length: W * H }, (_, i) => i).filter((i) => here.engine[i * 4]! < 128).length;
    expect(strayPixels(here.engine, there.html, W).length / inked).toBeGreaterThan(5 * MAX_STRAY_INK);
  });

  it("draws angular gradients of component layers from the engine's image, not as a conic-gradient", async () => {
    const angularCard = instance([card(["d"]), boxNode("d", "kr", [], { geometry: box(20, 20, 60, 40), surface: { fills: [fill({ kind: "gradient", gradient: angular })] } })]);
    const plain = page([boxNode("a", "root", ["d"], { geometry: at, paint: GREY }), boxNode("d", "a", [], { geometry: box(20, 20, 60, 40), surface: { fills: [fill({ kind: "gradient", gradient: angular })] } })]);
    const inInstance = await bench.paint(angularCard, W, H);
    const onPage = await bench.paint(plain, W, H);
    expect(wrongPixels(onPage.engine, onPage.html, W, TOLERANCE)).toEqual([]);
    expect(wrongPixels(onPage.engine, inInstance.html, W, TOLERANCE)).toEqual([]);
  });

  it("places slot content where the engine's layout does and looks like it", async () => {
    const document = instance(
      [card(["host"]), boxNode("host", "kr", ["fb"], { geometry: box(10, 10, 60, 40), paint: solid(200, 200, 100) }), boxNode("fb", "host", [], { geometry: box(5, 5, 20, 20) })],
      {},
      { slots: [{ name: "body", node_id: parseId("host"), allowed_kinds: ["rect"] }] },
      [boxNode("fill1", "i", [], { geometry: box(70, 45, 40, 30), paint: solid(0, 160, 0) })],
    );
    const { html, engine: frame, engineCodes } = await painted(document, []);
    expect(engineCodes).toEqual([]);
    expect(wrongPixels(frame, html, W, TOLERANCE)).toEqual([]);
    expect(strayPixels(frame, html, W)).toEqual([]);
    const pixel = (x: number, y: number) => [...html.slice((y * W + x) * 4, (y * W + x) * 4 + 3)];
    expect([pixel(60, 50), pixel(130, 90), pixel(45, 105)]).toEqual([[200, 200, 100], [0, 160, 0], [230, 230, 230]]); // host without its fallback, content, card
    const browser = await chromium.launch({ headless: true });
    try {
      const { exported, engine } = await exportAndEngineBoxes(browser, document);
      expect(engine.fill1).toBeDefined();
      expect(exported.fill1).toEqual(engine.fill1);
    } finally {
      await browser.close();
    }
  });
});
