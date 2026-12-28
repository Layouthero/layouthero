// V5-F14: writing JPG, WebP and AVIF. PNG is written by tiles.ts. Every encoder is WebAssembly that is loaded
// when a file of its format is written: the app fetches it from its own address, the command line reads it from a
// file. The same files run in both, so the same picture gives the same bytes. This module is not part of the
// package index, so that the code around the encoders is loaded only with them.
import webpFactory from "@jsquash/webp/codec/enc/webp_enc.js";
import { defaultOptions } from "@jsquash/webp/meta.js";
import { PICTURE_FORMAT_NAMES, type PictureFormat } from "@layouthero/core";
import { srgbProfile } from "./iccProfile";

export type EncoderName = Exclude<PictureFormat, "png" | "svg" | "pdf">;
/** The WebAssembly of an encoder. */
export type LoadEncoder = (name: EncoderName) => Promise<BufferSource>;

export interface PicturePixels {
  /** `width * height * 4` bytes, not premultiplied. */
  rgba: Uint8Array;
  width: number;
  height: number;
}

export interface EncoderSettings {
  format: EncoderName;
  quality: number;
  /** WebP only. */
  lossless: boolean;
}

export type PictureEncoder = (pixels: PicturePixels, settings: EncoderSettings) => Promise<Uint8Array>;

/** How much work lossless WebP puts into a smaller file. */
const LOSSLESS_EFFORT = 75;

const refused = (format: EncoderName) => new Error(`The ${PICTURE_FORMAT_NAMES[format]} encoder could not write this picture.`);

/**
 * Stand-ins for what the AVIF encoder's libraries declare for a JavaScript host and never call. A call would mean
 * the module does something nobody looked at, so it throws. Any other import is refused.
 */
export function stubImports(module: WebAssembly.Module): Record<string, Record<string, WebAssembly.ImportValue>> {
  const imports: Record<string, Record<string, WebAssembly.ImportValue>> = {};
  for (const { module: from, name } of WebAssembly.Module.imports(module)) {
    if (!from.startsWith("__wbindgen")) throw new Error(`The encoder asks for ${from}.${name}, which it must not.`);
    (imports[from] ??= {})[name] = () => {
      throw new Error(`The encoder called ${name}, which it must not.`);
    };
  }
  return imports;
}

interface RustEncoder {
  memory: WebAssembly.Memory;
  lh_alloc: (length: number) => number;
  lh_encode: (at: number, width: number, height: number, quality: number) => bigint;
}

/** One module per picture: its memory, which only grows, goes with it. */
async function withRust(format: EncoderName, wasm: BufferSource, { rgba, width, height }: PicturePixels, quality: number): Promise<Uint8Array> {
  const module = await WebAssembly.compile(wasm);
  const { exports } = await WebAssembly.instantiate(module, stubImports(module));
  const { memory, lh_alloc, lh_encode } = exports as unknown as RustEncoder;
  const at = lh_alloc(rgba.length) >>> 0;
  new Uint8Array(memory.buffer, at, rgba.length).set(rgba);
  const written = BigInt.asUintN(64, lh_encode(at, width, height, quality));
  if (written === 0n) throw refused(format);
  return new Uint8Array(memory.buffer, Number(written >> 32n), Number(written & 0xffffffffn)).slice();
}

async function withLibwebp(wasm: BufferSource, { rgba, width, height }: PicturePixels, { quality, lossless }: EncoderSettings): Promise<Uint8Array> {
  const module = await WebAssembly.compile(wasm);
  let failed: (cause: unknown) => void = () => {};
  const failure = new Promise<never>((_resolve, reject) => {
    failed = reject;
  });
  const encoder = await Promise.race([
    failure,
    webpFactory({
      noInitialRun: true,
      instantiateWasm: (imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void) => {
        void WebAssembly.instantiate(module, imports).then(done, failed);
        return {};
      },
    }),
  ]);
  const file = encoder.encode(rgba, width, height, {
    ...defaultOptions,
    quality: lossless ? LOSSLESS_EFFORT : quality,
    lossless: lossless ? 1 : 0,
  });
  if (!file) throw refused("webp");
  return file.slice();
}

/** JPG: the profile goes into an APP2 segment after the JFIF header. */
function jpgWithProfile(jpg: Uint8Array): Uint8Array {
  const profile = srgbProfile();
  const header = [0xff, 0xe2, 0, 0, ...Array.from("ICC_PROFILE\0", (letter) => letter.charCodeAt(0)), 1, 1];
  const segment = new Uint8Array(header.length + profile.length);
  segment.set(header);
  segment.set(profile, header.length);
  new DataView(segment.buffer).setUint16(2, segment.length - 2);
  // After the start marker, and after APP0 when it is there.
  const at = jpg[2] === 0xff && jpg[3] === 0xe0 ? 4 + ((jpg[4]! << 8) | jpg[5]!) : 2;
  return joined([jpg.subarray(0, at), segment, jpg.subarray(at)]);
}

const joined = (parts: readonly Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

function riffChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + data.length + (data.length & 1));
  for (let index = 0; index < 4; index += 1) out[index] = type.charCodeAt(index);
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

const HAS_PROFILE = 0x20;
const HAS_ALPHA = 0x10;

/**
 * WebP: a profile needs the extended form of the file, with a VP8X header first and the profile right after it.
 * libwebp writes that header itself only for a lossy picture with transparency.
 */
function webpWithProfile(webp: Uint8Array, width: number, height: number): Uint8Array {
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  const head = new Uint8Array(10);
  const rest: Uint8Array[] = [];
  for (let at = 12; at < webp.length; ) {
    const type = String.fromCharCode(...webp.subarray(at, at + 4));
    const length = view.getUint32(at + 4, true);
    const whole = webp.subarray(at, at + 8 + length + (length & 1));
    if (type === "VP8X") head.set(whole.subarray(8, 18));
    else rest.push(whole);
    // A lossless picture says in its header whether it uses transparency.
    if (type === "VP8L" && (view.getUint32(at + 9, true) >>> 28) & 1) head[0]! |= HAS_ALPHA;
    at += whole.length;
  }
  head[0]! |= HAS_PROFILE;
  new DataView(head.buffer).setUint32(4, width - 1, true);
  head[7] = (height - 1) & 0xff;
  head[8] = ((height - 1) >> 8) & 0xff;
  head[9] = (height - 1) >> 16;
  const body = joined([riffChunk("VP8X", head), riffChunk("ICCP", srgbProfile()), ...rest]);
  const out = joined([webp.subarray(0, 12), body]);
  new DataView(out.buffer).setUint32(4, out.length - 8, true);
  return out;
}

/** Writes JPG, WebP and AVIF with the encoders `load` gives. */
export function pictureEncoder(load: LoadEncoder): PictureEncoder {
  return async (pixels, settings) => {
    const wasm = await load(settings.format);
    if (settings.format === "webp") return webpWithProfile(await withLibwebp(wasm, pixels, settings), pixels.width, pixels.height);
    const file = await withRust(settings.format, wasm, pixels, settings.quality);
    return settings.format === "jpg" ? jpgWithProfile(file) : file;
  };
}
