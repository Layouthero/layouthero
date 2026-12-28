// The pixels of a PNG the renderer wrote (8-bit RGB or RGBA, not interlaced), for a PDF, which cannot hold
// an RGBA PNG as it is: the colors and the alpha stand apart there.

export interface PngPixels {
  width: number;
  height: number;
  rgb: Uint8Array;
  /** Null when every pixel is opaque. */
  alpha: Uint8Array | null;
}

async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const source = new Response(new Uint8Array(bytes)).body;
  if (!source) throw new Error("Could not stream the image data.");
  return new Uint8Array(await new Response(source.pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
}

export async function pngPixels(png: Uint8Array): Promise<PngPixels> {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (png.byteLength < 8 || sig.some((value, i) => png[i] !== value)) throw new Error("Not a PNG image.");
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Uint8Array[] = [];
  while (offset + 8 <= png.length) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(png[offset + 4]!, png[offset + 5]!, png[offset + 6]!, png[offset + 7]!);
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = view.getUint32(offset + 8, false);
      height = view.getUint32(offset + 12, false);
      const depth = data[8];
      const colorType = data[9];
      const interlace = data[12];
      if (depth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) {
        throw new Error("Only non-interlaced 8-bit RGB/RGBA PNG images can be placed in the PDF.");
      }
      channels = colorType === 6 ? 4 : 3;
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    offset += 12 + length;
  }
  if (width < 1 || height < 1 || channels === 0 || idat.length === 0) throw new Error("Incomplete PNG image.");
  const joined = new Uint8Array(idat.reduce((sum, chunk) => sum + chunk.byteLength, 0));
  let at = 0;
  for (const chunk of idat) {
    joined.set(chunk, at);
    at += chunk.byteLength;
  }
  const inflated = await inflate(joined);
  const stride = width * channels;
  if (inflated.byteLength < height * (stride + 1)) throw new Error("Truncated PNG pixel data.");
  const pixels = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = inflated[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    const row = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? pixels[row + x - channels]! : 0;
      const up = y > 0 ? pixels[row - stride + x]! : 0;
      const upLeft = y > 0 && x >= channels ? pixels[row - stride + x - channels]! : 0;
      let value = inflated[src + x]!;
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      } else if (filter !== 0) throw new Error("Unknown PNG filter.");
      pixels[row + x] = value & 0xff;
    }
  }
  const count = width * height;
  const rgb = new Uint8Array(count * 3);
  let alpha: Uint8Array | null = null;
  if (channels === 3) rgb.set(pixels);
  else {
    const a = new Uint8Array(count);
    let opaque = true;
    for (let i = 0; i < count; i += 1) {
      rgb[i * 3] = pixels[i * 4]!;
      rgb[i * 3 + 1] = pixels[i * 4 + 1]!;
      rgb[i * 3 + 2] = pixels[i * 4 + 2]!;
      a[i] = pixels[i * 4 + 3]!;
      if (a[i] !== 255) opaque = false;
    }
    if (!opaque) alpha = a;
  }
  return { width, height, rgb, alpha };
}
