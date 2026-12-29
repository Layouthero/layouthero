/**
 * @vitest-environment node
 *
 * V5-F04: the tools of color in the built app. Gradient handles by mouse, keyboard and finger, reverse and rotate,
 * a color typed as OKLCH, opacity from the number keys, swapping fill and stroke, the canvas color of a page. Then
 * a frame, a group, a text, a picture and an instance with gradients are compared in Play (the engine) and in the
 * exported page (CSS), each by its own pixels.
 * `V5F04_WRITE=1` keeps the pictures as evidence; `SHOTS=<folder>` keeps pictures of the screen.
 */
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual as same } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Locator, Page } from "playwright";
import { DocumentStore, sha256Hex, type Document, type Gradient, type Node, type Operation, type StrokeLayer } from "@layouthero/core";
import { parseColor } from "../canvas/colorSpaces.ts";
import { differences, exportedPicture, playPicture, redBlueSwapped } from "../test/comparePictures.ts";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { encodePng, gridRgba } from "../test/pngFixture.ts";
import { canvasOf, cutOffByNextPage, importFile, pack, select, startRealApp, storedWhen, withScreen, type RealApp, type StoredDocument } from "../test/realApp.ts";

const OUT = process.env.V5F04_WRITE === "1" ? path.resolve("../../docs/production-plan/evidence/V5-F04") : null;
const SHOTS = process.env.SHOTS;
const SIZE = { width: 480, height: 320 };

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
const across = (from: ReturnType<typeof rgb>, to: ReturnType<typeof rgb>): Gradient => ({
  kind: "linear", x0: 0, y0: 0.5, x1: 1, y1: 0.5,
  stops: [{ id: "a", offset: 0, color: from }, { id: "b", offset: 1, color: to }],
});
const fill = (gradient: Gradient, opacity = 1) => ({ id: "g1", visible: true, opacity, blend: "normal" as const, paint: { kind: "gradient" as const, gradient } });
const line = (thickness: number, color: ReturnType<typeof rgb>): StrokeLayer => ({ id: "s1", visible: true, thickness, align: "inner", cap: "butt", join: "miter", dash: [], color });
const RED = rgb(200, 0, 60);
const BLUE = rgb(30, 60, 220);
const GREEN = rgb(0, 130, 90);

/** The parts of the board that are compared, in its own px. */
const PARTS = {
  frame: [8, 8, 180, 104],
  group: [204, 8, 180, 104],
  text: [16, 120, 448, 60],
  image: [16, 192, 176, 104],
  instance: [216, 192, 176, 104],
} as const;

