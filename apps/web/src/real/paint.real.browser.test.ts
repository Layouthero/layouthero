/**
 * @vitest-environment node
 *
 * V5-F04: strokes of chosen sides, a painted stroke, paint on a text and over a picture, and a frame that does
 * not clip, in the built app. The inspector changes the stored document, and Play (the engine) and the exported
 * page (CSS) show the same, each part compared by its own pixels.
 * `V5F04_WRITE=1` keeps the pictures as evidence; `SHOTS=<folder>` keeps pictures of the inspector.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { sha256Hex, type Document, type Node, type NodeSurface, type StrokeLayer } from "@layouthero/core";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { encodePng, gridRgba } from "../test/pngFixture.ts";
import { differences, exportedPicture, playPicture, redBlueSwapped } from "../test/comparePictures.ts";
import { cutOffByNextPage, importFile, nodesOf, pack, select, startRealApp, storedWhen, unknownSettings, withScreen, type RealApp } from "../test/realApp.ts";

const OUT = process.env.V5F04_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F04") : null;
const SHOTS = process.env.SHOTS;
const WIDTH = 480;
const HEIGHT = 340;
const SIZE = { width: WIDTH, height: HEIGHT };

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  for (const folder of [OUT, SHOTS]) if (folder) fs.mkdirSync(folder, { recursive: true });
}, 300_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const rgb = (r: number, g: number, b: number, a = 255) => ({ r, g, b, a });
const solid = (r: number, g: number, b: number) => ({ kind: "solid" as const, ...rgb(r, g, b) });
const across = (from: ReturnType<typeof rgb>, to: ReturnType<typeof rgb>) => ({
  kind: "linear" as const, x0: 0, y0: 0, x1: 1, y1: 0,
  stops: [{ id: "a", offset: 0, color: from }, { id: "b", offset: 1, color: to }],
});
const stroke = (thickness: number, align: StrokeLayer["align"], color: ReturnType<typeof rgb>, extra: Partial<StrokeLayer> = {}): StrokeLayer => ({
  id: "s1", visible: true, thickness, align, cap: "butt", join: "miter", dash: [], color, ...extra,
});
const fill = (gradient: ReturnType<typeof across>, opacity = 1) => ({ id: "g1", visible: true, opacity, blend: "normal" as const, paint: { kind: "gradient" as const, gradient } });

/** The parts of the board that are compared, in its own px. */
const PARTS = {
  sides: [8, 8, 190, 90],
  ring: [208, 8, 104, 104],
  open: [332, 8, 144, 104],
  headline: [16, 118, 448, 72],
  outlined: [16, 196, 448, 56],
  photo: [16, 256, 176, 80],
} as const;

async function design(): Promise<{ document: Document; picture: Uint8Array }> {
  // A checked picture, so that the paint over it can be told from the picture alone.
  const picture = encodePng(16, 8, gridRgba(16, 8, (x, y) => ((x + y) % 2 ? [40, 40, 40, 255] : [230, 230, 230, 255])));
  const sha = await sha256Hex(picture);
  const document = makeInspectDocument();
  const page = document.manifest.pages[0]!;
  const model = page.nodes.find((node) => node.kind === "text")!;
  const id = (value: string) => ({ value });
  const layer = (name: string, kind: Node["kind"], box: [number, number, number, number], extra: Partial<Node> = {}): Node => ({
    ...structuredClone(model),
    id: id(name.toLowerCase()), name, kind, parent_id: id("board"), children: [], semantic_role: null,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 },
    size_mode: ["fixed", "fixed"], paint: { kind: "none" }, text: null, ...extra,
  });
  const words = (characters: string, font_size: number) => ({ characters, font_id: "inter-bold-4.0", font_size });
  const surface = (value: NodeSurface) => ({ surface: value });
  const board = layer("Board", "frame", [0, 0, WIDTH, HEIGHT], { parent_id: null, paint: solid(255, 255, 255) });
  const sides = layer("Sides", "rect", [20, 20, 160, 60], { paint: solid(230, 232, 238), ...surface({ strokes: [stroke(8, "outer", rgb(24, 27, 42), { sides: ["bottom", "left"] })] }) });
  const ring = layer("Ring", "ellipse", [220, 20, 80, 80], {
    paint: solid(240, 240, 240),
    ...surface({ strokes: [stroke(12, "center", rgb(0, 0, 0), { paint: { kind: "gradient", gradient: across(rgb(200, 0, 90), rgb(0, 90, 200)) } })] }),
  });
  const open = layer("Open", "frame", [344, 20, 100, 60], { paint: solid(214, 236, 222), clip_content: false });
  const sticks = layer("Sticks", "rect", [60, 30, 70, 60], { parent_id: open.id, paint: solid(190, 30, 45) });
  const headline = layer("Headline", "text", [20, 120, 440, 68], {
    paint: solid(20, 20, 30), text: words("Gradient headline", 48),
    ...surface({ on_content: true, fills: [fill(across(rgb(200, 0, 60), rgb(30, 60, 220)))] }),
  });
  const outlined = layer("Outlined", "text", [20, 198, 440, 52], {
    paint: solid(250, 204, 21), text: words("Outlined words", 40),
    ...surface({ on_content: true, strokes: [stroke(3, "center", rgb(20, 60, 40))] }),
  });
  const photo = layer("Photo", "image", [20, 260, 168, 72], {
    asset_ref: sha,
    ...surface({ on_content: true, fills: [fill(across(rgb(200, 0, 90), rgb(0, 90, 200)), 0.6)] }),
  });
  board.children = [sides, ring, open, headline, outlined, photo].map((node) => node.id);
  open.children = [sticks.id];
  page.nodes = [board, sides, ring, open, sticks, headline, outlined, photo];
  page.ordered_root_ids = [board.id];
  delete (page as { prototype?: unknown }).prototype;
  return { document, picture };
}

