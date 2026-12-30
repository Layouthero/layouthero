// Explore: real previews. A direction's derived document is drawn by the same Rust/WASM renderer
// as the canvas and the project thumbnails (`projectShapes` -> PNG). No screenshot, no mock.
import * as React from "react";
import type { Document, Page } from "@layouthero/core";
import { layersLeftOut, type RustRenderer } from "@layouthero/renderer";
import { MAX_RENDER_SURFACE, canvasSurfaceForPage, pageFrom, pictureOrigin } from "../canvas/surface.ts";
import { assetDataUrl, documentImageLayerAssets } from "../canvas/assetLayers.ts";
import { loadCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { documentImageFillAssets } from "../canvas/imageFills.ts";
import { syncDocumentAssets } from "../canvas/rendererAssets.ts";
import {
  MAX_THUMBNAIL_PIXELS,
  MAX_THUMBNAIL_PNG_BYTES,
  MAX_THUMBNAIL_SURFACE_DIMENSION,
  pngBytesToDataUrl,
} from "../projects/useProjectThumbnails.ts";

export type DirectionPreviewReason = "no-page" | "empty" | "too-large" | "too-heavy" | "renderer-unavailable" | "render-failed";

/** Where each layer lies in the picture, in CSS px of the page. */
export type PreviewBoxes = ReadonlyMap<string, { x: number; y: number; width: number; height: number }>;

export type DirectionPreviewState =
  | { status: "loading" }
  | { status: "ready"; src: string; width: number; height: number; boxes?: PreviewBoxes; /** Names of the layers that could not be drawn. */ leftOut?: string[] }
  | { status: "unavailable"; reason: DirectionPreviewReason };

export type PreviewRendererLoader = (signal?: AbortSignal) => Promise<RustRenderer>;
export type PreviewAssetLoader = () => Promise<Array<{ sha256: string; mimeType: string; bytes: Uint8Array }>>;

/** The page that holds the context frames (selected frame, else the first page that has roots). */
export function previewPageId(document: Document, frameIds: readonly string[]): string | null {
  const pages = document.manifest.pages;
  for (const page of pages) {
    if (page.nodes.some((node) => frameIds.includes(node.id.value))) return page.id.value;
  }
  return pages.find((page) => page.ordered_root_ids.length > 0)?.id.value ?? pages[0]?.id.value ?? null;
}

function singlePage(document: Document, page: Page): Document {
  if (document.manifest.pages.length === 1 && document.manifest.pages[0] === page) return document;
  return { ...document, manifest: { ...document.manifest, pages: [page] } };
}

/** Raster pixels per CSS px: 1, or as many as a wide or tall page may have. */
function pictureScale(width: number, height: number): number {
  return Math.min(1, MAX_THUMBNAIL_SURFACE_DIMENSION / width, MAX_THUMBNAIL_SURFACE_DIMENSION / height, Math.sqrt(MAX_THUMBNAIL_PIXELS / (width * height)));
}

/**
 * Render one page of a document with the WASM renderer, from `origin` on. Never throws. A page too large for a
 * picture of its size, such as three screens side by side, is drawn smaller; sizes and boxes stay those of the page.
 */
export async function renderDocumentPreview(
  renderer: RustRenderer,
  document: Document,
  pageId: string | null,
  assetUrls: Readonly<Record<string, string>> = {},
  origin?: { x: number; y: number },
): Promise<DirectionPreviewState> {
  const stored = document.manifest.pages.find((entry) => entry.id.value === pageId);
  if (!stored) return { status: "unavailable", reason: "no-page" };
  const page = pageFrom(stored, origin ?? pictureOrigin([stored]));
  if (page.ordered_root_ids.length === 0) return { status: "unavailable", reason: "empty" };
  const surface = canvasSurfaceForPage(page);
  if (!surface.ok) return { status: "unavailable", reason: "too-large" };
  const { width, height } = surface;
  const scale = pictureScale(width, height);
  if (scale < 1 && !renderer.projectShapesRegion) return { status: "unavailable", reason: "too-large" };
  const pageDocument = singlePage(document, page);
  try {
    await syncDocumentAssets(renderer, pageDocument, assetUrls).settled;
    const raster = { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
    const scene = scale < 1 ? renderer.projectShapesRegion!(pageDocument, Math.min(width, MAX_RENDER_SURFACE), Math.min(height, MAX_RENDER_SURFACE), { x: 0, y: 0, ...raster, scale }) : renderer.projectShapes(pageDocument, width, height);
    if (scene.width !== raster.width || scene.height !== raster.height || scene.png.byteLength === 0) {
      return { status: "unavailable", reason: "render-failed" };
    }
    if (scene.png.byteLength > MAX_THUMBNAIL_PNG_BYTES) return { status: "unavailable", reason: "too-heavy" };
    const boxes: PreviewBoxes = new Map((scene.nodes ?? []).map(({ id, x, y, width, height }) => [id, { x, y, width, height }]));
    const leftOut = layersLeftOut(pageDocument, scene).map((layer) => layer.name);
    return { status: "ready", src: pngBytesToDataUrl(scene.png), width, height, boxes, ...(leftOut.length > 0 ? { leftOut } : {}) };
  } catch {
    return { status: "unavailable", reason: "render-failed" };
  }
}

function needsAssets(document: Document): boolean {
  return documentImageFillAssets(document).size > 0 || documentImageLayerAssets(document).size > 0;
}

export interface PreviewItem {
  key: string;
  document: Document;
}

/**
 * Renders the given documents one after the other with one shared renderer. A new item set (new keys)
 * restarts the work; results for old keys are dropped. The renderer is disposed on unmount.
 */
export function useDirectionPreviews(
  items: readonly PreviewItem[],
  pageId: string | null,
  options: {
    loadRenderer?: PreviewRendererLoader;
    loadAssets?: PreviewAssetLoader;
    /** Asset bytes the caller already holds as data URLs. */
    assetUrls?: Readonly<Record<string, string>>;
  } = {},
): Record<string, DirectionPreviewState> {
  const loadRenderer = options.loadRenderer ?? loadCanvasRenderer;
  const loadAssets = options.loadAssets;
  const [states, setStates] = React.useState<Record<string, DirectionPreviewState>>({});
  const itemsRef = React.useRef(items);
  itemsRef.current = items;
  const signature = `${pageId ?? ""}|${items.map((item) => item.key).join("|")}`;

  React.useEffect(() => {
    const current = itemsRef.current;
    if (current.length === 0) {
      setStates({});
      return;
    }
    let cancelled = false;
    const abort = new AbortController();
    setStates(Object.fromEntries(current.map((item) => [item.key, { status: "loading" } as DirectionPreviewState])));
    void (async () => {
      let renderer: RustRenderer | null = null;
      try {
        try {
          renderer = await loadRenderer(abort.signal);
        } catch {
          if (cancelled) return;
          setStates(
            Object.fromEntries(current.map((item) => [item.key, { status: "unavailable", reason: "renderer-unavailable" } as DirectionPreviewState])),
          );
          return;
        }
        if (cancelled) return;
        const assetUrls: Record<string, string> = { ...options.assetUrls };
        if (loadAssets && current.some((item) => needsAssets(item.document))) {
          try {
            for (const asset of await loadAssets()) assetUrls[asset.sha256] = assetDataUrl(asset.mimeType, asset.bytes);
          } catch {
            // Previews without image pixels are still honest previews of the layout.
          }
        }
        const origin = pictureOrigin(current.flatMap((item) => item.document.manifest.pages.filter((page) => page.id.value === pageId)));
        for (const item of current) {
          if (cancelled) return;
          const state = await renderDocumentPreview(renderer, item.document, pageId, assetUrls, origin);
          if (cancelled) return;
          setStates((previous) => ({ ...previous, [item.key]: state }));
        }
      } finally {
        renderer?.dispose();
      }
    })();
    return () => {
      cancelled = true;
      abort.abort();
    };
    // `signature` captures the keys and page; `items` is read through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, loadRenderer, loadAssets]);

  return states;
}
