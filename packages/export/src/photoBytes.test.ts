// V5-F14: what of a stored photo goes into an SVG.
import { describe, expect, it } from "vitest";
import { storedImage } from "./svg";

const ascii = (value: string): number[] => [...value].map((char) => char.charCodeAt(0));
/** A JPEG segment of `marker` with `body`. */
const segment = (marker: number, body: number[]): number[] => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
/** A TIFF header whose one entry is the turn, and a word that stands for the place a photo was taken. */
const tiff = (turn: number): number[] => [...ascii("MM"), 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0, ...ascii("PLACE")];
const exif = (turn: number): number[] => segment(0xe1, [...ascii("Exif\0\0"), ...tiff(turn)]);
const scan = [...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56];
const jpeg = (...parts: number[][]): Uint8Array => new Uint8Array([0xff, 0xd8, ...parts.flat(), ...scan, 0xff, 0xd9]);

const chunk = (kind: string, body: number[]): number[] => [0, 0, body.length >> 8, body.length & 255, ...ascii(kind), ...body, 1, 2, 3, 4];
const png = (...parts: number[][]): Uint8Array => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...chunk("IHDR", Array(13).fill(0)), ...parts.flat(), ...chunk("IDAT", [7, 8]), ...chunk("IEND", [])]);

describe("a stored photo in an SVG", () => {
  it("is left to the engine when it says it lies on its side", () => {
    expect(storedImage(jpeg(exif(1)))).not.toBeNull();
    for (const turn of [3, 6, 8]) {
      expect(storedImage(jpeg(exif(turn)))).toBeNull();
      expect(storedImage(png(chunk("eXIf", tiff(turn))))).toBeNull();
    }
  });

  it("is left to the engine when it cannot be read to its end", () => {
    const whole = jpeg(exif(1));
    expect(storedImage(whole.subarray(0, whole.length - 2))).toBeNull();
    expect(storedImage(png().subarray(0, png().length - 12))).toBeNull();
    expect(storedImage(png(chunk("acTL", [0, 0, 0, 2, 0, 0, 0, 0])))).toBeNull();
  });

  it("keeps the pixels and the colour profile of a JPEG, and nothing that was written beside them", () => {
    const jfif = segment(0xe0, [...ascii("JFIF\0"), 1, 2, 0, 0, 72, 0, 72, 0, 0]);
    const profile = segment(0xe2, [...ascii("ICC_PROFILE\0"), 1, 1, 9, 9]);
    const adobe = segment(0xee, [...ascii("Adobe"), 0, 100, 0, 0, 0, 0, 1]);
    const table = segment(0xdb, [0, ...Array(64).fill(1)]);
    const private_ = [
      exif(1),
      segment(0xe1, ascii("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>PLACE</x:xmpmeta>")),
      segment(0xed, ascii("Photoshop 3.0\0" + "8BIM PLACE")),
      segment(0xfe, ascii("taken at PLACE")),
      segment(0xe2, ascii("MPF\0 a second picture")),
      segment(0xeb, ascii("content credentials, PLACE")),
      segment(0xe0, ascii("JFXX\0 a thumbnail")),
    ];
    // A second picture and a film may follow the end.
    const source = new Uint8Array([...jpeg(jfif, ...private_, profile, adobe, table), ...ascii("trailing PLACE")]);
    expect(storedImage(source)!.bytes).toEqual(jpeg(jfif, profile, adobe, table));
    const clean = jpeg(jfif, table);
    expect(storedImage(clean)!.bytes).toBe(clean);
  });

  it("keeps the chunks a PNG is drawn with, and no text, EXIF or date", () => {
    const profile = chunk("iCCP", [...ascii("p\0\0"), 5]);
    const source = png(chunk("eXIf", tiff(1)), profile, chunk("tEXt", ascii("Comment\0PLACE")), chunk("zTXt", ascii("a\0\0b")), chunk("iTXt", ascii("XML:com.adobe.xmp\0PLACE")), chunk("tIME", [7, 234, 1, 2, 3, 4, 5]), chunk("caBX", ascii("PLACE")));
    expect(storedImage(new Uint8Array([...source, ...ascii("PLACE")]))!.bytes).toEqual(png(profile));
    const clean = png(profile);
    expect(storedImage(clean)!.bytes).toBe(clean);
  });
});
