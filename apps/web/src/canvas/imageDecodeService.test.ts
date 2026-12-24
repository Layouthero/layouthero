import { describe, expect, it, vi } from "vitest";
import type { DecodeWork, DecodedBitmap } from "@layouthero/renderer";
import { clearImageSources, ImageDecodeService, probeImageSource, type DecodeEvent, type ImageSource } from "./imageDecodeService.ts";

interface Fake {
  closed: string[];
  gates: Map<string, () => void>;
  decode: (work: DecodeWork) => Promise<DecodedBitmap>;
}

function fakeDecoder(autoRelease: boolean): Fake {
  const closed: string[] = [];
  const gates = new Map<string, () => void>();
  return {
    closed,
    gates,
    decode: (work) =>
      new Promise<DecodedBitmap>((resolve) => {
        const finish = () =>
          resolve({
            id: work.id,
            sourceWidth: work.sourceSize!.width,
            sourceHeight: work.sourceSize!.height,
            width: work.targetWidth,
            height: work.targetHeight,
            kind: work.kind,
            pixels: new Uint8Array(0),
            bitmap: { width: work.targetWidth, height: work.targetHeight, close: () => closed.push(work.id) },
          });
        if (autoRelease) setTimeout(finish, 0);
        else gates.set(work.id, finish);
      }),
  };
}

const source = (width: number, height: number): ImageSource => ({ size: { width, height }, payload: async () => ({}) });
const big = { width: 4000, height: 3000 };
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("PF22 ImageDecodeService", () => {
  it("decodes a thumbnail before the view-sized bitmap and reports both", async () => {
    const fake = fakeDecoder(true);
    const service = new ImageDecodeService({ decode: fake.decode });
    const events: DecodeEvent[] = [];
    service.subscribe((event) => events.push(event));
    const preview = await service.request("c:a", "u1", source(4000, 3000), big, "preview", 400);
    const final = await service.request("c:a", "u1", source(4000, 3000), big, "final", 400);
    expect(preview).not.toBeNull();
    expect(final).not.toBeNull();
    const decoded = events.filter((event) => event.type === "decoded");
    expect(decoded.map((event) => event.stage)).toEqual(["preview", "final"]);
    expect(decoded[0]!.width).toBe(256);
    expect(decoded[1]!.width).toBe(400);
    expect(service.best("u1", big, 400)?.final).toBe(true);
  });

  it("keeps parallel decodes at the bound", async () => {
    const fake = fakeDecoder(true);
    const service = new ImageDecodeService({ decode: fake.decode, maxParallel: 2 });
    await Promise.all(
      ["a", "b", "c", "d", "e"].map((name) => service.request(`c:${name}`, `u-${name}`, source(4000, 3000), big, "preview", 400)),
    );
    expect(service.stats().queue.peakParallel).toBeLessThanOrEqual(2);
    expect(service.stats().queue.completed).toBe(5);
  });

  it("shares one decode between owners and cancels only when the last owner leaves", async () => {
    const fake = fakeDecoder(false);
    const service = new ImageDecodeService({ decode: fake.decode });
    const first = service.request("c:a", "u1", source(4000, 3000), big, "final", 400);
    const second = service.request("c:b", "u1", source(4000, 3000), big, "final", 400);
    await tick();
    expect(service.stats().inflight).toBe(1);
    service.release("c:a");
    expect(service.stats().inflight).toBe(1);
    service.release("c:b");
    expect(service.stats().inflight).toBe(0);
    for (const finish of fake.gates.values()) finish();
    expect(await first).toBeNull();
    expect(await second).toBeNull();
    expect(fake.closed.length).toBe(1);
    expect(service.stats().cachedEntries).toBe(0);
    expect(service.stats().queue.cancelled).toBe(1);
  });

  it("reconcile cancels a layer that left the viewport and keeps the others", async () => {
    const fake = fakeDecoder(false);
    const service = new ImageDecodeService({ decode: fake.decode });
    void service.request("c:in", "uIn", source(4000, 3000), big, "final", 400);
    void service.request("c:out", "uOut", source(4000, 3000), big, "final", 400);
    void service.request("d:other", "uOther", source(4000, 3000), big, "final", 400);
    await tick();
    service.reconcile("c:", new Set(["c:in"]));
    expect(service.stats().inflight).toBe(2);
    service.clear();
    expect(service.stats().inflight).toBe(0);
  });

  it("evicts least recently used bitmaps over the byte cap and closes them", async () => {
    const fake = fakeDecoder(true);
    // 400x300x4 = 480000 bytes each; the cap holds two.
    const service = new ImageDecodeService({ decode: fake.decode, maxBytes: 1_000_000 });
    for (const name of ["a", "b", "c"]) {
      await service.request(`c:${name}`, `u-${name}`, source(4000, 3000), big, "final", 400);
    }
    const stats = service.stats();
    expect(stats.cachedEntries).toBe(2);
    expect(stats.cachedBytes).toBeLessThanOrEqual(1_000_000);
    expect(stats.evicted).toBe(1);
    expect(fake.closed).toHaveLength(1);
    expect(service.peek("u-a", 400, 300)).toBeNull();
    expect(service.peek("u-c", 400, 300)).not.toBeNull();
  });

  it("dropUrls (document closed) closes cached bitmaps and cancels pending ones", async () => {
    const fake = fakeDecoder(true);
    const service = new ImageDecodeService({ decode: fake.decode });
    await service.request("c:a", "u1", source(4000, 3000), big, "final", 400);
    expect(service.dropUrls(["u1"])).toBe(1);
    expect(fake.closed).toHaveLength(1);
    expect(service.stats().cachedBytes).toBe(0);
  });

  it("a failed decode is remembered until forgotten and asks for a repaint", async () => {
    const service = new ImageDecodeService({
      decode: async () => {
        throw new Error("corrupt");
      },
    });
    let repaints = 0;
    service.onReady(() => (repaints += 1));
    expect(await service.request("c:a", "bad", source(4000, 3000), big, "final", 400)).toBeNull();
    expect(service.hasFailed("bad")).toBe(true);
    await tick();
    expect(repaints).toBe(1);
    service.forgetFailure("bad");
    expect(service.hasFailed("bad")).toBe(false);
  });
});

