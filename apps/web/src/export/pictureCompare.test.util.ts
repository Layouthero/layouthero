// V5-F14: how far one drawing of a picture is from the engine's own. The same rules for an SVG a browser draws and a
// PDF that PDFKit draws. Inside areas are 2 px away from every edge of the engine's picture.

export interface Compared {
  /** The largest difference of one channel away from edges. */
  inside: number;
  /** The part of all pixels that are off by more than 32, in percent. */
  far: number;
}

/** Both as they would be laid over something: colors weighted by how much they cover, and made `factor` times smaller. */
function laid(data: Uint8Array, width: number, height: number, factor: number, premultiplied: boolean): Float64Array {
  const out = new Float64Array(width * height * 4);
  for (let y = 0; y < height * factor; y += 1) {
    for (let x = 0; x < width * factor; x += 1) {
      const from = (y * width * factor + x) * 4;
      const to = (Math.floor(y / factor) * width + Math.floor(x / factor)) * 4;
      const cover = premultiplied ? 1 : data[from + 3]! / 255;
      for (let c = 0; c < 4; c += 1) out[to + c]! += (c === 3 ? data[from + 3]! : data[from + c]! * cover) / (factor * factor);
    }
  }
  return out;
}

/**
 * `want` is the engine's picture, `factor` times `width` x `height`; `got` the other drawing at the same size, with
 * colors already weighted when `premultiplied`. With a `factor`, both are made smaller by the mean of `factor` x
 * `factor` pixels: what a shape covers of a pixel is then counted the same way for both, not by how either smooths.
 */
export function compared(want: Uint8Array, got: Uint8Array, width: number, height: number, factor = 1, premultiplied = false): Compared {
  const a = laid(want, width, height, factor, false);
  const b = laid(got, width, height, factor, premultiplied);
  const edge = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]] as const) {
        const u = x + dx;
        const v = y + dy;
        if (u >= width || v < 0 || v >= height) continue;
        const one = (y * width + x) * 4;
        const two = (v * width + u) * 4;
        if (Math.abs(a[one]! - a[two]!) <= 12 && Math.abs(a[one + 1]! - a[two + 1]!) <= 12 && Math.abs(a[one + 2]! - a[two + 2]!) <= 12 && Math.abs(a[one + 3]! - a[two + 3]!) <= 12) continue;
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
    const at = pixel * 4;
    const off = Math.max(Math.abs(a[at]! - b[at]!), Math.abs(a[at + 1]! - b[at + 1]!), Math.abs(a[at + 2]! - b[at + 2]!), Math.abs(a[at + 3]! - b[at + 3]!));
    if (off > 32) far += 1;
    if (!edge[pixel] && off > inside) inside = off;
  }
  return { inside: Math.round(inside * 10) / 10, far: Math.round((far / (width * height)) * 100_000) / 1000 };
}
