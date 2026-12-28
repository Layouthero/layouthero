// V5-F14: the format and size chosen for one item of "Assets". Nothing of it is stored; with no choice an item gets
// what every other way of handing over gives it: its export rows, an icon as SVG, a picture as it is stored.
import { PICTURE_FORMATS, type ExportRow, type PictureFormat } from "@layouthero/core";

export interface AssetChoice {
  /** Null: what the item gets by itself. */
  format: PictureFormat | null;
  scale: number;
}

export const NO_CHOICE: AssetChoice = { format: null, scale: 1 };
export const ASSET_SCALES = [0.5, 1, 2, 3, 4] as const;
export const ASSET_FORMATS = PICTURE_FORMATS;

/** The rows that stand in for what an item gets by itself; null when it gets that. An SVG row keeps no size. */
export function choiceRows({ format, scale }: AssetChoice): ExportRow[] | null {
  if (!format) return null;
  return [format === "svg" || scale === 1 ? { format } : { format, size: { by: "scale", value: scale } }];
}

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif", avif: "image/avif", svg: "image/svg+xml", pdf: "application/pdf" };

export const assetType = (path: string): string => TYPES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream";

export const assetFileName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/**
 * Whether this browser gives a file for an element dragged out of a page (`DownloadURL`): Chromium on a computer does;
 * Firefox, Safari and browsers driven by a finger do not.
 */
export function canDragFiles(userAgent: string, coarse: boolean): boolean {
  return !coarse && /(Chrome|Chromium)\//.test(userAgent) && !/Android|Mobile/.test(userAgent);
}
