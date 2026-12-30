import { afterEach, describe, expect, it, vi } from "vitest";
import { EMOJI_FONT, type Document } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { ensureEmojiFont } from "./emojiFont.ts";
import { collectWorkerPictureAssets, rasterizeSvgDataUrl, syncDocumentAssets, syncRendererAssets } from "./rendererAssets.ts";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";

const SVG = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>')}`;

afterEach(() => vi.unstubAllGlobals());

/** The browser parts that draw an SVG; `finish` lets the picture arrive when the test wants it. */
function slowBrowser(): { finish: () => void } {
  const waiting: Array<() => void> = [];
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 4;
      naturalHeight = 4;
      onload: (() => void) | null = null;
      set src(_url: string) {
        waiting.push(() => this.onload?.());
      }
    },
  );
  const context = { drawImage: () => {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
  return { finish: () => waiting.splice(0).forEach((run) => run()) };
}

describe("an SVG that is ready after its canvas was closed", () => {
  it("is dropped without an error; while the canvas is open it reaches the engine", async () => {
    for (const closed of [false, true]) {
      const { finish } = slowBrowser();
      let disposed = false;
      const register = vi.fn(() => {
        if (disposed) throw new Error("renderer session disposed");
        return { ok: true };
      });
      const renderer = { registerAsset: vi.fn(), registerAssetRgba: register, removeAsset: vi.fn() } as unknown as RustRenderer;
      const { settled } = syncRendererAssets(renderer, { a: SVG }, new Set(["a"]));
      disposed = closed;
      finish();
      expect(await settled).toBe(!closed);
      expect(register).toHaveBeenCalledTimes(1);
    }
  });
});

describe("a large SVG", () => {
  it("is drawn once and read in parts, and every row stands in its place", async () => {
    const { finish } = slowBrowser();
    const reads: number[] = [];
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage,
      getImageData: (_x: number, y: number, w: number, h: number) => {
        reads.push(h);
        // Each row holds its own number.
        const data = new Uint8ClampedArray(w * h * 4);
        for (let row = 0; row < h; row += 1) data.fill((y + row) % 251, row * w * 4, (row + 1) * w * 4);
        return { data };
      },
    } as never);
    const pending = rasterizeSvgDataUrl(SVG, 2050);
    finish();
    const picture = (await pending)!;
    expect([picture.width, picture.height, picture.rgba.length]).toEqual([2050, 2050, 2050 * 2050 * 4]);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(reads.reduce((sum, rows) => sum + rows, 0)).toBe(2050);
    expect(Math.max(...reads)).toBeLessThanOrEqual(512);
    for (const row of [0, 511, 512, 1024, 2047, 2048, 2049]) expect(picture.rgba[row * 2050 * 4], `row ${row}`).toBe(row % 251);
  });
});

// V5-E03: the canvas draws again at every move of the view.
describe("an emoji font that could not be read", () => {
  it("is not asked for again by a redraw, but by a picture and when the computer is online again", async () => {
    const fetch = vi.fn(async () => new Response("no", { status: 404 }));
    vi.stubGlobal("fetch", fetch);
    const renderer = { registerAsset: vi.fn(), registerAssetRgba: vi.fn(), removeAsset: vi.fn() } as unknown as RustRenderer;
    const redraw = () => syncRendererAssets(renderer, {}, new Set([`emoji:${EMOJI_FONT.sha256}`])).settled;
    expect(await redraw()).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await redraw()).toBeFalsy();
    expect(fetch).toHaveBeenCalledTimes(1);

    // A picture or a PDF is asked for by a person, who may have connected meanwhile.
    const document = { manifest: { pages: [] }, components: [], tokens: [], script_fonts: { emoji: true } } as unknown as Document;
    expect(await syncDocumentAssets(renderer, document, {}).settled).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);

    window.dispatchEvent(new Event("online"));
    await ensureEmojiFont();
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});

describe("the pictures handed to a worker", () => {
  it("are the ones the engine of the page takes: PNG, JPEG and GIF", async () => {
    const mimes = { p: "image/png", j: "image/jpeg", g: "image/gif" };
    const urls = Object.fromEntries(Object.entries(mimes).map(([sha, mime]) => [sha, `data:${mime};base64,${btoa(sha)}`]));
    const fills = Object.keys(mimes).map((sha) => ({ id: sha, visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: sha, status: "ok" } }));
    const document = makeSurfaceDocument([makeSurfaceNode("photos", { surface: { fills } as never })]);
    const registerAsset = vi.fn((_sha: string, _bytes: Uint8Array) => ({ ok: true }));
    syncDocumentAssets({ registerAsset, registerAssetRgba: vi.fn(), removeAsset: vi.fn() } as unknown as RustRenderer, document, urls);
    const inPage = registerAsset.mock.calls.map(([sha]) => sha).sort();
    expect((await collectWorkerPictureAssets(document, urls)).map(({ sha256 }) => sha256).sort()).toEqual(inPage);
    expect(inPage).toEqual(["g", "j", "p"]);
  });
});