async function design(): Promise<{ document: Document; picture: Uint8Array }> {
  const picture = encodePng(16, 8, gridRgba(16, 8, (x, y) => ((x + y) % 2 ? [40, 40, 40, 255] : [230, 230, 230, 255])));
  const sha = await sha256Hex(picture);
  const base = makeInspectDocument();
  const model = base.manifest.pages[0]!.nodes.find((node) => node.kind === "text")!;
  const id = (value: string) => ({ value });
  const layer = (key: string, name: string, kind: Node["kind"], parent: string | null, box: [number, number, number, number], extra: Partial<Node> = {}): Node => ({
    ...structuredClone(model),
    id: id(key), name, kind, parent_id: parent ? id(parent) : null, children: [], semantic_role: null,
    geometry: { x: box[0], y: box[1], width: box[2], height: box[3], rotation: 0 },
    size_mode: ["fixed", "fixed"], paint: { kind: "none" }, text: null, ...extra,
  });
  const page = base.manifest.pages[0]!;
  page.nodes = [];
  page.ordered_root_ids = [];
  delete (page as { prototype?: unknown }).prototype;
  const store = new DocumentStore({ document: base });
  const create = (node: Node): Operation => ({ kind: "CreateNode", node, page_id: page.id });
  const badge = layer("badge-root", "Badge", "rect", null, [0, 0, 160, 80], { surface: { fills: [fill(across(GREEN, BLUE))] } });
  const applied = store.applyBatch({
    expected_revision: store.getRevision(),
    operations: [
      create(layer("board", "Board", "frame", null, [0, 0, SIZE.width, SIZE.height], { paint: solid(255, 255, 255) })),
      create(layer("panel", "Panel", "frame", "board", [16, 16, 160, 80], { surface: { fills: [fill(across(RED, BLUE))] } })),
      create(layer("card", "Card", "rect", "panel", [16, 16, 128, 48], { surface: { fills: [fill(across(GREEN, rgb(250, 204, 21)))] } })),
      create(layer("pair", "Pair", "group", "board", [212, 16, 160, 80], { opacity: 0.8 })),
      create(layer("one", "One", "rect", "pair", [0, 0, 100, 60], { surface: { fills: [fill(across(BLUE, GREEN))] } })),
      create(layer("chip", "Chip", "rect", "pair", [60, 20, 100, 60], { paint: solid(200, 0, 60), surface: { strokes: [line(8, rgb(30, 60, 220))] } })),
      create(layer("headline", "Headline", "text", "board", [20, 124, 440, 52], {
        paint: solid(20, 20, 30), text: { characters: "Gradient headline", font_id: "inter-bold-4.0", font_size: 40 },
        surface: { on_content: true, fills: [fill(across(RED, BLUE))] },
      })),
      create(layer("photo", "Photo", "image", "board", [20, 200, 168, 88], { asset_ref: sha, surface: { on_content: true, fills: [fill(across(RED, BLUE), 0.6)] } })),
      { kind: "CreateComponent", component: { id: id("badge"), name: "Badge", root_node_id: badge.id, nodes: [badge], overrides_whitelist: [] } },
      { kind: "CreateInstance", id: id("copy"), component_id: id("badge"), parent_id: id("board"), page_id: page.id, name: "Copy", geometry: { x: 224, y: 204, width: 160, height: 80, rotation: 0 } },
    ],
  });
  if (!applied.ok) throw new Error(applied.error.message);
  return { document: store.getDocument(), picture };
}

interface Stored {
  name: string;
  opacity?: number;
  paint: unknown;
  surface?: { fills?: Array<{ paint: { kind: string; color?: unknown; gradient: Extract<Gradient, { kind: "linear" }> } }>; strokes?: Array<{ color: unknown }> };
}
const layerIn = (document: StoredDocument, name: string) => document.manifest.pages[0]!.nodes.find((node) => (node as unknown as Stored).name === name) as unknown as Stored;
const stored = (page: Page, id: string, name: string, ok: (node: Stored) => boolean, what: string) =>
  storedWhen(page, id, (_nodes, document) => ok(layerIn(document, name)), what).then((document) => layerIn(document, name));
const rampOf = (node: Stored) => node.surface!.fills![0]!.paint.gradient;