/** The stroke, the text and the picture inspector at three widths, light and dark. */
async function inspectorPictures(page: Page, id: string, folder: string): Promise<void> {
  const editor = `${app.base}/p/${id}/design/page-1`;
  await page.goto(editor);
  for (const theme of ["light", "dark"] as const) {
    for (const width of [1440, 1100, 390] as const) {
      await page.setViewportSize({ width, height: width === 390 ? 780 : 1000 });
      await page.evaluate((value) => localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: value, density: "comfortable" })), theme);
      for (const [layerName, file, part] of [["Sides", "sides", "Stroke"], ["Headline", "text", "Fill"], ["Photo", "picture", "Fill"]] as const) {
        await page.goto(editor);
        await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
        const phone = width < 1000;
        if (phone) await page.locator(".lh-design-panel-controls button").nth(0).click();
        await select(page, layerName);
        if (phone) {
          await page.keyboard.press("Escape");
          await page.locator(".lh-design-panel-controls button").nth(2).click();
        }
        // The panel alone is scrolled to the part: `scrollIntoView` would move the whole window too.
        await page.getByText(part, { exact: true }).last().evaluate((element) => {
          let box = element.parentElement;
          while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
          if (box) box.scrollTop += element.getBoundingClientRect().top - box.getBoundingClientRect().top - 8;
        });
        await page.screenshot({ path: path.join(folder, `${file}-${width}-${theme}.png`) });
      }
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => localStorage.setItem("layouthero:preferences-v1", JSON.stringify({ theme: "light", density: "comfortable" })));
  await page.goto(editor);
}

const surfaceOf = (nodes: Array<{ name: string; surface?: unknown }>, name: string) => nodes.find((node) => node.name === name)?.surface as NodeSurface | undefined;

