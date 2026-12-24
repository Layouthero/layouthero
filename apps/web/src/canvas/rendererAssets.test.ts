import { afterEach, describe, expect, it, vi } from "vitest";
import type { RustRenderer } from "@layouthero/renderer";
import { syncRendererAssets } from "./rendererAssets.ts";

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
