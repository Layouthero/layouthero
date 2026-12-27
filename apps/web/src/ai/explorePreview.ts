// Explore: real previews. A direction's derived document is drawn by the same Rust/WASM renderer
// as the canvas and the project thumbnails (`projectShapes` -> PNG). No screenshot, no mock.
import * as React from "react";
import type { Document, Page } from "@layouthero/core";
import { layersLeftOut, type RustRenderer } from "@layouthero/renderer";
import { surfaceForPage } from "../canvas/surface.ts";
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

/** Where each layer lies in the picture, in its pixels. */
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
  if (document.manifest.pages.length === 1) return document;
  return { ...document, manifest: { ...document.manifest, pages: [page] } };
}

/** Render one page of a document with the WASM renderer. Never throws. */
export async function renderDocumentPreview(
  renderer: RustRenderer,
  document: Document,
  pageId: string | null,
  assetUrls: Readonly<Record<string, string>> = {},
): Promise<DirectionPreviewState> {
  const page = document.manifest.pages.find((entry) => entry.id.value === pageId);
  if (!page) return { status: "unavailable", reason: "no-page" };
  if (page.ordered_root_ids.length === 0) return { status: "unavailable", reason: "empty" };
  const surface = surfaceForPage(page);
  if (!surface.ok) return { status: "unavailable", reason: "too-large" };
  if (
    surface.width > MAX_THUMBNAIL_SURFACE_DIMENSION ||
    surface.height > MAX_THUMBNAIL_SURFACE_DIMENSION ||
    surface.width * surface.height > MAX_THUMBNAIL_PIXELS
  ) {
    return { status: "unavailable", reason: "too-large" };
  }
  const pageDocument = singlePage(document, page);
  try {
    await syncDocumentAssets(renderer, pageDocument, assetUrls).settled;
    const scene = renderer.projectShapes(pageDocument, surface.width, surface.height);
    if (scene.width !== surface.width || scene.height !== surface.height || scene.png.byteLength === 0) {
      return { status: "unavailable", reason: "render-failed" };
    }
    if (scene.png.byteLength > MAX_THUMBNAIL_PNG_BYTES) return { status: "unavailable", reason: "too-heavy" };
    const boxes: PreviewBoxes = new Map((scene.nodes ?? []).map(({ id, x, y, width, height }) => [id, { x, y, width, height }]));
    const leftOut = layersLeftOut(pageDocument, scene).map((layer) => layer.name);
    return { status: "ready", src: pngBytesToDataUrl(scene.png), width: scene.width, height: scene.height, boxes, ...(leftOut.length > 0 ? { leftOut } : {}) };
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
        for (const item of current) {
          if (cancelled) return;
          const state = await renderDocumentPreview(renderer, item.document, pageId, assetUrls);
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
