// A picture larger than one engine surface (4096 px per side) is drawn in tiles and written to one PNG
// row by row. Only one band of tiles is held as raw pixels, so the memory does not grow with the height.
import { documentInUse, PICTURE_LIMITS, type Document, type PictureResampling } from "@layouthero/core";
import type { RenderRegion, RustRenderer } from "@layouthero/renderer";
import { crc32 } from "./crc32";

/** Longest side of one engine surface. */
const MAX_RENDER_SURFACE = 4096;

/** Longest side of one tile. Smaller than the engine surface: a tile's raw pixels stay at 16 MB. */
export const TILE_SIDE = 2048;
/** One PNG: larger pictures cannot be opened by common programs, or would need too much memory. */
export const MAX_PICTURE_SIDE = PICTURE_LIMITS.png.side;
export const MAX_PICTURE_PIXELS = PICTURE_LIMITS.png.pixels;

export const pictureFits = (width: number, height: number): boolean =>
  width <= MAX_PICTURE_SIDE && height <= MAX_PICTURE_SIDE && width * height <= MAX_PICTURE_PIXELS;

/** The side of the layout viewport for a picture side: one surface at most. */
export const layoutSide = (side: number) => Math.min(side, MAX_RENDER_SURFACE);

/**
 * The layout viewport is one surface at most. Only a root that fills the viewport depends on it, so
 * such a root gets the size it would have in a viewport of the whole picture.
 */
export function withoutViewportFill(document: Document, width: number, height: number): Document {
  const pages = document.manifest.pages.map((page) => ({
    ...page,
    nodes: page.nodes.map((node) => {
      if (node.parent_id || !node.size_mode.includes("fill")) return node;
      const fill = (axis: 0 | 1, size: number) => Math.max(node.min[axis], Math.min(size, Math.max(node.max[axis], node.min[axis])));
      const [across, down] = node.size_mode;
      return {
        ...node,
        size_mode: [across === "fill" ? "fixed" : across, down === "fill" ? "fixed" : down] as typeof node.size_mode,
        geometry: {
          ...node.geometry,
          ...(across === "fill" ? { width: fill(0, width) } : {}),
          ...(down === "fill" ? { height: fill(1, height) } : {}),
        },
      };
    }),
  }));
  return { ...document, manifest: { ...document.manifest, pages } };
}

/**
 * A blur mixes in pixels from around it, so a tile is drawn with that much of its surroundings, or its edge
 * would show. Blurs can lie on top of each other: their radii add up, the further blurs of a layer too.
 */
function blurReach(value: unknown): number {
  if (typeof value !== "object" || value === null) return 0;
  let reach = 0;
  for (const [key, item] of Object.entries(value)) {
    if (key === "blur") reach += widest(item);
    else if (key === "more_blur" && Array.isArray(item)) reach += item.reduce<number>((sum, blur) => sum + widest(blur), 0);
    else reach += blurReach(item);
  }
  return reach;
}

/** The largest radius of one blur: a progressive one changes from `start` to `radius`. A shadow's `blur` is a number: none. */
function widest(value: unknown): number {
  const { radius, progressive } = (value ?? {}) as { radius?: unknown; progressive?: { start?: unknown } };
  if (typeof radius !== "number") return 0;
  return Math.floor(typeof progressive?.start === "number" ? Math.max(radius, progressive.start) : radius);
}

/** Boxes and diagnostics of the scene, in document pixels, without drawing it. */
export function layoutOnly(renderer: RustRenderer, document: Document, width: number, height: number) {
  const { nodes, diagnostics } = renderer.projectFrame!(document, layoutSide(width), layoutSide(height), {
    profile: "shapes",
    raster: false,
    region: { x: 0, y: 0, width: 1, height: 1 },
  });
  return { nodes, diagnostics };
}

function chunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** `bands` gives whole rows of RGBA, top to bottom. Every row uses the PNG filter "Up". */
export async function encodePng(width: number, height: number, bands: AsyncIterable<Uint8Array> | Iterable<Uint8Array>): Promise<Uint8Array> {
  const head = new Uint8Array(13);
  const view = new DataView(head.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  head.set([8, 6], 8); // 8 bits, RGBA
  const parts: Uint8Array<ArrayBuffer>[] = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head)];

  const stream = new CompressionStream("deflate");
  const reading = (async () => {
    const reader = stream.readable.getReader();
    for (let next = await reader.read(); !next.done; next = await reader.read()) parts.push(chunk("IDAT", next.value));
  })();
  const writer = stream.writable.getWriter();
  const writing = (async () => {
    const stride = width * 4;
    let above = new Uint8Array(stride);
    for await (const band of bands) {
      const rows = band.byteLength / stride;
      const filtered = new Uint8Array(rows * (stride + 1));
      for (let row = 0; row < rows; row += 1) {
        const from = row * stride;
        const to = row * (stride + 1) + 1;
        filtered[to - 1] = 2;
        for (let i = 0; i < stride; i += 1) filtered[to + i] = band[from + i]! - (row === 0 ? above[i]! : band[from - stride + i]!);
      }
      above = band.slice((rows - 1) * stride);
      await writer.write(filtered);
    }
    await writer.close();
  })().catch(async (cause: unknown) => {
    await writer.abort(cause).catch(() => undefined);
    throw cause;
  });
  await Promise.all([writing, reading]);

  parts.push(chunk("IEND", new Uint8Array()));
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

