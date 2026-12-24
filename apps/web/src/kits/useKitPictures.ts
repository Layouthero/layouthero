import * as React from "react";
import type { RustRenderer } from "@layouthero/renderer";
import { assetDataUrl } from "../canvas/assetLayers.ts";
import { syncDocumentAssets } from "../canvas/rendererAssets.ts";
import { surfaceForPage } from "../canvas/surface.ts";
import { loadCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { useI18n } from "../i18n/index.ts";
import { pngBytesToDataUrl, type ThumbnailRendererLoader } from "../projects/useProjectThumbnails.ts";
import type { StarterKit } from "./starterKits.ts";

export interface KitPicture {
  src: string;
  width: number;
  height: number;
}

const FLUID_WIDTH = 480;

/** Pictures already drawn in this tab; the kits do not change while the app runs. */
const drawn = new Map<string, KitPicture>();

export async function drawKit(renderer: RustRenderer, kit: StarterKit): Promise<KitPicture | null> {
  const page = kit.document.manifest.pages[0]!;
  // Only the frames count: a text inside one may be written wider than the place its frame gives it.
  const surface = surfaceForPage({ ...page, nodes: page.nodes.filter((node) => !node.parent_id) });
  if (!surface.ok) return null;
  // A page as wide as its window is shown in a small window, so its few layers can be made out.
  const wide = page.nodes.some((node) => !node.parent_id && node.size_mode[0] === "fill");
  const width = wide ? Math.min(surface.width, FLUID_WIDTH) : surface.width;
  const encoder = new TextEncoder();
  const urls = Object.fromEntries(kit.assets.map((asset) => [asset.sha256, assetDataUrl(asset.mimeType, encoder.encode(asset.svg))]));
  await syncDocumentAssets(renderer, kit.document, urls).settled;
  let scene = renderer.projectShapes(kit.document, width, surface.height);
  // A frame that hugs its content can end above the height written in the document.
  const drawnHeight = Math.ceil(Math.max(1, ...scene.nodes.map((node) => node.y + node.height)));
  if (drawnHeight < surface.height) scene = renderer.projectShapes(kit.document, width, drawnHeight);
  return scene.png.byteLength === 0 ? null : { src: pngBytesToDataUrl(scene.png), width: scene.width, height: scene.height };
}

/**
 * The first page of every kit, drawn by the same engine as the canvas, one after another. A kit
 * without an entry is not drawn yet, or the engine is not available: the card shows its letter.
 */
export function useKitPictures(kits: readonly StarterKit[], loadRenderer: ThumbnailRendererLoader = loadCanvasRenderer): Record<string, KitPicture> {
  const { locale } = useI18n();
  const [, refresh] = React.useReducer((count: number) => count + 1, 0);
  React.useEffect(() => {
    const missing = kits.filter((kit) => !drawn.has(`${kit.id}:${locale}`));
    if (missing.length === 0) return;
    const abort = new AbortController();
    void (async () => {
      let renderer: RustRenderer | null = null;
      try {
        renderer = await loadRenderer(abort.signal);
        for (const kit of missing) {
          if (abort.signal.aborted) return;
          const picture = await drawKit(renderer, kit);
          if (abort.signal.aborted) return;
          if (picture) drawn.set(`${kit.id}:${locale}`, picture);
          refresh();
        }
      } catch {
        // No engine, no pictures: every kit still has its name, description and letter.
      } finally {
        renderer?.dispose();
      }
    })();
    return () => abort.abort();
  }, [kits, loadRenderer, locale]);
  return Object.fromEntries(kits.flatMap((kit) => {
    const picture = drawn.get(`${kit.id}:${locale}`);
    return picture ? [[kit.id, picture]] : [];
  }));
}
