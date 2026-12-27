/**
 * @vitest-environment node
 *
 * Shadows of paths, vector shapes and icons: soft, inner, wider and narrower ones look the same on the canvas, in Play
 * (the engine) and on the exported page (SVG), over fills one can and cannot see through, with strokes, dashes, a turn
 * and an enlargement of the page. A background blur keeps to the drawing.
 * `PATH_SHADOWS_OUT=<folder>` keeps the pictures.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { fromJson, toJson, type CubicCurve, type Document, type Node, type NodeSurface, type ShadowEffect, type StrokeLayer } from "@layouthero/core";
import { differences, exportedPicture, meanApart, playPicture } from "../test/comparePictures.ts";
import { documentOf, layer } from "../test/realDoc.ts";
import { canvasOf, cutOffByNextPage, importFile, pack, pointAt, startRealApp, unknownSettings, type RealApp } from "../test/realApp.ts";

const OUT = process.env.PATH_SHADOWS_OUT;
const CELL = 130;
const BOX = 70;
const COLUMNS = 6;
const rgb = (r: number, g: number, b: number, a = 255) => ({ r, g, b, a });
const shadow = (extra: Partial<ShadowEffect> = {}): ShadowEffect => ({ id: "s", visible: true, kind: "outer", blur: 12, spread: 0, offset_x: 6, offset_y: 10, color: rgb(0, 90, 0), ...extra });
const stroke = (extra: Partial<StrokeLayer> = {}): StrokeLayer => ({ id: "l", visible: true, thickness: 8, align: "center", cap: "butt", join: "miter", dash: [], color: rgb(20, 40, 160), ...extra });

const p = (x: number, y: number) => ({ x, y });
const curve = (id: string, a: [number, number], b: [number, number], c: [number, number], d: [number, number]): CubicCurve => ({ id, p0: p(...a), c1: p(...b), c2: p(...c), p1: p(...d) });
/** A drop with a sharp tip and a round belly. */
const DROP = [curve("1", [35, 2], [55, 28], [68, 40], [62, 56]), curve("2", [62, 56], [54, 74], [16, 74], [8, 56]), curve("3", [8, 56], [2, 40], [15, 28], [35, 2])];
/** Two regions of a network with an edge between them. */
const HALVES: NodeSurface["network"] = {
  vertices: [{ id: "a", x: 0, y: 5 }, { id: "b", x: 70, y: 0 }, { id: "c", x: 64, y: 66 }, { id: "d", x: 6, y: 70 }],
  edges: [{ id: "ab", a: "a", b: "b" }, { id: "bc", a: "b", b: "c" }, { id: "cd", a: "c", b: "d" }, { id: "da", a: "d", b: "a" }, { id: "ac", a: "a", b: "c" }],
  regions: [{ id: "r1", edge_ids: ["ab", "bc", "ac"], open: false }, { id: "r2", edge_ids: ["cd", "da", "ac"], open: false }],
};

const inner = (extra: Partial<ShadowEffect> = {}) => shadow({ id: "i", kind: "inner", offset_x: 4, offset_y: 6, ...extra });
/** What each cell shows; `paint` null: no fill. */
const CASES: Record<string, { surface: NodeSurface; paint?: ReturnType<typeof rgb> | null; rotation?: number; opacity?: number; stripes?: true }> = {
  soft: { surface: { curves: DROP, shadows: [shadow()] } },
  wide: { surface: { curves: DROP, shadows: [shadow({ blur: 6, spread: 5 })] } },
  narrow: { surface: { curves: DROP, strokes: [stroke()], shadows: [inner({ blur: 0, spread: 7, offset_x: 0, offset_y: 0 })] } },
  dashes: { surface: { curves: DROP, strokes: [stroke({ dash: [14, 9] })], shadows: [inner({ blur: 0, spread: 2 }), shadow({ blur: 5, spread: 2 })] } },
  outerline: { surface: { curves: DROP, strokes: [stroke({ align: "outer", thickness: 5 })], shadows: [inner({ blur: 8, spread: 3 })] } },
  halves: { surface: { network: HALVES, shadows: [inner({ blur: 10, spread: 3 })] } },
  hollow: { surface: { curves: DROP, shadows: [inner()] } },
  hardinner: { surface: { curves: DROP, strokes: [stroke()], shadows: [inner({ blur: 0, spread: 2 })] } },
  seethrough: { surface: { curves: DROP, strokes: [stroke({ color: rgb(20, 40, 160, 120) })], shadows: [shadow({ color: rgb(0, 90, 0, 150) }), inner({ color: rgb(120, 0, 0, 200) })] }, paint: rgb(240, 190, 40, 110) },
  line: { surface: { curves: DROP.slice(0, 2), path_open: true, strokes: [stroke({ cap: "round" })], shadows: [shadow({ blur: 8 }), inner({ blur: 4, offset_x: 2, offset_y: 2 })] }, paint: null },
  turned: { surface: { curves: DROP, strokes: [stroke({ align: "inner", thickness: 4 })], shadows: [shadow(), inner()] }, rotation: 40 },
  glass: { surface: { curves: DROP, blur: { kind: "background", radius: 6 }, shadows: [shadow({ color: rgb(0, 0, 0, 90) })] }, paint: rgb(255, 255, 255, 70), opacity: 0.9, stripes: true },
};
const NAMES = Object.keys(CASES);
const place = (index: number): [number, number] => [(index % COLUMNS) * CELL, Math.floor(index / COLUMNS) * CELL];
const SIZE = { width: COLUMNS * CELL, height: Math.ceil(NAMES.length / COLUMNS) * CELL };
const PARTS = Object.fromEntries(NAMES.map((name, index) => [name, [...place(index), CELL, CELL]])) as Record<string, number[]>;

