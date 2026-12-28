// V5-F14: the stored files a picture needs, taken from the data URLs the editor holds. Only those are decoded.
import type { Document } from "@layouthero/core";
import { decodeDataUrl } from "../canvas/rendererAssets.ts";
import { exportReferencedAssets, type ExportAssetInput } from "./exportAreas.ts";

export function pictureAssets(document: Document, pageId: string, urls: Readonly<Record<string, string>>): ExportAssetInput[] {
  const stored = Object.keys(urls).map((sha256) => ({ sha256, mimeType: "", bytes: new Uint8Array(0) }));
  return exportReferencedAssets(document, pageId, stored).flatMap(({ sha256 }) => {
    const found = decodeDataUrl(urls[sha256]!);
    return found ? [{ sha256, mimeType: found.mime, bytes: found.bytes }] : [];
  });
}
