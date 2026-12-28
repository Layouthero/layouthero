// V5-F14: what the tests of SVG in a browser share: a picture to paint with, and how far what the browser draws
// is from what the engine draws. Inside areas are 2 px away from every edge of the engine's picture.
import type { Page } from "playwright";
import { encodePng } from "@layouthero/export/src/tiles";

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

export interface Measured {
  /** The largest difference of one channel away from edges. */
  inside: number;
  /** The part of all pixels that are off by more than 32, in percent. */
  far: number;
  /** What the browser drew, as a data URL of a PNG. */
  drawn: string;
}

/**
 * How far the browser's drawing of `svg`, `width` x `height`, is from `rgba`. With a `factor`, `rgba`
 * is `factor` times as wide and high, the browser draws that large too, and both are made smaller by
 * the mean of `factor` x `factor` pixels: what a shape covers of a pixel is then counted the same way
 * for both, and not by how either of them smooths an edge.
 */
export async function measure(page: Page, svg: string, rgba: Uint8Array, width: number, height: number, factor = 1): Promise<Measured> {
  return page.evaluate(
    async ([text, expected, width, height, factor]) => {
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
      // Both as they would be laid over something: colors weighted by how much they cover.
      const laid = (data: Uint8Array | Uint8ClampedArray) => {
        const out = new Float64Array(width * height * 4);
        for (let y = 0; y < height * factor; y += 1) {
          for (let x = 0; x < width * factor; x += 1) {
            const from = (y * width * factor + x) * 4;
            const to = (Math.floor(y / factor) * width + Math.floor(x / factor)) * 4;
            for (let c = 0; c < 4; c += 1) out[to + c]! += (c === 3 ? data[from + 3]! : (data[from + c]! * data[from + 3]!) / 255) / (factor * factor);
          }
        }
        return out;
      };
      const got = laid(painted);
      const want = laid(Uint8Array.from(atob(expected), (c) => c.charCodeAt(0)));
      const channel = (data: Float64Array, at: number, c: number) => data[at + c]!;
      const edge = new Uint8Array(width * height);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]] as const) {
            const [u, v] = [x + dx, y + dy];
            if (u >= width || v < 0 || v >= height) continue;
            const one = (y * width + x) * 4;
            const two = (v * width + u) * 4;
            if ([0, 1, 2, 3].every((c) => Math.abs(channel(want, one, c) - channel(want, two, c)) <= 12)) continue;
            for (const [px, py] of [[x, y], [u, v]] as const) {
              for (let j = Math.max(0, py - 2); j <= Math.min(height - 1, py + 2); j += 1) {
                for (let i = Math.max(0, px - 2); i <= Math.min(width - 1, px + 2); i += 1) edge[j * width + i] = 1;
              }
            }
          }
        }
      }
      let inside = 0;
      let far = 0;
      for (let pixel = 0; pixel < width * height; pixel += 1) {
        let off = 0;
        for (let c = 0; c < 4; c += 1) off = Math.max(off, Math.abs(channel(want, pixel * 4, c) - channel(got, pixel * 4, c)));
        if (off > 32) far += 1;
        if (!edge[pixel]) inside = Math.max(inside, off);
      }
      return { inside: Math.round(inside * 10) / 10, far: Math.round((far / (width * height)) * 100_000) / 1000, drawn: canvas.toDataURL() };
    },
    [svg, Buffer.from(rgba).toString("base64"), width, height, factor] as const,
  );
}
