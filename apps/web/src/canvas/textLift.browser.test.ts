/**
 * @vitest-environment node
 *
 * The field of a text on the canvas asks for the true widths of its letters. Chrome on Linux then lifts the line by a
 * pixel at every second size; moved down by `textLift` the letters stand where they stand without it. Elsewhere there
 * is nothing to move, so only a run on Linux can fail.
 */
import fs from "node:fs";
import path from "node:path";
import { stripTypeScriptTypes } from "node:module";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

it("the letters of the field stand where they stand without the true widths, at every size", { timeout: 120_000 }, async () => {
  const font = fs.readFileSync(path.resolve(import.meta.dirname, "../../../../benchmarks/native/text/fonts/Inter-Regular.ttf")).toString("base64");
  const source = stripTypeScriptTypes(fs.readFileSync(path.join(import.meta.dirname, "textLift.ts"), "utf8"));
  const measure = source.slice(source.indexOf("export function textLift"), source.indexOf("/** `textLift` of a font")).replace("export ", "");
  const page = await browser.newPage({ viewport: { width: 400, height: 200 } });
  await page.setContent(`<!doctype html><style>@font-face { font-family: Own; src: url(data:font/ttf;base64,${font}); } body { margin: 0; } div { white-space: pre; }</style><div id="field">Hxg</div>`);
  await page.evaluate(() => document.fonts.load("20px Own"));
  /** How much ink every row has. */
  const rows = async () => {
    const png = (await page.screenshot()).toString("base64");
    return page.evaluate(async (data) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      context.drawImage(image, 0, 0);
      const { data: pixels } = context.getImageData(0, 0, image.width, image.height);
      return Array.from({ length: image.height }, (_, y) => Array.from({ length: image.width }, (_, x) => 255 - pixels[(y * image.width + x) * 4]!).reduce((sum, ink) => sum + ink, 0));
    }, png);
  };
  /** The rows the letters of `b` stand lower than those of `a`: where the two pictures match best. */
  const lower = (a: number[], b: number[]) => {
    const apart = (by: number) => a.reduce((sum, ink, y) => sum + Math.abs(ink - (b[y + by] ?? 0)), 0);
    return [0, -1, 1, -2, 2].reduce((best, by) => (apart(by) < apart(best) ? by : best));
  };
  const off: string[] = [];
  let lifted = 0;
  for (let size = 10; size <= 48; size += 1) {
    await page.evaluate((px) => {
      const field = document.getElementById("field")!;
      field.style.cssText = `font: ${px}px/${Math.round(px * 1.5)}px Own; text-rendering: auto`;
    }, size);
    const usual = await rows();
    const lift = await page.evaluate(([code, px]) => {
      const found = (new Function(`${code}; return textLift(document, { fontFamily: "Own", fontWeight: 400, fontSize: "${px}px" });`) as () => number)();
      const field = document.getElementById("field")!;
      field.style.textRendering = "geometricPrecision";
      if (found) field.style.translate = `0 ${found}px`;
      return found;
    }, [measure, size] as const);
    if (lift) lifted += 1;
    const by = lower(usual, await rows());
    if (by !== 0) off.push(`${size}px: ${by} lower, moved by ${lift}`);
  }
  console.log(`lifted at ${lifted} of 39 sizes on ${process.platform}`);
  expect(off).toEqual([]);
  if (process.platform === "linux") expect(lifted).toBeGreaterThan(0);
});
