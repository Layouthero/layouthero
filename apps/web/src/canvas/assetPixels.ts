// D06: real decoded pixels of a project asset, for previews (ImageAdjust swatch).
import type { Rgba } from "@layouthero/core";

export interface AssetPixels {
  width: number;
  height: number;
  /** Straight-alpha RGBA, `width * height * 4` bytes. */
  rgba: Uint8ClampedArray;
}

/**
 * Decode the asset behind `url` (a data URL) to at most `maxEdge` px on its longest side.
 * Resolves `null` when the bytes cannot be decoded or no decoder is available.
 */
export type AssetPixelDecoder = (url: string, maxEdge: number) => Promise<AssetPixels | null>;

const decoded = new Map<string, Promise<AssetPixels | null>>();

/** Browser decoder: the same <img> + 2D canvas path the image layers use. */
export const decodeAssetPixelsInBrowser: AssetPixelDecoder = (url, maxEdge) => {
  const key = `${maxEdge}:${url}`;
  const cached = decoded.get(key);
  if (cached) return cached;
  const pending = new Promise<AssetPixels | null>((resolve) => {
    if (typeof document === "undefined" || typeof Image === "undefined") {
      resolve(null);
      return;
    }
    const image = new Image();
    image.onload = () => {
      if (image.naturalWidth <= 0 || image.naturalHeight <= 0) {
        resolve(null);
        return;
      }
      const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) {
        resolve(null);
        return;
      }
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, width, height);
      resolve({ width, height, rgba: context.getImageData(0, 0, width, height).data });
    };
    image.onerror = () => resolve(null);
    image.src = url;
  });
  decoded.set(key, pending);
  return pending;
};

/** Alpha-weighted mean colour; null for an empty or fully transparent image. */
export function averagePixelColor(rgba: ArrayLike<number>): Rgba | null {
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  let count = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const alpha = rgba[i + 3]!;
    r += rgba[i]! * alpha;
    g += rgba[i + 1]! * alpha;
    b += rgba[i + 2]! * alpha;
    a += alpha;
    count += 1;
  }
  if (count === 0 || a === 0) return null;
  return {
    r: Math.round(r / a),
    g: Math.round(g / a),
    b: Math.round(b / a),
    a: Math.round(a / count),
  };
}
