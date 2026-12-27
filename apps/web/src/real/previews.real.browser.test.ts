/**
 * @vitest-environment node
 *
 * P1-B-04: at 320, 390 and 768 px the canvas shows the whole design, not its upper strip. The built app in a
 * real Chromium: a page whose sections grow when it gets narrower, seen by "Fit page", by scrolling down and
 * by picking the last layer; and a page with nothing on it.
 * P2-B-14: characters no bundled font has are named on the canvas as soon as they are there, and the PNG has
 * the same boxes in their place.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { parseId, type Document, type Node } from "@layouthero/core";
import { makeInspectDocument } from "../test/exportDocFixture.ts";
import { canvasOf, close, coloursAt, createBlank, cutOffByNextPage, importFile, pack, pointAt, projectIdOf, saved, select, startRealApp, storedProject, until, type RealApp } from "../test/realApp.ts";
import { closeStorageNotice } from "../test/browserApp.ts";

const OUT = process.env.P1B04_WRITE ? path.resolve("../../docs/production-plan/evidence/P1-B-04", process.env.P1B04_WRITE) : null;

let app: RealApp;
beforeAll(async () => {
  app = await startRealApp();
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
}, 180_000);
afterAll(async () => {
  await app?.close();
  expect(app?.outside ?? []).toEqual([]);
});

const PAPER = [245, 243, 238];
const FOOTER = [40, 90, 60];
const COPY = "Codzienne przedmioty zmieniają przestrzeń, gdy forma odpowiada na sposób ich użycia. ".repeat(6).trim();

function layer(id: string, kind: string, name: string, parent: string | null, [r, g, b]: number[], extra: object = {}): Node {
  return {
    ...structuredClone(makeInspectDocument().manifest.pages[0]!.nodes[0]!), id: parseId(id), kind, name, parent_id: parent ? parseId(parent) : null, children: [], layout: { kind: "none" },
    size_mode: ["fill", "hug"], min: [0, 0], max: [100_000, 100_000], paint: { kind: "solid", r, g, b, a: 255 }, geometry: { x: 0, y: 0, width: 0, height: 0, rotation: 0 }, ...extra,
  } as unknown as Node;
}

function withNodes(nodes: Node[]): Document {
  const document = makeInspectDocument();
  const page = document.manifest.pages[0]!;
  page.nodes = nodes;
  page.ordered_root_ids = nodes.filter((node) => !node.parent_id).map((node) => node.id);
  return document;
}

/** A page as wide as the preview: a header, four sections of wrapped text with a picture, and a footer. */
function landing(): Document {
  const column = (gap: number, pad: number) => ({ kind: "column", gap, padding: { top: pad, right: pad, bottom: pad, left: pad }, align: "start" });
  const nodes: Node[] = [];
  const root = layer("root", "frame", "Landing", null, PAPER, { layout: column(24, 24) });
  nodes.push(root);
  const add = (node: Node, parent: Node) => {
    parent.children.push(node.id);
    nodes.push(node);
  };
  for (let index = 1; index <= 4; index += 1) {
    const section = layer(`section-${index}`, "frame", `Section ${index}`, "root", [255, 255, 255], { layout: column(12, 16) });
    add(section, root);
    add(layer(`title-${index}`, "text", `Title ${index}`, `section-${index}`, [24, 24, 27], { text: { characters: `Kolekcja ${index}`, font_size: 32, font_id: "inter-regular-4.0" } }), section);
    add(layer(`copy-${index}`, "text", `Copy ${index}`, `section-${index}`, [78, 78, 86], { text: { characters: COPY, font_size: 16, font_id: "inter-regular-4.0" } }), section);
    add(layer(`picture-${index}`, "rect", `Picture ${index}`, `section-${index}`, [210, 180, 140], { size_mode: ["fill", "fixed"], geometry: { x: 0, y: 0, width: 200, height: 220, rotation: 0 } }), section);
  }
  add(layer("footer", "rect", "Footer", "root", FOOTER, { size_mode: ["fill", "fixed"], geometry: { x: 0, y: 0, width: 200, height: 160, rotation: 0 } }), root);
  return withNodes(nodes);
}

interface Box { id: string; x: number; y: number; width: number; height: number }
const boxesOf = (page: Page): Promise<Record<string, Box>> =>
  canvasOf(page).evaluate((view) => {
    const { nodes } = (view as unknown as { __lhProbe: () => { nodes: Box[] | null } }).__lhProbe();
    return Object.fromEntries((nodes ?? []).map((node) => [node.id, node]));
  });

