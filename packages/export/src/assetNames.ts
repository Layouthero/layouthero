// The names of the stored images. A document refers to an image by its hash; a page asks for a file with an ending.
import { gifInfo, type Document } from "@layouthero/core";
import { isSvg } from "./svgBytes";

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
};

const starts = (bytes: Uint8Array, text: string, at = 0): boolean => [...text].every((char, index) => bytes[at + index] === char.charCodeAt(0));

/** The media type the bytes of a stored image say they are; null when they are none the app stores. */
export function imageType(bytes: Uint8Array): string | null {
  if (starts(bytes, "\x89PNG\r\n\x1a\n")) return "image/png";
  if (starts(bytes, "\xff\xd8\xff")) return "image/jpeg";
  if (starts(bytes, "GIF8")) return "image/gif";
  if (starts(bytes, "RIFF") && starts(bytes, "WEBP", 8)) return "image/webp";
  return isSvg(bytes) ? "image/svg+xml" : null;
}

/** The ending the bytes of a stored image call for; null when they are none the app stores. */
export const imageExtension = (bytes: Uint8Array): string | null => EXTENSIONS[imageType(bytes) ?? ""] ?? null;

/** The file name of a stored image: its hash with the ending of its kind. */
export function assetFileName(sha256: string, mimeType: string): string {
  return `${sha256}.${EXTENSIONS[mimeType] ?? "bin"}`;
}

/**
 * The names, under `nameOf`, of the pictures that play: hashes in `document.animated_pictures` whose stored
 * bytes are a GIF with two or more frames. A hash without stored bytes, or whose file does not move, is not one.
 */
export function animatedPictureNames(
  document: Document,
  bytesOf: (hash: string) => Uint8Array | undefined,
  nameOf: (hash: string) => string | undefined,
): Set<string> {
  const names = new Set<string>();
  for (const hash of document.animated_pictures ?? []) {
    const bytes = bytesOf(hash);
    if (!bytes || (gifInfo(bytes)?.frames ?? 0) < 2) continue;
    const name = nameOf(hash);
    if (name) names.add(name);
  }
  return names;
}

/** The first-frame file of a stored image, named beside the image's own file: `pic.gif` becomes `pic-still.png`. */
export function stillFileName(fileName: string): string {
  return `${fileName.replace(/\.[^.]+$/, "")}-still.png`;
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