function design(withShadows = true): Document {
  const board = layer("frame", "Board", [0, 0, SIZE.width, SIZE.height], { rgb: [255, 255, 255] });
  const layers: Node[] = [];
  NAMES.forEach((name, index) => {
    const { surface, paint = rgb(240, 190, 40), rotation = 0, opacity, stripes } = CASES[name]!;
    const [x, y] = place(index);
    if (stripes) for (let at = 0; at < 3; at += 1) layers.push(layer("rect", `${name}-stripe${at}`, [x + 10 + at * 40, y + 4, 20, CELL - 8], { inside: "Board", rgb: [30, 30, 120] }));
    const made = layer("rect", name, [x + 24, y + 22, BOX, BOX], { inside: "Board", surface: withShadows ? surface : { ...surface, shadows: null, blur: null } });
    made.geometry.rotation = rotation;
    made.paint = paint ? { kind: "solid", ...paint } : { kind: "none" };
    if (opacity !== undefined) made.opacity = opacity;
    layers.push(made);
  });
  // Read back, so that a wrong setting says what it is.
  return fromJson(toJson(documentOf("Path shadows", [[board, ...layers]])));
}

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

/** The board as the canvas shows it at 100%, without a selection. */
async function canvasPicture(page: Page): Promise<Buffer> {
  await canvasOf(page).focus();
  await page.keyboard.press("Shift+0");
  await page.getByText("Zoom 100%").waitFor();
  const [x, y] = await pointAt(page, 0, 0);
  await page.mouse.move(0, 0);
  await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
  return page.screenshot({ clip: { x: Math.round(x), y: Math.round(y), ...SIZE }, animations: "disabled" });
}

describe("shadows of paths and vector shapes", () => {
  it("look the same on the canvas, in Play and on the exported page", { timeout: 600_000 }, async () => {
    const context = await app.context({ viewport: { width: 1600, height: 900 } });
    const page = await context.newPage();
    const errors: string[] = [];
    const note = (error: string) => void (cutOffByNextPage(app.engine, app.base, error) || errors.push(error));
    page.on("pageerror", (error) => note(String(error)));
    page.on("console", (message) => void (message.type() === "error" && note(message.text())));
    try {
      const bare = await importFile(page, app.base, await pack(design(false)));
      const without = await playPicture(app, page, bare);
      const id = await importFile(page, app.base, await pack(design()));
      expect(await unknownSettings(page)).toBe("");
      const canvas = await canvasPicture(page);
      const played = await playPicture(app, page, id);
      const exported = await exportedPicture(app, page, id, SIZE);
      if (OUT) for (const [name, picture] of Object.entries({ canvas, played, exported })) fs.writeFileSync(path.join(OUT, `${name}-${app.engine}.png`), picture);

      const drawn = await meanApart(page, canvas, played, PARTS, SIZE);
      console.log(app.engine, "canvas", JSON.stringify(drawn));
      for (const [name, value] of Object.entries(drawn)) expect(value, `${name} on the canvas`).toBeLessThan(2);
      // The headless Firefox and WebKit of the tests draw no `backdrop-filter`.
      const { glass, ...others } = PARTS;
      const seen: Record<string, number[]> = app.engine === "chromium" ? { ...others, glass: glass! } : others;
      const share = await differences(page, played, exported, seen, SIZE);
      const far = await meanApart(page, played, exported, seen, SIZE);
      const effect = await meanApart(page, played, without, seen, SIZE);
      console.log(app.engine, "export", JSON.stringify(share), JSON.stringify(far), JSON.stringify(effect));
      for (const [name, value] of Object.entries(effect)) expect(value, `${name}: the shadow is there`).toBeGreaterThan(2);
      for (const [name, value] of Object.entries(share)) expect(value, name).toBeLessThan(0.04);
      for (const [name, value] of Object.entries(far)) expect(value, `${name} apart`).toBeLessThan(2);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
