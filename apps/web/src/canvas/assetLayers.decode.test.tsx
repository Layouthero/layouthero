// D30: an interrupted decode keeps the last good image, is flagged on the layer, and can be retried.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";
import {
  clearAssetImageCache,
  getImageDecodeStatus,
  releaseAssetImages,
  subscribeImageRedraw,
  supplyImageLayers,
  type CanvasImageLayer,
} from "./assetLayers.ts";
import type { RustRenderer } from "@layouthero/renderer";
import { ImageAdjustInspector } from "./ImageAdjustInspector.tsx";
import { makeSurfaceDocument, makeSurfaceNode } from "./surfaceFixture.ts";
import { pl } from "../i18n/pl.ts";

/** Fake `Image`: urls containing "bad" fail, "abort" aborts, the rest decode to 2x2. */
const attempts: string[] = [];
class FakeImage {
  naturalWidth = 0;
  naturalHeight = 0;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  private current = "";
  set src(value: string) {
    this.current = value;
    attempts.push(value);
    queueMicrotask(() => {
      if (value.includes("abort")) this.onabort?.();
      else if (value.includes("bad") && !flakyHeals.has(value)) this.onerror?.();
      else {
        this.naturalWidth = 2;
        this.naturalHeight = 2;
        this.onload?.();
      }
    });
  }
  get src(): string {
    return this.current;
  }
}
const flakyHeals = new Set<string>();

const layer = (over: Partial<CanvasImageLayer> = {}): CanvasImageLayer => ({
  nodeId: "img-1",
  name: "Zdjęcie",
  sha256: "sha-1",
  x: 0,
  y: 0,
  width: 20,
  height: 10,
  ...over,
});

/** The asset part of the engine: what is registered, by ref. "damaged" for bytes it cannot decode. */
function fakeEngine() {
  const assets = new Map<string, "damaged" | number>();
  const renderer = {
    registerAsset: (ref: string) => (assets.set(ref, "damaged"), { ok: false, message: "damaged" }),
    registerAssetRgba: (ref: string, width: number, height: number, rgba: Uint8Array) => (assets.set(ref, rgba[0]!), { ok: true, width, height }),
    removeAsset: (ref: string) => assets.delete(ref),
  } as unknown as RustRenderer;
  return { assets, renderer };
}

/** Every decoded image gets its own first byte, so a test can tell which one the engine has. */
const imageIds = new Map<unknown, number>();
const readPixels = (image: CanvasImageSource, width: number, height: number) => {
  if (!imageIds.has(image)) imageIds.set(image, imageIds.size + 1);
  return new Uint8Array(width * height * 4).fill(imageIds.get(image)!);
};

const supply = (engine: ReturnType<typeof fakeEngine>, url: string) =>
  supplyImageLayers(engine.renderer, [layer()], { "sha-1": url }, () => undefined, () => false, { readPixels });

afterEach(() => {
  vi.unstubAllGlobals();
  clearAssetImageCache();
  flakyHeals.clear();
  attempts.length = 0;
});

