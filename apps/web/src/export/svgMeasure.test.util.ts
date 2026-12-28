// V5-F14: what the tests of SVG in a browser share: a picture to paint with, and how far what the browser draws
// is from what the engine draws.
import type { Page } from "playwright";
import { encodePng } from "@layouthero/export/src/tiles";
import { compared, type Compared } from "./pictureCompare.test.util.ts";

/** A 24 x 16 picture of squares and a soft ramp. */
export async function squares(): Promise<Uint8Array> {
  const rgba = new Uint8Array(24 * 16 * 4);
  for (let y = 0; y < 16; y += 1) {
    for (let x = 0; x < 24; x += 1) rgba.set([x * 10, y * 15, (x >> 2) % 2 === (y >> 2) % 2 ? 220 : 60, 255], (y * 24 + x) * 4);
  }
  async function* rows() {
    yield rgba;
  }
  return encodePng(24, 16, rows());
}

export interface Measured extends Compared {
  /** What the browser drew, as a data URL of a PNG. */
  drawn: string;
}

/**
 * How far the browser's drawing of `svg`, `width` x `height`, is from `rgba`. With a `factor`, `rgba` is `factor`
 * times as wide and high, the browser draws that large too, and both are made smaller: see `compared`.
 */
export async function measure(page: Page, svg: string, rgba: Uint8Array, width: number, height: number, factor = 1): Promise<Measured> {
  const got = await page.evaluate(
    async ([text, width, height, factor]) => {
      // Drawn that large by the browser, not drawn small and enlarged: WebKit makes its masks at the file's own size.
      const sized = factor === 1 ? text : text.replace(/^(<svg [^>]*?) width="[^"]*" height="[^"]*"/, `$1 width="${width * factor}" height="${height * factor}"`);
      const url = URL.createObjectURL(new Blob([sized], { type: "image/svg+xml" }));
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = width * factor;
      canvas.height = height * factor;
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      context.drawImage(image, 0, 0, width * factor, height * factor);
      const painted = context.getImageData(0, 0, width * factor, height * factor).data;
      URL.revokeObjectURL(url);
      let text64 = "";
      for (let at = 0; at < painted.length; at += 32768) text64 += String.fromCharCode(...painted.subarray(at, at + 32768));
      return { pixels: btoa(text64), drawn: canvas.toDataURL() };
    },
    [svg, width, height, factor] as const,
  );
  return { ...compared(rgba, new Uint8Array(Buffer.from(got.pixels, "base64")), width, height, factor), drawn: got.drawn };
}
