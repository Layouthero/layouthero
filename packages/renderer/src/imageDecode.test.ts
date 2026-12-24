import { describe, expect, test } from "vitest";
import {
  ImageDecodeQueue,
  decodePngHeaderBitmap,
  pngHeader,
  probeImageSize,
  readPngSize,
} from "./imageDecode.ts";

const album = [
  { id: "wide", width: 640, height: 480 },
  { id: "medium", width: 320, height: 240 },
  { id: "small", width: 80, height: 60 },
] as const;

describe("PF22 image decode queue", () => {
  test("a small view uses thumbnails and export keeps the original size", async () => {
    const queue = new ImageDecodeQueue(2);
    const viewed = await Promise.all(
      album.map((item) =>
        queue.enqueue({
          id: item.id,
          bytes: pngHeader(item.width, item.height),
          viewEdgePx: 40,
        }),
      ),
    );
    const wide = viewed[0];
    const medium = viewed[1];
    const small = viewed[2];
    expect(wide && medium && small).toBeTruthy();
    if (!wide || !medium || !small) return;
    expect(readPngSize(pngHeader(640, 480))).toEqual({ width: 640, height: 480 });
    expect(wide.kind).toBe("thumbnail");
    expect(wide.sourceWidth).toBe(640);
    expect(wide.sourceHeight).toBe(480);
    expect(wide.width).toBe(40);
    expect(wide.height).toBe(30);
    expect(wide.pixels.byteLength).toBe(40 * 30 * 4);
    expect(medium.kind).toBe("thumbnail");
    expect(medium.width).toBe(40);
    expect(medium.height).toBe(30);
    expect(small.kind).toBe("original");
    expect(small.width).toBe(80);
    expect(small.height).toBe(60);
    const exported = await queue.exportOriginal({
      id: "wide-export",
      bytes: pngHeader(640, 480),
      viewEdgePx: 40,
    });
    expect(exported?.kind).toBe("original");
    expect(exported?.width).toBe(640);
    expect(exported?.height).toBe(480);
    expect(exported?.pixels.byteLength).toBe(640 * 480 * 4);
    expect(queue.stats.peakParallel).toBeLessThanOrEqual(2);
    expect(queue.stats.thumbnail).toBe(2);
    expect(queue.stats.original).toBe(2);
    console.log(`PF22 ${JSON.stringify(queue.stats)}`);
  });

  test("cancel releases the only slot and drops the late bitmap", async () => {
    let releaseGate: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    let started = 0;
    const queue = new ImageDecodeQueue(1, async (work) => {
      started += 1;
      await gate;
      return decodePngHeaderBitmap(work);
    });
    const late = queue.enqueue({
      id: "late",
      bytes: pngHeader(32, 16),
      viewEdgePx: 32,
    });
    const waiting = queue.enqueue({
      id: "next",
      bytes: pngHeader(16, 8),
      viewEdgePx: 16,
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(started).toBe(1);
    queue.cancel("late");
    releaseGate();
    expect(await late).toBeNull();
    const next = await waiting;
    expect(next?.id).toBe("next");
    expect(next?.width).toBe(16);
    expect(queue.stats.droppedLate).toBe(1);
    expect(queue.stats.cancelled).toBe(1);
    expect(queue.stats.completed).toBe(1);
    expect(queue.stats.peakParallel).toBe(1);
    console.log(`PF22-cancel ${JSON.stringify({ ...queue.stats, started })}`);
  });
});

function jpegHeader(width: number, height: number): Uint8Array {
  // SOI, an APP0 segment to skip, then SOF0.
  return Uint8Array.from([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x06, 1, 2, 3, 4,
    0xff, 0xc0, 0x00, 0x11, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1,
  ]);
}

function webpHeader(chunk: "VP8X" | "VP8L" | "VP8 ", width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(40);
  const text = (at: number, value: string) => [...value].forEach((c, i) => (bytes[at + i] = c.charCodeAt(0)));
  text(0, "RIFF");
  text(8, "WEBP");
  text(12, chunk);
  if (chunk === "VP8X") {
    const w = width - 1;
    const h = height - 1;
    bytes.set([w & 255, (w >> 8) & 255, (w >> 16) & 255, h & 255, (h >> 8) & 255, (h >> 16) & 255], 24);
  } else if (chunk === "VP8L") {
    bytes[20] = 0x2f;
    const bits = (width - 1) | ((height - 1) << 14);
    bytes.set([bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >>> 24) & 255], 21);
  } else {
    bytes.set([0x9d, 0x01, 0x2a, width & 255, width >> 8, height & 255, height >> 8], 23);
  }
  return bytes;
}

describe("PF22 probeImageSize", () => {
  test("reads PNG, JPEG and all three WebP flavours without decoding", () => {
    expect(probeImageSize(pngHeader(6000, 4000))).toEqual({ width: 6000, height: 4000 });
    expect(probeImageSize(jpegHeader(5000, 3333))).toEqual({ width: 5000, height: 3333 });
    expect(probeImageSize(webpHeader("VP8X", 4321, 1234))).toEqual({ width: 4321, height: 1234 });
    expect(probeImageSize(webpHeader("VP8L", 4321, 1234))).toEqual({ width: 4321, height: 1234 });
    expect(probeImageSize(webpHeader("VP8 ", 4321, 1234))).toEqual({ width: 4321, height: 1234 });
  });

  test("returns null for SVG, truncated and unknown data", () => {
    expect(probeImageSize(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(probeImageSize(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]))).toBeNull();
    expect(probeImageSize(new Uint8Array(0))).toBeNull();
    expect(probeImageSize(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0]))).toBeNull();
  });
});

describe("PF22 queue with a browser bitmap", () => {
  test("uses the probed size and closes a bitmap that arrives after cancel", async () => {
    const closed: string[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const queue = new ImageDecodeQueue(1, async (work) => {
      await gate;
      return {
        id: work.id,
        sourceWidth: work.sourceSize!.width,
        sourceHeight: work.sourceSize!.height,
        width: work.targetWidth,
        height: work.targetHeight,
        kind: work.kind,
        pixels: new Uint8Array(0),
        bitmap: { width: work.targetWidth, height: work.targetHeight, close: () => closed.push(work.id) },
      };
    });
    const request = { id: "a", bytes: new Uint8Array(0), viewEdgePx: 100, sourceSize: { width: 4000, height: 2000 } };
    const pending = queue.enqueue(request);
    const other = queue.enqueue({ ...request, id: "b" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(queue.active).toBe(1);
    expect(queue.waiting).toBe(1);
    queue.cancel("a");
    release();
    expect(await pending).toBeNull();
    const kept = await other;
    expect(kept?.kind).toBe("thumbnail");
    expect([kept?.width, kept?.height]).toEqual([100, 50]);
    expect(closed).toEqual(["a"]);
    expect(queue.stats.droppedLate).toBe(1);
  });

  test("counts a failed decode and frees the slot", async () => {
    const queue = new ImageDecodeQueue(1, async () => {
      throw new Error("bad data");
    });
    await expect(queue.enqueue({ id: "x", bytes: new Uint8Array(0), viewEdgePx: 10, sourceSize: { width: 40, height: 40 } })).rejects.toThrow("bad data");
    expect(queue.stats.failed).toBe(1);
    expect(queue.active).toBe(0);
  });
});
