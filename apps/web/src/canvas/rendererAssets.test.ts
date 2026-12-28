import { afterEach, describe, expect, it, vi } from "vitest";
import { EMOJI_FONT, type Document } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { ensureEmojiFont } from "./emojiFont.ts";
import { syncDocumentAssets, syncRendererAssets } from "./rendererAssets.ts";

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