const middle = async (locator: Locator) => {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

describe("tools of color in the built app", () => {
  it("handles, color entry, number keys, swap and canvas color change what is stored, each as one undo step", { timeout: 600_000 }, async () => {
    const context = await app.context();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
    page.on("console", (message) => void (message.type() === "error" && !cutOffByNextPage(app.engine, app.base, message.text()) && errors.push(message.text())));
    try {
      const { document, picture } = await design();
      const id = await importFile(page, app.base, await pack(document, [picture]));
      const inspector = page.locator("aside[data-panel=inspector]");
      const canvas = canvasOf(page);
      const undo = async () => {
        await canvas.focus();
        await page.keyboard.press("ControlOrMeta+z");
      };

      await select(page, "Card");
      await inspector.getByRole("button", { name: "Gradient 1: edit on canvas" }).click();
      const end = canvas.getByRole("button", { name: "Gradient end: 100%, 50%" });
      await end.waitFor();
      await shot(page, "handles-1440");
      // People read the hex codes of the stops: the widest one fits its field, also in the narrower editor.
      for (const width of [1100, 1440]) {
        await page.setViewportSize({ width, height: 1000 });
        const codes = inspector.locator("[data-section=fills] .lh-surface-stop ~ .lh-colour .lh-colour-code");
        await expect.poll(() => codes.count()).toBe(2);
        for (const code of await codes.all()) {
          const room = await code.evaluate((input) => {
            const style = getComputedStyle(input);
            const context = document.createElement("canvas").getContext("2d")!;
            context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            return input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - context.measureText("#DDDDDD").width;
          });
          expect(room, `room for a hex code at ${width}px`).toBeGreaterThanOrEqual(0);
        }
        // And a position between two stops has three decimals.
        const position = inspector.locator("[data-section=fills] .lh-surface-stop input").first();
        const room = await position.evaluate((input) => {
          const style = getComputedStyle(input);
          const context = document.createElement("canvas").getContext("2d")!;
          context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          return input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - context.measureText("0.375").width;
        });
        expect(room, `room for a stop position at ${width}px`).toBeGreaterThanOrEqual(0);
        // The opacity beside the code is read whole too.
        const opacity = inspector.locator("[data-section=fills] .lh-surface-stop ~ .lh-colour .lh-colour-opacity input").first();
        const left = await opacity.evaluate((input) => {
          const style = getComputedStyle(input);
          const context = document.createElement("canvas").getContext("2d")!;
          context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          return input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - context.measureText("100").width;
        });
        expect(left, `room for the opacity of a stop at ${width}px`).toBeGreaterThanOrEqual(0);
        await shot(page, `stops-${width}`);
      }
      // The end goes to the lower right corner of the layer and snaps there.
      const from = await middle(canvas.getByRole("button", { name: "Gradient start: 0%, 50%" }));
      const to = await middle(end);
      const height = ((to.x - from.x) * 48) / 128;
      await page.mouse.move(to.x, to.y);
      await page.mouse.down();
      await page.mouse.move(to.x - 3, to.y + height / 2 - 3, { steps: 6 });
      await page.mouse.up();
      await stored(page, id, "Card", (node) => rampOf(node).x1 === 1 && rampOf(node).y1 === 1, "the end is dragged to the corner");
      await undo();
      await stored(page, id, "Card", (node) => rampOf(node).y1 === 0.5, "one undo takes the drag back");

      await canvas.getByRole("button", { name: "Gradient end: 100%, 50%" }).focus();
      await page.keyboard.press("Shift+ArrowLeft");
      await stored(page, id, "Card", (node) => Math.abs(rampOf(node).x1 - (1 - 10 / 128)) < 0.001, "the arrows move 10 px of the layer");
      await canvas.getByRole("button", { name: /^Color stop 1 of 2/ }).focus();
      await page.keyboard.press("Enter");
      await stored(page, id, "Card", (node) => rampOf(node).stops.length === 3, "Enter adds a stop");
      await page.keyboard.press("Delete");
      await stored(page, id, "Card", (node) => rampOf(node).stops.length === 2, "Delete removes it, not the layer");
      await page.keyboard.press("Escape");
      await expect.poll(() => canvas.getByTestId("gradient-overlay").count()).toBe(0);

      await inspector.getByRole("button", { name: "Gradient 1: reverse" }).click();
      await stored(page, id, "Card", (node) => rampOf(node).stops[0]!.color.g === 204, "reversed");
      await inspector.getByRole("button", { name: "Gradient 1: rotate 90°" }).click();
      await stored(page, id, "Card", (node) => Math.abs(rampOf(node).x0 - rampOf(node).x1) < 0.001, "turned upright");

      await canvas.focus();
      await page.keyboard.press("4");
      await page.keyboard.press("5");
      await stored(page, id, "Card", (node) => node.opacity === 0.45, "two digits set 45%");
      await undo();
      await stored(page, id, "Card", (node) => node.opacity === undefined, "one undo takes both digits back");

      await select(page, "Chip");
      await canvas.focus();
      await page.keyboard.press("Shift+X");
      await stored(page, id, "Chip", (node) => same(node.paint, solid(30, 60, 220)) && same(node.surface?.strokes?.[0]?.color, RED), "swapped");
      await undo();
      await stored(page, id, "Chip", (node) => same(node.paint, solid(200, 0, 60)), "swapped back by undo");

      const typed = parseColor("oklch(0.6 0.2 30)", "oklch")!.rgb;
      await inspector.getByRole("button", { name: "Fill: choose a color" }).click();
      const picker = page.getByRole("dialog", { name: "Color: Fill" });
      await picker.getByRole("combobox", { name: "Color format" }).selectOption("oklch");
      const value = picker.getByRole("textbox", { name: "Fill: value in OKLCH" });
      await value.fill("oklch(0.6 0.2 30)");
      await value.press("Enter");
      await stored(page, id, "Chip", (node) => same(node.paint, { kind: "solid", ...typed, a: 255 }), "the typed OKLCH color is stored");
      await shot(page, "color-oklch-1440");
      // What is shown, typed again, changes nothing.
      const shown = await value.inputValue();
      const before = (await storedWhen(page, id, () => true, "stored")) as unknown as { manifest: { revision: number } };
      await value.fill(shown);
      await value.press("Enter");
      await page.keyboard.press("Escape");
      expect(((await storedWhen(page, id, () => true, "stored")) as unknown as { manifest: { revision: number } }).manifest.revision).toBe(before.manifest.revision);

      // With nothing selected the panel holds the canvas color of the page.
      // Escape goes up one layer at a time until nothing is selected.
      const color = inspector.getByRole("textbox", { name: "Canvas color" });
      await canvas.focus();
      for (let step = 0; step < 4 && (await color.count()) === 0; step += 1) await page.keyboard.press("Escape");
      await color.fill("#203040");
      await color.press("Enter");
      await storedWhen(page, id, (_nodes, doc) => same((doc.manifest.pages[0] as { canvas_color?: unknown }).canvas_color, rgb(32, 48, 64)), "the canvas color is stored");
      await expect.poll(() => canvas.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(32, 48, 64)");
      await shot(page, "canvas-color-1440");
      // The engine knows the field, so it says nothing about it.
      expect(await page.getByText(/^Canvas warnings/).count()).toBe(0);

      const played = await playPicture(app, page, id);
      const exported = await exportedPicture(app, page, id, SIZE);
      if (OUT) {
        if (app.engine === "chromium") fs.writeFileSync(path.join(OUT, "part2-play.png"), played);
        fs.writeFileSync(path.join(OUT, `part2-export-html-${app.engine}.png`), exported);
      }
      const share = await differences(page, played, exported, PARTS, SIZE);
      // The measure tells colors apart: the same page with red and blue swapped is another picture.
      const control = await differences(page, played, await redBlueSwapped(page, exported), PARTS, SIZE);
      for (const name of ["frame", "group", "text", "instance"] as const) expect(control[name], name).toBeGreaterThan(0.3);
      if (OUT) fs.writeFileSync(path.join(OUT, `part2-unmatched-${app.engine}.json`), `${JSON.stringify(share, null, 2)}\n`);
      console.log(app.engine, JSON.stringify(share));
      for (const [name, part] of Object.entries(share)) expect(part, name).toBeLessThan(0.06);
      expect(errors).toEqual([]);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  // Firefox has no touch emulation of a phone.
  it.skipIf(process.env.LH_ENGINE === "firefox")("gives a finger handles of at least 44 px on a phone", { timeout: 300_000 }, async () => {
    // Imported at a desktop width, then narrowed to a phone: the pointer is a finger all along.
    const context = await app.context({ hasTouch: true, ...(app.engine === "chromium" ? { isMobile: true } : {}) });
    const page = await context.newPage();
    try {
      const { document, picture } = await design();
      const id = await importFile(page, app.base, await pack(document, [picture]));
      await page.setViewportSize({ width: 390, height: 780 });
      expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
      await page.locator(".lh-design-panel-controls button").nth(0).click();
      await select(page, "Card");
      await page.keyboard.press("Escape");
      await page.locator(".lh-design-panel-controls button").nth(2).click();
      await page.getByRole("button", { name: "Gradient 1: edit on canvas" }).click();
      const handles = page.getByTestId("gradient-overlay").getByRole("button");
      await handles.first().waitFor();
      expect(await handles.count()).toBe(4);
      for (const handle of await handles.all()) {
        const box = (await handle.boundingBox())!;
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      }
      await shot(page, "handles-390-touch");
      expect((await storedWhen(page, id, () => true, "stored")).manifest.pages).toHaveLength(1);
    } catch (error) {
      throw await withScreen(page, error);
    } finally {
      await context.close();
    }
  });

  it("shows all digits of a stroke width beside the order arrows, at 1440 and 1100 px, in both languages", { timeout: 300_000 }, async () => {
    const outline = (id: string, thickness: number) => ({ ...line(thickness, BLUE), id });
    const base = makeInspectDocument();
    const model = base.manifest.pages[0]!.nodes.find((node) => node.kind === "text")!;
    base.manifest.pages[0]!.nodes = [{
      ...model, id: { value: "card" }, name: "Card", kind: "rect", parent_id: null, children: [], semantic_role: null, text: null,
      geometry: { x: 0, y: 0, width: 200, height: 120, rotation: 0 }, size_mode: ["fixed", "fixed"], paint: solid(240, 240, 240),
      // "Outside" is the longest choice beside the width, in both languages.
      surface: { strokes: [outline("s1", 10), { ...outline("s2", 100), align: "outer" as const }] },
    }];
    base.manifest.pages[0]!.ordered_root_ids = [{ value: "card" }];
    delete (base.manifest.pages[0] as { prototype?: unknown }).prototype;
    const cut: string[] = [];
    for (const [locale, label] of [["en", /^Stroke \d: thickness$/], ["pl", /^Obrys \d: grubość$/]] as const) {
      for (const width of [1440, 1100]) {
        const context = await app.context({ viewport: { width, height: 900 } });
        const page = await context.newPage();
        try {
          await importFile(page, app.base, await pack(base));
          // The file is chosen in English; the editor then opens in the language that is measured.
          await page.evaluate((value) => window.localStorage.setItem("layouthero:locale-v1", value), locale);
          await page.reload();
          await page.getByRole("tree", { name: /^(Layers|Warstwy)$/ }).getByRole("treeitem", { name: /^Card,/ }).click();
          const fields = page.getByLabel(label);
          await fields.first().waitFor();
          expect(await fields.count()).toBe(2);
          for (const field of await fields.all()) {
            await field.scrollIntoViewIfNeeded();
            // The room for the number against what the number takes in the field's own letters.
            const [value, room, needs] = await field.evaluate((element) => {
              const input = element as HTMLInputElement;
              const style = getComputedStyle(input);
              const pen = document.createElement("canvas").getContext("2d")!;
              pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
              return [input.value, input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight), pen.measureText(input.value).width] as const;
            });
            if (needs > room) cut.push(`${locale} ${width}: "${value}" needs ${needs.toFixed(1)} px of ${room.toFixed(1)}`);
          }
          for (const choice of await page.locator(".lh-surface-cell--fixed ~ select").all()) {
            // The select is as wide as its row allows; its own width for the chosen word is the measure.
            const [word, has, wants] = await choice.evaluate((element) => {
              const select = element as HTMLSelectElement;
              const alone = select.cloneNode(false) as HTMLSelectElement;
              alone.append(select.selectedOptions[0]!.cloneNode(true));
              alone.style.cssText = "width: auto; flex: none; min-width: 0; position: absolute; visibility: hidden";
              select.after(alone);
              const wants = alone.getBoundingClientRect().width;
              alone.remove();
              return [select.selectedOptions[0]!.text, select.getBoundingClientRect().width, wants] as const;
            });
            if (wants > has + 0.5) cut.push(`${locale} ${width}: "${word}" wants ${wants.toFixed(1)} px of ${has.toFixed(1)}`);
          }
          if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `stroke-width-${locale}-${width}.png`) });
        } finally {
          await context.close();
        }
      }
    }
    expect(cut).toEqual([]);
  });

  it("keeps the two order arrows together, beside the lists of their fill, stroke or shadow", { timeout: 300_000 }, async () => {
    const outline = (id: string) => ({ ...line(2, BLUE), id });
    const color = (id: string, value: ReturnType<typeof rgb>) => ({ id, visible: true, opacity: 1, blend: "normal" as const, paint: { kind: "solid" as const, color: value } });
    const shadow = (id: string) => ({ id, visible: true, kind: "outer" as const, blur: 8, spread: 0, offset_x: 2, offset_y: 2, color: BLUE });
    const base = makeInspectDocument();
    const model = base.manifest.pages[0]!.nodes.find((node) => node.kind === "text")!;
    base.manifest.pages[0]!.nodes = [{
      ...model, id: { value: "card" }, name: "Card", kind: "rect", parent_id: null, children: [], semantic_role: null, text: null,
      geometry: { x: 0, y: 0, width: 200, height: 120, rotation: 0 }, size_mode: ["fixed", "fixed"], paint: { kind: "none" },
      surface: { fills: [color("f1", RED), color("f2", GREEN)], strokes: [outline("s1"), outline("s2")], shadows: [shadow("h1"), shadow("h2")] },
    }];
    base.manifest.pages[0]!.ordered_root_ids = [{ value: "card" }];
    delete (base.manifest.pages[0] as { prototype?: unknown }).prototype;
    const page = await (await app.context({ viewport: { width: 1440, height: 1400 } })).newPage();
    try {
      await importFile(page, app.base, await pack(base));
      await select(page, "Card");
      for (const width of [1440, 1100, 1024]) {
        await page.setViewportSize({ width, height: 1400 });
        for (const part of ["Fill", "Stroke", "Shadow"]) for (const n of [1, 2]) {
          const up = page.getByRole("button", { name: `${part} ${n}: move up in stack` });
          const list = up.locator("xpath=ancestor::*[contains(@class,'lh-surface-row')]").locator("select").first();
          const [a, b, c] = [await list.boundingBox(), await up.boundingBox(), await page.getByRole("button", { name: `${part} ${n}: move down in stack` }).boundingBox()];
          const middle = (box: typeof a) => box!.y + box!.height / 2;
          expect([middle(b) - middle(a), middle(c) - middle(a)].map(Math.round), `${part} ${n} at ${width}`).toEqual([0, 0]);
          expect(c!.x, `${part} ${n} at ${width}`).toBeGreaterThanOrEqual(b!.x + b!.width);
        }
        if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `order-arrows-${width}.png`) });
      }
    } finally {
      await page.context().close();
    }
  });

  it("shows the type and the blend mode of each of several fills whole, in both languages", { timeout: 300_000 }, async () => {
    const picture = encodePng(16, 8, gridRgba(16, 8, () => [40, 40, 40, 255]));
    const base = makeInspectDocument();
    const model = base.manifest.pages[0]!.nodes.find((node) => node.kind === "text")!;
    const one = (id: string, blend: "normal" | "multiply", paint: unknown) => ({ id, visible: true, opacity: 1, blend, paint }) as unknown as ReturnType<typeof fill>;
    base.manifest.pages[0]!.nodes = [{
      ...model, id: { value: "card" }, name: "Card", kind: "rect", parent_id: null, children: [], semantic_role: null, text: null,
      geometry: { x: 0, y: 0, width: 200, height: 120, rotation: 0 }, size_mode: ["fixed", "fixed"], paint: { kind: "none" },
      surface: { fills: [one("f1", "normal", { kind: "solid", color: RED }), one("f2", "multiply", { kind: "solid", color: GREEN }), { ...fill(across(RED, BLUE)), id: "f3" }, one("f4", "normal", { kind: "image", asset_ref: await sha256Hex(picture), status: "ok" })] },
    }];
    base.manifest.pages[0]!.ordered_root_ids = [{ value: "card" }];
    delete (base.manifest.pages[0] as { prototype?: unknown }).prototype;
    const page = await (await app.context({ viewport: { width: 1440, height: 1400 } })).newPage();
    try {
      await importFile(page, app.base, await pack(base, [picture]));
      for (const locale of ["en", "pl"]) {
        await page.evaluate((value) => localStorage.setItem("layouthero:locale-v1", value), locale);
        await page.reload();
        await page.locator('[data-testid="canvas-loading"]').waitFor({ state: "detached" });
        await page.getByRole("tree").getByText("Card", { exact: true }).first().click();
        const lists = page.locator("aside[data-panel=inspector] .lh-surface-item > .lh-surface-row:has(> .lh-surface-order) > select");
        await expect.poll(() => lists.count(), { timeout: 15_000 }).toBe(10);
        // The name of a stored picture is a code of any length, so only that list may cut its words.
        const cut = await lists.evaluateAll((all) => {
          const pen = document.createElement("canvas").getContext("2d")!;
          return (all as HTMLSelectElement[]).flatMap((list) => {
            const style = getComputedStyle(list);
            pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            const words = list.selectedOptions[0]!.text.trim();
            const room = list.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 2;
            return words.startsWith("asset-") || pen.measureText(words).width <= room ? [] : [`${words}: ${pen.measureText(words).width} in ${room}`];
          });
        });
        expect(cut, locale).toEqual([]);
        if (SHOTS) await page.locator("aside[data-panel=inspector]").screenshot({ path: path.join(SHOTS, `fill-lists-${locale}.png`) });
      }
    } finally {
      await page.context().close();
    }
  });
});