describe("PF22 probeImageSource", () => {
  /** A JPEG whose size stands behind `exif` bytes of metadata. */
  const jpeg = (exif: number): Uint8Array => {
    const segments = [0xff, 0xd8];
    for (let left = exif; left > 0; left -= 60_000) {
      const length = Math.min(left, 60_000) + 2;
      segments.push(0xff, 0xe1, length >> 8, length & 255, ...new Array<number>(length - 2).fill(0));
    }
    return new Uint8Array([...segments, 0xff, 0xc0, 0, 17, 8, 0x0b, 0xb8, 0x0f, 0xa0, 3, ...new Array<number>(4000).fill(0)]);
  };
  const dataUrl = (mime: string, bytes: Uint8Array) => `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;

  it("reads the size of a large file from its first bytes and reads on only for a JPEG that needs it", async () => {
    vi.stubGlobal("createImageBitmap", () => undefined);
    const decode = vi.spyOn(globalThis, "atob");
    try {
      const png = new Uint8Array(400_000);
      png.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0x0f, 0xa0, 0, 0, 0x0b, 0xb8]);
      expect((await probeImageSource(dataUrl("image/png", png)))?.size).toEqual(big);
      expect((await probeImageSource(dataUrl("image/jpeg", jpeg(0))))?.size).toEqual(big);
      expect(decode.mock.calls.map(([text]) => text.length <= 1400)).toEqual([true, true]);
      expect((await probeImageSource(dataUrl("image/jpeg", jpeg(150_000))))?.size).toEqual(big);
      expect(decode).toHaveBeenCalledTimes(4);
      expect(await probeImageSource(dataUrl("image/gif", new Uint8Array(5000)))).toBeNull();
    } finally {
      clearImageSources();
      decode.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
