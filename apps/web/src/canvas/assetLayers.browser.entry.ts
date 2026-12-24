// Entry bundled into a real browser by assetLayers.browser.test.ts (ED32, D30).
import { fromJson } from "@layouthero/core";
import { RendererSync } from "@layouthero/renderer";
import {
  collectImageLayers,
  documentImageLayerAssets,
  getImageDecodeStatus,
  prepareImageLayers,
  retryImageDecode,
  supplyImageLayers,
} from "./assetLayers.ts";
import { openCanvasRenderer } from "./wasmArtifact.ts";

export interface Shown {
  /** RGBA at each asked point of the canvas. */
  pixels: number[][];
  diagnostics: string[];
}

/** One open canvas: the engine, its session and a 2D canvas that gets the frames. */
async function openStage(wasmBase64: string, json: string, width: number, height: number) {
  const renderer = await openCanvasRenderer(Uint8Array.from(atob(wasmBase64), (c) => c.charCodeAt(0)));
  const project = fromJson(json);
  const sync = new RendererSync(renderer, { profile: "shapes" });
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  return {
    /** Decode what the image layers need, draw them and read the canvas. */
    async show(assetUrls: Record<string, string>, points: readonly [number, number][]): Promise<Shown> {
      prepareImageLayers(renderer, documentImageLayerAssets(project), assetUrls);
      const draw = () => {
        const { scene } = sync.sync(project, width, height, { key: "stage" });
        context.putImageData(new ImageData(new Uint8ClampedArray(scene.rgba), width, height), 0, 0);
        return scene;
      };
      const layers = collectImageLayers(project.manifest.pages[0]!, draw().nodes);
      await supplyImageLayers(renderer, layers, assetUrls, () => undefined, () => false);
      const scene = draw();
      return {
        pixels: points.map(([x, y]) => Array.from(context.getImageData(x, y, 1, 1).data)),
        diagnostics: scene.diagnostics.map((d) => d.code),
      };
    },
    close: () => renderer.dispose(),
  };
}

const api = { openStage, getImageDecodeStatus, retryImageDecode };
export type AssetLayersApi = typeof api;

(window as unknown as { __lhAssetLayers: AssetLayersApi }).__lhAssetLayers = api;
