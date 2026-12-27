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

/** The images a value names, at any depth. */
export function assetRefsIn(value: unknown, refs: Set<string> = new Set()): Set<string> {
  if (value === null || typeof value !== "object") return refs;
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string" && ASSET_KEY.test(key)) refs.add(item);
    else assetRefsIn(item, refs);
  }
  return refs;
}

/**
 * The images `document` names and `exported`, the same document without its private layers, does not: they belong in
 * no package. The whole file is read, also the releases of its library, because a private layer may be only there.
 * An image nobody names is not among them.
 */
export function assetsLeftOut(document: Document, exported: Document): Set<string> {
  if (exported === document) return new Set();
  const kept = assetRefsIn(exported);
  return new Set([...assetRefsIn(document)].filter((ref) => !kept.has(ref)));
}
