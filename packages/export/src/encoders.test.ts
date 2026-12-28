/**
 * V5-F14: the JPG, WebP and AVIF encoders, as the app and the command line load them. Their pixels are compared
 * with the engine picture in the browser (apps/web), where there are decoders.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { pictureEncoder, stubImports, type EncoderName } from "./encoders";
import { srgbProfile } from "./iccProfile";

const built = join(fileURLToPath(import.meta.url), "../../../../target/wasm32-unknown-unknown/encoders");
const webpFile = createRequire(import.meta.url).resolve("@jsquash/webp/codec/enc/webp_enc.wasm");
const file = (name: EncoderName) => (name === "webp" ? webpFile : join(built, `lh_encode_${name}.wasm`));
// CI builds the encoders: fail there, never skip.
const describeBuilt = (existsSync(file("jpg")) && existsSync(file("avif"))) || process.env.CI ? describe : describe.skip;
const encode = pictureEncoder(async (name) => new Uint8Array(readFileSync(file(name))));

const text = (bytes: Uint8Array) => Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
/** 16 x 8 pixels of red; with `holes`, the left half is see-through. */
const pixels = (holes = false) => {
  const rgba = new Uint8Array(16 * 8 * 4);
  for (let at = 0; at < rgba.length; at += 4) rgba.set(holes && (at / 4) % 16 < 8 ? [0, 0, 0, 0] : [200, 20, 30, 255], at);
  return { rgba, width: 16, height: 8 };
};
const chunks = (webp: Uint8Array) => {
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  const found: { type: string; data: Uint8Array }[] = [];
  for (let at = 12; at < webp.length; ) {
    const length = view.getUint32(at + 4, true);
    found.push({ type: text(webp.subarray(at, at + 4)), data: webp.subarray(at + 8, at + 8 + length) });
    at += 8 + length + (length & 1);
  }
  expect(view.getUint32(4, true)).toBe(webp.length - 8);
  return found;
};

describe("V5-F14 the libwebp that ships", () => {
  it("is the file that was reviewed", () => {
    expect(createHash("sha256").update(readFileSync(webpFile)).digest("hex")).toBe("b6085bb6702f144e9dc6016d58d230b34a84976bf0d080b7390b4b4b137d6ab7");
  });
});

describe("V5-F14 the stand-ins for imports an encoder does not use", () => {
  it("throw when called, and nothing else is stood in for", () => {
    // (module (import "__wbindgen_x" "__wbindgen_y" (func)))
    const wasm = (moduleName: string) => {
      const bytes = (value: string) => Array.from(value, (letter) => letter.charCodeAt(0));
      const name = bytes(moduleName);
      const field = bytes("__wbindgen_y");
      const entry = [name.length, ...name, field.length, ...field, 0, 0];
      return new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 0x60, 0, 0, 2, entry.length + 1, 1, ...entry]));
    };
    const imports = stubImports(wasm("__wbindgen_placeholder__"));
    expect(() => (imports["__wbindgen_placeholder__"]!["__wbindgen_y"] as () => void)()).toThrow("__wbindgen_y");
    expect(() => stubImports(wasm("env"))).toThrow("env");
  });
});

describeBuilt("V5-F14 encoders", () => {
  const write = (format: EncoderName, more: { quality?: number; lossless?: boolean; holes?: boolean } = {}) =>
    encode(pixels(more.holes), { format, quality: more.quality ?? 90, lossless: more.lossless ?? false });

  it("a JPG says that its colors are sRGB", async () => {
    const jpg = await write("jpg");
    expect([...jpg.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect([...jpg.subarray(-2)]).toEqual([0xff, 0xd9]);
    expect(text(jpg)).toContain("ICC_PROFILE\0\x01\x01");
    expect(text(jpg)).toContain(text(srgbProfile()));
  });

  it("a WebP says that its colors are sRGB and whether it has transparency", async () => {
    for (const lossless of [false, true]) {
      for (const holes of [false, true]) {
        const webp = await write("webp", { lossless, holes });
        expect(text(webp.subarray(0, 4)) + text(webp.subarray(8, 12))).toBe("RIFFWEBP");
        const found = chunks(webp);
        expect(found.map((chunk) => chunk.type).slice(0, 2)).toEqual(["VP8X", "ICCP"]);
        const [head, profile] = found;
        expect([head!.data[0]! & 0x20, head!.data[0]! & 0x10]).toEqual([0x20, holes ? 0x10 : 0]);
        // Width and height less one, 24 bits each.
        expect([...head!.data.subarray(4, 10)]).toEqual([15, 0, 0, 7, 0, 0]);
        expect([...profile!.data]).toEqual([...srgbProfile()]);
        expect(found.at(-1)!.type).toBe(lossless ? "VP8L" : "VP8 ");
      }
    }
  });

  it("an AVIF is an AVIF, and keeps transparency", async () => {
    const avif = await write("avif", { holes: true });
    expect(text(avif.subarray(4, 12))).toBe("ftypavif");
    expect(text(avif)).toContain("auxiliary:alpha");
  });

  it("the quality changes the file, and the same input gives the same bytes", async () => {
    const rgba = Uint8Array.from({ length: 64 * 64 * 4 }, (_, at) => (at % 4 === 3 ? 255 : (at * 7919) % 251));
    for (const format of ["jpg", "webp", "avif"] as const) {
      const at = (quality: number) => encode({ rgba, width: 64, height: 64 }, { format, quality, lossless: false });
      const [low, high, again] = [await at(20), await at(95), await at(20)];
      expect(low.length, format).toBeLessThan(high.length);
      expect([...again], format).toEqual([...low]);
    }
  });
});
