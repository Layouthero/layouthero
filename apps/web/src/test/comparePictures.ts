// Play (the engine) beside the exported page (CSS), each part of a frame compared by its own pixels. Used by the
// *.real.browser tests of paint.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect } from "vitest";
import type { Page } from "playwright";
import { readZip } from "../export/zip.ts";
import { downloadOf, type RealApp } from "./realApp.ts";

export interface Size {
  width: number;
  height: number;
}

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

/** A screenshot of the exported page at the size of the frame; `change` alters the page first, for a control. */
export async function exportedPicture(app: RealApp, page: Page, id: string, size: Size, change?: (site: Page) => Promise<unknown>): Promise<Buffer> {
  await page.goto(`${app.base}/p/${id}/deliver`);
  await page.getByTestId("export-files").waitFor();
  const zip = await downloadOf(page, () => page.getByRole("button", { name: /^Download .*web-bundle\.zip$/ }).click());
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "lh-paint-"));
  for (const entry of readZip(new Uint8Array(zip.bytes))) {
    fs.mkdirSync(path.dirname(path.join(folder, entry.path)), { recursive: true });
    fs.writeFileSync(path.join(folder, entry.path), entry.bytes);
  }
  const viewer = await app.browser.newContext({ viewport: size });
  try {
    const site = await viewer.newPage();
    await site.goto(pathToFileURL(path.join(folder, fs.readdirSync(folder).find((name) => name.endsWith(".html"))!)).href);
    await site.evaluate(() => document.fonts.ready);
    await change?.(site);
    return await site.screenshot({ clip: { x: 0, y: 0, ...size } });
  } finally {
    await viewer.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

/**
 * Every pixel of a picture of this size, row by row. The page hands the bytes back in one string: a call for each pixel
 * reads the canvas back that many times, and WebKit does not come back from it.
 */
async function pixelsOf(page: Page, png: Buffer, size: Size): Promise<number[][]> {
  const read = await page.evaluate(async (source) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${source}`)).blob());
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d", { willReadFrequently: true })!;
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    let binary = "";
    for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
    return { width: bitmap.width, height: bitmap.height, data: btoa(binary) };
  }, png.toString("base64"));
  expect([read.width, read.height]).toEqual([size.width, size.height]);
  const bytes = Buffer.from(read.data, "base64");
  return Array.from({ length: size.width * size.height }, (_, i) => [bytes[i * 4]!, bytes[i * 4 + 1]!, bytes[i * 4 + 2]!]);
}

/**
 * For every part, the share of its drawn pixels (not white) in `a` whose color is not among those around the same
 * place in `b`; both ways round, the worse one. "Among" takes a mix of two neighbors as well: a browser puts a
 * baseline on a whole pixel and the engine does not, so a straight edge of a letter is half a tone in one of them.
 */
export async function differences<Name extends string>(page: Page, a: Buffer, b: Buffer, parts: Record<Name, readonly number[]>, { width: WIDTH, height: HEIGHT }: Size): Promise<Record<Name, number>> {
  const [first, second] = [await pixelsOf(page, a, { width: WIDTH, height: HEIGHT }), await pixelsOf(page, b, { width: WIDTH, height: HEIGHT })];
  const white = (pixel: number[]) => [0, 1, 2].every((c) => pixel[c]! >= 207);
  // Whether the color is a mix of two neighbors: within 48 of some point between them, in every channel.
  const mixOf = (pixel: number[], one: number[], two: number[]) => {
    let [from, to] = [0, 1];
    for (let c = 0; c < 3; c += 1) {
      const step = two[c]! - one[c]!;
      if (step === 0) {
        if (Math.abs(one[c]! - pixel[c]!) > 48) return false;
        continue;
      }
      const ends = [(pixel[c]! - 48 - one[c]!) / step, (pixel[c]! + 48 - one[c]!) / step];
      [from, to] = [Math.max(from, Math.min(...ends)), Math.min(to, Math.max(...ends))];
    }
    return from <= to;
  };
  const among = (pixel: number[], other: number[][], x: number, y: number) => {
    const around = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => other[(y + dy) * WIDTH + x + dx]!));
    return around.some((one, i) => around.slice(i).some((two) => mixOf(pixel, one, two)));
  };
  const lacking = (from: number[][], to: number[][], [left, top, width, height]: readonly number[]) => {
    let drawn = 0;
    let missing = 0;
    for (let y = top!; y < top! + height!; y += 1) {
      for (let x = left!; x < left! + width!; x += 1) {
        const pixel = from[y * WIDTH + x]!;
        if (white(pixel)) continue;
        drawn += 1;
        if (!among(pixel, to, x, y)) missing += 1;
      }
    }
    expect(drawn).toBeGreaterThan(300);
    return missing / drawn;
  };
  return Object.fromEntries(
    Object.entries<readonly number[]>(parts).map(([name, box]) => [name, Math.round(Math.max(lacking(first, second, box), lacking(second, first, box)) * 1000) / 1000]),
  ) as Record<Name, number>;
}

/**
 * For every part, how far apart two pictures are: the mean difference of a channel over all its pixels. A blur that is
 * weaker or lost moves no pixel by much, so `differences` does not see it.
 */
export async function meanApart<Name extends string>(page: Page, a: Buffer, b: Buffer, parts: Record<Name, readonly number[]>, size: Size): Promise<Record<Name, number>> {
  const [first, second] = [await pixelsOf(page, a, size), await pixelsOf(page, b, size)];
  return Object.fromEntries(
    Object.entries<readonly number[]>(parts).map(([name, box]) => {
      const [left, top, width, height] = box as [number, number, number, number];
      let sum = 0;
      for (let y = top; y < top + height; y += 1) {
        for (let x = left; x < left + width; x += 1) for (let c = 0; c < 3; c += 1) sum += Math.abs(first[y * size.width + x]![c]! - second[y * size.width + x]![c]!);
      }
      return [name, Math.round((sum / (width * height * 3)) * 100) / 100];
    }),
  ) as Record<Name, number>;
}

/** The same picture with its red and blue channels exchanged. */
export async function redBlueSwapped(page: Page, png: Buffer): Promise<Buffer> {
  const data = await page.evaluate(async (source) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${source}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
    for (let i = 0; i < image.data.length; i += 4) [image.data[i], image.data[i + 2]] = [image.data[i + 2]!, image.data[i]!];
    context.putImageData(image, 0, 0);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
    return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
  }, png.toString("base64"));
  return Buffer.from(data, "base64");
}
