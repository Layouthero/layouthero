// What the walkthroughs of text share: the picture of Play, its ink and the page the export wrote.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect } from "vitest";
import type { Page } from "playwright";
import { readZip } from "../export/zip.ts";
import { downloadOf, type RealApp } from "./realApp.ts";

/** The picture Play shows of the only frame, by its own pixels, after the sharp one has arrived. */
export async function playPicture(app: RealApp, page: Page, id: string): Promise<Buffer> {
  await page.goto(`${app.base}/p/${id}/play`);
  const picture = page.getByTestId("play-frame-img").first();
  await picture.waitFor();
  await page.waitForFunction(() => {
    const image = document.querySelector<HTMLImageElement>('[data-testid="play-frame-img"]');
    return image?.complete === true && Math.abs(image.naturalWidth - image.getBoundingClientRect().width * devicePixelRatio) < 1;
  });
  const png = await picture.evaluate((element) => {
    const image = element as HTMLImageElement;
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [image.naturalWidth, image.naturalHeight];
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    return canvas.toDataURL("image/png");
  });
  return Buffer.from(png.slice(png.indexOf(",") + 1), "base64");
}

/** Which pixels of a picture of the frame are ink. One read of the whole picture: WebKit is slow at one per pixel. */
export async function inkOf(page: Page, png: Buffer): Promise<boolean[]> {
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const { data: bytes } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    return Array.from({ length: bytes.length / 4 }, (_, i) => bytes[i * 4]! + bytes[i * 4 + 1]! + bytes[i * 4 + 2]! < 450);
  }, png.toString("base64"));
}

/**
 * The share of the ink of `a` that has no ink of `b` within one pixel, between two rows of the frame and, when
 * they are given, two columns. `least` is the ink there has to be for the answer to say anything.
 */
export async function unmatched(
  page: Page,
  a: Buffer,
  b: Buffer,
  width: number,
  rows: readonly [number, number],
  columns: readonly [number, number] = [0, width],
  least = 100,
): Promise<number> {
  const [first, second] = [await inkOf(page, a), await inkOf(page, b)];
  let found = 0;
  let missing = 0;
  first.forEach((dot, i) => {
    if (!dot || i < rows[0] * width || i >= rows[1] * width || i % width < columns[0] || i % width >= columns[1]) return;
    found += 1;
    const near = [-1, 0, 1].some((dy) => [-1, 0, 1].some((dx) => second[i + dy * width + dx]));
    if (!near) missing += 1;
  });
  expect(found).toBeGreaterThan(least);
  return missing / found;
}

/**
 * Whether a line of a picture ends in an ellipsis, on the right or, for text that runs from the right, on the
 * left: the three outermost marks of its ink are narrow, low and level. A letter there, or half an ellipsis, is not.
 */
export async function endsInEllipsis(page: Page, png: Buffer, width: number, rows: readonly [number, number], side: "left" | "right"): Promise<boolean> {
  const ink = await inkOf(page, png);
  const [top, bottom] = rows;
  const marks: { from: number; to: number; high: number; low: number }[] = [];
  for (let step = 0; step < width; step += 1) {
    const x = side === "left" ? step : width - 1 - step;
    const dots: number[] = [];
    for (let y = top; y < bottom; y += 1) if (ink[y * width + x]) dots.push(y);
    if (dots.length === 0) continue;
    const last = marks.at(-1);
    if (last && Math.abs(x - last.to) === 1) {
      Object.assign(last, { to: x, high: Math.min(last.high, dots[0]!), low: Math.max(last.low, dots.at(-1)!) });
    } else if (marks.length === 3) break;
    else marks.push({ from: x, to: x, high: dots[0]!, low: dots.at(-1)! });
  }
  const [first] = marks;
  return (
    marks.length === 3 &&
    marks.every((mark) => Math.abs(mark.to - mark.from) < 3 && mark.low - mark.high < 4 && Math.abs(mark.low - first!.low) <= 1 && mark.high - top > (bottom - top) / 2) &&
    marks.every((mark, i) => i === 0 || Math.abs(mark.from - marks[i - 1]!.to) <= 6)
  );
}

/** The boxes of words inside an element, in the px of the page. */
export async function wordBoxes(page: Page, root: string, words: readonly string[]): Promise<{ x: number; y: number; width: number; height: number }[]> {
  return page.evaluate(
    ([selector, wanted]) => {
      const element = document.querySelector(selector as string)!;
      return (wanted as string[]).map((word) => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = node.textContent!.indexOf(word);
          if (at < 0) continue;
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + word.length);
          const { x, y, width, height } = range.getBoundingClientRect();
          return { x, y, width, height };
        }
        throw new Error(`no word ${word} in ${selector}`);
      });
    },
    [root, words] as const,
  );
}

/** Downloads the web bundle of the project and opens its page in a window of this size. */
export async function exportedPage<T>(app: RealApp, page: Page, id: string, viewport: { width: number; height: number }, read: (site: Page, html: string) => Promise<T>, file = /^Download .*web-bundle\.zip$/): Promise<T> {
  await page.goto(`${app.base}/p/${id}/deliver`);
  await page.getByTestId("export-files").waitFor();
  const zip = await downloadOf(page, () => page.getByRole("button", { name: file }).click());
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lh-walk-"));
  for (const entry of readZip(new Uint8Array(zip.bytes))) {
    fs.mkdirSync(path.dirname(path.join(folder, entry.path)), { recursive: true });
    fs.writeFileSync(path.join(folder, entry.path), entry.bytes);
  }
  const viewer = await app.browser.newContext({ viewport });
  try {
    const site = await viewer.newPage();
    const index = path.join(folder, fs.readdirSync(folder).find((name) => name.endsWith(".html"))!);
    await site.goto(pathToFileURL(index).href);
    await site.evaluate(() => document.fonts.ready);
    return await read(site, fs.readFileSync(index, "utf8"));
  } finally {
    await viewer.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

/** The largest difference of one colour channel between two pictures of one size; 255 when their sizes differ. */
export const largestDifference = (page: Page, one: Buffer, two: Buffer): Promise<number> =>
  page.evaluate(async (pictures) => {
    const [a, b] = await Promise.all(
      pictures.map(async (data) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, bitmap.width, bitmap.height);
      }),
    );
    if (a!.width !== b!.width || a!.height !== b!.height) return 255;
    return a!.data.reduce((most, value, index) => Math.max(most, Math.abs(value - b!.data[index]!)), 0);
  }, [one.toString("base64"), two.toString("base64")]);
