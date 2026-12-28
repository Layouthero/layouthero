import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { photoMarks, withoutPhotoData } from "./photoBytes";

const load = (name: string): Uint8Array => {
  const cases = JSON.parse(readFileSync(new URL("../../core/src/__fixtures__/gif-cases.json", import.meta.url), "utf8")) as { name: string; bytes: string }[];
  return Uint8Array.from(Buffer.from(cases.find((c) => c.name === name)!.bytes, "base64"));
};

/** Insert a comment block and an XMP application block before the first frame. */
function withMetadata(bytes: Uint8Array): Uint8Array {
  const packed = bytes[10]!;
  const gct = packed & 0x80 ? 3 * 2 ** ((packed & 0x07) + 1) : 0;
  const head = bytes.subarray(0, 13 + gct);
  const tail = bytes.subarray(13 + gct);
  const comment = new Uint8Array([0x21, 0xfe, 6, ...new TextEncoder().encode("SECRET"), 0]);
  const xmp = new Uint8Array([0x21, 0xff, 11, ...new TextEncoder().encode("XML:XMPdata"), 3, ...new TextEncoder().encode("GPS"), 0]);
  return new Uint8Array([...head, ...comment, ...xmp, ...tail]);
}

describe("a GIF's private data", () => {
  it("loses its comment and application blocks, frames byte for byte", () => {
    const marked = withMetadata(load("still"));
    const clean = withoutPhotoData(marked)!;
    expect(clean).toEqual(load("still"));
    expect(new TextDecoder().decode(clean)).not.toContain("SECRET");
    expect(new TextDecoder().decode(clean)).not.toContain("GPS");
  });

  it("keeps the loop block", () => {
    expect(withoutPhotoData(load("loop-three"))).toEqual(load("loop-three"));
  });

  it("says extra data where a comment or application block holds some", () => {
    expect(photoMarks(withMetadata(load("still")))).toEqual({ place: false, camera: false, extra: true });
    expect(photoMarks(load("still"))).toEqual({ place: false, camera: false, extra: false });
  });

  it("cleans a GIF that ends without its trailer, and closes it", () => {
    expect(withoutPhotoData(withMetadata(load("still")).subarray(0, -1))).toEqual(load("still"));
  });

  it("drops what hides behind the count in the loop block", () => {
    const bytes = load("loop-three");
    const after = Buffer.from(bytes).indexOf(Buffer.from([3, 1, 3, 0, 0])) + 4;
    const marked = new Uint8Array([...bytes.subarray(0, after), 6, ...new TextEncoder().encode("SECRET"), ...bytes.subarray(after)]);
    expect(withoutPhotoData(marked)).toEqual(bytes);
  });
});
