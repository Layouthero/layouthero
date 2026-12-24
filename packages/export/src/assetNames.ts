// The names of the stored images. A document refers to an image by its hash; a page asks for a file with an ending.
import type { Document } from "@layouthero/core";

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
};

/** The file name of a stored image: its hash with the ending of its kind. */
export function assetFileName(sha256: string, mimeType: string): string {
  return `${sha256}.${EXTENSIONS[mimeType] ?? "bin"}`;
}

/** A layer's own image, the image of a fill, or an instance's change of either (`layer.asset_ref`). */
export const ASSET_KEY = /(^|\.)asset_ref$/;

/**
 * The document with the file name of each stored image in place of its reference, so that the exported
 * `assets/<ref>` addresses are the paths of the written files: image layers, image fills and changes on instances alike.
 * References without a stored file stay as they are.
 */
export function withAssetFileNames(document: Document, names: ReadonlyMap<string, string>): Document {
  const rename = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(rename);
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, typeof item === "string" && ASSET_KEY.test(key) ? (names.get(item) ?? item) : rename(item)]),
    );
  };
  return names.size === 0 ? document : (rename(document) as Document);
}