/**
 * Draw `region` of the document. `width` x `height` is the layout viewport of the whole picture.
 * With `scale` the region counts raster pixels, that many per pixel of the document.
 */
export interface TiledInput {
  renderer: RustRenderer;
  document: Document;
  width: number;
  height: number;
  region: RenderRegion;
  scale?: number;
  tileSide?: number;
  signal?: AbortSignal;
  resampling?: PictureResampling;
  /** A blur at an edge of the region takes in what lies past it, as when the region is cut out of the page. */
  surroundings?: boolean;
}

/** A part of a region, drawn with some of its surroundings. */
export interface Tile {
  /** Where the part lies in the region, and its size. */
  left: number;
  top: number;
  columns: number;
  rows: number;
  /** The pixels of the tile, lent until the next one is asked for. Row `y` of the part starts at pixel `first + y * stride`. */
  rgba: Uint8Array | Uint8ClampedArray;
  first: number;
  stride: number;
}

/**
 * The tiles of `region`, row by row. Each is drawn with what a blur needs of its surroundings, as far as `within`
 * goes: without it, to the edge of the region, or past it with `surroundings`. `width` x `height` is the layout viewport. With `scale` the region counts raster pixels, that many per pixel
 * of the document.
 */
export async function* drawTiles(input: TiledInput, within?: RenderRegion): AsyncGenerator<Tile> {
  const { renderer, region } = input;
  const document = documentInUse(input.document);
  const side = input.tileSide ?? TILE_SIDE;
  const scale = input.scale ?? 1;
  const around = Math.min(Math.ceil(blurReach([document.manifest.pages, document.components]) * scale), (MAX_RENDER_SURFACE - side) / 2);
  const right = region.x + region.width;
  const bottom = region.y + region.height;
  const past = input.surroundings ? around : 0;
  const room = within ?? { x: region.x - past, y: region.y - past, width: region.width + 2 * past, height: region.height + 2 * past };
  for (let top = region.y; top < bottom; top += side) {
    const rows = Math.min(side, bottom - top);
    const y0 = Math.max(room.y, top - around);
    const height = Math.min(room.y + room.height, top + rows + around) - y0;
    for (let left = region.x; left < right; left += side) {
      input.signal?.throwIfAborted();
      const columns = Math.min(side, right - left);
      const x0 = Math.max(room.x, left - around);
      const width = Math.min(room.x + room.width, left + columns + around) - x0;
      const { rgba } = renderer.projectFrame!(document, layoutSide(input.width), layoutSide(input.height), {
        profile: "shapes",
        fullEffects: true,
        ...(input.resampling ? { resampling: input.resampling } : {}),
        region: { x: x0 / scale, y: y0 / scale, width, height, ...(scale === 1 ? {} : { scale }) },
      });
      yield { left: left - region.x, top: top - region.y, columns, rows, rgba, first: (top - y0) * width + left - x0, stride: width };
      // Between tiles the page handles input (Cancel) on the main-thread path.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
}

/** The pixels of `region`, a band of whole rows at a time, top to bottom. */
export async function* drawBands(input: TiledInput): AsyncGenerator<Uint8Array> {
  const { width } = input.region;
  let band: Uint8Array | null = null;
  for await (const tile of drawTiles(input)) {
    band ??= new Uint8Array(width * tile.rows * 4);
    for (let row = 0; row < tile.rows; row += 1) {
      const from = (tile.first + row * tile.stride) * 4;
      band.set(tile.rgba.subarray(from, from + tile.columns * 4), (row * width + tile.left) * 4);
    }
    if (tile.left + tile.columns >= width) {
      yield band;
      band = null;
    }
  }
}

/** The whole `region` as one buffer of RGBA. The caller has checked that its size is within the limits. */
export async function drawRgba(input: TiledInput): Promise<Uint8Array> {
  const rgba = new Uint8Array(input.region.width * input.region.height * 4);
  let at = 0;
  for await (const band of drawBands(input)) {
    rgba.set(band, at);
    at += band.byteLength;
  }
  return rgba;
}

/** Draw `region` of the document as one PNG. */
export function tiledPng(input: TiledInput): Promise<Uint8Array> {
  return encodePng(input.region.width, input.region.height, drawBands(input));
}
