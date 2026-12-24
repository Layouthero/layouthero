/**
 * @vitest-environment node
 */
// X.08: the hand-written PDF writer. Verified structurally (header, xref offsets, page boxes) and by
// decoding the embedded image streams back to the source pixels with an independent inflate.
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { makePng } from "./pngEncode.test.util.ts";
import { buildPdf, decodePngPixels, PdfExportError } from "./pdf.ts";

const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");

/** Finds object `id` through the xref table, proving the offsets are right. */
function readObject(pdf: Uint8Array, id: number): { head: string; stream: Uint8Array | null } {
  const text = latin1(pdf);
  const xref = Number(/startxref\n(\d+)\n%%EOF/.exec(text)![1]);
  expect(text.slice(xref, xref + 4)).toBe("xref");
  const entries = text.slice(xref).split("\n").slice(3);
  const offset = Number(entries[id - 1]!.slice(0, 10));
  expect(text.slice(offset, offset + `${id} 0 obj`.length)).toBe(`${id} 0 obj`);
  const end = text.indexOf("endobj", offset);
  const body = text.slice(offset, end);
  const head = body.slice(body.indexOf("\n") + 1, body.includes("\nstream\n") ? body.indexOf("\nstream\n") : undefined);
  const streamStart = body.indexOf("\nstream\n");
  if (streamStart < 0) return { head, stream: null };
  const length = Number(/\/Length (\d+)/.exec(head)![1]);
  const from = offset + streamStart + 8;
  return { head, stream: pdf.subarray(from, from + length) };
}

describe("buildPdf", () => {
  it("writes one page per image with the area's 1x size in points and exact pixels", async () => {
    const a = makePng(7, 5, 4, (x, y) => [x * 30, y * 40, (x + y) * 10, 255 - x * 20]);
    const b = makePng(4, 3, 3, (x, y) => [x * 60, y * 80, 7]);
    const pdf = await buildPdf([
      { png: a.png, widthPx: 7, heightPx: 5 },
      { png: b.png, widthPx: 2, heightPx: 1.5 }, // 2x scale: 4x3 pixels for a 2x1.5 area
    ]);
    const text = latin1(pdf);
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(readObject(pdf, 2).head).toContain("/Count 2");
    const page1 = readObject(pdf, 3).head;
    const page2 = readObject(pdf, 7).head;
    expect(page1).toContain("/MediaBox [0 0 5.25 3.75]");
    expect(page2).toContain("/MediaBox [0 0 1.5 1.125]");

    const imageA = readObject(pdf, 5);
    expect(imageA.head).toContain("/SMask 6 0 R");
    const rgbA = new Uint8Array(inflateSync(imageA.stream!));
    const alphaA = new Uint8Array(inflateSync(readObject(pdf, 6).stream!));
    a.pixels.forEach((p, i) => {
      expect([...rgbA.subarray(i * 3, i * 3 + 3)]).toEqual(p.slice(0, 3));
      expect(alphaA[i]).toBe(p[3]);
    });
    const imageB = readObject(pdf, 9);
    expect(imageB.head).not.toContain("SMask");
    const rgbB = new Uint8Array(inflateSync(imageB.stream!));
    b.pixels.forEach((p, i) => expect([...rgbB.subarray(i * 3, i * 3 + 3)]).toEqual(p));
  });

  it("is byte-identical for the same input and carries no date", async () => {
    const a = makePng(6, 6, 4, (x, y) => [x, y, 9, 128]);
    const first = await buildPdf([{ png: a.png, widthPx: 6, heightPx: 6 }]);
    const second = await buildPdf([{ png: a.png, widthPx: 6, heightPx: 6 }]);
    expect(Buffer.from(second).equals(Buffer.from(first))).toBe(true);
    expect(latin1(first)).not.toMatch(/CreationDate|ModDate|\d{4}-\d{2}-\d{2}/);
  });

  it("drops the soft mask for a fully opaque RGBA image", async () => {
    const a = makePng(3, 3, 4, (x, y) => [x, y, 1, 255]);
    const pdf = await buildPdf([{ png: a.png, widthPx: 3, heightPx: 3 }]);
    expect(latin1(pdf)).not.toContain("/SMask");
  });

  it("refuses unsupported input with a clear error", async () => {
    await expect(buildPdf([])).rejects.toBeInstanceOf(PdfExportError);
    await expect(decodePngPixels(new Uint8Array([1, 2, 3]))).rejects.toThrow(/Not a PNG/);
    const gray = makePng(2, 2, 3, () => [0, 0, 0]).png.slice();
    gray[25] = 0; // colour type 0 (grayscale)
    await expect(decodePngPixels(gray)).rejects.toThrow(/8-bit RGB\/RGBA/);
  });
});