describe("paint on strokes, text, pictures and frames", () => {
  it("is set in the inspector, undone, and looks the same in Play and in the exported page", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
    page.on("console", (message) => void (message.type() === "error" && !cutOffByNextPage(app.engine, app.base, message.text()) && errors.push(message.text())));
    try {
      const { document, picture: asset } = await design();
      const id = await importFile(page, app.base, await pack(document, [asset]));
      const inspector = page.locator("aside[data-panel=inspector]");

      await select(page, "Sides");
      await inspector.getByRole("button", { name: "Stroke 1: top side" }).click();
      await storedWhen(page, id, (nodes) => surfaceOf(nodes, "Sides")?.strokes?.[0]?.sides?.join() === "top,bottom,left", "the top side is drawn");
      await page.locator('[role="application"][aria-label*="Design canvas"]:not([aria-busy])').focus();
      await page.keyboard.press("ControlOrMeta+z");
      await storedWhen(page, id, (nodes) => surfaceOf(nodes, "Sides")?.strokes?.[0]?.sides?.join() === "bottom,left", "undone");

      await select(page, "Open");
      const clip = inspector.getByRole("checkbox", { name: "Clip content" });
      expect(await clip.isChecked()).toBe(false);
      await clip.click();
      await storedWhen(page, id, (nodes) => (nodes.find((node) => node.name === "Open") as { clip_content?: unknown }).clip_content === undefined, "clips again");
      await clip.click();
      await storedWhen(page, id, (nodes) => (nodes.find((node) => node.name === "Open") as { clip_content?: unknown }).clip_content === false, "does not clip");

      if (SHOTS) await inspectorPictures(page, id, SHOTS);

      const played = await playPicture(app, page, id);
      const exported = await exportedPicture(app, page, id, SIZE);
      if (OUT) {
        // The engine draws the same in every browser, so its picture is kept once.
        if (app.engine === "chromium") fs.writeFileSync(path.join(OUT, "part1-play.png"), played);
        fs.writeFileSync(path.join(OUT, `part1-export-html-${app.engine}.png`), exported);
      }
      const share = await differences(page, played, exported, PARTS, SIZE);
      // The measure tells colors apart: the same page with red and blue swapped is another picture.
      const control = await differences(page, played, await redBlueSwapped(page, exported), PARTS, SIZE);
      for (const name of ["ring", "headline", "photo"] as const) expect(control[name], name).toBeGreaterThan(0.3);
      if (OUT) fs.writeFileSync(path.join(OUT, `part1-unmatched-${app.engine}.json`), `${JSON.stringify(share, null, 2)}\n`);
      console.log(app.engine, JSON.stringify(share));
      // Nothing stored was lost on the way to the two pictures.
      expect(nodesOf(await storedWhen(page, id, () => true, "stored")).length).toBe(8);
      for (const [name, value] of Object.entries(share)) expect(value, name).toBeLessThan(0.06);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("raises no note about a setting that does not change the drawing, on any kind of layer", { timeout: 300_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    try {
      const { document, picture: asset } = await design();
      const sheet = document.manifest.pages[0]!;
      sheet.canvas_color = rgb(30, 40, 50);
      const board = sheet.nodes[0]!;
      const id = (value: string) => ({ value });
      // Dashes on the corners and a picture as the paint of a stroke, on a rectangle.
      const dashed = {
        ...structuredClone(sheet.nodes.find((node) => node.name === "Sides")!),
        id: id("dashed"), name: "Dashed", geometry: { x: 200, y: 260, width: 100, height: 60, rotation: 0 },
        surface: {
          strokes: [
            stroke(6, "inner", rgb(0, 0, 0), { dash: [8, 4], dash_fit: "corners", sides: ["top", "right"] }),
            stroke(4, "outer", rgb(0, 0, 0), { id: "s2", paint: { kind: "image", asset_ref: sheet.nodes.find((node) => node.name === "Photo")!.asset_ref!, status: "ok" } }),
          ],
        },
      } as Node;
      // The same settings in a component, which an instance on the board shows.
      const chip = {
        ...structuredClone(dashed),
        id: id("chip"), name: "Chip", kind: "frame", parent_id: null, children: [], clip_content: false,
        geometry: { x: 0, y: 0, width: 80, height: 40, rotation: 0 },
      } as Node;
      document.components = [{ id: id("comp-chip"), name: "Chip", root_node_id: id("chip"), nodes: [chip], overrides_whitelist: [] }];
      const used = {
        ...structuredClone(dashed),
        id: id("used"), name: "Used", kind: "instance", component_ref: id("comp-chip"), surface: null,
        geometry: { x: 320, y: 260, width: 80, height: 40, rotation: 0 },
      } as Node;
      board.children = [...board.children, dashed.id, used.id];
      sheet.nodes.push(dashed, used);
      const projectId = await importFile(page, app.base, await pack(document, [asset]));
      expect(await unknownSettings(page)).toBe("");
      // And after a change, which draws the layer again.
      await select(page, "Dashed");
      await page.locator("aside[data-panel=inspector]").getByRole("button", { name: "Stroke 1: bottom side" }).click();
      await storedWhen(page, projectId, (nodes) => surfaceOf(nodes, "Dashed")?.strokes?.[0]?.sides?.length === 3, "a third side");
      await page.reload();
      expect(await unknownSettings(page)).toBe("");

      // The check can fail: a key no version knows is noted.
      sheet.nodes.find((node) => node.name === "Headline")!.text!.frob = 1;
      await importFile(page, app.base, await pack(document, [asset]));
      await expect.poll(() => unknownSettings(page)).toContain("frob");
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });
});