async function opened(document: Document | null, run: (page: Page) => Promise<void>, deviceScaleFactor = 1): Promise<void> {
  const context = await app.context({ deviceScaleFactor, viewport: { width: 1440, height: 900 } });
  const errors: string[] = [];
  try {
    const page = await context.newPage();
    page.on("pageerror", (error) => void (cutOffByNextPage(app.engine, app.base, String(error)) || errors.push(String(error))));
    page.on("console", (message) => void (message.type() === "error" && !cutOffByNextPage(app.engine, app.base, message.text()) && errors.push(message.text())));
    if (document) {
      await importFile(page, app.base, await pack(document));
      await page.locator('[data-scene-revision]:not([data-scene-revision="none"])').first().waitFor();
    } else {
      await createBlank(page, app.base, "Empty");
    }
    await page.getByRole("button", { name: "Skip tutorial" }).click();
    await closeStorageNotice(page);
    await run(page);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
}

const preset = (page: Page, width: number) => page.getByRole("group", { name: "Preview width" }).getByRole("button", { name: width === 1440 ? "Frames" : String(width), exact: true });

describe("P1-B-04 the design at narrow widths", () => {
  it("320, 390 and 768 px: fitted, scrolled and picked from the layers, down to the last element", { timeout: 180_000 }, () =>
    opened(landing(), async (page) => {
      const id = projectIdOf(page);
      const stored = JSON.stringify((await storedProject(page, id)).document);
      const heights: number[] = [];
      for (const width of [320, 390, 768]) {
        await preset(page, width).click();
        const boxes = await until(() => boxesOf(page), (all) => all.root?.width === width, `the page is laid out at ${width}`);
        const [root, footer] = [boxes.root!, boxes.footer!];
        heights.push(root.height);
        // Below the 16:9 strip that was all the canvas drew.
        expect(footer.y, `${width}: the footer is far below the first screen`).toBeGreaterThan((width * 9) / 16);
        expect(footer.y + footer.height).toBeCloseTo(root.y + root.height - 24, 0);
        const middle: [number, number] = [footer.x + footer.width / 2, footer.y + footer.height / 2];
        const corners: Array<[number, number]> = [[12, 12], [width - 12, 12], [12, root.height - 12], [width - 12, root.height - 12]];
        const whole = (colours: number[][]) => close(colours[0]!, FOOTER) && colours.slice(1).every((colour) => close(colour, PAPER));

        // 1. Fitted: the four corners of the page and its last element are on the screen.
        await page.getByRole("button", { name: "Fit page" }).first().click();
        await until(() => coloursAt(page, [middle, ...corners]), whole, `${width}: the whole page is drawn after Fit page`, 6_000);
        if (OUT) await page.screenshot({ path: path.join(OUT, `${width}-fitted.png`) });

        // 2. Scrolled down with the wheel at 100%.
        const canvas = canvasOf(page);
        const view = (await canvas.boundingBox())!;
        await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
        for (let turn = 0; turn < 60; turn += 1) {
          const zoom = Number((await canvas.getAttribute("data-camera"))!.split(",")[2]);
          if (Math.abs(zoom - 1) < 0.01) break;
          await page.keyboard.down("Control");
          await page.mouse.wheel(0, Math.max(-60, Math.min(60, Math.log(zoom) * 100)));
          await page.keyboard.up("Control");
          await page.waitForTimeout(20);
        }
        const inView = async () => {
          const [x, y, zoom] = (await canvas.getAttribute("data-camera"))!.split(",").map(Number) as [number, number, number];
          return middle[1] > y + 40 / zoom && middle[1] < y + (view.height - 120) / zoom && middle[0] > x && middle[0] < x + view.width / zoom;
        };
        // From above the page, as after opening it.
        for (let turn = 0; turn < 30; turn += 1) await page.mouse.wheel(0, -400);
        let turns = 0;
        for (; turns < 80 && !(await inView()); turns += 1) {
          await page.mouse.wheel(0, 200);
          await page.waitForTimeout(16);
        }
        expect(await inView(), `${width}: the footer is reached by scrolling`).toBe(true);
        await until(() => coloursAt(page, [middle]), ([colour]) => close(colour!, FOOTER), `${width}: the footer is drawn after scrolling`, 6_000);

        // 3. Picked in the layers: "Fit selection" goes to it, and the handles lie on what is drawn.
        await select(page, "Footer");
        await page.getByRole("button", { name: "Fit selection" }).first().click();
        await until(() => coloursAt(page, [middle, [footer.x + 4, footer.y + footer.height - 4]]), (colours) => colours.every((colour) => close(colour, FOOTER)), `${width}: the last element is drawn after Fit selection`, 6_000);
        if (OUT) await page.screenshot({ path: path.join(OUT, `${width}-last.png`) });
        await canvas.focus();
        // The first Escape goes from the layer to its frame.
        await until(async () => (await page.keyboard.press("Escape"), page.locator(".lh-canvas-handle").count()), (count) => count === 0, "nothing is selected");
      }
      // The text wraps, so a narrower page is a longer one.
      expect(heights[0]).toBeGreaterThan(heights[1]!);
      expect(heights[1]).toBeGreaterThan(heights[2]!);
      await preset(page, 1440).click();
      expect(JSON.stringify((await storedProject(page, id)).document), "looking at a width writes nothing").toBe(stored);
    }));

  it("All widths side by side: every picture has the pixels of the screen, and follows the room it has", { timeout: 60_000 }, () =>
    opened(landing(), async (page) => {
      await page.getByRole("button", { name: "All widths" }).click();
      const sizes = () => page.locator(".lh-width-views-frame img").evaluateAll((images) => images.map((image) => [(image as HTMLImageElement).naturalWidth, image.getBoundingClientRect().width * window.devicePixelRatio]));
      const sharp = (all: number[][]) => all.length === 3 && all.every(([has, shown]) => Math.abs(has! - shown!) <= 1);
      const before = await until(sizes, sharp, "three sharp pictures");
      if (OUT) await page.screenshot({ path: path.join(OUT, "all-widths-2x.png") });
      await page.setViewportSize({ width: 1100, height: 900 });
      const after = await until(sizes, (all) => sharp(all) && all[2]![1]! < before[2]![1]! - 10, "sharp pictures in a narrower window");
      expect(after[2]![0]).toBeLessThan(before[2]![0]!);
    }, 2));

  it("an empty page stays empty at every width, with no error and with the hint to begin", { timeout: 60_000 }, () =>
    opened(null, async (page) => {
      for (const width of [320, 390, 768, 1440]) {
        await preset(page, width).click();
        await page.waitForTimeout(150);
        expect(await page.locator(".lh-canvas-alert").count(), `${width}`).toBe(0);
        await expect(page.getByText(/Create a frame|Create frame|first frame/i).first().isVisible()).resolves.toBe(true);
      }
      if (OUT) await page.screenshot({ path: path.join(OUT, "empty.png") });
    }));
});

const TEXTS = {
  Polish: "Zażółć gęślą jaźń",
  Arabic: "مرحبا بالعالم",
  Chinese: "你好世界",
  Emoji: "Start 🚀 👩‍💻",
  Mixed: "Nowość: שלום, مرحبا i LayoutHero",
};

function scripts(): Document {
  const root = layer("root", "frame", "Scripts", null, [255, 255, 255], { size_mode: ["fixed", "fixed"], geometry: { x: 0, y: 0, width: 640, height: 420, rotation: 0 } });
  const texts = Object.entries(TEXTS).map(([name, characters], index) =>
    layer(name.toLowerCase(), "text", name, "root", [20, 20, 24], { size_mode: ["fixed", "fixed"], geometry: { x: 24, y: 24 + index * 76, width: 590, height: 48, rotation: 0 }, text: { characters, font_size: 28, font_id: "inter-regular-4.0" } }));
  root.children = texts.map((node) => node.id);
  return withNodes([root, ...texts]);
}

describe("P2-B-14 characters without a font", () => {
  it("Polish, Arabic, Hebrew and mixed text have a font; Chinese and emoji are named at once", { timeout: 120_000 }, () =>
    opened(scripts(), async (page) => {
      const note = page.getByTestId("canvas-missing-glyphs");
      await note.waitFor();
      const named = await note.innerText();
      for (const character of ["你", "好", "世", "界", "🚀"]) expect(named).toContain(character);
      for (const character of ["ż", "م", "ש", "\u200d", "\ufe0f"]) expect(named).not.toContain(character);
      expect(named).toContain("Layers: 2");
      if (OUT) await page.screenshot({ path: path.resolve(OUT, "../../P2-B-14/after/scripts.png") });

      // The button goes through the layers.
      const chosen = () => page.getByRole("tree", { name: "Layers" }).locator('[aria-selected="true"]').getAttribute("aria-label");
      await note.getByRole("button", { name: "Show next layer" }).click();
      await until(chosen, (label) => /^Chinese,/.test(label ?? ""), "the Chinese layer is selected");
      await note.getByRole("button", { name: "Show next layer" }).click();
      await until(chosen, (label) => /^Emoji,/.test(label ?? ""), "the emoji layer is selected");

      // It hides nothing after a fit.
      await page.getByRole("button", { name: "Fit page" }).first().click();
      await page.waitForTimeout(300);
      const under = (await note.boundingBox())!;
      const [, top] = await pointAt(page, 0, 0);
      expect(top, "the page begins under the notice").toBeGreaterThanOrEqual(under.y + under.height);
      // One line among the tools above the canvas: it takes no more height than they do.
      const tools = (await page.locator(".lh-canvas-topbar").boundingBox())!;
      expect(under.y).toBeGreaterThanOrEqual(tools.y - 1);
      expect(under.y + under.height).toBeLessThanOrEqual(tools.y + tools.height + 1);

      // Hidden on request, and back when another such character is typed.
      const canvas = await canvasOf(page).getAttribute("data-view-size");
      await note.getByRole("button", { name: "Hide the notice" }).click();
      await until(() => note.count(), (count) => count === 0, "the notice is closed");
      expect(await canvasOf(page).getAttribute("data-view-size"), "the notice takes no room").toBe(canvas);
      const words = (await boxesOf(page)).polish!;
      await page.mouse.dblclick(...(await pointAt(page, words.x + 40, words.y + 20)));
      const field = page.locator(".lh-canvas-inline-textarea");
      await field.waitFor();
      await field.fill("Zażółć 漢");
      await page.keyboard.press("Control+Enter");
      await until(() => note.count(), (count) => count === 1, "the notice is back");
      expect(await note.innerText()).toContain("漢");
      await saved(page);
    }));
});
