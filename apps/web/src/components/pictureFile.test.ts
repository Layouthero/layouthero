import { describe, expect, it } from "vitest";
import { readImportFile, changes } from "./importFile.ts";
import { insideBox } from "./svgImport.ts";
import { gifStillReason, isAnimated, jpegOrientation, pictureFormatOf, pictureToKeep } from "./pictureFile.ts";

const bytes = (...parts: (string | number[])[]) => new Uint8Array(parts.flatMap((part) => (typeof part === "string" ? [...part].map((sign) => sign.charCodeAt(0)) : part)));

/** The start of a JPEG with the turn the camera wrote, in the byte order of the camera. */
function photo(orientation: number, little = true): Uint8Array {
  const two = (value: number) => (little ? [value & 255, value >> 8] : [value >> 8, value & 255]);
  const four = (value: number) => (little ? [...two(value & 0xffff), ...two(value >>> 16)] : [...two(value >>> 16), ...two(value & 0xffff)]);
  const tiff = bytes(little ? "II" : "MM", two(42), four(8), two(2), [...two(0x010f), ...two(2), ...four(1), ...four(0)], [...two(0x0112), ...two(3), ...four(1), ...two(orientation), 0, 0], four(0));
  const exif = bytes("Exif", [0, 0], [...tiff]);
  return bytes([0xff, 0xd8, 0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 255], [...exif], [0xff, 0xda, 0, 2]);
}
const gif = (frames: number) => bytes("GIF89a", [1, 0, 1, 0, 0, 0, 0], ...Array.from({ length: frames }, () => [0x21, 0xf9, 0x04, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0]), [0x3b]);

describe("a picture from the computer", () => {
  it("is known by its bytes, not by its name", () => {
    expect(pictureFormatOf(bytes([0x89], "PNG", [13, 10, 26, 10]))).toBe("PNG");
    expect(pictureFormatOf(photo(1))).toBe("JPEG");
    expect(pictureFormatOf(bytes("RIFF", [0, 0, 0, 0], "WEBPVP8 "))).toBe("WebP");
    expect(pictureFormatOf(gif(1))).toBe("GIF");
    expect(pictureFormatOf(bytes([0, 0, 0, 28], "ftypavif"))).toBe("AVIF");
    expect(pictureFormatOf(bytes([0, 0, 0, 28], "ftypheic"))).toBe("HEIC");
    expect(pictureFormatOf(bytes("BM", [1, 2, 3, 4, 0, 0, 0, 0]))).toBe("BMP");
    expect(pictureFormatOf(bytes("BMW is a car"))).toBeNull();
    expect(pictureFormatOf(bytes([0, 0, 0, 28], "ftypisom"))).toBeNull();
    expect(pictureFormatOf(new Uint8Array(0))).toBeNull();
  });

  it("tells how the camera was held, in both byte orders, and survives a cut file", () => {
    expect(jpegOrientation(photo(6))).toBe(6);
    expect(jpegOrientation(photo(8, false))).toBe(8);
    expect(jpegOrientation(bytes([0xff, 0xd8, 0xff, 0xdb, 0, 4, 1, 1, 0xff, 0xda, 0, 2]))).toBe(1);
    const whole = photo(6);
    for (let length = 2; length < whole.length; length += 1) expect([1, 6]).toContain(jpegOrientation(whole.slice(0, length)));
  });

  it("knows an animation", () => {
    expect(isAnimated("GIF", gif(1))).toBe(false);
    expect(isAnimated("GIF", gif(3))).toBe(true);
    expect(isAnimated("WebP", bytes("RIFF", [0, 0, 0, 0], "WEBPVP8X", [10, 0, 0, 0, 0x02]))).toBe(true);
    expect(isAnimated("WebP", bytes("RIFF", [0, 0, 0, 0], "WEBPVP8X", [10, 0, 0, 0, 0x10]))).toBe(false);
  });

  it("keeps a moving GIF with its own bytes and names it moving", async () => {
    const data = gif(2);
    const read = await pictureToKeep(data);
    expect(read).toMatchObject({ ok: true, picture: { kind: "gif", from: "GIF", redrawn: false, animated: true, smaller: null } });
    expect(read?.ok && read.picture.data).toBe(data);
    expect(read?.ok && read.picture.gif).toMatchObject({ frames: 2, width: 1, height: 1 });
  });

  it("says why a GIF that is too large or has too many frames does not move", () => {
    expect(gifStillReason(gif(2))).toBeNull();
    expect(gifStillReason(gif(1))).toBeNull();
    expect(gifStillReason(gif(1001))).toBe("too-many-frames");
    const padded = new Uint8Array(gif(2).length + 10 * 1024 * 1024 + 1);
    padded.set(gif(2));
    expect(gifStillReason(padded)).toBe("too-large");
    const tooMany = { data: gif(1001), kind: "png" as const, from: "GIF" as const, redrawn: true, animated: true, smaller: null, still: { reason: "too-many-frames" as const } };
    expect(changes(tooMany).map((entry) => entry.message).join(" ")).toContain("1000");
    const tooLarge = { ...tooMany, still: { reason: "too-large" as const } };
    expect(changes(tooLarge).map((entry) => entry.message).join(" ")).toContain("10");
  });

  it("imports a moving GIF as a GIF, not as its first frame", async () => {
    const read = await readImportFile(new File([gif(2) as BlobPart], "anim.gif"), "en");
    expect(read.kind).toBe("gif");
    expect(read.format).toBe("GIF");
    expect(read.data).toEqual(gif(2));
  });

  it("keeps an upright PNG or JPEG byte for byte", async () => {
    for (const data of [bytes([0x89], "PNG", [13, 10, 26, 10]), photo(1)]) {
      const read = await pictureToKeep(data);
      expect(read).toMatchObject({ ok: true, picture: { redrawn: false, smaller: null } });
      expect(read?.ok && read.picture.data).toBe(data);
    }
  });

  it("says what to do with a picture the browser cannot open, and keeps nothing", async () => {
    // jsdom opens no picture at all, like Chromium with a HEIC photo.
    const read = await readImportFile(new File([bytes([0, 0, 0, 28], "ftypheic", [0, 0, 0, 0]) as BlobPart], "IMG_0042.HEIC"), "pl");
    expect(read.kind).toBe("unknown");
    expect(read.format).toBe("HEIC");
    expect(read.diagnostics).toEqual([{ kind: "error", message: expect.stringContaining("HEIC") }]);
    const other = await readImportFile(new File(["not a picture"], "notes.webp"), "pl");
    expect(other.diagnostics).toEqual([{ kind: "error", message: "Obraz jest nieprawidłowy lub uszkodzony." }]);
  });
});

describe("another picture in the place of the old one", () => {
  const box = { x: 10, y: 20, width: 120, height: 80 };
  it("keeps its own proportions about the same middle", () => {
    expect(insideBox(box, { width: 1600, height: 800 })).toEqual({ x: 10, y: 30, width: 120, height: 60 });
    expect(insideBox(box, { width: 40, height: 80 })).toEqual({ x: 50, y: 20, width: 40, height: 80 });
  });
  it("leaves the box alone when the proportions are the same to a pixel", () => {
    expect(insideBox(box, { width: 1200, height: 801 })).toEqual(box);
  });
});