describe("D30 decode state of image layers", () => {
  it("a failed decode after a good one flags the layer and keeps the last good image", async () => {
    vi.stubGlobal("Image", FakeImage);
    const engine = fakeEngine();
    await supply(engine, "data:ok-1");
    const good = engine.assets.get("sha-1#view");
    expect(good).toEqual(expect.any(Number));
    expect(getImageDecodeStatus("img-1")).toBe("ok");

    await supply(engine, "data:bad-2");
    expect(getImageDecodeStatus("img-1")).toBe("interrupted");
    expect(engine.assets.get("sha-1#view")).toBe("damaged");
    expect(engine.assets.get("sha-1#last")).toBe(good);
  });

  it("a picture the engine got in a cancelled run is reported by the next one", async () => {
    vi.stubGlobal("Image", FakeImage);
    const engine = fakeEngine();
    const urls = { "sha-1": "data:ok-1", "sha-2": "data:ok-2" };
    const second = layer({ nodeId: "img-2", sha256: "sha-2" });
    let cancelled = false;
    const readThenCancel = (image: CanvasImageSource, width: number, height: number) => ((cancelled = true), readPixels(image, width, height));
    const dropped = vi.fn();
    await supplyImageLayers(engine.renderer, [layer(), second], urls, () => { if (!cancelled) dropped(); }, () => cancelled, { readPixels: readThenCancel });
    expect(engine.assets.get("sha-1#view")).toEqual(expect.any(Number));
    expect(dropped).not.toHaveBeenCalled();

    const changed = vi.fn();
    await supplyImageLayers(engine.renderer, [layer()], urls, changed, () => false, { readPixels });
    expect(changed).toHaveBeenCalledTimes(1);
    await supplyImageLayers(engine.renderer, [layer()], urls, changed, () => false, { readPixels });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("an aborted decode is treated like a failed one", async () => {
    vi.stubGlobal("Image", FakeImage);
    const engine = fakeEngine();
    await supply(engine, "data:ok-1");
    await supply(engine, "data:abort-1");
    expect(getImageDecodeStatus("img-1")).toBe("interrupted");
    expect(engine.assets.get("sha-1#last")).toEqual(expect.any(Number));
  });

  it("a layer that never decoded has no last good image and is not flagged", async () => {
    vi.stubGlobal("Image", FakeImage);
    const engine = fakeEngine();
    await supply(engine, "data:bad-1");
    expect(engine.assets.get("sha-1#view")).toBe("damaged");
    expect(engine.assets.has("sha-1#last")).toBe(false);
    expect(getImageDecodeStatus("img-1")).toBe("ok");
  });

  it("releasing the asset drops the last good image and the flag", async () => {
    vi.stubGlobal("Image", FakeImage);
    const engine = fakeEngine();
    await supply(engine, "data:ok-1");
    await supply(engine, "data:bad-2");
    expect(getImageDecodeStatus("img-1")).toBe("interrupted");
    releaseAssetImages(["data:ok-1"]);
    expect(getImageDecodeStatus("img-1")).toBe("ok");
    const after = fakeEngine(); // the canvas opened again
    await supply(after, "data:bad-2");
    expect(after.assets.has("sha-1#last")).toBe(false);
  });

  it("the inspector shows a Polish status and Retry re-decodes; success clears the status", async () => {
    vi.stubGlobal("Image", FakeImage);
    const node = makeSurfaceNode("img-1", { kind: "image", asset_ref: "sha-1" });
    const document = makeSurfaceDocument([node]);
    render(
      <ImageAdjustInspector
        document={document}
        node={node}
        disabled={false}
        apply={() => true}
        onError={() => undefined}
        decodePixels={async () => null}
      />,
    );
    expect(screen.queryByTestId("image-decode-interrupted")).toBeNull();

    const engine = fakeEngine();
    await act(async () => {
      await supply(engine, "data:ok-1");
      await supply(engine, "data:bad-2");
    });
    const status = await screen.findByTestId("image-decode-interrupted");
    expect(status).toHaveAttribute("role", "status");
    expect(status).toHaveTextContent(pl["surface.image.decodeInterrupted"]);

    let redraws = 0;
    const unsubscribe = subscribeImageRedraw(() => {
      redraws += 1;
    });
    flakyHeals.add("data:bad-2");
    fireEvent.click(screen.getByTestId("image-decode-retry"));
    await waitFor(() => expect(redraws).toBe(1));
    unsubscribe();
    // The viewport supplies the pixels again; the failed attempt was forgotten, so the decode runs again and succeeds.
    await act(async () => {
      await supply(engine, "data:bad-2");
    });
    expect(attempts.filter((url) => url === "data:bad-2")).toHaveLength(2);
    expect(getImageDecodeStatus("img-1")).toBe("ok");
    expect(engine.assets.get("sha-1#view")).toEqual(expect.any(Number));
    expect(engine.assets.has("sha-1#last")).toBe(false);
    await waitFor(() => expect(screen.queryByTestId("image-decode-interrupted")).toBeNull());
  });
});
