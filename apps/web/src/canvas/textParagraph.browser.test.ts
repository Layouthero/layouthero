/**
 * @vitest-environment node
 *
 * text.paragraph.1 in the production build and a real browser: alignment and line height set with the keyboard move
 * the text the engine draws, for one layer and for two, and are still there after a reload.
 * Screenshots go to TEXT_PARAGRAPH_SHOTS when it is set.
 */
import path from "node:path";
import { PINNED_FONT_ID, type Node, type TextBody } from "@layouthero/core";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boxDocument, boxNode } from "../export/layoutBoxes.test.util.ts";
import { importDocument, serveApp } from "../test/browserApp.ts";

let browser: Browser;
let app: Awaited<ReturnType<typeof serveApp>>;
beforeAll(async () => {
  [browser, app] = await Promise.all([chromium.launch({ headless: true }), serveApp()]);
}, 240_000);
afterAll(async () => {
  await browser?.close();
  await app?.close();
});

const PINK = { kind: "solid" as const, r: 255, g: 0, b: 255, a: 255 };
const text = (id: string, y: number, over: Partial<TextBody> = {}): Node =>
  boxNode(id, "root", [], {
    name: id, kind: "text", paint: PINK, geometry: { x: 20, y, width: 260, height: 90, rotation: 0 },
    text: { characters: "First line\nand two", font_size: 24, font_id: PINNED_FONT_ID, ...over },
  });

/** Where the pink text is on the canvas: its left and right edge and its height. */
async function ink(page: Page): Promise<{ left: number; right: number; top: number; height: number }> {
  const png = (await page.getByRole("application", { name: "Płótno projektu" }).screenshot()).toString("base64");
  return page.evaluate(async (b64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${b64}`;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < data.length; i += 4) {
      if (data[i]! > 230 && data[i + 1]! < 60 && data[i + 2]! > 230) {
        xs.push((i / 4) % image.width);
        ys.push(Math.floor(i / 4 / image.width));
      }
    }
    const range = (values: number[]) => values.reduce(([low, high], v) => [Math.min(low!, v), Math.max(high!, v)], [Infinity, -Infinity]);
    const [[left, right], [top, bottom]] = [range(xs), range(ys)];
    return { left: left!, right: right!, top: top!, height: bottom! - top! };
  }, png);
}

async function open(nodes: Node[]): Promise<Page> {
  const page = await browser.newPage({ locale: "pl-PL", viewport: { width: 1440, height: 900 } });
  const root = boxNode("root", null, nodes.map((n) => n.id.value), { geometry: { x: 0, y: 0, width: 300, height: 240, rotation: 0 }, paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } });
  await importDocument(page, app.base, boxDocument([root, ...nodes]));
  await expect.poll(async () => (await ink(page)).right, { timeout: 30_000 }).toBeGreaterThan(0);
  return page;
}
const shot = async (page: Page, name: string) => {
  const dir = process.env.TEXT_PARAGRAPH_SHOTS;
  if (dir) await page.screenshot({ path: path.join(dir, `${name}.png`) });
};
const row = (page: Page, name: string) => page.getByRole("treeitem", { name: new RegExp(`^${name}\\b`) });

describe("text alignment and line height in the browser", () => {
  it("moves the drawn text from the keyboard and keeps it after a reload", async () => {
    const page = await open([text("alpha", 20)]);
    await row(page, "alpha").click();
    const before = await ink(page);
    const right = page.getByRole("radio", { name: "Do prawej", exact: true });
    await page.getByRole("radio", { name: "Auto", exact: true }).focus();
    await page.keyboard.press("ArrowLeft"); // round to the last one
    await expect.poll(async () => (await ink(page)).left).toBeGreaterThan(before.left + 20);
    const height = page.getByLabel("Wysokość wiersza", { exact: true });
    await height.focus();
    await page.keyboard.type("44");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await ink(page)).height).toBeGreaterThan(before.height + 8);
    await page.getByText("Zapisano lokalnie", { exact: true }).waitFor();
    const after = await ink(page);
    await shot(page, "single");

    await page.reload();
    await row(page, "alpha").click();
    await expect.poll(() => ink(page), { timeout: 30_000 }).toEqual(after);
    await expect.poll(() => right.isChecked()).toBe(true);
    expect(await height.inputValue()).toBe("44");
    await page.close();
  }, 120_000);

  it("sets the letter spacing from the keyboard and the drawn text follows", async () => {
    const page = await open([text("alpha", 20)]);
    await row(page, "alpha").click();
    const before = await ink(page);
    const spacing = page.getByLabel("Odstęp między literami", { exact: true });
    await spacing.fill("4");
    await spacing.press("Enter");
    await expect.poll(async () => (await ink(page)).right).toBeGreaterThan(before.right + 20);
    await spacing.fill("-1");
    await spacing.press("Enter");
    await expect.poll(async () => (await ink(page)).right).toBeLessThan(before.right - 4);
    await shot(page, "spacing");
    await page.close();
  }, 120_000);

  it("shows mixed values of two layers and sets both", async () => {
    const page = await open([text("alpha", 20, { align: "left" }), text("beta", 120, { align: "right", line_height: 32 })]);
    await row(page, "alpha").click();
    await row(page, "beta").click({ modifiers: ["Shift"] });
    await page.getByRole("radiogroup", { name: "Wyrównanie: Różne" }).waitFor();
    await shot(page, "mixed");
    const before = await ink(page);
    await page.getByRole("radio", { name: "Do środka", exact: true }).check();
    await expect.poll(async () => (await ink(page)).left).toBeGreaterThan(before.left + 10);
    expect((await ink(page)).right).toBeLessThan(before.right - 10);
    await shot(page, "both");
    await page.close();
  }, 120_000);

  it("the editor on the canvas has the same side, size and line height", async () => {
    const page = await open([text("alpha", 20, { align: "center", line_height: 40 })]);
    await row(page, "alpha").click();
    const { left, top } = await ink(page);
    const canvas = page.getByRole("application", { name: "Płótno projektu" });
    await canvas.dblclick({ position: { x: left + 6, y: top + 6 } });
    const editor = page.locator("[data-inline-editor] textarea");
    await editor.waitFor();
    const style = await editor.evaluate((node) => {
      const { textAlign, fontSize, lineHeight } = getComputedStyle(node);
      return { textAlign, ratio: Number.parseFloat(lineHeight) / Number.parseFloat(fontSize) };
    });
    expect(style.textAlign).toBe("center");
    expect(style.ratio).toBeCloseTo(40 / 24, 2);
    await shot(page, "editor");
    await page.close();
  }, 120_000);
});
