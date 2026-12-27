// V5-F14: "Remove photo data" on the copy of a stored picture that is handed over: what the file says of a place or a
// camera, and the copy without it. The pixels, the colour profile and the turn of the picture stay.
import { describe, expect, it } from "vitest";
import { photoMarks, withoutPhotoData } from "./photoBytes";

const ascii = (value: string): number[] => [...value].map((char) => char.charCodeAt(0));
const segment = (marker: number, body: number[]): number[] => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
/** One entry of a TIFF directory, big-endian: a short or a long value. */
const entry = (tag: number, type: 3 | 4, value: number): number[] => [tag >> 8, tag & 255, 0, type, 0, 0, 0, 1, ...(type === 3 ? [value >> 8, value & 255, 0, 0] : [0, 0, value >> 8, value & 255])];
const tiff = (...entries: number[][]): number[] => [...ascii("MM"), 0, 42, 0, 0, 0, 8, 0, entries.length, ...entries.flat(), 0, 0, 0, 0];
const exif = (...entries: number[][]): number[] => segment(0xe1, [...ascii("Exif\0\0"), ...tiff(...entries), ...ascii("PLACE")]);
const turned = (turn: number) => entry(0x0112, 3, turn);
const gps = entry(0x8825, 4, 200);
const make = entry(0x010f, 2 as 3, 0);
const scan = [...segment(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0xff, 0x00, 0x34, 0x56];
const jpeg = (...parts: number[][]): Uint8Array => new Uint8Array([0xff, 0xd8, ...parts.flat(), ...scan, 0xff, 0xd9]);
const chunk = (kind: string, body: number[]): number[] => [0, 0, body.length >> 8, body.length & 255, ...ascii(kind), ...body, 1, 2, 3, 4];
const png = (...parts: number[][]): Uint8Array => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...chunk("IHDR", Array(13).fill(0)), ...parts.flat(), ...chunk("IDAT", [7, 8]), ...chunk("IEND", [])]);
const profile = segment(0xe2, [...ascii("ICC_PROFILE\0"), 1, 1, 9, 9]);
const none = { place: false, camera: false, extra: false };

describe("what a stored picture says beside its pixels", () => {
  it("says a place where EXIF or XMP holds one, and camera data where EXIF holds other things", () => {
    expect(photoMarks(jpeg(exif(turned(1), gps)))).toEqual({ ...none, place: true });
    expect(photoMarks(jpeg(exif(turned(1), make)))).toEqual({ ...none, camera: true });
    expect(photoMarks(jpeg(segment(0xe1, ascii("http://ns.adobe.com/xap/1.0/\0<x exif:GPSLatitude='1'/>"))))).toEqual({ ...none, place: true });
    expect(photoMarks(png(chunk("eXIf", tiff(gps))))).toEqual({ ...none, place: true });
    expect(photoMarks(png(chunk("tEXt", ascii("Software\0something"))))).toEqual({ ...none, extra: true });
    expect(photoMarks(jpeg(segment(0xfe, ascii("a comment"))))).toEqual({ ...none, extra: true });
    // A second picture after the end, with a place of its own.
    expect(photoMarks(new Uint8Array([...jpeg(profile), ...jpeg(exif(gps))]))).toEqual({ place: true, camera: false, extra: true });
  });

  it("says nothing of a clean picture, of one that only says how it is turned, and of a file it cannot read", () => {
    expect(photoMarks(jpeg(profile))).toEqual(none);
    expect(photoMarks(jpeg(segment(0xe1, [...ascii("Exif\0\0"), ...tiff(turned(6))])))).toEqual(none);
    expect(photoMarks(png())).toEqual(none);
    expect(photoMarks(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});

describe("the copy without photo data", () => {
  it("keeps the pixels and the colour profile and drops the rest", () => {
    expect(withoutPhotoData(jpeg(exif(turned(1), gps), profile, segment(0xfe, ascii("PLACE"))))).toEqual(jpeg(profile));
    expect(withoutPhotoData(png(chunk("eXIf", tiff(gps)), chunk("tEXt", ascii("a\0PLACE"))))).toEqual(png());
  });

  it("keeps the turn of a picture that lies on its side, and nothing else of its EXIF", () => {
    const only = segment(0xe1, [...ascii("Exif\0\0"), ...tiff(turned(6))]);
    const copy = withoutPhotoData(jpeg(exif(turned(6), gps), profile))!;
    expect(copy).toEqual(jpeg(only, profile));
    expect(withoutPhotoData(copy)).toEqual(copy);
    expect(photoMarks(copy)).toEqual(none);
    const turnedPng = withoutPhotoData(png(chunk("eXIf", [...tiff(turned(3), gps), ...ascii("PLACE")])))!;
    expect(new TextDecoder("latin1").decode(turnedPng)).not.toContain("PLACE");
    expect(photoMarks(turnedPng)).toEqual(none);
    expect(turnedPng.length).toBe(png(chunk("eXIf", tiff(turned(3)))).length);
  });

  it("keeps the frames of a moving PNG", () => {
    const moving = png(chunk("acTL", [0, 0, 0, 2, 0, 0, 0, 0]), chunk("fcTL", [1]), chunk("fdAT", [2]), chunk("tEXt", ascii("a\0PLACE")));
    expect(withoutPhotoData(moving)).toEqual(png(chunk("acTL", [0, 0, 0, 2, 0, 0, 0, 0]), chunk("fcTL", [1]), chunk("fdAT", [2])));
  });

  it("gives nothing for a file it cannot read to its end, so that nothing is handed over unchecked", () => {
    const whole = jpeg(exif(gps));
    expect(withoutPhotoData(whole.subarray(0, whole.length - 2))).toBeNull();
    expect(withoutPhotoData(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});
