// The images and fonts of whole pages, for an engine that is to draw something of them.
import type { Document } from "@layouthero/core";
import type { PictureInput } from "@layouthero/export";
import type { RustRenderer } from "@layouthero/renderer";
import { assetDataUrl } from "../canvas/assetLayers.ts";
import { syncDocumentAssets } from "../canvas/rendererAssets.ts";
import { exportReferencedAssets, type ExportAssetInput } from "./exportAreas.ts";

/**
 * Gives `renderer` what the pages `pageIds` show, an SVG drawn by the browser at `scale`, and answers which images
 * it cannot draw.
 */
export async function registerPageFiles(renderer: RustRenderer, document: Document, pageIds: ReadonlySet<string>, assets: readonly ExportAssetInput[], scale: number): Promise<NonNullable<PictureInput["imageProblem"]>> {
  const used = { ...document, manifest: { ...document.manifest, pages: document.manifest.pages.filter((page) => pageIds.has(page.id.value)) } };
  const urls: Record<string, string> = {};
  for (const pageId of pageIds) {
    for (const asset of exportReferencedAssets(document, pageId, assets)) urls[asset.sha256] ??= assetDataUrl(asset.mimeType, asset.bytes);
  }
  const sync = syncDocumentAssets(renderer, used, urls, scale);
  if (sync.settled) await sync.settled;
  // A second pass reads the status of the images that finished drawing afterwards (SVG).
  const images = syncDocumentAssets(renderer, used, urls, scale).entries;
  return (ref) => (!urls[ref] ? "missing" : images.get(ref)?.status !== "ready" ? "unreadable" : null);
}
